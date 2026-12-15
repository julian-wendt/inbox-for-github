//! Opening the app at login. On macOS the app registers itself as a login item through
//! `SMAppService` (macOS 13+), so it is listed under "Open at Login" in the System Settings;
//! elsewhere `tauri-plugin-autostart` registers it. See `docs/reference/local-development.md`.

/// Whether the app opens at login: `"on"`, `"off"`, or `"approval"` when macOS keeps it
/// registered but switched off, as after an older entry of the app was switched off.
#[tauri::command]
pub fn login_item_status(app: tauri::AppHandle) -> Result<&'static str, String> {
    #[cfg(target_os = "macos")]
    {
        let _ = app;
        use objc2_service_management::{SMAppService, SMAppServiceStatus};
        if !supported() {
            return Ok("off");
        }
        Ok(match unsafe { SMAppService::mainAppService().status() } {
            SMAppServiceStatus::Enabled => "on",
            SMAppServiceStatus::RequiresApproval => "approval",
            _ => "off",
        })
    }
    #[cfg(not(target_os = "macos"))]
    {
        use tauri_plugin_autostart::ManagerExt;
        app.autolaunch().is_enabled().map(|on| if on { "on" } else { "off" }).map_err(|e| e.to_string())
    }
}

/// Opens the Login Items pane of the System Settings, where the viewer allows a login item.
#[tauri::command]
pub fn login_item_settings() {
    #[cfg(target_os = "macos")]
    if supported() {
        unsafe { objc2_service_management::SMAppService::openSystemSettingsLoginItems() };
    }
}

/// Registers the app to open at login (`on`) or removes it.
#[tauri::command]
pub fn login_item_set(app: tauri::AppHandle, on: bool) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let _ = app;
        use objc2_service_management::SMAppService;
        if !supported() {
            return Err("login items need macOS 13 or later".into());
        }
        let service = unsafe { SMAppService::mainAppService() };
        let result = unsafe { if on { service.registerAndReturnError() } else { service.unregisterAndReturnError() } };
        result.map_err(|e| e.localizedDescription().to_string())
    }
    #[cfg(not(target_os = "macos"))]
    {
        use tauri_plugin_autostart::ManagerExt;
        let manager = app.autolaunch();
        if on { manager.enable() } else { manager.disable() }.map_err(|e| e.to_string())
    }
}

/// Whether this macOS has `SMAppService` (13+); calling it on an older one would abort the app.
#[cfg(target_os = "macos")]
fn supported() -> bool {
    objc2::runtime::AnyClass::get(c"SMAppService").is_some()
}
