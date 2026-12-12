use crate::{hermes_harness, local_workspace};
use serde_json::{json, Value};
use std::io::Write;
use std::path::Path;
use std::process::Stdio;

const READER: &str = include_str!("workspace_digest.py");

fn project_path(home: &str, id: &str) -> Result<String, String> {
    let entries = local_workspace::list_projects(home).map_err(|_| "无法读取项目列表")?;
    let mut matches = entries.iter().filter(|p| p.id == id);
    let row = matches.next().ok_or("项目已不存在")?;
    if matches.next().is_some() || row.archived || row.path.is_empty() || id.is_empty() {
        return Err("项目不可用".into());
    }
    Ok(row.path.clone())
}

pub fn read(
    home: &str,
    id: &str,
    expected_path: &str,
    hours: u32,
    codex: bool,
    tasks: bool,
    python: &str,
) -> Result<Value, String> {
    if !matches!(hours, 0 | 24 | 168) || (tasks && !codex) {
        return Err("时间范围无效".into());
    }
    let path = project_path(home, id)?;
    if path != expected_path {
        return Err("项目目录已变更".into());
    }
    let db_home = if codex {
        std::env::var_os("CODEX_HOME")
            .map(std::path::PathBuf::from)
            .or_else(|| {
                std::env::var_os("USERPROFILE")
                    .or_else(|| std::env::var_os("HOME"))
                    .map(|p| std::path::PathBuf::from(p).join(".codex"))
            })
    } else {
        None
    };
    let input = json!({"path": path, "hours": hours, "codex": db_home, "tasks": tasks});
    let mut child = hermes_harness::hidden_command(Path::new(python))
        .env_clear()
        .envs(std::env::vars_os().filter(|(key, _)| {
            matches!(
                key.to_string_lossy().to_ascii_uppercase().as_str(),
                "PATH" | "SYSTEMROOT" | "WINDIR"
            )
        }))
        .args(["-I", "-S", "-B", "-X", "utf8", "-c", READER])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "无法启动本机摘要")?;
    let sent = child
        .stdin
        .take()
        .ok_or("输入不可用")?
        .write_all(input.to_string().as_bytes());
    let output = child.wait_with_output().map_err(|_| "检查未完成")?;
    if sent.is_err() || !output.status.success() {
        return Err("检查未完成".into());
    }
    if project_path(home, id)? != path {
        return Err("项目目录已变更".into());
    }
    serde_json::from_slice(&output.stdout).map_err(|_| "摘要不可用".into())
}
