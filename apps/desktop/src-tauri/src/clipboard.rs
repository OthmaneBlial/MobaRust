//! The system clipboard, for what a web view may not do on its own.

/// More than a full scrollback of long lines.
const MAX_COPY_BYTES: usize = 64 * 1024 * 1024;

/// Reads the clipboard after the user asked to paste. Web views ask again
/// before they allow it, or never do. On Linux, `selection` reads the text
/// selected last in any window, which the middle mouse button pastes there.
#[tauri::command]
pub async fn clipboard_read_text(app: tauri::AppHandle, selection: bool) -> Result<String, String> {
    let (sender, receiver) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || read(selection, sender))
        .map_err(|error| error.to_string())?;
    // The application that owns the clipboard may never answer.
    tokio::time::timeout(std::time::Duration::from_secs(5), receiver)
        .await
        .ok()
        .and_then(Result::ok)
        .unwrap_or_else(|| Err("The clipboard did not respond.".into()))
}

type Reply = tokio::sync::oneshot::Sender<Result<String, String>>;

#[cfg(target_os = "linux")]
fn read(selection: bool, reply: Reply) {
    let source = if selection {
        &gtk::gdk::SELECTION_PRIMARY
    } else {
        &gtk::gdk::SELECTION_CLIPBOARD
    };
    gtk::Clipboard::get(source).request_text(move |_, text| {
        let _ = reply.send(Ok(text.unwrap_or_default().to_owned()));
    });
}

#[cfg(not(target_os = "linux"))]
fn read(_selection: bool, reply: Reply) {
    let text = match arboard::Clipboard::new().and_then(|mut clipboard| clipboard.get_text()) {
        // Nothing there, or a picture.
        Err(arboard::Error::ContentNotAvailable) => Ok(String::new()),
        other => other.map_err(|error| format!("The clipboard is not available: {error}")),
    };
    let _ = reply.send(text);
}

/// Puts text on the clipboard: what the user copies in a terminal, and what a
/// program in it asks for (OSC 52), if the interface lets it. Web views only do
/// this right after a click.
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
