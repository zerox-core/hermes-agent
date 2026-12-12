use crate::gateway_cache;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct StoredGatewayConfig {
    pub hermes_home: String,
    pub launcher_path: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublicGatewayConfig {
    pub hermes_home: String,
    pub launcher_path: String,
    pub api_origin: Option<String>,
    pub running: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HarnessEndpoint {
    pub api_origin: String,
    pub profile_id: String,
    pub instance_id: String,
    pub runtime_protocol: i64,
    pub control_home: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HarnessStatus {
    pub running: bool,
    pub api_origin: Option<String>,
    pub profile_id: Option<String>,
    pub instance_id: Option<String>,
    pub launcher_path: String,
    pub probe_ms: u64,
}

#[derive(Default)]
pub struct HarnessState {
    pub endpoint: Option<HarnessEndpoint>,
    pub python_exe: Option<String>,
    pub repo_root: Option<String>,
    pub override_home: Option<String>,
    pub override_launcher: Option<String>,
}

pub type SharedHarnessState = Mutex<HarnessState>;

pub fn default_hermes_home() -> PathBuf {
    if let Ok(env_home) = std::env::var("HERMES_HOME") {
        let trimmed = env_home.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed);
        }
    }
    let default_win = PathBuf::from(r"F:\hermes");
    if default_win.exists() {
        return default_win;
    }
    if let Ok(profile) = std::env::var("USERPROFILE") {
        return PathBuf::from(profile).join(".hermes");
    }
    PathBuf::from(".hermes")
}

pub fn default_launcher_for(home: &Path) -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        let direct = home.join("bin").join("hermes.exe");
        if direct.is_file() {
            return direct;
        }
        PathBuf::from("hermes.exe")
    }
    #[cfg(not(target_os = "windows"))]
    {
        let direct = home.join("bin").join("hermes");
        if direct.is_file() {
            return direct;
        }
        PathBuf::from("hermes")
    }
}

pub fn load_gateway_config(app_data_dir: &Path) -> StoredGatewayConfig {
    #[cfg(feature = "private-preview")]
    if cfg!(feature = "private-preview") {
        return StoredGatewayConfig {
            hermes_home: env!("HERMES_PREVIEW_HOME").into(),
            launcher_path: env!("HERMES_PREVIEW_PYTHON").into(),
        };
    }
    let file = app_data_dir.join("gateway-config.json");
    if let Ok(raw) = fs::read_to_string(&file) {
        if let Ok(mut parsed) = serde_json::from_str::<StoredGatewayConfig>(&raw) {
            if parsed.hermes_home.trim().is_empty() {
                parsed.hermes_home = default_hermes_home().to_string_lossy().to_string();
            }
            if parsed.launcher_path.trim().is_empty() {
                parsed.launcher_path = default_launcher_for(Path::new(&parsed.hermes_home))
                    .to_string_lossy()
                    .to_string();
            }
            return parsed;
        }
    }
    let home = default_hermes_home();
    let launcher = default_launcher_for(&home);
    StoredGatewayConfig {
        hermes_home: home.to_string_lossy().to_string(),
        launcher_path: launcher.to_string_lossy().to_string(),
    }
}

pub fn save_gateway_config(
    app_data_dir: &Path,
    state: &SharedHarnessState,
    hermes_home: String,
    launcher_path: String,
) -> Result<StoredGatewayConfig, String> {
    if cfg!(feature = "private-preview") {
        return Err("预览版已锁定独立测试档案".into());
    }
    fs::create_dir_all(app_data_dir).map_err(|e| e.to_string())?;
    let clean_home = if hermes_home.trim().is_empty() {
        default_hermes_home().to_string_lossy().to_string()
    } else {
        hermes_home.trim().to_string()
    };
    let clean_launcher = if launcher_path.trim().is_empty() {
        default_launcher_for(Path::new(&clean_home))
            .to_string_lossy()
            .to_string()
    } else {
        launcher_path.trim().to_string()
    };
    let cfg = StoredGatewayConfig {
        hermes_home: clean_home.clone(),
        launcher_path: clean_launcher.clone(),
    };
    let raw = serde_json::to_string_pretty(&cfg).map_err(|e| e.to_string())?;
    fs::write(app_data_dir.join("gateway-config.json"), raw).map_err(|e| e.to_string())?;

    // Reset cached endpoint & fingerprint so next probe uses new config
    let _ = fs::remove_file(gateway_cache::cache_path(app_data_dir));
    if let Ok(mut guard) = state.lock() {
        guard.endpoint = None;
        guard.python_exe = None;
        guard.repo_root = None;
        guard.override_home = Some(clean_home);
        guard.override_launcher = Some(clean_launcher);
    }
    Ok(cfg)
}

pub fn resolve_paths(state: &SharedHarnessState, app_data_dir: &Path) -> (PathBuf, PathBuf) {
    if let Ok(guard) = state.lock() {
        if let (Some(h), Some(l)) = (&guard.override_home, &guard.override_launcher) {
            return (PathBuf::from(h), PathBuf::from(l));
        }
    }
    let cfg = load_gateway_config(app_data_dir);
    (PathBuf::from(cfg.hermes_home), PathBuf::from(cfg.launcher_path))
}

pub fn resolve_repo_root(home: &Path) -> PathBuf {
    let candidate = home.join("hermes-agent");
    if candidate.join("hermes_cli").join("main.py").is_file() {
        return candidate;
    }
    std::env::current_dir().unwrap_or_else(|_| home.to_path_buf())
}

pub(crate) fn hidden_command(program: &Path) -> Command {
    let cmd = Command::new(program);
    #[cfg(feature = "private-preview")]
    let cmd = {
        let mut cmd = cmd;
        cmd.env_clear();
        for key in ["SYSTEMROOT", "SYSTEMDRIVE", "PATH", "WINDIR", "PATHEXT", "COMSPEC",
            "PROCESSOR_ARCHITECTURE", "LOCALAPPDATA", "APPDATA", "USERPROFILE", "PROGRAMDATA",
            "PROGRAMFILES", "PROGRAMFILES(X86)", "NUMBER_OF_PROCESSORS"] {
            if let Some(value) = std::env::var_os(key) {
                cmd.env(key, value);
            }
        }
        cmd.current_dir(env!("HERMES_PREVIEW_REPO"))
            .env("TEMP", env!("HERMES_PREVIEW_HOME"))
            .env("TMP", env!("HERMES_PREVIEW_HOME"))
            .env("HERMES_NO_UPDATE_CHECK", "1")
            .env("PYTHONUTF8", "1")
            .env("PYTHONDONTWRITEBYTECODE", "1");
        cmd
    };
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let mut cmd = cmd;
        cmd.creation_flags(CREATE_NO_WINDOW);
        return cmd;
    }
    #[cfg(not(target_os = "windows"))]
    {
        cmd
    }
}

fn probe_health_sync(api_origin: &str) -> bool {
    // A blocking reqwest client cannot be dropped inside a Tauri async command.
    std::thread::scope(|scope| scope.spawn(|| check_health(api_origin)).join().unwrap_or(false))
}

fn check_health(api_origin: &str) -> bool {
    let Ok(client) = reqwest::blocking::Client::builder()
        .no_proxy()
        .timeout(Duration::from_millis(700))
        .build()
    else {
        return false;
    };
    client
        .get(format!("{}/api/health", api_origin.trim_end_matches('/')))
        .send()
        .map(|r| r.status().is_success())
        .unwrap_or(false)
}

pub fn ensure_endpoint(
    state: &SharedHarnessState,
    app_data_dir: &Path,
    force_refresh: bool,
) -> Result<(HarnessEndpoint, String, u64), String> {
    let started = Instant::now();
    let (home, launcher) = resolve_paths(state, app_data_dir);
    let launcher_str = launcher.to_string_lossy().to_string();

    if !force_refresh {
        if let Ok(guard) = state.lock() {
            if let Some(ep) = guard.endpoint.clone() {
                return Ok((ep, launcher_str, started.elapsed().as_millis() as u64));
            }
        }

        // Fast path: check disk fingerprint cache + /api/health before spawning `hermes gateway ensure`
        let cache_file = gateway_cache::cache_path(app_data_dir);
        if let Some(cached) = gateway_cache::load_valid_cache(&cache_file, &launcher) {
            if let (Some(origin), Some(pid), Some(iid)) =
                (cached.api_origin, cached.profile_id, cached.instance_id)
            {
                if Path::new(&pid) == home && probe_health_sync(&origin) {
                    let ep = HarnessEndpoint {
                        api_origin: origin,
                        profile_id: pid,
                        instance_id: iid,
                        runtime_protocol: cached.runtime_protocol.unwrap_or(1),
                        control_home: cached.control_home,
                    };
                    if let Ok(mut guard) = state.lock() {
                        guard.endpoint = Some(ep.clone());
                        if let Some(py) = cached.python_exe {
                            guard.python_exe = Some(py);
                        }
                        guard.repo_root = Some(resolve_repo_root(&home).to_string_lossy().to_string());
                    }
                    return Ok((ep, launcher_str, started.elapsed().as_millis() as u64));
                }
            }
        }
    }

    let mut command = hidden_command(&launcher);
    #[cfg(feature = "private-preview")]
    command.args(["-m", "hermes_cli.main"]);
    let output = command
        .args(["gateway", "ensure", "--json"])
        .env("HERMES_HOME", &home)
        .env("GATEWAY_ASYNC_PLATFORM_CONNECT", "1")
        .output()
        .map_err(|e| format!("Failed to run {}: {}", launcher_str, e))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let stdout = String::from_utf8_lossy(&output.stdout);
        return Err(format!("hermes gateway ensure failed: {} {}", stderr.trim(), stdout.trim()));
    }

    let parsed: Value = serde_json::from_slice(&output.stdout)
        .map_err(|e| format!("Invalid JSON from gateway ensure: {}", e))?;
    let ep_val = parsed
        .get("endpoint")
        .ok_or_else(|| format!("Gateway not ready: {}", parsed))?;

    let ep = HarnessEndpoint {
        api_origin: ep_val
            .get("api_origin")
            .and_then(|v| v.as_str())
            .ok_or_else(|| "Missing api_origin in gateway ensure".to_string())?
            .to_string(),
        profile_id: ep_val
            .get("profile_id")
            .and_then(|v| v.as_str())
            .unwrap_or_else(|| home.to_str().unwrap_or(""))
            .to_string(),
        instance_id: ep_val
            .get("instance_id")
            .and_then(|v| v.as_str())
            .ok_or_else(|| "Missing instance_id in gateway ensure".to_string())?
            .to_string(),
        runtime_protocol: ep_val
            .get("runtime_protocol")
            .and_then(|v| v.as_i64())
            .unwrap_or(1),
        control_home: ep_val
            .get("control_home")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string()),
    };

    if Path::new(&ep.profile_id) != home {
        return Err("Gateway 档案与当前目录不匹配".into());
    }
    // The launcher may return before the HTTP listener responds on cold starts.
    let deadline = Instant::now() + Duration::from_secs(12);
    while !probe_health_sync(&ep.api_origin) {
        if Instant::now() >= deadline {
            return Err("本机网关启动后未响应，请重试".into());
        }
        std::thread::sleep(Duration::from_millis(250));
    }
    if let Ok(mut guard) = state.lock() {
        guard.endpoint = Some(ep.clone());
        guard.repo_root = Some(resolve_repo_root(&home).to_string_lossy().to_string());
    }

    if let Some((mtime_secs, file_size)) = gateway_cache::file_fingerprint(&launcher) {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let py_cached = state.lock().ok().and_then(|g| g.python_exe.clone());
        let _ = gateway_cache::save_cache(
            &gateway_cache::cache_path(app_data_dir),
            &gateway_cache::LauncherFingerprintCache {
                launcher_path: launcher_str.clone(),
                mtime_secs,
                file_size,
                python_exe: py_cached,
                api_origin: Some(ep.api_origin.clone()),
                profile_id: Some(ep.profile_id.clone()),
                instance_id: Some(ep.instance_id.clone()),
                runtime_protocol: Some(ep.runtime_protocol),
                control_home: ep.control_home.clone(),
                updated_at: now,
            },
        );
    }

    Ok((ep, launcher_str, started.elapsed().as_millis() as u64))
}

pub(crate) fn resolve_python_exe(
    state: &SharedHarnessState,
    app_data_dir: &Path,
    home: &Path,
    launcher: &Path,
) -> Result<(String, String), String> {
    if let Ok(guard) = state.lock() {
        if let (Some(py), Some(root)) = (guard.python_exe.clone(), guard.repo_root.clone()) {
            return Ok((py, root));
        }
    }

    #[cfg(feature = "private-preview")]
    if launcher == Path::new(env!("HERMES_PREVIEW_PYTHON")) {
        return Ok((env!("HERMES_PREVIEW_PYTHON").into(), env!("HERMES_PREVIEW_REPO").into()));
    }
    let output = hidden_command(launcher)
        .arg("--print-runtime-command")
        .env("HERMES_HOME", home)
        .output()
        .map_err(|e| format!("Failed to resolve Hermes Python runtime: {}", e))?;

    if !output.status.success() {
        return Err(format!(
            "launcher --print-runtime-command exited with {:?}",
            output.status.code()
        ));
    }

    let arr: Vec<String> = serde_json::from_slice(&output.stdout)
        .map_err(|e| format!("Invalid runtime command JSON: {}", e))?;
    let py = arr
        .first()
        .cloned()
        .ok_or_else(|| "Empty runtime command from launcher".to_string())?;
    let root = resolve_repo_root(home).to_string_lossy().to_string();

    if let Ok(mut guard) = state.lock() {
        guard.python_exe = Some(py.clone());
        guard.repo_root = Some(root.clone());
    }

    // Persist python_exe into fingerprint cache
    let cache_file = gateway_cache::cache_path(app_data_dir);
    if let Some(mut entry) = gateway_cache::load_valid_cache(&cache_file, launcher) {
        entry.python_exe = Some(py.clone());
        let _ = gateway_cache::save_cache(&cache_file, &entry);
    }

    Ok((py, root))
}

const MINT_TICKET_PY: &str = r#"
import json, sys
from pathlib import Path
from types import SimpleNamespace
from hermes_cli.gateway_client import _session_ticket
req = json.loads(sys.stdin.read())
ep = SimpleNamespace(
    profile_id=req['profile_id'],
    instance_id=req['instance_id'],
    runtime_protocol=req['runtime_protocol'],
    control_home=req.get('control_home'),
)
purpose = req['purpose']
ticket = _session_ticket(Path(ep.profile_id), ep, purpose=purpose, scope='host' if purpose == 'interactive' else None)
print(json.dumps({'ticket': ticket}), flush=True)
"#;

pub fn invalidate_endpoint(state: &SharedHarnessState, app_data_dir: &Path) {
    let _ = fs::remove_file(gateway_cache::cache_path(app_data_dir));
    if let Ok(mut guard) = state.lock() {
        guard.endpoint = None;
    }
}

pub fn ensure_endpoint_and_ticket(
    state: &SharedHarnessState,
    app_data_dir: &Path,
    purpose: &str,
) -> Result<(HarnessEndpoint, String), String> {
    let (ep, _, _) = ensure_endpoint(state, app_data_dir, false)?;
    match mint_ticket(state, app_data_dir, &ep, purpose) {
        Ok(ticket) => Ok((ep, ticket)),
        Err(_) => {
            // Cached endpoint may be stale after a gateway restart (new port / instance_id).
            // Invalidate cache, force-refresh endpoint, and retry minting once.
            invalidate_endpoint(state, app_data_dir);
            let (fresh_ep, _, _) = ensure_endpoint(state, app_data_dir, true)?;
            let ticket = mint_ticket(state, app_data_dir, &fresh_ep, purpose)?;
            Ok((fresh_ep, ticket))
        }
    }
}

pub fn mint_ticket(
    state: &SharedHarnessState,
    app_data_dir: &Path,
    ep: &HarnessEndpoint,
    purpose: &str,
) -> Result<String, String> {
    let (home, launcher) = resolve_paths(state, app_data_dir);
    let (python_exe, repo_root) = resolve_python_exe(state, app_data_dir, &home, &launcher)?;

    let payload = serde_json::json!({
        "profile_id": ep.profile_id,
        "instance_id": ep.instance_id,
        "runtime_protocol": ep.runtime_protocol,
        "control_home": ep.control_home,
        "purpose": purpose,
    })
    .to_string();

    use std::io::Write;
    use std::process::Stdio;
    let mut child = hidden_command(Path::new(&python_exe))
        .args(["-P", "-u", "-c", MINT_TICKET_PY])
        .env("HERMES_HOME", &ep.profile_id)
        .env("PYTHONPATH", &repo_root)
        .env("PYTHONUTF8", "1")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Failed to spawn ticket mint helper: {}", e))?;

    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(payload.as_bytes())
            .map_err(|e| format!("Failed writing ticket payload: {}", e))?;
    }

    let out = child
        .wait_with_output()
        .map_err(|e| format!("Failed waiting for ticket helper: {}", e))?;

    if !out.status.success() {
        return Err(format!(
            "Ticket mint failed: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }

    let parsed: Value = serde_json::from_slice(&out.stdout)
        .map_err(|e| format!("Invalid ticket JSON: {}", e))?;
    parsed
        .get("ticket")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .ok_or_else(|| "Missing ticket in response".to_string())
}

#[cfg(all(test, feature = "private-preview"))]
#[test]
#[ignore = "requires disposable Gateway and installed Hermes Python"]
fn preview_gateway_ticket() {
    let dir = Path::new(env!("HERMES_PREVIEW_HOME"));
    let state = Mutex::new(HarnessState::default());
    let (ep, _, _) = ensure_endpoint(&state, dir, true).expect("isolated gateway");
    assert_eq!(Path::new(&ep.profile_id), dir);
    assert!(probe_health_sync(&ep.api_origin));
    assert!(mint_ticket(&state, dir, &ep, "interactive").is_ok());
}
