mod acp;
mod local_ai;
mod native;

use discord_rich_presence::{activity, DiscordIpc, DiscordIpcClient};
use serde::Deserialize;
use std::sync::Mutex;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, Manager};

#[cfg(target_os = "windows")]
use window_vibrancy::{
    apply_acrylic, apply_blur, apply_mica, clear_acrylic, clear_blur, clear_mica,
};
#[cfg(target_os = "macos")]
use window_vibrancy::{apply_vibrancy, NSVisualEffectMaterial};

#[derive(Default)]
struct DiscordRpcState {
    client: Mutex<Option<DiscordIpcClient>>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DiscordPresence {
    client_id: String,
    activity: DiscordActivityPayload,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DiscordActivityPayload {
    details: String,
    state: String,
    start_timestamp: Option<i64>,
    large_image_key: Option<String>,
    large_image_text: Option<String>,
}

#[tauri::command]
#[cfg_attr(target_os = "linux", allow(unused_variables))]
fn set_window_effect(window: tauri::WebviewWindow, effect: &str) {
    #[cfg(target_os = "windows")]
    {
        let _ = clear_blur(&window);
        let _ = clear_acrylic(&window);
        let _ = clear_mica(&window);

        match effect {
            "blur" => {
                let _ = apply_blur(&window, Some((18, 18, 18, 200)));
            }
            "acrylic" => {
                let _ = apply_acrylic(&window, Some((18, 18, 18, 200)));
            }
            "mica" => {
                let _ = apply_mica(&window, None);
            }
            _ => {}
        }
    }
    #[cfg(target_os = "macos")]
    {
        let material = match effect {
            "hud" => Some(NSVisualEffectMaterial::HudWindow),
            "popover" => Some(NSVisualEffectMaterial::Popover),
            "sidebar" => Some(NSVisualEffectMaterial::Sidebar),
            "under_window" => Some(NSVisualEffectMaterial::UnderWindowBackground),
            _ => None,
        };
        if let Some(m) = material {
            let _ = apply_vibrancy(&window, m, None, None);
        }
    }
}

// Learn more about Tauri commands at https://tauri.app/develop/calling-rust/
#[tauri::command]
fn greet(name: &str) -> String {
    format!("Hello, {}! You've been greeted from Rust!", name)
}

#[tauri::command]
fn discord_rpc_update(
    state: tauri::State<'_, DiscordRpcState>,
    presence: DiscordPresence,
) -> Result<(), String> {
    let mut guard = state
        .client
        .lock()
        .map_err(|_| "Discord RPC state is unavailable.".to_string())?;

    if guard.is_none() {
        let mut client = DiscordIpcClient::new(&presence.client_id);
        client.connect().map_err(|error| error.to_string())?;
        *guard = Some(client);
    }

    let mut payload = activity::Activity::new()
        .details(presence.activity.details)
        .state(presence.activity.state);

    if let Some(start) = presence.activity.start_timestamp {
        payload = payload.timestamps(activity::Timestamps::new().start(start));
    }

    if presence.activity.large_image_key.is_some() || presence.activity.large_image_text.is_some() {
        let mut assets = activity::Assets::new();
        if let Some(key) = presence.activity.large_image_key {
            assets = assets.large_image(key);
        }
        if let Some(text) = presence.activity.large_image_text {
            assets = assets.large_text(text);
        }
        payload = payload.assets(assets);
    }

    if let Some(client) = guard.as_mut() {
        client
            .set_activity(payload)
            .map_err(|error| error.to_string())?;
    }

    Ok(())
}

#[tauri::command]
fn discord_rpc_clear(state: tauri::State<'_, DiscordRpcState>) -> Result<(), String> {
    let mut guard = state
        .client
        .lock()
        .map_err(|_| "Discord RPC state is unavailable.".to_string())?;

    if let Some(mut client) = guard.take() {
        let _ = client.close();
    }

    Ok(())
}

fn is_allowed_portable_file(file_name: &str) -> bool {
    native::is_allowed_data_file(file_name)
}

/// Where data files live: next to the executable in portable mode, AppData otherwise.
pub(crate) fn data_dir_for(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    if portable_mode_enabled() {
        return portable_data_dir();
    }
    app.path().app_data_dir().map_err(|error| error.to_string())
}

fn portable_mode_enabled() -> bool {
    std::env::var("CALTEMP_PORTABLE")
        .map(|value| value == "1" || value.eq_ignore_ascii_case("true"))
        .unwrap_or(false)
        || std::env::args().any(|arg| arg == "--portable")
}

fn portable_data_dir() -> Result<std::path::PathBuf, String> {
    let exe_path = std::env::current_exe().map_err(|error| error.to_string())?;
    let exe_dir = exe_path
        .parent()
        .ok_or_else(|| "Impossible de trouver le dossier de l'application portable".to_string())?;
    Ok(exe_dir.join("data"))
}

fn show_main_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn emit_tray_action(app: &tauri::AppHandle, action: &str) {
    show_main_window(app);
    let _ = app.emit("caltemp-tray-action", action);
}

#[tauri::command]
fn is_portable_mode() -> bool {
    portable_mode_enabled()
}

#[tauri::command]
fn read_portable_data_file(file_name: String) -> Result<Option<String>, String> {
    if !is_allowed_portable_file(&file_name) {
        return Err("Fichier portable non autorisé".to_string());
    }

    let dir = portable_data_dir()?;
    Ok(native::read_with_recovery(&dir, &file_name)?.map(|(content, _)| content))
}

#[tauri::command]
fn write_portable_data_file(file_name: String, content: String) -> Result<(), String> {
    if !is_allowed_portable_file(&file_name) {
        return Err("Fichier portable non autorisé".to_string());
    }

    let dir = portable_data_dir()?;
    native::write_atomic(&dir, &file_name, &content)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(DiscordRpcState::default())
        .manage(local_ai::LocalAiState::default())
        .manage(native::QuickCaptureState::default())
        .manage(acp::AcpState::default())
        .plugin(tauri_plugin_autostart::Builder::new().build())
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            let window = app.get_webview_window("main").expect("no main window");
            let _ = window.show();
            let _ = window.set_focus();
        }))
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_app::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _shortcut, event| {
                    if event.state() == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                        // The handler runs on the hotkey thread: window calls made there
                        // wait on the event loop (and never return on Linux). Hop over.
                        let handle = app.clone();
                        let _ = app.run_on_main_thread(move || native::toggle_quick_capture(&handle));
                    }
                })
                .build(),
        )
        .setup(|app| {
            {
                // System-wide quick capture; the frontend re-applies the user's choice at startup.
                let handle = app.handle().clone();
                let state = handle.state::<native::QuickCaptureState>();
                if let Err(error) = native::quick_capture_set_shortcut(
                    handle.clone(),
                    state,
                    native::DEFAULT_QUICK_CAPTURE_SHORTCUT.to_string(),
                ) {
                    eprintln!("{error}");
                }
            }
            local_ai::spawn_idle_watchdog(app.handle());
            let window = app.get_webview_window("main").unwrap();

            // Default effect
            #[cfg(target_os = "macos")]
            apply_vibrancy(&window, NSVisualEffectMaterial::HudWindow, None, None)
                .expect("Unsupported platform! 'apply_vibrancy' is only supported on macOS");

            #[cfg(target_os = "windows")]
            let _ = apply_mica(&window, None);

            let window_for_close = window.clone();
            window.on_window_event(move |window_event| {
                if let tauri::WindowEvent::CloseRequested { api, .. } = window_event {
                    api.prevent_close();
                    let _ = window_for_close.hide();
                }
            });

            let show_i = MenuItem::with_id(app, "show", "Afficher Caltemp", true, None::<&str>)?;
            let new_event_i =
                MenuItem::with_id(app, "new_event", "Nouvel événement", true, None::<&str>)?;
            let dexter_i = MenuItem::with_id(app, "dexter", "Ouvrir Dexter", true, None::<&str>)?;
            let reminders_i =
                MenuItem::with_id(app, "reminders", "Tous les événements", true, None::<&str>)?;
            let settings_i = MenuItem::with_id(app, "settings", "Paramètres", true, None::<&str>)?;
            let commands_i =
                MenuItem::with_id(app, "commands", "Palette de commandes", true, None::<&str>)?;
            let capture_i =
                MenuItem::with_id(app, "quick_capture", "Capture rapide", true, None::<&str>)?;
            let separator_1 = PredefinedMenuItem::separator(app)?;
            let separator_2 = PredefinedMenuItem::separator(app)?;
            let quit_i = MenuItem::with_id(app, "quit", "Quitter Caltemp", true, None::<&str>)?;
            let menu = Menu::with_items(
                app,
                &[
                    &show_i,
                    &separator_1,
                    &capture_i,
                    &new_event_i,
                    &dexter_i,
                    &reminders_i,
                    &settings_i,
                    &commands_i,
                    &separator_2,
                    &quit_i,
                ],
            )?;

            let _tray = TrayIconBuilder::new()
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "quit" => {
                        app.exit(0);
                    }
                    "show" => {
                        show_main_window(app);
                    }
                    "new_event" => {
                        emit_tray_action(app, "new-event");
                    }
                    "dexter" => {
                        emit_tray_action(app, "dexter");
                    }
                    "reminders" => {
                        emit_tray_action(app, "reminders");
                    }
                    "settings" => {
                        emit_tray_action(app, "settings");
                    }
                    "commands" => {
                        emit_tray_action(app, "commands");
                    }
                    "quick_capture" => {
                        native::toggle_quick_capture(app);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| match event {
                    TrayIconEvent::Click {
                        button: MouseButton::Left,
                        ..
                    } => {
                        let app = tray.app_handle();
                        show_main_window(app);
                    }
                    _ => {}
                })
                .icon(app.default_window_icon().unwrap().clone())
                .build(app)?;

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            greet,
            is_portable_mode,
            read_portable_data_file,
            write_portable_data_file,
            set_window_effect,
            discord_rpc_update,
            discord_rpc_clear,
            local_ai::local_ai_status,
            local_ai::local_ai_install,
            local_ai::local_ai_cancel_install,
            local_ai::local_ai_remove_model,
            local_ai::local_ai_uninstall,
            local_ai::local_ai_ensure_server,
            local_ai::local_ai_touch,
            local_ai::local_ai_stop,
            native::data_file_read,
            native::data_file_write,
            native::secret_set,
            native::secret_get,
            native::secret_delete,
            native::quick_capture_hide,
            native::quick_capture_set_shortcut,
            acp::acp_workspace,
            acp::acp_find_command,
            acp::acp_spawn,
            acp::acp_send,
            acp::acp_kill
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            // Never leave the model loaded once Caltemp quits.
            if let tauri::RunEvent::Exit = event {
                app.state::<local_ai::LocalAiState>().shutdown();
                app.state::<acp::AcpState>().shutdown();
            }
        });
}
