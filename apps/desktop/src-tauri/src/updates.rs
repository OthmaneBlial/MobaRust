//! Looks for a new version, at most once a day, and installs it when the user
//! agreed and MobaRust has closed. What the server says counts only when it is
//! signed with the key of the project.

use std::{
    env, fs,
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard, PoisonError},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use base64::Engine;
use minisign_verify::{PublicKey, Signature};
use mobarust_store::SettingsStore;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{
    AppHandle, Manager,
    ipc::Channel,
    utils::{config::BundleType, platform::bundle_type},
};
use tauri_plugin_updater::{Error, Update, UpdaterExt};

const DAY: u64 = 24 * 60 * 60;
const TIMEOUT: Duration = Duration::from_secs(20);
const MAX_NOTES: usize = 20_000;

pub struct Updates {
    file: PathBuf,
    portable: bool,
    state: Mutex<State>,
}

#[derive(Default)]
struct State {
    found: Option<Update>,
    /// The checked package. It is installed when MobaRust closes.
    ready: Option<Vec<u8>>,
    busy: bool,
}

#[derive(Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Remembered {
    /// Seconds since 1970.
    looked_at: u64,
    /// Why the last installation did not work.
    failed: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct News {
    update: Option<Available>,
    failed: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Available {
    version: String,
    notes: String,
    way: Way,
    ready: bool,
}

/// How this copy of MobaRust gets a new version.
#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase", tag = "kind", content = "command")]
enum Way {
    Install,
    Command(String),
    Download,
}

impl Updates {
    pub fn new(data_dir: &Path, portable: bool) -> Self {
        Self {
            file: data_dir.join("update-check.json"),
            portable,
            state: Mutex::default(),
        }
    }

    fn state(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn remembered(&self) -> Remembered {
        fs::read(&self.file)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default()
    }

    /// Losing this only means one more look.
    fn remember(&self, remembered: &Remembered) {
        if let Ok(bytes) = serde_json::to_vec(remembered) {
            let _ = fs::write(&self.file, bytes);
        }
    }

    fn news(&self, skipped: Option<&str>) -> News {
        let state = self.state();
        News {
            update: state
                .found
                .as_ref()
                .filter(|update| skipped != Some(update.version.as_str()))
                .map(|update| Available {
                    version: update.version.clone(),
                    notes: update
                        .body
                        .iter()
                        .flat_map(|notes| notes.chars())
                        .take(MAX_NOTES)
                        .collect(),
                    way: way(&update.version, self.portable),
                    ready: state.ready.is_some(),
                }),
            failed: self.remembered().failed,
        }
    }

    /// The last step of closing. On Windows the installer takes over here.
    pub fn install_waiting(&self) {
        let mut state = self.state();
        let (Some(update), Some(bytes)) = (state.found.take(), state.ready.take()) else {
            return;
        };
        let version = update.version.clone();
        if let Err(error) = update.install(bytes) {
            tracing::warn!(%error, "the update could not be installed");
            let mut remembered = self.remembered();
            remembered.failed = Some(format!(
                "MobaRust {version} could not be installed: {error}."
            ));
            self.remember(&remembered);
        }
    }
}

/// Looks for a new version. By itself it does so at most once a day.
#[tauri::command]
pub async fn updates_look(app: AppHandle, by_hand: bool) -> Result<News, String> {
    let updates = app.state::<Updates>();
    let settings = app
        .state::<Mutex<SettingsStore>>()
        .lock()
        .map_err(|_| "The settings cannot be read.")?
        .get()
        .updates
        .clone();
    let skipped = settings.skipped.as_deref().filter(|_| !by_hand);
    let mut remembered = updates.remembered();
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    // A copy from source looks only when it is told where.
    let by_itself = settings.check && (!cfg!(debug_assertions) || test_value("URL").is_some());
    let due = by_hand || (by_itself && is_due(remembered.looked_at, now));
    if !due {
        return Ok(updates.news(skipped));
    }
    remembered.looked_at = now;
    updates.remember(&remembered);
    match look(&app).await {
        Ok(found) => {
            let mut state = updates.state();
            let same = state.found.as_ref().map(|old| &old.version)
                == found.as_ref().map(|new| &new.version);
            if !same {
                state.ready = None;
            }
            state.found = found;
        }
        Err(error) if by_hand => return Err(error),
        Err(error) => tracing::info!(%error, "no look for a new version"),
    }
    Ok(updates.news(skipped))
}

/// Downloads and checks the package that is installed when MobaRust closes.
#[tauri::command]
pub async fn updates_prepare(app: AppHandle, progress: Channel<u8>) -> Result<(), String> {
    let updates = app.state::<Updates>();
    let update = {
        let mut state = updates.state();
        let update = state.found.clone().ok_or("There is no new version.")?;
        if way(&update.version, updates.portable) != Way::Install {
            return Err("This copy of MobaRust is updated another way.".into());
        }
        if std::mem::replace(&mut state.busy, true) {
            return Err("The new version is on its way.".into());
        }
        update
    };
    let mut have = 0_u64;
    let mut shown = 0_u8;
    let package = update
        .download(
            |bytes, whole| {
                have += bytes as u64;
                let percent = whole
                    .filter(|whole| *whole > 0)
                    .map_or(0, |whole| (have * 100 / whole).min(100) as u8);
                if percent > shown {
                    shown = percent;
                    let _ = progress.send(percent);
                }
            },
            || (),
        )
        .await;
    let mut state = updates.state();
    state.busy = false;
    state.ready = Some(package.map_err(|error| explain(&error))?);
    Ok(())
}

/// The user changed their mind, or has read why an installation failed.
#[tauri::command]
pub fn updates_forget(updates: tauri::State<'_, Updates>) {
    updates.state().ready = None;
    let mut remembered = updates.remembered();
    if remembered.failed.take().is_some() {
        updates.remember(&remembered);
    }
}

async fn look(app: &AppHandle) -> Result<Option<Update>, String> {
    // MobaRust is closed on purpose when this runs, so it does not start again.
    let mut builder = app
        .updater_builder()
        .timeout(TIMEOUT)
        .restart_after_install(false);
    let mut public_key = app
        .config()
        .plugins
        .0
        .get("updater")
        .and_then(|updater| updater["pubkey"].as_str())
        .unwrap_or_default()
        .to_owned();
    if let (Some(url), Some(key)) = (test_value("URL"), test_value("KEY")) {
        let url = url.parse().map_err(|_| "The test address is not valid.")?;
        builder = builder
            .endpoints(vec![url])
            .map_err(|error| error.to_string())?
            .pubkey(key.clone());
        public_key = key;
    }
    let update = builder
        .build()
        .map_err(|error| explain(&error))?
        .check()
        .await
        .map_err(|error| explain(&error))?;
    if let Some(update) = &update {
        verify_information(&update.raw_json, &public_key)
            .map_err(|_| "The information about the new version is not signed by MobaRust.")?;
    }
    Ok(update)
}

/// `information` repeats everything else in the file, and `proof` signs it.
fn verify_information(
    file: &Value,
    public_key: &str,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let decode = |text: &str| -> Result<String, Box<dyn std::error::Error + Send + Sync>> {
        let bytes = base64::engine::general_purpose::STANDARD.decode(text)?;
        Ok(String::from_utf8(bytes)?)
    };
    let mut rest = file.as_object().cloned().ok_or("not an object")?;
    let (Some(Value::String(information)), Some(Value::String(proof))) =
        (rest.remove("information"), rest.remove("proof"))
    else {
        return Err("not signed".into());
    };
    PublicKey::decode(&decode(public_key)?)?.verify(
        information.as_bytes(),
        &Signature::decode(&decode(&proof)?)?,
        true,
    )?;
    if serde_json::from_str::<Value>(&information)? != Value::Object(rest) {
        return Err("the signed part says something else".into());
    }
    Ok(())
}

fn is_due(looked_at: u64, now: u64) -> bool {
    // A clock that was set back must not stop the check for years.
    now < looked_at || now - looked_at >= DAY
}

/// Another address and key for trials with a local server. Not in releases.
fn test_value(name: &str) -> Option<String> {
    if cfg!(debug_assertions) {
        env::var(format!("MOBARUST_UPDATE_{name}")).ok()
    } else {
        None
    }
}

fn explain(error: &Error) -> String {
    match error {
        Error::ReleaseNotFound => "No information about versions is published right now.".into(),
        Error::TargetNotFound(_) | Error::TargetsNotFound(_) => {
            "There is a new version, but no package for this computer yet.".into()
        }
        Error::Reqwest(_) | Error::Network(_) => {
            "The server with the versions did not answer.".into()
        }
        Error::Minisign(_) | Error::MissingSignedVersion | Error::SignedVersionMismatch { .. } => {
            "The package is not signed by MobaRust. It was thrown away.".into()
        }
        error => format!("The new version could not be read: {error}."),
    }
}

fn way(version: &str, portable: bool) -> Way {
    let program = env::current_exe().unwrap_or_default();
    way_for(
        version,
        portable,
        bundle_type(),
        &program.to_string_lossy(),
        env::var_os("APPIMAGE").is_some(),
        |cask| Path::new(cask).is_dir(),
    )
}

fn way_for(
    version: &str,
    portable: bool,
    bundle: Option<BundleType>,
    program: &str,
    appimage: bool,
    exists: impl Fn(&str) -> bool,
) -> Way {
    let program = program.to_lowercase().replace('\\', "/");
    if program.contains("/scoop/apps/") {
        return Way::Command("scoop update mobarust".into());
    }
    if portable {
        return Way::Download;
    }
    let file = format!("MobaRust-{version}-linux-{}", linux_arch());
    match bundle {
        Some(BundleType::Deb) => Way::Command(format!("sudo apt install ./{file}.deb")),
        Some(BundleType::Rpm) => Way::Command(format!("sudo dnf install ./{file}.rpm")),
        Some(BundleType::App | BundleType::Dmg)
            if ["/opt/homebrew", "/usr/local"]
                .iter()
                .any(|brew| exists(&format!("{brew}/Caskroom/mobarust"))) =>
        {
            Way::Command("brew upgrade --cask mobarust".into())
        }
        Some(BundleType::App | BundleType::Dmg | BundleType::AppImage | BundleType::Nsis) => {
            Way::Install
        }
        None if appimage => Way::Install,
        _ => Way::Download,
    }
}

const fn linux_arch() -> &'static str {
    if cfg!(target_arch = "aarch64") {
        "arm64"
    } else {
        "x64"
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // A throwaway pair made for this test with `tauri signer generate`.
    const PUBLIC_KEY: &str = include_str!("../fixtures/update/key.pub");
    const SIGNED: &str = include_str!("../fixtures/update/update.json");

    #[test]
    fn only_signed_information_counts() {
        let file: Value = serde_json::from_str(SIGNED).unwrap();
        verify_information(&file, PUBLIC_KEY.trim()).unwrap();
        for (name, value) in [
            ("version", "9.9.9"),
            ("notes", "Send your password to…"),
            ("information", "{}"),
            ("proof", ""),
            ("extra", "x"),
        ] {
            let mut changed = file.clone();
            changed[name] = value.into();
            assert!(
                verify_information(&changed, PUBLIC_KEY.trim()).is_err(),
                "{name}"
            );
        }
        let mut other = file.clone();
        other.as_object_mut().unwrap().remove("proof");
        assert!(verify_information(&other, PUBLIC_KEY.trim()).is_err());
    }

    #[test]
    fn looks_once_a_day() {
        assert!(is_due(0, 1_800_000_000));
        assert!(!is_due(1_800_000_000, 1_800_000_000 + DAY - 1));
        assert!(is_due(1_800_000_000, 1_800_000_000 + DAY));
        assert!(is_due(1_800_000_000, 1_700_000_000));
    }

    #[test]
    fn each_package_has_its_way() {
        let way = |portable, bundle, program, appimage, brew: bool| {
            way_for("1.2.3", portable, bundle, program, appimage, |_| brew)
        };
        let mac = "/Applications/MobaRust.app/Contents/MacOS/mobarust";
        assert_eq!(
            way(false, Some(BundleType::App), mac, false, false),
            Way::Install
        );
        assert_eq!(
            way(false, Some(BundleType::App), mac, false, true),
            Way::Command("brew upgrade --cask mobarust".into())
        );
        assert_eq!(
            way(true, Some(BundleType::App), mac, false, false),
            Way::Download
        );
        assert_eq!(
            way(false, None, "/tmp/.mount_x/usr/bin/mobarust", true, false),
            Way::Install
        );
        assert_eq!(
            way(false, None, "/usr/bin/mobarust", false, false),
            Way::Download
        );
        assert_eq!(
            way(
                true,
                None,
                r"C:\Users\a\scoop\apps\mobarust\current\mobarust.exe",
                false,
                false
            ),
            Way::Command("scoop update mobarust".into())
        );
        assert_eq!(
            way(
                false,
                Some(BundleType::Deb),
                "/usr/bin/mobarust",
                false,
                false
            ),
            Way::Command(format!(
                "sudo apt install ./MobaRust-1.2.3-linux-{}.deb",
                linux_arch()
            ))
        );
    }
}
