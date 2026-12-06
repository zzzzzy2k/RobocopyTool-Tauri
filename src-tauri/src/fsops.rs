//! 文件系统相关的轻量查询/操作。
//!
//! 只做三件 UI 需要的小事：判断路径状态、建目录、写配置文件。

use std::path::Path;

use serde::Serialize;

#[derive(Clone, Serialize)]
pub struct PathInfo {
    pub path: String,
    pub exists: bool,
    pub is_dir: bool,
}

/// 批量探测路径是否存在、是否为目录（用于输入框旁边的状态徽章）。
#[tauri::command]
pub fn probe_paths(paths: Vec<String>) -> Vec<PathInfo> {
    paths
        .into_iter()
        .map(|p| {
            let trimmed = p.trim();
            let (exists, is_dir) = if trimmed.is_empty() {
                (false, false)
            } else {
                let path = Path::new(trimmed);
                (path.exists(), path.is_dir())
            };
            PathInfo {
                path: p,
                exists,
                is_dir,
            }
        })
        .collect()
}

/// 创建目录（含多级父目录）。目标已存在时视为成功。
#[tauri::command]
pub fn create_dir(path: String) -> Result<(), String> {
    let p = path.trim();
    if p.is_empty() {
        return Err("目录路径为空".into());
    }
    std::fs::create_dir_all(p).map_err(|e| format!("创建目录失败：{e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_path_is_not_a_dir() {
        let info = probe_paths(vec!["   ".into()]).pop().unwrap();
        assert!(!info.exists);
        assert!(!info.is_dir);
    }

    #[test]
    fn windows_dir_is_detected() {
        let root = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into());
        let info = probe_paths(vec![root]).pop().unwrap();
        assert!(info.exists);
        assert!(info.is_dir);
    }

    #[test]
    fn create_dir_rejects_empty() {
        assert!(create_dir("  ".into()).is_err());
    }
}
