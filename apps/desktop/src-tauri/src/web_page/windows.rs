//! WebView2.

use std::{path::PathBuf, rc::Rc, thread, time::Duration};

use base64::Engine;
use tauri::WebviewWindow;
use webview2_com::{
    Microsoft::Web::WebView2::Win32::{
        COREWEBVIEW2_SERVER_CERTIFICATE_ERROR_ACTION_ALWAYS_ALLOW,
        COREWEBVIEW2_SERVER_CERTIFICATE_ERROR_ACTION_CANCEL, COREWEBVIEW2_WEB_ERROR_STATUS,
        COREWEBVIEW2_WEB_ERROR_STATUS_CERTIFICATE_COMMON_NAME_IS_INCORRECT,
        COREWEBVIEW2_WEB_ERROR_STATUS_CERTIFICATE_EXPIRED,
        COREWEBVIEW2_WEB_ERROR_STATUS_CERTIFICATE_IS_INVALID,
        COREWEBVIEW2_WEB_ERROR_STATUS_CERTIFICATE_REVOKED,
        COREWEBVIEW2_WEB_ERROR_STATUS_CONNECTION_ABORTED,
        COREWEBVIEW2_WEB_ERROR_STATUS_OPERATION_CANCELED, ICoreWebView2_14,
    },
    NavigationCompletedEventHandler, ServerCertificateErrorDetectedEventHandler, take_pwstr,
};
use windows::core::{BOOL, Interface, PWSTR};
use wry::{ProxyConfig, ProxyEndpoint, WebContext, WebView, WebViewBuilder, WebViewExtWindows};

use super::{Login, PageEvent, Place, Shared, rect, text};

/// A folder for this page alone: pages with another proxy cannot share one.
pub struct Context {
    web: WebContext,
    folder: PathBuf,
}

impl Context {
    pub fn new(_id: &str) -> Result<Self, String> {
        let folder = tempfile::Builder::new()
            .prefix("mobarust-page-")
            .tempdir()
            .map_err(|error| error.to_string())?
            .keep();
        Ok(Self {
            web: WebContext::new(Some(folder.clone())),
            folder,
        })
    }

    pub fn web(&mut self) -> &mut WebContext {
        &mut self.web
    }
}

impl Drop for Context {
    fn drop(&mut self) {
        let folder = std::mem::take(&mut self.folder);
        // Its processes hold the folder for a moment after the page closed.
        thread::spawn(move || {
            for _ in 0..20 {
                thread::sleep(Duration::from_millis(500));
                if std::fs::remove_dir_all(&folder).is_ok() {
                    return;
                }
            }
        });
    }
}

pub fn build(
    window: &WebviewWindow,
    builder: WebViewBuilder<'_>,
    proxy_port: Option<u16>,
) -> Result<WebView, String> {
    let builder = match proxy_port {
        Some(port) => builder.with_proxy_config(ProxyConfig::Socks5(ProxyEndpoint {
            host: "127.0.0.1".into(),
            port: port.to_string(),
        })),
        None => builder,
    };
    builder.build_as_child(window).map_err(text)
}

fn problem(status: COREWEBVIEW2_WEB_ERROR_STATUS) -> String {
    match status {
        COREWEBVIEW2_WEB_ERROR_STATUS_CERTIFICATE_COMMON_NAME_IS_INCORRECT => {
            "it belongs to another server name"
        }
        COREWEBVIEW2_WEB_ERROR_STATUS_CERTIFICATE_EXPIRED => "it has expired",
        COREWEBVIEW2_WEB_ERROR_STATUS_CERTIFICATE_REVOKED => "it was withdrawn",
        COREWEBVIEW2_WEB_ERROR_STATUS_CERTIFICATE_IS_INVALID => {
            "nobody this computer trusts has signed it"
        }
        _ => "it could not be checked",
    }
    .into()
}

fn der_of(pem: &str) -> Option<Vec<u8>> {
    let body: String = pem
        .lines()
        .filter(|line| !line.starts_with("-----"))
        .flat_map(str::chars)
        .filter(|character| !character.is_whitespace())
        .collect();
    base64::engine::general_purpose::STANDARD.decode(body).ok()
}

pub fn watch(view: &WebView, shared: &Rc<Shared>) -> Result<(), String> {
    let page = view.webview();
    let known = Rc::clone(shared);
    let mut token = 0;
    // SAFETY: COM calls on the thread that made the view, with valid pointers.
    unsafe {
        let page14: ICoreWebView2_14 = page.cast().map_err(|_| {
            "Web pages need a newer Microsoft Edge WebView2. Update it, then try again.".to_owned()
        })?;
        page14
            .add_ServerCertificateErrorDetected(
                &ServerCertificateErrorDetectedEventHandler::create(Box::new(move |_, args| {
                    let Some(args) = args else { return Ok(()) };
                    let mut address = PWSTR::null();
                    args.RequestUri(&mut address)?;
                    let address = take_pwstr(address);
                    let mut status = COREWEBVIEW2_WEB_ERROR_STATUS::default();
                    args.ErrorStatus(&mut status)?;
                    let mut pem = PWSTR::null();
                    args.ServerCertificate()?.ToPemEncoding(&mut pem)?;
                    let accepted = der_of(&take_pwstr(pem)).is_some_and(|certificate| {
                        known.accepts(&address, &certificate, || problem(status))
                    });
                    args.SetAction(if accepted {
                        COREWEBVIEW2_SERVER_CERTIFICATE_ERROR_ACTION_ALWAYS_ALLOW
                    } else {
                        COREWEBVIEW2_SERVER_CERTIFICATE_ERROR_ACTION_CANCEL
                    })
                })),
                &mut token,
            )
            .map_err(|error| error.to_string())?;
        let known = Rc::clone(shared);
        page.add_NavigationCompleted(
            &NavigationCompletedEventHandler::create(Box::new(move |page, args| {
                let (Some(page), Some(args)) = (page, args) else {
                    return Ok(());
                };
                let mut done = BOOL::default();
                args.IsSuccess(&mut done)?;
                let mut status = COREWEBVIEW2_WEB_ERROR_STATUS::default();
                args.WebErrorStatus(&mut status)?;
                let quiet = [
                    COREWEBVIEW2_WEB_ERROR_STATUS_OPERATION_CANCELED,
                    COREWEBVIEW2_WEB_ERROR_STATUS_CONNECTION_ABORTED,
                    COREWEBVIEW2_WEB_ERROR_STATUS_CERTIFICATE_COMMON_NAME_IS_INCORRECT,
                    COREWEBVIEW2_WEB_ERROR_STATUS_CERTIFICATE_EXPIRED,
                    COREWEBVIEW2_WEB_ERROR_STATUS_CERTIFICATE_IS_INVALID,
                    COREWEBVIEW2_WEB_ERROR_STATUS_CERTIFICATE_REVOKED,
                ];
                if !done.as_bool() && !quiet.contains(&status) {
                    let mut address = PWSTR::null();
                    page.Source(&mut address)?;
                    known.tell(PageEvent::Failed {
                        address: take_pwstr(address),
                        message: format!(
                            "The server did not answer (WebView2 error {}).",
                            status.0
                        ),
                    });
                }
                Ok(())
            })),
            &mut token,
        )
        .map_err(|error| error.to_string())?;
    }
    Ok(())
}

pub fn put(view: &WebView, place: Place) -> Result<(), String> {
    view.set_bounds(rect(place)).map_err(text)
}

/// WebView2 asks in a window of its own.
pub fn sign_in(_question: u32, _login: Option<Login>) {}

pub fn close(_view: &WebView) {}
