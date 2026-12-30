//! The web page of a device, in a view of its own.
//!
//! The view is made without Tauri. A page in it has no bridge to MobaRust's commands,
//! and no cookie, certificate or file of another page. See ADR 0061.

use std::{
    cell::RefCell,
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    rc::Rc,
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Url, WebviewWindow, ipc::Channel};
use tokio::sync::oneshot;
use wry::{
    NewWindowResponse, PageLoadEvent, PermissionResponse, Rect, WebViewBuilder,
    dpi::{LogicalPosition, LogicalSize},
};

#[cfg_attr(target_os = "linux", path = "linux.rs")]
#[cfg_attr(target_os = "macos", path = "macos.rs")]
#[cfg_attr(windows, path = "windows.rs")]
mod system;

const MAX_ADDRESS: usize = 8 * 1024;
/// The one word a page can say to MobaRust: F6 leaves the page.
const LEAVE: &str = "leave";
const LEAVE_ON_F6: &str = r#"addEventListener("keydown", (event) => {
  if (event.key !== "F6" || event.ctrlKey || event.altKey || event.metaKey) return;
  event.preventDefault();
  window.ipc.postMessage("leave");
}, true);"#;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OpenPage {
    id: String,
    address: String,
    /// SHA-256 of a certificate the user trusts although this computer does not.
    trusted_certificate: Option<String>,
    /// The local port of a SOCKS5 tunnel that all requests of the page take.
    proxy_port: Option<u16>,
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Place {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Step {
    Back,
    Forward,
    Reload,
    Focus,
    Leave,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(
    tag = "event",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum PageEvent {
    Loading {
        address: String,
    },
    Loaded {
        address: String,
    },
    Title {
        title: String,
    },
    /// The page wants to go somewhere the user has not agreed to.
    Blocked {
        address: String,
    },
    /// A link for a new window that stays with the same server.
    Popup {
        address: String,
    },
    Certificate {
        address: String,
        fingerprint: String,
        reason: String,
        changed: bool,
    },
    Failed {
        address: String,
        message: String,
    },
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    SignIn {
        question: u32,
        host: String,
        realm: String,
        again: bool,
    },
    Saved {
        name: String,
        ok: bool,
    },
    Left,
}

/// What the callbacks of one page share.
struct Shared {
    events: Channel<PageEvent>,
    rules: RefCell<Rules>,
}

impl Shared {
    fn tell(&self, event: PageEvent) {
        let _ = self.events.send(event);
    }

    /// Whether the user trusts this certificate. Otherwise the interface shows it.
    fn accepts(&self, address: &str, certificate: &[u8], reason: impl FnOnce() -> String) -> bool {
        let fingerprint = mobarust_tls::fingerprint(certificate);
        let rules = self.rules.borrow();
        if rules.trusts(address, &fingerprint) {
            return true;
        }
        self.tell(PageEvent::Certificate {
            address: address.to_owned(),
            fingerprint,
            reason: reason(),
            changed: rules.is_home(address) && rules.trusted_certificate.is_some(),
        });
        false
    }
}

/// Where a page may go, and whom it may trust.
#[derive(Debug)]
struct Rules {
    home: String,
    trusted_certificate: Option<String>,
    /// Servers the user agreed to, and whether without encryption too.
    servers: HashMap<String, bool>,
}

impl Rules {
    fn new(home: &Url, trusted_certificate: Option<String>) -> Self {
        let mut rules = Self {
            home: host_of(home),
            trusted_certificate,
            servers: HashMap::new(),
        };
        rules.allow(home);
        rules
    }

    fn allow(&mut self, address: &Url) {
        *self.servers.entry(host_of(address)).or_default() |= address.scheme() == "http";
    }

    /// Other hosts wait for the user, and so does the way back to a page without
    /// encryption on the same host.
    fn may_open(&self, address: &str) -> bool {
        if matches!(address, "about:blank" | "about:srcdoc") || address.starts_with("blob:") {
            return true;
        }
        let Ok(address) = page_address(address) else {
            return false;
        };
        self.servers
            .get(&host_of(&address))
            .is_some_and(|plain| *plain || address.scheme() == "https")
    }

    fn is_home(&self, address: &str) -> bool {
        Url::parse(address).is_ok_and(|address| host_of(&address) == self.home)
    }

    fn trusts(&self, address: &str, fingerprint: &str) -> bool {
        self.is_home(address)
            && self
                .trusted_certificate
                .as_deref()
                .is_some_and(|trusted| trusted.eq_ignore_ascii_case(fingerprint))
    }
}

fn host_of(address: &Url) -> String {
    address
        .host_str()
        .unwrap_or_default()
        .trim_end_matches('.')
        .to_ascii_lowercase()
}

/// An address that a page view may load.
fn page_address(text: &str) -> Result<Url, String> {
    let address = Url::parse(text).map_err(|_| "This is not a web address.".to_owned())?;
    if text.len() > MAX_ADDRESS || !matches!(address.scheme(), "http" | "https") {
        return Err("Only http:// and https:// addresses can be opened.".into());
    }
    if !address.username().is_empty() || address.password().is_some() {
        return Err("Leave the user name and password out of the address.".into());
    }
    Ok(address)
}

struct Page {
    view: wry::WebView,
    shared: Rc<Shared>,
    #[allow(dead_code, reason = "it must live as long as the view")]
    context: system::Context,
}

thread_local! {
    /// The views belong to the main thread.
    static PAGES: RefCell<HashMap<String, Page>> = RefCell::default();
}

/// Runs `work` on the main thread and waits for its answer.
async fn on_main<T: Send + 'static>(
    app: &AppHandle,
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let (answer, waiting) = oneshot::channel();
    app.run_on_main_thread(move || {
        let _ = answer.send(work());
    })
    .map_err(|error| error.to_string())?;
    waiting
        .await
        .map_err(|_| "MobaRust is closing.".to_owned())?
}

async fn with_page<T: Send + 'static>(
    app: &AppHandle,
    id: String,
    work: impl FnOnce(&Page) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    on_main(app, move || {
        PAGES.with_borrow(|pages| {
            work(
                pages
                    .get(&id)
                    .ok_or_else(|| "This page is closed.".to_owned())?,
            )
        })
    })
    .await
}

fn text(error: wry::Error) -> String {
    format!("The page could not be shown: {error}")
}

fn open(
    window: &WebviewWindow,
    request: OpenPage,
    events: Channel<PageEvent>,
    downloads: PathBuf,
) -> Result<(), String> {
    let address = page_address(&request.address)?;
    let shared = Rc::new(Shared {
        events,
        rules: RefCell::new(Rules::new(&address, request.trusted_certificate)),
    });
    let on = |shared: &Rc<Shared>| Rc::clone(shared);

    let mut context = system::Context::new(&request.id)?;
    let builder = WebViewBuilder::new_with_web_context(context.web())
        .with_incognito(true)
        .with_devtools(false)
        .with_clipboard(false)
        .with_focused(false)
        .with_visible(false)
        .with_bounds(rect(Place {
            x: 0.0,
            y: 0.0,
            width: 1.0,
            height: 1.0,
        }))
        .with_general_autofill_enabled(false)
        .with_permission_handler(|_| PermissionResponse::Deny)
        .with_initialization_script(LEAVE_ON_F6)
        .with_ipc_handler({
            let shared = on(&shared);
            move |message| {
                if message.body() == LEAVE {
                    shared.tell(PageEvent::Left);
                }
            }
        })
        .with_navigation_handler({
            let shared = on(&shared);
            move |address| {
                let allowed = shared.rules.borrow().may_open(&address);
                if !allowed {
                    shared.tell(PageEvent::Blocked { address });
                }
                allowed
            }
        })
        .with_new_window_req_handler({
            let shared = on(&shared);
            move |address, _| {
                let allowed = shared.rules.borrow().may_open(&address);
                shared.tell(if allowed {
                    PageEvent::Popup { address }
                } else {
                    PageEvent::Blocked { address }
                });
                NewWindowResponse::Deny
            }
        })
        .with_document_title_changed_handler({
            let shared = on(&shared);
            move |title| shared.tell(PageEvent::Title { title })
        })
        .with_on_page_load_handler({
            let shared = on(&shared);
            move |event, address| {
                shared.tell(match event {
                    PageLoadEvent::Started => PageEvent::Loading { address },
                    PageLoadEvent::Finished => PageEvent::Loaded { address },
                });
            }
        });
    let saving: Rc<RefCell<HashSet<PathBuf>>> = Rc::default();
    let builder = builder
        .with_download_started_handler({
            let saving = Rc::clone(&saving);
            move |_, path| {
                let free = free_path(&downloads, path, &saving.borrow());
                let Some(free) = free else { return false };
                saving.borrow_mut().insert(free.clone());
                *path = free;
                true
            }
        })
        .with_download_completed_handler({
            let shared = on(&shared);
            move |_, path, ok| {
                let name = path
                    .as_deref()
                    .and_then(Path::file_name)
                    .map(|name| name.to_string_lossy().into_owned());
                if let Some(path) = path {
                    saving.borrow_mut().remove(&path);
                }
                shared.tell(PageEvent::Saved {
                    name: name.unwrap_or_default(),
                    ok,
                });
            }
        });
    let view = system::build(window, builder, request.proxy_port)?;
    system::watch(&view, &shared)?;
    view.load_url(address.as_str()).map_err(text)?;
    PAGES.with_borrow_mut(|pages| {
        pages.insert(
            request.id,
            Page {
                view,
                shared,
                context,
            },
        );
    });
    Ok(())
}

/// A name in the download folder that nothing has yet, not even a running download.
fn free_path(folder: &Path, suggested: &Path, taken: &HashSet<PathBuf>) -> Option<PathBuf> {
    let suggested = suggested.file_name()?.to_string_lossy();
    let name = crate::zmodem::safe_name(suggested.as_bytes());
    let (stem, extension) = crate::zmodem::split_extension(&name);
    (0..10_000)
        .map(|number| match number {
            0 => folder.join(&name),
            _ => folder.join(format!("{stem} ({number}){extension}")),
        })
        .find(|path| !taken.contains(path) && std::fs::symlink_metadata(path).is_err())
}

fn rect(place: Place) -> Rect {
    Rect {
        position: LogicalPosition::new(place.x, place.y).into(),
        size: LogicalSize::new(place.width.max(1.0), place.height.max(1.0)).into(),
    }
}

#[tauri::command]
pub async fn web_open(
    app: AppHandle,
    request: OpenPage,
    events: Channel<PageEvent>,
) -> Result<(), String> {
    let window = app
        .get_webview_window("main")
        .ok_or("The main window is closed.")?;
    let downloads = app
        .path()
        .download_dir()
        // Small Linux systems name no folder for downloads.
        .or_else(|_| app.path().home_dir())
        .map_err(|error| error.to_string())?;
    on_main(&app, move || open(&window, request, events, downloads)).await
}

/// Puts the page over its place in the interface. Without a place it is hidden.
#[tauri::command]
pub async fn web_place(app: AppHandle, id: String, place: Option<Place>) -> Result<(), String> {
    if place.is_some_and(|place| {
        ![place.x, place.y, place.width, place.height]
            .iter()
            .all(|length| length.is_finite() && length.abs() < 100_000.0)
    }) {
        return Err("The place of the page is invalid.".into());
    }
    with_page(&app, id, move |page| {
        if let Some(place) = place {
            system::put(&page.view, place)?;
        }
        page.view.set_visible(place.is_some()).map_err(text)
    })
    .await
}

#[tauri::command]
pub async fn web_go(app: AppHandle, id: String, step: Step) -> Result<(), String> {
    let window = app.get_webview_window("main");
    with_page(&app, id, move |page| {
        match step {
            Step::Back => page.view.go_back(),
            Step::Forward => page.view.go_forward(),
            Step::Reload => page.view.reload(),
            Step::Focus => page.view.focus(),
            Step::Leave => {
                return window.map_or(Ok(()), |window| {
                    let main: &tauri::Webview = window.as_ref();
                    main.set_focus().map_err(|error| error.to_string())
                });
            }
        }
        .map_err(text)
    })
    .await
}

/// Opens an address the user typed or agreed to, and lets the page stay with its server.
#[tauri::command]
pub async fn web_load(app: AppHandle, id: String, address: String) -> Result<(), String> {
    let address = page_address(&address)?;
    with_page(&app, id, move |page| {
        page.shared.rules.borrow_mut().allow(&address);
        page.view.load_url(address.as_str()).map_err(text)
    })
    .await
}

/// Accepts one certificate of the server that the page belongs to.
#[tauri::command]
pub async fn web_trust(
    app: AppHandle,
    id: String,
    fingerprint: String,
    address: String,
) -> Result<(), String> {
    let address = page_address(&address)?;
    with_page(&app, id, move |page| {
        page.shared.rules.borrow_mut().trusted_certificate = Some(fingerprint);
        page.view.load_url(address.as_str()).map_err(text)
    })
    .await
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub struct Login {
    pub user: String,
    pub password: zeroize::Zeroizing<String>,
}

/// Answers a question of the server for a name and password.
#[tauri::command]
pub async fn web_sign_in(
    app: AppHandle,
    question: u32,
    login: Option<Login>,
) -> Result<(), String> {
    on_main(&app, move || {
        system::sign_in(question, login);
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn web_close(app: AppHandle, id: String) -> Result<(), String> {
    on_main(&app, move || {
        let page = PAGES.with_borrow_mut(|pages| pages.remove(&id));
        if let Some(page) = page {
            system::close(&page.view);
        }
        Ok(())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rules(home: &str) -> Rules {
        Rules::new(&Url::parse(home).unwrap(), Some("AA:BB".into()))
    }

    #[test]
    fn a_page_stays_with_its_server() {
        let mut rules = rules("https://Switch.example:8443/start");
        for allowed in [
            "https://switch.example/other",
            "https://switch.example.:9443/",
            "about:blank",
            "blob:https://switch.example/1",
        ] {
            assert!(rules.may_open(allowed), "{allowed}");
        }
        for refused in [
            "http://switch.example:8443/",
            "https://switch.example.evil.test/",
            "https://evil.test/#switch.example",
            "https://switch.example@evil.test/",
            "https://user:secret@switch.example/",
            "file:///etc/passwd",
            "tauri://localhost/",
            "javascript:alert(1)",
            "data:text/html,x",
            "ssh://switch.example",
            "nonsense",
        ] {
            assert!(!rules.may_open(refused), "{refused}");
        }
        rules.allow(&Url::parse("https://login.example/").unwrap());
        assert!(rules.may_open("https://login.example/form"));
        assert!(!rules.may_open("http://login.example/form"));
    }

    #[test]
    fn a_plain_page_may_turn_to_encryption() {
        let rules = rules("http://10.0.0.1/");
        assert!(rules.may_open("https://10.0.0.1/"));
        assert!(rules.may_open("http://10.0.0.1:8080/"));
    }

    #[test]
    fn a_trusted_certificate_counts_for_its_own_server_only() {
        let mut rules = rules("https://switch.example/");
        rules.allow(&Url::parse("https://other.example/").unwrap());
        assert!(rules.trusts("https://switch.example/a", "aa:bb"));
        assert!(!rules.trusts("https://switch.example/a", "AA:BC"));
        assert!(!rules.trusts("https://other.example/", "AA:BB"));
        rules.trusted_certificate = None;
        assert!(!rules.trusts("https://switch.example/", "AA:BB"));
    }

    #[test]
    fn a_download_never_replaces_a_file_or_leaves_the_folder() {
        let folder = tempfile::tempdir().unwrap();
        let at = |name: &str| folder.path().join(name);
        std::fs::write(at("backup.cfg"), "old").unwrap();
        let mut taken = HashSet::new();
        let first = free_path(folder.path(), Path::new("/x/backup.cfg"), &taken).unwrap();
        assert_eq!(first, at("backup (1).cfg"));
        taken.insert(first);
        assert_eq!(
            free_path(folder.path(), Path::new("backup.cfg"), &taken).unwrap(),
            at("backup (2).cfg")
        );
        assert_eq!(
            free_path(folder.path(), Path::new("../../.profile"), &taken).unwrap(),
            at("_profile")
        );
        assert!(free_path(folder.path(), Path::new(".."), &taken).is_none());
    }
}
