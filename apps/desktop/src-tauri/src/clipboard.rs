//! The system clipboard, for what a web view may not do on its own.

const MAX_COPY_BYTES: usize = 4 * 1024 * 1024;

/// Reads the clipboard for an explicit paste. WebKitGTK denies the web
/// clipboard API, so Linux asks GTK; other systems keep using the webview.
#[cfg(target_os = "linux")]
#[tauri::command]
pub async fn clipboard_read_text(app: tauri::AppHandle) -> Result<String, String> {
    let (sender, receiver) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || {
        gtk::Clipboard::get(&gtk::gdk::SELECTION_CLIPBOARD).request_text(move |_, text| {
            let _ = sender.send(text.unwrap_or_default().to_owned());
        });
    })
    .map_err(|error| error.to_string())?;
    // The application that owns the clipboard may never answer.
    tokio::time::timeout(std::time::Duration::from_secs(5), receiver)
        .await
        .ok()
        .and_then(Result::ok)
        .ok_or_else(|| "The clipboard did not respond.".to_owned())
}

/// Puts text on the clipboard. Web views refuse this unless the user just
/// clicked, but a program in a terminal may ask for it (OSC 52). The interface
/// decides whether it may.
#[tauri::command]
pub async fn clipboard_write_text(app: tauri::AppHandle, text: String) -> Result<(), String> {
    if text.len() > MAX_COPY_BYTES {
        return Err("The text is too long for the clipboard.".into());
    }
    let (sender, receiver) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || {
        let _ = sender.send(write(text));
    })
    .map_err(|error| error.to_string())?;
    receiver.await.map_err(|error| error.to_string())?
}

#[cfg(target_os = "linux")]
fn write(text: String) -> Result<(), String> {
    gtk::Clipboard::get(&gtk::gdk::SELECTION_CLIPBOARD).set_text(&text);
    Ok(())
}

#[cfg(not(target_os = "linux"))]
fn write(text: String) -> Result<(), String> {
    arboard::Clipboard::new()
        .and_then(|mut clipboard| clipboard.set_text(text))
        .map_err(|error| format!("The clipboard is not available: {error}"))
}
