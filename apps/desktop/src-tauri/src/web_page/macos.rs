//! WKWebView. The library has no word for certificates, failures and passwords, so the
//! delegate of a page learns three more methods.

use std::{
    cell::{Cell, RefCell},
    collections::HashMap,
    ffi::{CStr, c_char, c_void},
    ptr,
    rc::{Rc, Weak},
    sync::Once,
};

use block2::{DynBlock, RcBlock};
use core_foundation::base::TCFType;
use objc2::{
    Encoding, MainThreadMarker, RefEncode, ffi, msg_send,
    rc::Retained,
    runtime::{AnyClass, AnyObject, Imp, Sel},
    sel,
};
use objc2_foundation::{
    NSArray, NSError, NSObject, NSObjectNSKeyValueCoding, NSString, NSURLAuthenticationChallenge,
    NSURLAuthenticationMethodHTTPBasic, NSURLAuthenticationMethodHTTPDigest,
    NSURLAuthenticationMethodNTLM, NSURLAuthenticationMethodServerTrust, NSURLCredential,
    NSURLCredentialPersistence, NSURLSessionAuthChallengeDisposition, ns_string,
};
use objc2_web_kit::{WKNavigation, WKWebView, WKWebViewConfiguration, WKWebsiteDataStore};
use security_framework::trust::SecTrust;
use tauri::WebviewWindow;
use wry::{WebContext, WebView, WebViewBuilder, WebViewBuilderExtMacos, WebViewExtMacOS};

use super::{Login, PageEvent, Place, Shared, rect, text};

type Answer = dyn Fn(NSURLSessionAuthChallengeDisposition, *mut NSURLCredential);

struct Question {
    page: *const WKWebView,
    answer: RcBlock<Answer>,
}

thread_local! {
    static KNOWN: RefCell<Vec<(*const WKWebView, Weak<Shared>)>> = RefCell::default();
    static QUESTIONS: RefCell<HashMap<u32, Question>> = RefCell::default();
    static NEXT: Cell<u32> = const { Cell::new(1) };
}

pub struct Context(WebContext);

impl Context {
    pub fn new(_id: &str) -> Result<Self, String> {
        Ok(Self(WebContext::new(None)))
    }

    pub fn web(&mut self) -> &mut WebContext {
        &mut self.0
    }
}

/// macOS 14 brought these. Linking them would stop MobaRust from starting on older ones.
fn proxy(port: u16) -> Result<Retained<NSObject>, String> {
    type Endpoint = unsafe extern "C" fn(*const c_char, *const c_char) -> *mut NSObject;
    type Socks = unsafe extern "C" fn(*mut NSObject) -> *mut NSObject;
    fn find(name: &CStr) -> Option<*mut c_void> {
        const NETWORK: &CStr = c"/System/Library/Frameworks/Network.framework/Network";
        // SAFETY: both strings end with a zero byte. The framework is never unloaded.
        let found = unsafe {
            let library = libc::dlopen(NETWORK.as_ptr(), libc::RTLD_LAZY);
            if library.is_null() {
                return None;
            }
            libc::dlsym(library, name.as_ptr())
        };
        (!found.is_null()).then_some(found)
    }
    let (Some(endpoint), Some(socks)) = (
        find(c"nw_endpoint_create_host"),
        find(c"nw_proxy_config_create_socksv5"),
    ) else {
        return Err("A page through an SSH session needs macOS 14 or newer. Use a tunnel and the browser instead.".into());
    };
    let port = std::ffi::CString::new(port.to_string()).map_err(|error| error.to_string())?;
    // SAFETY: the types are those of the headers of the framework. Both functions return
    // an object that the caller owns, or null.
    unsafe {
        let endpoint: Endpoint = std::mem::transmute(endpoint);
        let socks: Socks = std::mem::transmute(socks);
        Retained::from_raw(endpoint(c"127.0.0.1".as_ptr(), port.as_ptr()))
            .and_then(|endpoint| Retained::from_raw(socks(Retained::as_ptr(&endpoint).cast_mut())))
            .ok_or_else(|| "The tunnel could not be used for the page.".to_owned())
    }
}

pub fn build(
    window: &WebviewWindow,
    builder: WebViewBuilder<'_>,
    proxy_port: Option<u16>,
) -> Result<WebView, String> {
    let main = MainThreadMarker::new().ok_or("Pages open on the main thread only.")?;
    // SAFETY: called on the main thread. The key exists since macOS 14, as the proxy does.
    let configuration = unsafe {
        let store = WKWebsiteDataStore::nonPersistentDataStore(main);
        if let Some(port) = proxy_port {
            let proxies = NSArray::from_retained_slice(&[proxy(port)?]);
            store.setValue_forKey(Some(&proxies), ns_string!("proxyConfigurations"));
        }
        let configuration = WKWebViewConfiguration::new(main);
        configuration.setWebsiteDataStore(&store);
        configuration
    };
    builder
        .with_webview_configuration(configuration)
        .build_as_child(window)
        .map_err(text)
}

/// `SecTrustRef`, for the type check of the runtime.
#[repr(C)]
struct Trust([u8; 0]);

// SAFETY: this is how the runtime writes a pointer to the opaque `struct __SecTrust`.
unsafe impl RefEncode for Trust {
    const ENCODING_REF: Encoding = Encoding::Pointer(&Encoding::Struct("__SecTrust", &[]));
}

/// The certificate of the server itself, not of who signed it.
fn certificate_of(trust: *mut c_void) -> Option<Vec<u8>> {
    if trust.is_null() {
        return None;
    }
    // SAFETY: a `SecTrustRef` that its owner keeps during this call.
    let trust = unsafe { SecTrust::wrap_under_get_rule(trust.cast()) };
    #[allow(deprecated, reason = "its successor needs macOS 12")]
    trust.certificate_at_index(0).map(|found| found.to_der())
}

fn shared_of(view: &WKWebView) -> Option<Rc<Shared>> {
    KNOWN.with_borrow(|known| {
        known
            .iter()
            .find(|(page, _)| ptr::eq(*page, view))
            .and_then(|(_, shared)| shared.upgrade())
    })
}

fn address_of(host: &str, port: isize) -> String {
    let host = if host.contains(':') && !host.starts_with('[') {
        format!("[{host}]")
    } else {
        host.to_owned()
    };
    format!("https://{host}:{port}/")
}

unsafe extern "C-unwind" fn challenged(
    _: &AnyObject,
    _: Sel,
    view: &WKWebView,
    challenge: &NSURLAuthenticationChallenge,
    answer: &DynBlock<Answer>,
) {
    let usual = || {
        answer.call((
            NSURLSessionAuthChallengeDisposition::PerformDefaultHandling,
            ptr::null_mut(),
        ));
    };
    let Some(shared) = shared_of(view) else {
        return usual();
    };
    let space = challenge.protectionSpace();
    let method = space.authenticationMethod();
    let host = space.host().to_string();
    // SAFETY: constants of Foundation.
    let (trust, passwords) = unsafe {
        (
            NSURLAuthenticationMethodServerTrust,
            [
                NSURLAuthenticationMethodHTTPBasic,
                NSURLAuthenticationMethodHTTPDigest,
                NSURLAuthenticationMethodNTLM,
            ],
        )
    };
    if *method == *trust {
        // SAFETY: the method has this signature in the headers of Foundation.
        let trust: *mut Trust = unsafe { msg_send![&*space, serverTrust] };
        let trusted = certificate_of(trust.cast()).is_some_and(|certificate| {
            shared.rules.borrow().trusts(
                &address_of(&host, space.port()),
                &mobarust_tls::fingerprint(&certificate),
            )
        });
        if !trusted {
            // The system decides. When it refuses, `failed` shows the certificate.
            return usual();
        }
        // SAFETY: as above; the credential keeps the trust.
        let credential: Option<Retained<NSURLCredential>> =
            unsafe { msg_send![objc2::class!(NSURLCredential), credentialForTrust: trust] };
        let credential = credential
            .as_ref()
            .map_or(ptr::null_mut(), |found| Retained::as_ptr(found).cast_mut());
        answer.call((
            NSURLSessionAuthChallengeDisposition::UseCredential,
            credential,
        ));
    } else if passwords.iter().any(|password| *method == **password) {
        let question = NEXT.replace(NEXT.get().wrapping_add(1));
        QUESTIONS.with_borrow_mut(|questions| {
            questions.insert(
                question,
                Question {
                    page: view,
                    answer: answer.copy(),
                },
            )
        });
        shared.tell(PageEvent::SignIn {
            question,
            host,
            realm: space
                .realm()
                .map(|realm| realm.to_string())
                .unwrap_or_default(),
            again: challenge.previousFailureCount() > 0,
        });
    } else {
        usual();
    }
}

unsafe extern "C-unwind" fn failed(
    _: &AnyObject,
    _: Sel,
    view: &WKWebView,
    _: Option<&WKNavigation>,
    error: &NSError,
) {
    const CANCELLED: isize = -999;
    /// WebKit's own: a download took the place of the page, or a rule stopped it.
    const INTERRUPTED: isize = 102;
    if matches!(error.code(), CANCELLED | INTERRUPTED) {
        return;
    }
    let Some(shared) = shared_of(view) else {
        return;
    };
    let details = error.userInfo();
    let detail = |name: &str| details.objectForKey(&*NSString::from_str(name));
    let address = detail("NSErrorFailingURLStringKey")
        .and_then(|value| value.downcast::<NSString>().ok())
        .map(|address| address.to_string())
        .unwrap_or_default();
    let message = error.localizedDescription().to_string();
    let certificate = detail("NSURLErrorFailingURLPeerTrustErrorKey")
        .and_then(|trust| certificate_of(Retained::as_ptr(&trust).cast_mut().cast()));
    match certificate {
        Some(certificate) => {
            shared.accepts(&address, &certificate, || {
                "nobody this computer trusts has signed it, or it belongs to another server name"
                    .into()
            });
        }
        None => shared.tell(PageEvent::Failed { address, message }),
    }
}

/// Adds the methods to the class of the delegate, once. A view asks its delegate what it
/// can do when it gets it, so the views of the interface keep the old answer.
fn teach(class: &AnyClass) {
    static ONCE: Once = Once::new();
    ONCE.call_once(|| {
        type Challenged = unsafe extern "C-unwind" fn(
            &AnyObject,
            Sel,
            &WKWebView,
            &NSURLAuthenticationChallenge,
            &DynBlock<Answer>,
        );
        type Failed = unsafe extern "C-unwind" fn(
            &AnyObject,
            Sel,
            &WKWebView,
            Option<&WKNavigation>,
            &NSError,
        );
        let methods: [(Sel, Imp, &CStr); 3] = unsafe {
            // SAFETY: the functions have the parameters that the type strings name.
            [
                (
                    sel!(webView:didReceiveAuthenticationChallenge:completionHandler:),
                    std::mem::transmute::<Challenged, Imp>(challenged),
                    c"v@:@@@?",
                ),
                (
                    sel!(webView:didFailProvisionalNavigation:withError:),
                    std::mem::transmute::<Failed, Imp>(failed),
                    c"v@:@@@",
                ),
                (
                    sel!(webView:didFailNavigation:withError:),
                    std::mem::transmute::<Failed, Imp>(failed),
                    c"v@:@@@",
                ),
            ]
        };
        for (name, function, types) in methods {
            // SAFETY: the class is alive, and the runtime copies the type string.
            unsafe {
                ffi::class_addMethod(
                    ptr::from_ref(class).cast_mut(),
                    name,
                    function,
                    types.as_ptr(),
                )
            };
        }
    });
}

pub fn watch(view: &WebView, shared: &Rc<Shared>) -> Result<(), String> {
    let view = view.webview();
    KNOWN.with_borrow_mut(|known| {
        known.retain(|(_, shared)| shared.strong_count() > 0);
        known.push((ptr::from_ref::<WKWebView>(&view), Rc::downgrade(shared)));
    });
    // SAFETY: on the main thread. The view holds its delegate weakly and wry keeps it.
    unsafe {
        let delegate = view
            .navigationDelegate()
            .ok_or("The page has no delegate.")?;
        let object: &AnyObject = (*delegate).as_ref();
        teach(object.class());
        view.setNavigationDelegate(None);
        view.setNavigationDelegate(Some(&delegate));
    }
    Ok(())
}

pub fn put(view: &WebView, place: Place) -> Result<(), String> {
    view.set_bounds(rect(place)).map_err(text)
}

fn answer(question: &Question, login: Option<Login>) {
    let Some(login) = login else {
        return question.answer.call((
            NSURLSessionAuthChallengeDisposition::CancelAuthenticationChallenge,
            ptr::null_mut(),
        ));
    };
    let credential = NSURLCredential::credentialWithUser_password_persistence(
        &NSString::from_str(&login.user),
        &NSString::from_str(&login.password),
        NSURLCredentialPersistence::ForSession,
    );
    question.answer.call((
        NSURLSessionAuthChallengeDisposition::UseCredential,
        Retained::as_ptr(&credential).cast_mut(),
    ));
}

pub fn sign_in(question: u32, login: Option<Login>) {
    if let Some(question) = QUESTIONS.with_borrow_mut(|questions| questions.remove(&question)) {
        answer(&question, login);
    }
}

/// WebKit ends the program when a question gets no answer at all.
pub fn close(view: &WebView) {
    let view = view.webview();
    let page: *const WKWebView = ptr::from_ref::<WKWebView>(&view);
    let open: Vec<u32> = QUESTIONS.with_borrow(|questions| {
        questions
            .iter()
            .filter(|(_, question)| question.page == page)
            .map(|(number, _)| *number)
            .collect()
    });
    for question in open {
        sign_in(question, None);
    }
    KNOWN.with_borrow_mut(|known| known.retain(|(known, _)| *known != page));
}
