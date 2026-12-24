//! WebKitGTK: a layer over the interface holds the pages.

use std::{cell::RefCell, rc::Rc};

use gtk::{gio::TlsCertificateFlags, prelude::*};
use tauri::WebviewWindow;
use webkit2gtk::{LoadEvent, NetworkError, PolicyError, WebContextExt, WebViewExt};
use wry::{
    ProxyConfig, ProxyEndpoint, WebContext, WebView, WebViewBuilder, WebViewBuilderExtUnix,
    WebViewExtUnix,
};

use super::{Login, PageEvent, Place, Shared, host_of, text};

thread_local! {
    static LAYER: RefCell<Option<gtk::Fixed>> = const { RefCell::new(None) };
}

/// A private view brings its own context here.
pub struct Context(WebContext);

impl Context {
    pub fn new(_id: &str) -> Result<Self, String> {
        Ok(Self(WebContext::new(None)))
    }

    pub fn web(&mut self) -> &mut WebContext {
        &mut self.0
    }
}

/// Puts a layer over the interface the first time a page opens. Clicks beside a page
/// go through it.
fn layer(window: &WebviewWindow) -> Result<gtk::Fixed, String> {
    if let Some(layer) = LAYER.with_borrow(Clone::clone) {
        return Ok(layer);
    }
    let column = window.default_vbox().map_err(|error| error.to_string())?;
    let interface = column
        .children()
        .into_iter()
        .find(|child| child.is::<webkit2gtk::WebView>())
        .ok_or("The window has no place for a page.")?;
    let position = column.child_position(&interface);
    let overlay = gtk::Overlay::new();
    let layer = gtk::Fixed::new();
    column.remove(&interface);
    overlay.add(&interface);
    overlay.add_overlay(&layer);
    overlay.set_overlay_pass_through(&layer, true);
    column.pack_start(&overlay, true, true, 0);
    column.reorder_child(&overlay, position);
    overlay.show_all();
    interface.grab_focus();
    LAYER.set(Some(layer.clone()));
    Ok(layer)
}

pub fn build(
    window: &WebviewWindow,
    builder: WebViewBuilder<'_>,
    proxy_port: Option<u16>,
) -> Result<WebView, String> {
    let layer = layer(window)?;
    let builder = match proxy_port {
        Some(port) => builder.with_proxy_config(ProxyConfig::Socks5(ProxyEndpoint {
            host: "127.0.0.1".into(),
            port: port.to_string(),
        })),
        None => builder,
    };
    builder.build_gtk(&layer).map_err(text)
}

fn problem(flags: TlsCertificateFlags) -> String {
    let reasons = [
        (
            TlsCertificateFlags::UNKNOWN_CA,
            "nobody this computer trusts has signed it",
        ),
        (
            TlsCertificateFlags::BAD_IDENTITY,
            "it belongs to another server name",
        ),
        (TlsCertificateFlags::EXPIRED, "it has expired"),
        (TlsCertificateFlags::NOT_ACTIVATED, "it is not valid yet"),
        (TlsCertificateFlags::REVOKED, "it was withdrawn"),
        (TlsCertificateFlags::INSECURE, "its encryption is too weak"),
    ];
    let found: Vec<_> = reasons
        .iter()
        .filter(|(flag, _)| flags.contains(*flag))
        .map(|(_, reason)| *reason)
        .collect();
    if found.is_empty() {
        "it could not be checked".into()
    } else {
        found.join(", and ")
    }
}

pub fn watch(view: &WebView, shared: &Rc<Shared>) -> Result<(), String> {
    let page = view.webview();
    let known = Rc::clone(shared);
    page.connect_load_failed_with_tls_errors(move |page, address, certificate, flags| {
        let Some(der) = certificate.certificate() else {
            return false;
        };
        if known.accepts(address, &der, || problem(flags))
            && let (Some(context), Ok(address)) = (page.context(), tauri::Url::parse(address))
        {
            let host = host_of(&address);
            let host = host.trim_start_matches('[').trim_end_matches(']');
            context.allow_tls_certificate_for_host(certificate, host);
            page.load_uri(address.as_str());
        }
        true
    });
    // WebKit keeps an agreed certificate for all pages of this run. Each page has its own rule.
    let known = Rc::clone(shared);
    page.connect_load_changed(move |page, event| {
        if event == LoadEvent::Committed
            && let (Some((certificate, flags)), Some(address)) = (page.tls_info(), page.uri())
            && !flags.is_empty()
            && let Some(der) = certificate.certificate()
            && !known.accepts(&address, &der, || problem(flags))
        {
            page.stop_loading();
        }
    });
    let known = Rc::clone(shared);
    page.connect_load_failed(move |_, _, address, error| {
        if !error.matches(NetworkError::Cancelled)
            && !error.matches(gtk::gio::IOErrorEnum::Cancelled)
            && !error.matches(PolicyError::FrameLoadInterruptedByPolicyChange)
        {
            known.tell(PageEvent::Failed {
                address: address.to_owned(),
                message: error.message().to_owned(),
            });
        }
        true
    });
    Ok(())
}

/// `gtk::Fixed` keeps the place, where an allocation would last until the next layout.
pub fn put(view: &WebView, place: Place) -> Result<(), String> {
    let page = view.webview();
    let whole = |length: f64| length.round() as i32;
    page.set_size_request(whole(place.width).max(1), whole(place.height).max(1));
    LAYER.with_borrow(|layer| {
        if let Some(layer) = layer {
            layer.move_(&page, whole(place.x), whole(place.y));
        }
    });
    Ok(())
}

/// WebKitGTK asks in the page itself.
pub fn sign_in(_question: u32, _login: Option<Login>) {}

pub fn close(_view: &WebView) {}
