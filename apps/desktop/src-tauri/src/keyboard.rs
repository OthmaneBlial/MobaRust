//! The name of the keyboard layout, where the system tells it and there is more
//! than one to mix up.

#[cfg(target_os = "macos")]
pub fn layout() -> Option<String> {
    use objc2::MainThreadMarker;
    use objc2_app_kit::NSTextInputContext;

    let main_thread = MainThreadMarker::new()?;
    let context = NSTextInputContext::currentInputContext(main_thread)?;
    if context.keyboardInputSources()?.len() < 2 {
        return None;
    }
    let source = context.selectedKeyboardInputSource()?;
    NSTextInputContext::localizedNameForInputSource(&source, main_thread)
        .map(|name| name.to_string())
}

#[cfg(windows)]
#[allow(unsafe_code)]
pub fn layout() -> Option<String> {
    use windows_sys::Win32::Globalization::{
        GetLocaleInfoEx, LCIDToLocaleName, LOCALE_SLOCALIZEDDISPLAYNAME,
    };
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        GetKeyboardLayout, GetKeyboardLayoutList,
    };

    let mut locale = [0_u16; 85];
    let mut name = [0_u16; 256];
    // SAFETY: both buffers are passed with their own length, and a null list
    // with length 0 only asks for the number of layouts.
    let length = unsafe {
        if GetKeyboardLayoutList(0, std::ptr::null_mut()) < 2 {
            return None;
        }
        // The low half of the handle is the language.
        let language = GetKeyboardLayout(0) as usize as u32 & 0xffff;
        if LCIDToLocaleName(language, locale.as_mut_ptr(), locale.len() as i32, 0) == 0 {
            return None;
        }
        GetLocaleInfoEx(
            locale.as_ptr(),
            LOCALE_SLOCALIZEDDISPLAYNAME,
            name.as_mut_ptr(),
            name.len() as i32,
        )
    };
    let end = usize::try_from(length).ok()?.checked_sub(1)?;
    String::from_utf16(name.get(..end)?).ok()
}

/// GTK does not name the layout.
#[cfg(not(any(target_os = "macos", windows)))]
pub fn layout() -> Option<String> {
    None
}
