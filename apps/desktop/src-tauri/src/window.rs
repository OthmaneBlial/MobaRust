//! The main window: where it was, full screen, the size of the interface, and
//! the question before it closes.

use std::path::PathBuf;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, AtomicU16, Ordering};

use serde::{Deserialize, Serialize};
use tauri::{
    AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, PhysicalSize, State, Webview,
    WebviewWindow,
};

/// A rectangle in the pixels of the screen.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
struct Area {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
struct Place {
    /// Where the window is while it is neither maximized nor full screen.
    area: Option<Area>,
    #[serde(default)]
    maximized: bool,
}

/// The size a window keeps at least, and how much of its top edge has to be on
/// a screen so that it can be moved.
const SMALLEST: (u32, u32) = (480, 320);
const GRIP: i32 = 80;

impl Area {
    /// This area on one of the screens: as it was when it can be reached there,
    /// otherwise in the middle of the first screen.
    fn on_screens(self, screens: &[Area]) -> Option<Self> {
        let reachable = |screen: &&Area| {
            let right = screen.x + screen.width.cast_signed();
            let bottom = screen.y + screen.height.cast_signed();
            self.x < right - GRIP
                && self.x + self.width.cast_signed() > screen.x + GRIP
                && self.y >= screen.y - 10
                && self.y < bottom - GRIP
        };
        let found = screens.iter().find(reachable);
        let screen = found.or(screens.first())?;
        let width = self.width.clamp(SMALLEST.0, screen.width.max(SMALLEST.0));
        let height = self.height.clamp(SMALLEST.1, screen.height.max(SMALLEST.1));
        Some(if found.is_some() {
            Self {
                width,
                height,
                ..self
            }
        } else {
            Self {
                x: screen.x + (screen.width - width.min(screen.width)).cast_signed() / 2,
                y: screen.y + (screen.height - height.min(screen.height)).cast_signed() / 2,
                width,
                height,
            }
        })
    }
}

pub struct WindowPlace {
    path: PathBuf,
    place: Mutex<Place>,
}

impl WindowPlace {
    pub fn new(path: PathBuf) -> Self {
        let place = std::fs::read(&path)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default();
        Self {
            path,
            place: Mutex::new(place),
        }
    }

    /// Puts the window where it was and shows it.
    pub fn restore(&self, window: &WebviewWindow) {
        let place = *self.place.lock().unwrap_or_else(|error| error.into_inner());
        let screens: Vec<_> = window
            .available_monitors()
            .unwrap_or_default()
            .iter()
            .map(|monitor| Area {
                x: monitor.position().x,
                y: monitor.position().y,
                width: monitor.size().width,
                height: monitor.size().height,
            })
            .collect();
        if let Some(area) = place.area.and_then(|area| area.on_screens(&screens)) {
            let _ = window.set_position(PhysicalPosition::new(area.x, area.y));
            let _ = window.set_size(PhysicalSize::new(area.width, area.height));
        }
        if place.maximized {
            let _ = window.maximize();
        }
        let _ = window.set_min_size(Some(LogicalSize::new(
            f64::from(SMALLEST.0),
            f64::from(SMALLEST.1),
        )));
        let _ = window.show();
    }

    /// Remembers the place after the window moved or changed its size.
    pub fn note(&self, window: &WebviewWindow) {
        let maximized = window.is_maximized().unwrap_or_default();
        if window.is_minimized().unwrap_or_default() || window.is_fullscreen().unwrap_or_default() {
            return;
        }
        let mut place = self.place.lock().unwrap_or_else(|error| error.into_inner());
        place.maximized = maximized;
        if maximized {
            return;
        }
        if let (Ok(position), Ok(size)) = (window.outer_position(), window.inner_size()) {
            place.area = Some(Area {
                x: position.x,
                y: position.y,
                width: size.width,
                height: size.height,
            });
        }
    }

    pub fn save(&self) {
        let place = *self.place.lock().unwrap_or_else(|error| error.into_inner());
        if place == Place::default() {
            return;
        }
        let saved = serde_json::to_vec(&place)
            .map_err(std::io::Error::other)
            .and_then(|bytes| std::fs::write(&self.path, bytes));
        if saved.is_err() {
            tracing::warn!(event = "window_place_not_saved");
        }
    }
}

/// Set while closing the window would end something the user wants to be asked
/// about.
#[derive(Default)]
pub struct AskBeforeQuit(AtomicBool);

impl AskBeforeQuit {
    /// Asks the user when that is needed; true when it did.
    pub fn ask(&self, app: &AppHandle) -> bool {
        if !self.0.load(Ordering::Acquire) {
            return false;
        }
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.show();
            let _ = window.set_focus();
        }
        app.emit("app://shutdown", "ask").is_ok()
    }
}

#[tauri::command]
pub fn app_ask_before_quit(state: State<'_, AskBeforeQuit>, ask: bool) {
    state.0.store(ask, Ordering::Release);
}

/// The user agreed to close everything.
#[tauri::command]
pub fn app_quit(app: AppHandle, state: State<'_, AskBeforeQuit>) {
    state.0.store(false, Ordering::Release);
    app.exit(0);
}

#[tauri::command]
pub fn window_toggle_full_screen(window: WebviewWindow) -> Result<(), String> {
    window
        .is_fullscreen()
        .and_then(|full| window.set_fullscreen(!full))
        .map_err(|error| error.to_string())
}

/// The size of the interface in percent, also for windows that open later.
pub struct InterfaceSize(AtomicU16);

impl Default for InterfaceSize {
    fn default() -> Self {
        Self(AtomicU16::new(100))
    }
}

impl InterfaceSize {
    fn scale(&self) -> f64 {
        f64::from(self.0.load(Ordering::Relaxed)) / 100.0
    }
}

/// Makes everything in all windows larger.
#[tauri::command]
pub fn window_set_size_of_interface(app: AppHandle, state: State<'_, InterfaceSize>, percent: u16) {
    state.0.store(percent.clamp(100, 200), Ordering::Relaxed);
    for window in app.webview_windows().values() {
        let _ = window.set_zoom(state.scale());
    }
}

/// A new window starts at the size of the others.
pub fn size_new_window(webview: &Webview) {
    let scale = webview.state::<InterfaceSize>().scale();
    if (scale - 1.0).abs() > f64::EPSILON {
        let _ = webview.set_zoom(scale);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const fn area(x: i32, y: i32, width: u32, height: u32) -> Area {
        Area {
            x,
            y,
            width,
            height,
        }
    }

    #[test]
    fn a_window_comes_back_on_a_visible_screen() {
        let laptop = area(0, 0, 1440, 900);
        let beside = area(1440, -200, 2560, 1440);
        let there = area(1600, -100, 1200, 800);
        assert_eq!(there.on_screens(&[laptop, beside]), Some(there));
        // Its screen is gone.
        assert_eq!(there.on_screens(&[laptop]), Some(area(120, 50, 1200, 800)));
        // Larger than the only screen left.
        assert_eq!(
            area(5000, 0, 2560, 1400).on_screens(&[laptop]),
            Some(area(0, 0, 1440, 900))
        );
        // Above the screen, where nobody can take hold of it.
        assert_eq!(
            area(100, -400, 800, 600).on_screens(&[laptop]),
            Some(area(320, 150, 800, 600))
        );
        assert_eq!(there.on_screens(&[]), None);
    }
}
