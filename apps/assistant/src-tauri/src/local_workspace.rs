use base64::Engine;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalMemoryEntry {
    pub id: String,
    pub scope: String,
    pub title: String,
    pub content: String,
    pub path: String,
    pub updated_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArchiveDocEntry {
    pub name: String,
    pub path: String,
    pub updated_at: u64,
    pub size: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectEntry {
    pub id: String,
    pub name: String,
    pub path: String,
    #[serde(default = "default_true")]
    pub cloud_memory_enabled: bool,
    #[serde(default)]
    pub created_at: u64,
    #[serde(default)]
    pub archived: bool,
}

fn default_true() -> bool {
    true
}

fn sanitize_slug(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.' || c > '\u{7f}' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let trimmed = cleaned.trim_matches(|c| c == '.' || c == '_' || c == ' ');
    if trimmed.is_empty() {
        "default".to_string()
    } else {
        trimmed.chars().take(64).collect()
    }
}

fn modified_epoch(path: &Path) -> u64 {
    fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

pub fn read_soul_md(hermes_home: &str) -> Result<String, String> {
    let p = PathBuf::from(hermes_home).join("SOUL.md");
    if !p.exists() {
        return Ok(String::new());
    }
    fs::read_to_string(&p).map_err(|e| format!("Failed to read SOUL.md: {e}"))
}

pub fn write_soul_md(hermes_home: &str, content: &str) -> Result<(), String> {
    let home = PathBuf::from(hermes_home);
    fs::create_dir_all(&home).map_err(|e| e.to_string())?;
    let p = home.join("SOUL.md");
    fs::write(&p, content).map_err(|e| format!("Failed to write SOUL.md: {e}"))
}

pub fn list_memories(hermes_home: &str, project_slug: Option<&str>) -> Result<Vec<LocalMemoryEntry>, String> {
    let mem_root = PathBuf::from(hermes_home).join("memories");
    fs::create_dir_all(&mem_root).map_err(|e| e.to_string())?;

    let mut out = Vec::new();

    if let Ok(rd) = fs::read_dir(&mem_root) {
        for entry in rd.flatten() {
            let path = entry.path();
            if path.is_file() {
                let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("");
                if ext.eq_ignore_ascii_case("md") || ext.eq_ignore_ascii_case("txt") {
                    let title = path
                        .file_name()
                        .and_then(|n| n.to_str())
                        .unwrap_or("memory.md")
                        .to_string();
                    let content = fs::read_to_string(&path).unwrap_or_default();
                    out.push(LocalMemoryEntry {
                        id: format!("global:{title}"),
                        scope: "global".to_string(),
                        title,
                        content,
                        path: path.to_string_lossy().to_string(),
                        updated_at: modified_epoch(&path),
                    });
                }
            }
        }
    }

    if let Some(slug) = project_slug.filter(|s| !s.trim().is_empty()) {
        let safe = sanitize_slug(slug);
        let proj_dir = mem_root.join("projects");
        let _ = fs::create_dir_all(&proj_dir);
        let proj_file = proj_dir.join(format!("{safe}.md"));
        if proj_file.exists() {
            let content = fs::read_to_string(&proj_file).unwrap_or_default();
            out.push(LocalMemoryEntry {
                id: format!("project:{safe}"),
                scope: "project".to_string(),
                title: format!("{safe}.md"),
                content,
                path: proj_file.to_string_lossy().to_string(),
                updated_at: modified_epoch(&proj_file),
            });
        }
    }

    out.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    Ok(out)
}

pub fn append_memory(
    hermes_home: &str,
    scope: &str,
    project_slug: Option<&str>,
    note: &str,
) -> Result<LocalMemoryEntry, String> {
    let mem_root = PathBuf::from(hermes_home).join("memories");
    fs::create_dir_all(&mem_root).map_err(|e| e.to_string())?;

    let target = if scope == "project" {
        let safe = sanitize_slug(project_slug.unwrap_or("default"));
        let proj_dir = mem_root.join("projects");
        fs::create_dir_all(&proj_dir).map_err(|e| e.to_string())?;
        proj_dir.join(format!("{safe}.md"))
    } else {
        mem_root.join("MEMORY.md")
    };

    let existing = fs::read_to_string(&target).unwrap_or_default();
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let line = format!("- {}", note.trim());
    let next = if existing.trim().is_empty() {
        format!("# 记忆笔记\n\n{line}\n")
    } else {
        format!("{}\n{line}\n", existing.trim_end())
    };
    fs::write(&target, &next).map_err(|e| format!("Failed to save memory: {e}"))?;

    let title = target
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("MEMORY.md")
        .to_string();
    Ok(LocalMemoryEntry {
        id: format!("{scope}:{title}"),
        scope: scope.to_string(),
        title,
        content: next,
        path: target.to_string_lossy().to_string(),
        updated_at: now,
    })
}

pub fn list_archive_docs(hermes_home: &str) -> Result<Vec<ArchiveDocEntry>, String> {
    let dir = PathBuf::from(hermes_home).join("assistant_docs");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;

    let mut docs = Vec::new();
    if let Ok(rd) = fs::read_dir(&dir) {
        for entry in rd.flatten() {
            let path = entry.path();
            if path.is_file() {
                let name = path
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("doc.md")
                    .to_string();
                let size = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
                docs.push(ArchiveDocEntry {
                    name,
                    path: path.to_string_lossy().to_string(),
                    updated_at: modified_epoch(&path),
                    size,
                });
            }
        }
    }
    docs.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    Ok(docs)
}

pub fn read_archive_doc(hermes_home: &str, name: &str) -> Result<String, String> {
    let safe = sanitize_slug(name);
    let path = PathBuf::from(hermes_home).join("assistant_docs").join(safe);
    if !path.exists() {
        return Ok(String::new());
    }
    fs::read_to_string(&path).map_err(|e| format!("Failed to read doc: {e}"))
}

pub fn save_archive_doc(hermes_home: &str, name: &str, content: &str) -> Result<ArchiveDocEntry, String> {
    let dir = PathBuf::from(hermes_home).join("assistant_docs");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let mut safe = sanitize_slug(name);
    if !safe.contains('.') {
        safe.push_str(".md");
    }
    let path = dir.join(&safe);
    fs::write(&path, content).map_err(|e| format!("Failed to save doc: {e}"))?;
    Ok(ArchiveDocEntry {
        name: safe,
        path: path.to_string_lossy().to_string(),
        updated_at: modified_epoch(&path),
        size: content.len() as u64,
    })
}

pub fn save_pasted_attachment(
    hermes_home: &str,
    filename: &str,
    base64_data: &str,
) -> Result<String, String> {
    let dir = PathBuf::from(hermes_home).join("assistant_inbox");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let safe = sanitize_slug(filename);
    let target = dir.join(format!("{ts}_{safe}"));
    let stripped = base64_data
        .split_once(",")
        .map(|(_, b)| b)
        .unwrap_or(base64_data);
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(stripped.trim())
        .map_err(|e| format!("Invalid base64 payload: {e}"))?;
    fs::write(&target, bytes).map_err(|e| format!("Failed to save attachment: {e}"))?;
    Ok(target.to_string_lossy().to_string())
}

pub fn list_projects(hermes_home: &str) -> Result<Vec<ProjectEntry>, String> {
    let p = PathBuf::from(hermes_home).join("assistant_projects.json");
    if !p.exists() {
        return Ok(Vec::new());
    }
    let raw = fs::read_to_string(&p).map_err(|e| format!("Failed to read assistant_projects.json: {e}"))?;
    serde_json::from_str::<Vec<ProjectEntry>>(&raw).map_err(|e| format!("Invalid assistant_projects.json: {e}"))
}

pub fn save_projects(hermes_home: &str, projects: Vec<ProjectEntry>) -> Result<Vec<ProjectEntry>, String> {
    let home = PathBuf::from(hermes_home);
    fs::create_dir_all(&home).map_err(|e| e.to_string())?;
    let p = home.join("assistant_projects.json");
    let raw = serde_json::to_string_pretty(&projects).map_err(|e| e.to_string())?;
    fs::write(&p, raw).map_err(|e| format!("Failed to write assistant_projects.json: {e}"))?;
    Ok(projects)
}
