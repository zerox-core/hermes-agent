use serde::Serialize;
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BotHome {
    name: String,
    kind: &'static str,
    channels: Vec<String>,
    reports: &'static str,
    directory: Option<String>,
}

fn valid_name(name: &str) -> bool {
    let stem = name.trim_end_matches(|c: char| c.is_ascii_digit());
    matches!(name.len(), 1..=48)
        && name.as_bytes()[0].is_ascii_alphanumeric()
        && name
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'-' | b'_'))
        && !matches!(
            name,
            "default" | "profiles" | "current" | "con" | "prn" | "aux" | "nul"
        )
        && !matches!(stem, "com" | "lpt")
}

fn regular(path: &Path, directory: bool) -> bool {
    let Ok(m) = path.symlink_metadata() else {
        return false;
    };
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if m.file_attributes() & 0x400 != 0 {
            return false;
        }
    }
    if directory {
        m.is_dir()
    } else {
        m.is_file()
    }
}

// Return only known channel labels. Gateway snapshots can also contain process
// arguments, identifiers and provider diagnostics, none of which belong in IPC.
fn snapshot(home: &Path) -> Option<Value> {
    let file = home.join("gateway_state.json");
    if !regular(&file, false) || file.metadata().ok()?.len() > 2_000_000 {
        return None;
    }
    let data: Value = serde_json::from_slice(&fs::read(file).ok()?).ok()?;
    if let Some(recorded) = data.get("hermes_home").and_then(Value::as_str) {
        if Path::new(recorded).canonicalize().ok()? != home.canonicalize().ok()? {
            return None;
        }
    }
    data.get("platforms")?.as_object()?;
    Some(data)
}

fn channels(data: Option<&Value>, prefix: Option<&str>) -> Vec<String> {
    let mut names = Vec::new();
    if let Some(rows) = data.and_then(|v| v["platforms"].as_object()) {
        for (id, record) in rows {
            let (profile, platform) = match id.split_once(':') {
                Some((p, platform)) => (Some(p), platform),
                None => (None, id.as_str()),
            };
            if profile != prefix {
                continue;
            }
            let label = match platform {
                "feishu" | "lark" => "飞书",
                "wechat" | "weixin" | "wecom" => "微信",
                "telegram" => "Telegram",
                "whatsapp" => "WhatsApp",
                "discord" => "Discord",
                "slack" => "Slack",
                "api_server" | "webhook" => "接口",
                _ => "其他渠道",
            };
            let state = if record["state"] == "connected" {
                "已连接"
            } else {
                "未确认"
            };
            names.push(format!("{label} · {state}"));
        }
    }
    names
}

fn row(home: &Path, name: &str, kind: &'static str, root: Option<&Value>) -> BotHome {
    let own = snapshot(home);
    let mut labels = channels(own.as_ref(), None);
    if kind == "named" {
        let shared = channels(root, Some(name));
        if !shared.is_empty() {
            labels = shared;
        }
    }
    let reports = if !labels.is_empty() {
        "reported"
    } else if own.is_some() {
        "empty"
    } else if home.join("gateway_state.json").exists() {
        "invalid"
    } else {
        "missing"
    };
    BotHome {
        name: name.to_string(),
        kind,
        reports,
        channels: labels,
        directory: (kind == "independent").then(|| home.to_string_lossy().into_owned()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_home(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "bot-{tag}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir(&dir).unwrap();
        let home = dir.join("primary");
        fs::create_dir(&home).unwrap();
        home
    }

    #[test]
    fn extracts_only_channel_labels_by_profile() {
        let home = test_home("view");
        fs::create_dir_all(home.join("profiles/work")).unwrap();
        fs::write(home.join("gateway_state.json"), r#"{"platforms":{"feishu":{"state":"connected","error_message":"PRIVATE"},"work:wechat":{"state":"connected"},"hidden:other":{}}}"#).unwrap();
        let rows = list(&home).unwrap();
        assert_eq!(rows[0].channels, ["飞书 · 已连接"]);
        assert_eq!(rows[1].channels, ["微信 · 已连接"]);
        assert!(!serde_json::to_string(&rows).unwrap().contains("PRIVATE"));
        fs::write(
            home.join("gateway_state.json"),
            r#"{"hermes_home":"elsewhere","platforms":{}}"#,
        )
        .unwrap();
        assert_eq!(list(&home).unwrap()[0].reports, "invalid");
        fs::remove_dir_all(home.parent().unwrap()).unwrap();
    }

    #[test]
    fn creates_empty_and_does_not_replace() {
        let home = test_home("empty");
        fs::write(home.join("auth.json"), "{}").unwrap();
        for bad in [
            "",
            "default",
            "con",
            "com1",
            "a:b",
            "../escape",
            "a/b",
            r"a\b",
        ] {
            assert!(create(&home, bad).is_err());
        }
        create(&home, "guest-1").unwrap();
        assert!(create(&home, "guest-1").is_err());
        let directory = homes_dir(&home).unwrap().join("guest-1");
        assert_eq!(fs::read_dir(&directory).unwrap().count(), 1);
        assert_eq!(list(&home).unwrap()[1].kind, "independent");
        fs::remove_dir_all(home.parent().unwrap()).unwrap();
    }

    #[cfg(feature = "private-preview")]
    #[test]
    fn installed_hermes_checks_two_separate_roots() {
        let home = test_home("runtime");
        for name in ["guest", "work"] {
            create(&home, name).unwrap();
            assert_eq!(
                check(
                    &home,
                    name,
                    env!("HERMES_PREVIEW_PYTHON"),
                    env!("HERMES_PREVIEW_REPO")
                ),
                Ok(true)
            );
        }
        fs::remove_dir_all(home.parent().unwrap()).unwrap();
    }
}

fn homes_dir(home: &Path) -> Result<PathBuf, String> {
    let leaf = home
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or("档案目录不可用")?;
    // Keep each root outside the private profile's tree and its exports.
    Ok(home.with_file_name(format!("{leaf}-bot-homes")))
}

fn children(dir: &Path) -> Result<Vec<PathBuf>, String> {
    if !dir.try_exists().map_err(|_| "无法检查档案目录")? {
        return Ok(Vec::new());
    }
    if !regular(dir, true) {
        return Err("档案目录不可用或为链接".into());
    }
    let mut paths = Vec::new();
    for entry in fs::read_dir(dir).map_err(|_| "无法读取档案目录")? {
        let path = entry.map_err(|_| "无法检查档案")?.path();
        if regular(&path, true) {
            paths.push(path);
        }
    }
    paths.sort();
    Ok(paths)
}

pub fn list(home: &Path) -> Result<Vec<BotHome>, String> {
    if !regular(home, true) {
        return Err("当前档案目录不可用".into());
    }
    let root = snapshot(home);
    let mut rows = vec![row(home, "default", "current", None)];
    for (dir, kind) in [
        (home.join("profiles"), "named"),
        (homes_dir(home)?, "independent"),
    ] {
        for child in children(&dir)? {
            let Some(name) = child.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            if kind == "independent" && !regular(&child.join(".assistant-bot-home"), false) {
                continue;
            }
            if name.starts_with('.') {
                continue;
            }
            rows.push(row(&child, name, kind, root.as_ref()));
        }
    }
    Ok(rows)
}

pub fn create(home: &Path, name: &str) -> Result<(), String> {
    if !valid_name(name) {
        return Err("档案名称无效或已保留".into());
    }
    if !regular(home, true)
        || home
            .parent()
            .and_then(Path::file_name)
            .is_some_and(|p| p == "profiles")
    {
        return Err("请从主档案创建独立目录".into());
    }
    if list(home)?
        .iter()
        .any(|row| row.name.eq_ignore_ascii_case(name))
    {
        return Err("档案名称已存在".into());
    }
    let dir = homes_dir(home)?;
    if !dir.exists() {
        fs::create_dir(&dir).map_err(|_| "无法创建 Bot 目录")?;
    }
    if !regular(&dir, true) {
        return Err("Bot 目录不可用".into());
    }
    let target = dir.join(name);
    fs::create_dir(&target).map_err(|_| "目录已存在或无法写入")?;
    fs::File::create_new(target.join(".assistant-bot-home")).map_err(|_| "无法写入独立目录标记")?;
    Ok(())
}

pub fn check(home: &Path, name: &str, python: &str, repo: &str) -> Result<bool, String> {
    let parent = homes_dir(home)?;
    let dir = parent.join(name);
    if !valid_name(name)
        || !regular(&parent, true)
        || !regular(&dir, true)
        || !regular(&dir.join(".assistant-bot-home"), false)
    {
        return Err("独立目录无效".into());
    }
    for (path, folder) in [
        ("memories", true),
        ("memories/USER.md", false),
        ("memories/MEMORY.md", false),
        ("auth.json", false),
        ("state.db", false),
        (".env", false),
    ] {
        let file = dir.join(path);
        match file.symlink_metadata() {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
            Ok(_) if regular(&file, folder) => (),
            _ => return Ok(false),
        }
    }
    // A fresh interpreter is required; Hermes pins the process home during import.
    let output = crate::hermes_harness::hidden_command(Path::new(python))
        .env_clear()
        .envs(std::env::vars_os().filter(|(k, _)| {
            matches!(
                k.to_string_lossy().to_uppercase().as_str(),
                "SYSTEMROOT"
                    | "WINDIR"
                    | "USERPROFILE"
                    | "HOME"
                    | "LOCALAPPDATA"
                    | "APPDATA"
                    | "PATH"
                    | "TEMP"
                    | "TMP"
            )
        }))
        .env("HERMES_HOME", &dir)
        .env("PYTHONPATH", repo)
        .env("PYTHONUTF8", "1")
        .args([
            "-B",
            "-P",
            "-c",
            r#"
import sys
from pathlib import Path
from hermes_constants import get_hermes_home, get_default_hermes_root
from hermes_cli.auth import _global_auth_file_path
expected = Path(sys.argv[1]).resolve()
ok = get_hermes_home().resolve() == get_default_hermes_root().resolve() == expected
sys.exit(0 if ok and _global_auth_file_path() is None else 3)
"#,
        ])
        .arg(dir)
        .output()
        .map_err(|_| "无法运行本机 Hermes")?;
    match output.status.code() {
        Some(0) => Ok(true),
        Some(3) => Ok(false),
        _ => Err("当前版本无法核验".into()),
    }
}
