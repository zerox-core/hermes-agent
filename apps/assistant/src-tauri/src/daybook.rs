use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Write;
use std::path::Path;
use std::sync::Mutex;

static WRITE: Mutex<()> = Mutex::new(());

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Entry {
    id: String,
    text: String,
    due: String,
    done_on: Option<String>,
}

#[derive(Default, Serialize, Deserialize)]
pub struct Daybook {
    version: u64,
    items: Vec<Entry>,
}

fn valid_day(value: &str) -> bool {
    value.len() == 10 && value.bytes().enumerate().all(|(i, c)| {
        if i == 4 || i == 7 { c == b'-' } else { c.is_ascii_digit() }
    })
}

pub fn read(home: &Path) -> Result<Daybook, String> {
    let file = home.join("assistant_daybook.json");
    match fs::symlink_metadata(&file) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Daybook::default()),
        Ok(m) if m.is_file() && m.len() <= 8_000_000 => {}
        _ => return Err("清单暂时不可读".into()),
    }
    let bytes = fs::read(file).map_err(|_| "无法读取本机清单")?;
    serde_json::from_slice(&bytes).map_err(|_| "清单格式异常，原文件已保留".into())
}

pub fn save(home: &Path, mut book: Daybook) -> Result<Daybook, String> {
    let _guard = WRITE.lock().map_err(|_| "请重新打开清单")?;
    let mut ids = std::collections::HashSet::new();
    if book.items.len() > 4000 || !book.items.iter().all(|item| {
        !item.id.is_empty() && item.id.len() <= 64 && ids.insert(&item.id)
            && !item.text.trim().is_empty() && item.text.chars().count() <= 240
            && valid_day(&item.due) && item.done_on.as_deref().is_none_or(valid_day)
    }) {
        return Err("请检查清单内容或清理已完成事项".into());
    }
    let temp = home.join(".assistant_daybook.next");
    let mut out = fs::File::create_new(&temp).map_err(|_| "清单正在其他窗口保存，请稍后重试")?;
    let result = (|| {
        if read(home)?.version != book.version {
            return Err("清单已在其他窗口更新，请刷新后重试".to_string());
        }
        book.version = book.version.checked_add(1).ok_or("清单版本异常")?;
        let bytes = serde_json::to_vec(&book).map_err(|_| "无法保存清单")?;
        if bytes.len() > 8_000_000 { return Err("清单过大".into()); }
        out.write_all(&bytes).and_then(|_| out.sync_all()).map_err(|_| "写入失败，原清单已保留")?;
        drop(out);
        fs::rename(&temp, home.join("assistant_daybook.json")).map_err(|_| "清单保存失败")?;
        Ok(book)
    })();
    if result.is_err() { let _ = fs::remove_file(&temp); }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_profiles_separate_and_rejects_stale_writes() {
        let root = std::env::temp_dir().join(format!("zx-daybook-{}", std::process::id()));
        let first = root.join("first");
        let second = root.join("second");
        fs::create_dir_all(&first).unwrap();
        fs::create_dir_all(&second).unwrap();
        let mut book = read(&first).unwrap();
        book.items.push(Entry { id: "1".into(), text: "临时测试".into(), due: "2026-12-14".into(), done_on: None });
        let written = save(&first, book).unwrap();
        assert!(save(&first, Daybook::default()).is_err());
        assert_eq!(read(&first).unwrap().items, written.items);
        assert!(read(&second).unwrap().items.is_empty());
        fs::remove_dir_all(root).unwrap();
    }
}
