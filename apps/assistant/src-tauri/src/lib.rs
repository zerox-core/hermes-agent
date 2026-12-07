mod gateway_cache;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs;
use std::path::PathBuf;
use std::process::Command;
use std::time::{Instant, SystemTime, UNIX_EPOCH};
use tauri::Manager;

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
async fn lazy_ensure_local_gateway(app: tauri::AppHandle) -> Result<LocalGatewaySnapshot, String> {
    let started = Instant::now();
    let data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let cache_file = gateway_cache::cache_path(&data_dir);

    if let Some(cached) = gateway_cache::load_valid_cache(&cache_file) {
        if let Some(url) = cached.endpoint_url.clone() {
            let client = reqwest::Client::builder()
                .timeout(std::time::Duration::from_millis(800))
                .build()
                .map_err(|e| e.to_string())?;
            if let Ok(resp) = client.get(format!("{}/health", url)).send().await {
                if resp.status().is_success() {
                    return Ok(LocalGatewaySnapshot {
                        running: true,
                        endpoint_url: Some(url),
                        cached_launcher_path: Some(cached.launcher_path),
                        last_probe_ms: Some(started.elapsed().as_millis() as u64),
                    });
                }
            }
        }
    }

    let output = Command::new("hermes")
        .args(["gateway", "ensure", "--json"])
        .env("GATEWAY_ASYNC_PLATFORM_CONNECT", "1")
        .output()
        .map_err(|e| format!("Failed to invoke local hermes gateway: {}", e))?;

    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).to_string());
    }

    let parsed: Value = serde_json::from_slice(&output.stdout).map_err(|e| e.to_string())?;
    let endpoint_url = parsed
        .get("endpoint")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());

    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);

    let _ = gateway_cache::save_cache(
        &cache_file,
        &gateway_cache::LauncherFingerprintCache {
            launcher_path: "hermes".to_string(),
            mtime_secs: 0,
            file_size: 0,
            endpoint_url: endpoint_url.clone(),
            updated_at: now,
        },
    );

    Ok(LocalGatewaySnapshot {
        running: endpoint_url.is_some(),
        endpoint_url,
        cached_launcher_path: Some("hermes".to_string()),
        last_probe_ms: Some(started.elapsed().as_millis() as u64),
    })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            get_hub_connection,
            save_hub_connection,
            hub_request,
            lazy_ensure_local_gateway
        ])
        .run(tauri::generate_context!())
        .expect("error while running hermes assistant");
}
