//! A PowerShell with administrator rights on Windows.
//!
//! It opens in a window of its own after the question of the system. MobaRust
//! itself never gets those rights, and nothing starts it without a click.

#[tauri::command]
pub async fn terminal_open_administrator() -> Result<(), String> {
    #[cfg(windows)]
    return tauri::async_runtime::spawn_blocking(open)
        .await
        .map_err(|_| "The administrator window could not be opened.".to_owned())?;
    #[cfg(not(windows))]
    Err("Administrator windows are a feature of Windows.".into())
}

#[cfg(windows)]
fn open() -> Result<(), String> {
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::Foundation::{ERROR_CANCELLED, GetLastError};
    use windows_sys::Win32::System::SystemInformation::GetSystemDirectoryW;
    use windows_sys::Win32::UI::Shell::ShellExecuteW;
    use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

    // The full path, so that no other program of this name can be started.
    let mut folder = [0_u16; 260];
    // SAFETY: the buffer is valid for writes of the length that is passed.
    let length = unsafe { GetSystemDirectoryW(folder.as_mut_ptr(), folder.len() as u32) };
    let folder = folder
        .get(..length as usize)
        .filter(|folder| !folder.is_empty())
        .ok_or("The Windows folder was not found.")?;
    let wide = |text: &str| text.encode_utf16().chain([0]).collect::<Vec<u16>>();
    let program: Vec<u16> = folder
        .iter()
        .copied()
        .chain(wide("\\WindowsPowerShell\\v1.0\\powershell.exe"))
        .collect();
    let arguments = wide(
        "-NoExit -Command \"$Host.UI.RawUI.WindowTitle = 'Administrator - opened by MobaRust'; \
         $Host.UI.RawUI.BackgroundColor = 'DarkRed'; Clear-Host\"",
    );
    let verb = wide("runas");
    // SAFETY: every string ends with a null and lives until the call returns.
    let result = unsafe {
        ShellExecuteW(
            null_mut(),
            verb.as_ptr(),
            program.as_ptr(),
            arguments.as_ptr(),
            null(),
            SW_SHOWNORMAL,
        )
    };
    // Values up to 32 are errors.
    if result as usize > 32 {
        return Ok(());
    }
    // SAFETY: it only reads the error of this thread.
    match unsafe { GetLastError() } {
        // The user answered no.
        ERROR_CANCELLED => Ok(()),
        error => Err(format!(
            "Windows could not open the administrator window (error {error})."
        )),
    }
}
