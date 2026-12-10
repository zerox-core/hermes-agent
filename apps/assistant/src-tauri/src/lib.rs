mod gateway_cache;
mod hermes_harness;
mod local_workspace;
mod ws_bridge;

use hermes_harness::{HarnessState, HarnessStatus, PublicGatewayConfig, SharedHarnessState};
use local_workspace::{ArchiveDocEntry, LocalMemoryEntry, ProjectEntry};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::menu::{MenuBuilder, MenuItemBuilder};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Manager, WindowEvent};
use ws_bridge::WsBridgeState;

struct TrayBehaviorState {
    minimize_to_tray: AtomicBool,
}

impl Default for TrayBehaviorState {
    fn default() -> Self {
        Self {
            minimize_to_tray: AtomicBool::new(true),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct StoredHubConfig {
    base_url: String,
    token: Option<String>,
    device_name: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct PublicHubConnection {
    base_url: String,
    configured: bool,
    has_token: bool,
    device_name: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct LocalGatewaySnapshot {
    running: bool,
    endpoint_url: Option<String>,
    cached_launcher_path: Option<String>,
    last_probe_ms: Option<u64>,
}

fn config_file(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("hub-connection.json"))
}

fn load_stored_hub(app: &tauri::AppHandle) -> StoredHubConfig {
    config_file(app)
        .ok()
        .and_then(|p| fs::read_to_string(p).ok())
        .and_then(|raw| serde_json::from_str::<StoredHubConfig>(&raw).ok())
        .unwrap_or_else(|| StoredHubConfig {
            base_url: String::new(),
            token: None,
            device_name: "桌面端".to_string(),
        })
}

#[tauri::command]
fn get_hub_connection(app: tauri::AppHandle) -> PublicHubConnection {
    let cfg = load_stored_hub(&app);
    PublicHubConnection {
        configured: !cfg.base_url.is_empty() && cfg.token.as_deref().is_some_and(|t| !t.is_empty()),
        has_token: cfg.token.as_deref().is_some_and(|t| !t.is_empty()),
        base_url: cfg.base_url,
        device_name: cfg.device_name,
    }
}

#[tauri::command]
fn save_hub_connection(
    app: tauri::AppHandle,
    base_url: String,
    token: Option<String>,
    device_name: Option<String>,
) -> Result<PublicHubConnection, String> {
    let mut cfg = load_stored_hub(&app);
    cfg.base_url = base_url.trim().trim_end_matches('/').to_string();
    if let Some(t) = token {
        if !t.trim().is_empty() {
            cfg.token = Some(t.trim().to_string());
        }
    }
    if let Some(name) = device_name {
        if !name.trim().is_empty() {
            cfg.device_name = name.trim().to_string();
        }
    }
    let path = config_file(&app)?;
    let raw = serde_json::to_string_pretty(&cfg).map_err(|e| e.to_string())?;
    fs::write(&path, raw).map_err(|e| e.to_string())?;
    Ok(get_hub_connection(app))
}

#[tauri::command]
async fn hub_request(
    app: tauri::AppHandle,
    method: String,
    path: String,
    body: Option<Value>,
) -> Result<Value, String> {
    let cfg = load_stored_hub(&app);
    let token = cfg
        .token
        .filter(|t| !t.is_empty())
        .ok_or_else(|| "Hub is not configured: set base URL and owner token first".to_string())?;
    if cfg.base_url.is_empty() {
        return Err("Hub base URL is empty".to_string());
    }

    let url = format!("{}{}", cfg.base_url, path);
    let client = reqwest::Client::new();
    let req = match method.to_uppercase().as_str() {
        "POST" => client.post(&url),
        "PUT" => client.put(&url),
        "DELETE" => client.delete(&url),
        _ => client.get(&url),
    }
    .bearer_auth(token);

    let req = if let Some(json_body) = body {
        req.json(&json_body)
    } else {
        req
    };

    let resp = req.send().await.map_err(|e| e.to_string())?;
    let status = resp.status();
    let text = resp.text().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        return Err(format!("Hub HTTP {}: {}", status.as_u16(), text));
    }
    serde_json::from_str(&text).or_else(|_| Ok(Value::String(text)))
}

#[tauri::command]
fn get_local_gateway_config(
    app: tauri::AppHandle,
    state: tauri::State<'_, SharedHarnessState>,
) -> Result<PublicGatewayConfig, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let cfg = hermes_harness::load_gateway_config(&dir);
    let ep = state.lock().ok().and_then(|g| g.endpoint.clone());
    Ok(PublicGatewayConfig {
        hermes_home: cfg.hermes_home,
        launcher_path: cfg.launcher_path,
        api_origin: ep.as_ref().map(|e| e.api_origin.clone()),
        running: ep.is_some(),
    })
}

#[tauri::command]
async fn save_local_gateway_config(
    app: tauri::AppHandle,
    state: tauri::State<'_, SharedHarnessState>,
    hermes_home: String,
    launcher_path: String,
) -> Result<HarnessStatus, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    hermes_harness::save_gateway_config(&dir, state.inner(), hermes_home, launcher_path)?;
    let (ep, launcher, probe_ms) = hermes_harness::ensure_endpoint(state.inner(), &dir, true)?;
    Ok(HarnessStatus {
        running: true,
        api_origin: Some(ep.api_origin),
        profile_id: Some(ep.profile_id),
        instance_id: Some(ep.instance_id),
        launcher_path: launcher,
        probe_ms,
    })
}

#[tauri::command]
async fn harness_ensure_gateway(
    app: tauri::AppHandle,
    state: tauri::State<'_, SharedHarnessState>,
    force_refresh: Option<bool>,
) -> Result<HarnessStatus, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let (ep, launcher, probe_ms) =
        hermes_harness::ensure_endpoint(state.inner(), &dir, force_refresh.unwrap_or(false))?;
    Ok(HarnessStatus {
        running: true,
        api_origin: Some(ep.api_origin),
        profile_id: Some(ep.profile_id),
        instance_id: Some(ep.instance_id),
        launcher_path: launcher,
        probe_ms,
    })
}

#[tauri::command]
async fn harness_http_request(
    app: tauri::AppHandle,
    state: tauri::State<'_, SharedHarnessState>,
    method: String,
    path: String,
    body: Option<Value>,
) -> Result<Value, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let client = reqwest::Client::builder()
        .no_proxy()
        .build()
        .map_err(|e| e.to_string())?;

    for attempt in 0..2 {
        let (ep, ticket) = if attempt == 0 {
            hermes_harness::ensure_endpoint_and_ticket(state.inner(), &dir, "native-http")?
        } else {
            hermes_harness::invalidate_endpoint(state.inner(), &dir);
            let (fresh_ep, _, _) = hermes_harness::ensure_endpoint(state.inner(), &dir, true)?;
            let fresh_ticket =
                hermes_harness::mint_ticket(state.inner(), &dir, &fresh_ep, "native-http")?;
            (fresh_ep, fresh_ticket)
        };

        let url = format!("{}{}", ep.api_origin, path);
        let req = match method.to_uppercase().as_str() {
            "POST" => client.post(&url),
            "PUT" => client.put(&url),
            "PATCH" => client.patch(&url),
            "DELETE" => client.delete(&url),
            _ => client.get(&url),
        }
        .header("X-Hermes-Gateway-Ticket", ticket);

        let req = if let Some(ref json_body) = body {
            req.json(json_body)
        } else {
            req
        };

        let resp = match req.send().await {
            Ok(r) => r,
            Err(e) if attempt == 0 => {
                let _ = e;
                continue;
            }
            Err(e) => return Err(e.to_string()),
        };

        let status = resp.status();
        let text = resp.text().await.map_err(|e| e.to_string())?;
        if status.as_u16() == 401 && attempt == 0 {
            continue;
        }
        if !status.is_success() {
            return Err(format!("Gateway HTTP {}: {}", status.as_u16(), text));
        }
        return serde_json::from_str(&text).or_else(|_| Ok(Value::String(text)));
    }
    Err("Gateway request failed after reconnect retry".to_string())
}

#[tauri::command]
async fn harness_get_ws_url(
    app: tauri::AppHandle,
    state: tauri::State<'_, SharedHarnessState>,
) -> Result<String, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let (ep, ticket) =
        hermes_harness::ensure_endpoint_and_ticket(state.inner(), &dir, "interactive")?;
    let ws_origin = ep
        .api_origin
        .replacen("https://", "wss://", 1)
        .replacen("http://", "ws://", 1);
    Ok(format!("{}/api/ws?ticket={}", ws_origin, ticket))
}

#[tauri::command]
async fn harness_ws_connect(
    app: tauri::AppHandle,
    state: tauri::State<'_, SharedHarnessState>,
    ws_state: tauri::State<'_, WsBridgeState>,
) -> Result<(), String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let (ep, ticket) =
        hermes_harness::ensure_endpoint_and_ticket(state.inner(), &dir, "interactive")?;
    let ws_origin = ep
        .api_origin
        .replacen("https://", "wss://", 1)
        .replacen("http://", "ws://", 1);
    let ws_url = format!("{}/api/ws", ws_origin);
    ws_state.connect(app, ws_url, ticket).await
}

#[tauri::command]
async fn harness_ws_send(
    ws_state: tauri::State<'_, WsBridgeState>,
    payload: String,
) -> Result<(), String> {
    ws_state.send(payload).await
}

#[tauri::command]
async fn harness_ws_disconnect(ws_state: tauri::State<'_, WsBridgeState>) -> Result<(), String> {
    ws_state.disconnect().await;
    Ok(())
}

#[tauri::command]
async fn lazy_ensure_local_gateway(
    app: tauri::AppHandle,
    state: tauri::State<'_, SharedHarnessState>,
) -> Result<LocalGatewaySnapshot, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let (ep, launcher, probe_ms) = hermes_harness::ensure_endpoint(state.inner(), &dir, false)?;
    Ok(LocalGatewaySnapshot {
        running: true,
        endpoint_url: Some(ep.api_origin),
        cached_launcher_path: Some(launcher),
        last_probe_ms: Some(probe_ms),
    })
}

fn resolve_configured_hermes_home(app: &tauri::AppHandle) -> Result<String, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let cfg = hermes_harness::load_gateway_config(&dir);
    Ok(cfg.hermes_home)
}

#[tauri::command]
fn read_soul_md(app: tauri::AppHandle) -> Result<String, String> {
    let home = resolve_configured_hermes_home(&app)?;
    local_workspace::read_soul_md(&home)
}

#[tauri::command]
fn write_soul_md(app: tauri::AppHandle, content: String) -> Result<(), String> {
    let home = resolve_configured_hermes_home(&app)?;
    local_workspace::write_soul_md(&home, &content)
}

#[tauri::command]
fn list_local_memories(
    app: tauri::AppHandle,
    project_slug: Option<String>,
) -> Result<Vec<LocalMemoryEntry>, String> {
    let home = resolve_configured_hermes_home(&app)?;
    local_workspace::list_memories(&home, project_slug.as_deref())
}

#[tauri::command]
fn append_local_memory(
    app: tauri::AppHandle,
    scope: String,
    project_slug: Option<String>,
    note: String,
) -> Result<LocalMemoryEntry, String> {
    let home = resolve_configured_hermes_home(&app)?;
    local_workspace::append_memory(&home, &scope, project_slug.as_deref(), &note)
}

#[tauri::command]
fn list_archive_docs(app: tauri::AppHandle) -> Result<Vec<ArchiveDocEntry>, String> {
    let home = resolve_configured_hermes_home(&app)?;
    local_workspace::list_archive_docs(&home)
}

#[tauri::command]
fn read_archive_doc(app: tauri::AppHandle, name: String) -> Result<String, String> {
    let home = resolve_configured_hermes_home(&app)?;
    local_workspace::read_archive_doc(&home, &name)
}

#[tauri::command]
fn save_archive_doc(
    app: tauri::AppHandle,
    name: String,
    content: String,
) -> Result<ArchiveDocEntry, String> {
    let home = resolve_configured_hermes_home(&app)?;
    local_workspace::save_archive_doc(&home, &name, &content)
}

#[tauri::command]
fn save_pasted_attachment(
    app: tauri::AppHandle,
    filename: String,
    base64_data: String,
) -> Result<String, String> {
    let home = resolve_configured_hermes_home(&app)?;
    local_workspace::save_pasted_attachment(&home, &filename, &base64_data)
}

#[tauri::command]
fn list_projects(app: tauri::AppHandle) -> Result<Vec<ProjectEntry>, String> {
    let home = resolve_configured_hermes_home(&app)?;
    local_workspace::list_projects(&home)
}

#[tauri::command]
fn save_projects(
    app: tauri::AppHandle,
    projects: Vec<ProjectEntry>,
) -> Result<Vec<ProjectEntry>, String> {
    let home = resolve_configured_hermes_home(&app)?;
    local_workspace::save_projects(&home, projects)
}

#[tauri::command]
async fn pick_folder(initial_dir: Option<String>) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = rfd::FileDialog::new().set_title("选择本地项目文件夹");
        if let Some(dir) = initial_dir.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            let path = PathBuf::from(dir);
            if path.is_dir() {
                dialog = dialog.set_directory(path);
            }
        }
        Ok(dialog
            .pick_folder()
            .map(|p| p.to_string_lossy().to_string()))
    })
    .await
    .map_err(|e| format!("打开文件夹选择器失败: {e}"))?
}

#[tauri::command]
fn set_minimize_to_tray(
    tray_state: tauri::State<'_, TrayBehaviorState>,
    enabled: bool,
) -> bool {
    tray_state.minimize_to_tray.store(enabled, Ordering::Relaxed);
    enabled
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(Mutex::new(HarnessState::default()))
        .manage(WsBridgeState::default())
        .manage(TrayBehaviorState::default())
        .setup(|app| {
            let show_item = MenuItemBuilder::with_id("show", "打开 Hermes 助手").build(app)?;
            let quit_item = MenuItemBuilder::with_id("quit", "完全退出").build(app)?;
            let menu = MenuBuilder::new(app)
                .items(&[&show_item, &quit_item])
                .build()?;

            let mut builder = TrayIconBuilder::new()
                .menu(&menu)
                .tooltip("Hermes 个人助理")
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "show" => {
                        if let Some(win) = app.get_webview_window("main") {
                            let _ = win.unminimize();
                            let _ = win.show();
                            let _ = win.set_focus();
                        }
                    }
                    "quit" => {
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        let app = tray.app_handle();
                        if let Some(win) = app.get_webview_window("main") {
                            let _ = win.unminimize();
                            let _ = win.show();
                            let _ = win.set_focus();
                        }
                    }
                });

            if let Some(icon) = app.default_window_icon().cloned() {
                builder = builder.icon(icon);
            }
            let _ = builder.build(app);
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let state = window.app_handle().state::<TrayBehaviorState>();
                if state.minimize_to_tray.load(Ordering::Relaxed) {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_hub_connection,
            save_hub_connection,
            hub_request,
            get_local_gateway_config,
            save_local_gateway_config,
            lazy_ensure_local_gateway,
            harness_ensure_gateway,
            harness_http_request,
            harness_get_ws_url,
            harness_ws_connect,
            harness_ws_send,
            harness_ws_disconnect,
            read_soul_md,
            write_soul_md,
            list_local_memories,
            append_local_memory,
            list_archive_docs,
            read_archive_doc,
            save_archive_doc,
            save_pasted_attachment,
            list_projects,
            save_projects,
            pick_folder,
            set_minimize_to_tray
        ])
        .run(tauri::generate_context!())
        .expect("error while running hermes assistant");
}
