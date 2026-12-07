use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LauncherFingerprintCache {
    pub launcher_path: String,
    pub mtime_secs: u64,
    pub file_size: u64,
    pub endpoint_url: Option<String>,
    pub updated_at: u64,
}

pub fn file_fingerprint(path: &Path) -> Option<(u64, u64)> {
    let meta = fs::metadata(path).ok()?;
    let mtime = meta.modified().ok()?.duration_since(UNIX_EPOCH).ok()?.as_secs();
    Some((mtime, meta.len()))
}

pub fn load_valid_cache(cache_file: &Path) -> Option<LauncherFingerprintCache> {
    let raw = fs::read_to_string(cache_file).ok()?;
    let entry: LauncherFingerprintCache = serde_json::from_str(&raw).ok()?;
    let (mtime, size) = file_fingerprint(Path::new(&entry.launcher_path))?;
    if mtime == entry.mtime_secs && size == entry.file_size {
        Some(entry)
    } else {
        None
    }
}

pub fn save_cache(cache_file: &Path, entry: &LauncherFingerprintCache) -> Result<(), String> {
    if let Some(parent) = cache_file.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let json = serde_json::to_string_pretty(entry).map_err(|e| e.to_string())?;
    fs::write(cache_file, json).map_err(|e| e.to_string())
}

pub fn cache_path(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join("local-gateway-cache.json")
}
