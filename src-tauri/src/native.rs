//! Native services that are safer or faster in Rust:
//! - crash-safe data files (write to a temp file, fsync, rename, keep a backup);
//! - secrets (CalDAV passwords) in the OS credential store, never in settings.json;
//! - system-wide quick capture (global shortcut + small always-on-top window).

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

/// Files the frontend may read/write through these commands. Anything else is refused.
pub const DATA_FILES: [&str; 9] = [
    "events.json",
    "settings.json",
    "tasks.json",
    "focus.json",
    "history.json",
    "notes.json",
    "caldav.json",
    "geocache.json",
    "insights.json",
];

pub fn is_allowed_data_file(name: &str) -> bool {
    DATA_FILES.contains(&name)
}

fn app_data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_data_dir().map_err(|error| error.to_string())
}

/// Writes `content` to `dir/name` atomically and keeps the previous version as
/// `name.bak`, so a crash or power loss mid-write can never truncate user data.
pub fn write_atomic(dir: &Path, name: &str, content: &str) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|error| error.to_string())?;
    let target = dir.join(name);
    let tmp = dir.join(format!("{name}.tmp"));
    {
        let mut file = std::fs::File::create(&tmp).map_err(|error| error.to_string())?;
        file.write_all(content.as_bytes()).map_err(|error| error.to_string())?;
        file.sync_all().map_err(|error| error.to_string())?;
    }
    if target.exists() {
        // Only keep a backup of a file that still parses: never rotate garbage over a good copy.
        let previous_ok = std::fs::read_to_string(&target)
            .ok()
            .map(|text| serde_json::from_str::<serde_json::Value>(&text).is_ok())
            .unwrap_or(false);
        if previous_ok {
            let _ = std::fs::copy(&target, dir.join(format!("{name}.bak")));
        }
    }
    std::fs::rename(&tmp, &target).map_err(|error| error.to_string())
}

/// Reads `dir/name`, falling back to `name.bak` when the main file is missing
/// or not valid JSON. Returns `(content, recovered_from_backup)`.
pub fn read_with_recovery(dir: &Path, name: &str) -> Result<Option<(String, bool)>, String> {
    let target = dir.join(name);
    if let Ok(text) = std::fs::read_to_string(&target) {
        if serde_json::from_str::<serde_json::Value>(&text).is_ok() {
            return Ok(Some((text, false)));
        }
    }
    let backup = dir.join(format!("{name}.bak"));
    if let Ok(text) = std::fs::read_to_string(&backup) {
        if serde_json::from_str::<serde_json::Value>(&text).is_ok() {
            return Ok(Some((text, true)));
        }
    }
    if target.exists() {
        // Unreadable and no usable backup: hand back the raw text so the app can decide.
        return std::fs::read_to_string(&target)
            .map(|text| Some((text, false)))
            .map_err(|error| error.to_string());
    }
    Ok(None)
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DataFileRead {
    content: Option<String>,
    recovered: bool,
}

#[tauri::command]
pub fn data_file_read(app: AppHandle, file_name: String) -> Result<DataFileRead, String> {
    if !is_allowed_data_file(&file_name) {
        return Err("Fichier de données non autorisé".to_string());
    }
    let dir = crate::data_dir_for(&app)?;
    Ok(match read_with_recovery(&dir, &file_name)? {
        Some((content, recovered)) => DataFileRead { content: Some(content), recovered },
        None => DataFileRead { content: None, recovered: false },
    })
}

#[tauri::command]
pub fn data_file_write(app: AppHandle, file_name: String, content: String) -> Result<(), String> {
    if !is_allowed_data_file(&file_name) {
        return Err("Fichier de données non autorisé".to_string());
    }
    let dir = crate::data_dir_for(&app)?;
    write_atomic(&dir, &file_name, &content)
}

// ---------------------------------------------------------------------------
// Secrets
// ---------------------------------------------------------------------------

const KEYRING_SERVICE: &str = "com.darkii.caltemp";

fn valid_secret_key(key: &str) -> bool {
    !key.is_empty() && key.len() <= 128 && key.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.')
}

fn secret_file(app: &AppHandle, key: &str) -> Result<PathBuf, String> {
    Ok(app_data_dir(app)?.join("secrets").join(key))
}

fn write_secret_file(path: &Path, value: &str) -> Result<(), String> {
    let dir = path.parent().ok_or("Dossier de secrets invalide")?;
    std::fs::create_dir_all(dir).map_err(|error| error.to_string())?;
    let name = path.file_name().and_then(|n| n.to_str()).ok_or("Nom de secret invalide")?;
    // Secrets are not JSON: write directly with the same temp + rename dance.
    let tmp = dir.join(format!("{name}.tmp"));
    {
        let mut file = std::fs::File::create(&tmp).map_err(|error| error.to_string())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = file.set_permissions(std::fs::Permissions::from_mode(0o600));
        }
        file.write_all(value.as_bytes()).map_err(|error| error.to_string())?;
        file.sync_all().map_err(|error| error.to_string())?;
    }
    std::fs::rename(&tmp, path).map_err(|error| error.to_string())
}

/// Stores a secret in the OS credential store (Keychain, Credential Manager,
/// Secret Service). When no store is available (minimal Linux sessions), falls
/// back to a file readable only by the user, and says so.
#[tauri::command]
pub fn secret_set(app: AppHandle, key: String, value: String) -> Result<String, String> {
    if !valid_secret_key(&key) {
        return Err("Clé de secret invalide".to_string());
    }
    let stored_in_keyring = keyring::Entry::new(KEYRING_SERVICE, &key)
        .and_then(|entry| entry.set_password(&value))
        .is_ok();
    let path = secret_file(&app, &key)?;
    if stored_in_keyring {
        let _ = std::fs::remove_file(&path);
        return Ok("keyring".to_string());
    }
    write_secret_file(&path, &value)?;
    Ok("file".to_string())
}

#[tauri::command]
pub fn secret_get(app: AppHandle, key: String) -> Result<Option<String>, String> {
    if !valid_secret_key(&key) {
        return Err("Clé de secret invalide".to_string());
    }
    if let Ok(value) = keyring::Entry::new(KEYRING_SERVICE, &key).and_then(|entry| entry.get_password()) {
        return Ok(Some(value));
    }
    let path = secret_file(&app, &key)?;
    if path.exists() {
        return std::fs::read_to_string(path).map(Some).map_err(|error| error.to_string());
    }
    Ok(None)
}

#[tauri::command]
pub fn secret_delete(app: AppHandle, key: String) -> Result<(), String> {
    if !valid_secret_key(&key) {
        return Err("Clé de secret invalide".to_string());
    }
    if let Ok(entry) = keyring::Entry::new(KEYRING_SERVICE, &key) {
        let _ = entry.delete_credential();
    }
    let path = secret_file(&app, &key)?;
    if path.exists() {
        std::fs::remove_file(path).map_err(|error| error.to_string())?;
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Quick capture
// ---------------------------------------------------------------------------

pub const QUICK_CAPTURE_LABEL: &str = "quick-capture";
pub const DEFAULT_QUICK_CAPTURE_SHORTCUT: &str = "CommandOrControl+Shift+Space";

#[derive(Default)]
pub struct QuickCaptureState {
    pub shortcut: Mutex<Option<String>>,
}

fn quick_capture_window(app: &AppHandle) -> Result<tauri::WebviewWindow, String> {
    if let Some(window) = app.get_webview_window(QUICK_CAPTURE_LABEL) {
        return Ok(window);
    }
    WebviewWindowBuilder::new(app, QUICK_CAPTURE_LABEL, WebviewUrl::App("index.html?window=quick-capture".into()))
        .title("Caltemp — Capture rapide")
        .inner_size(680.0, 340.0)
        .resizable(false)
        .decorations(false)
        .transparent(true)
        .always_on_top(true)
        .skip_taskbar(true)
        .center()
        .visible(false)
        .focused(true)
        .build()
        .map_err(|error| error.to_string())
}

/// Shows the floating capture box (creating it on first use, ~1 webview).
pub fn toggle_quick_capture(app: &AppHandle) {
    match quick_capture_window(app) {
        Ok(window) => {
            if window.is_visible().unwrap_or(false) {
                let _ = window.hide();
            } else {
                let _ = window.center();
                let _ = window.show();
                let _ = window.set_focus();
                let _ = window.emit("caltemp-quick-capture-open", ());
            }
        }
        Err(error) => {
            // Fall back to the main window's palette.
            eprintln!("Quick capture window unavailable: {error}");
            if let Some(main) = app.get_webview_window("main") {
                let _ = main.show();
                let _ = main.set_focus();
            }
            let _ = app.emit("caltemp-tray-action", "quick-capture");
        }
    }
}

#[tauri::command]
pub fn quick_capture_hide(app: AppHandle) {
    if let Some(window) = app.get_webview_window(QUICK_CAPTURE_LABEL) {
        let _ = window.hide();
    }
}

/// Re-registers the system-wide shortcut. Returns the active accelerator.
#[tauri::command]
pub fn quick_capture_set_shortcut(
    app: AppHandle,
    state: tauri::State<'_, QuickCaptureState>,
    accelerator: String,
) -> Result<String, String> {
    use tauri_plugin_global_shortcut::GlobalShortcutExt;
    let accelerator = if accelerator.trim().is_empty() {
        DEFAULT_QUICK_CAPTURE_SHORTCUT.to_string()
    } else {
        accelerator.trim().to_string()
    };
    let mut guard = state.shortcut.lock().map_err(|_| "État indisponible".to_string())?;
    if guard.as_deref() == Some(accelerator.as_str()) {
        return Ok(accelerator);
    }
    let shortcuts = app.global_shortcut();
    if let Some(previous) = guard.take() {
        let _ = shortcuts.unregister(previous.as_str());
    }
    shortcuts
        .register(accelerator.as_str())
        .map_err(|error| format!("Raccourci « {accelerator} » indisponible : {error}"))?;
    *guard = Some(accelerator.clone());
    Ok(accelerator)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn atomic_write_keeps_backup_and_recovers() {
        let dir = std::env::temp_dir().join(format!("caltemp-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        write_atomic(&dir, "events.json", "[1]").unwrap();
        write_atomic(&dir, "events.json", "[1,2]").unwrap();
        assert_eq!(std::fs::read_to_string(dir.join("events.json.bak")).unwrap(), "[1]");
        // Simulate a corrupted main file.
        std::fs::write(dir.join("events.json"), "[1,2").unwrap();
        let (content, recovered) = read_with_recovery(&dir, "events.json").unwrap().unwrap();
        assert_eq!(content, "[1]");
        assert!(recovered);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn only_whitelisted_files() {
        assert!(is_allowed_data_file("tasks.json"));
        assert!(!is_allowed_data_file("../etc/passwd"));
        assert!(!valid_secret_key("../x"));
        assert!(valid_secret_key("caldav-acc_1"));
    }
}
