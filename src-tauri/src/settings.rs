//! 配置持久化：存在系统的应用配置目录里（不是程序旁边），
//! 这样换目录/更新版本都不会丢上次的路径和参数。

use std::path::PathBuf;

use serde_json::Value;
use tauri::{AppHandle, Manager};

fn settings_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("无法定位配置目录：{e}"))?;
    Ok(dir.join("settings.json"))
}

/// 读取配置。没有文件时返回 None（首次启动，不是错误）。
#[tauri::command]
pub fn load_settings(app: AppHandle) -> Result<Option<Value>, String> {
    let path = settings_path(&app)?;
    if !path.is_file() {
        return Ok(None);
    }
    let text = std::fs::read_to_string(&path)
        .map_err(|e| format!("读取配置失败（{}）：{e}", path.display()))?;
    match serde_json::from_str(&text) {
        Ok(v) => Ok(Some(v)),
        // 配置坏了不该让应用起不来，当成没有配置处理
        Err(_) => Ok(None),
    }
}

/// 保存配置，返回实际落盘路径（界面上可以显示给用户）。
#[tauri::command]
pub fn save_settings(app: AppHandle, data: Value) -> Result<String, String> {
    let path = settings_path(&app)?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| format!("创建配置目录失败：{e}"))?;
    }
    let text = serde_json::to_string_pretty(&data).map_err(|e| format!("序列化配置失败：{e}"))?;
    std::fs::write(&path, text).map_err(|e| format!("写入配置失败：{e}"))?;
    Ok(path.display().to_string())
}

/// 清空配置（界面上的「恢复默认」用）。
#[tauri::command]
pub fn clear_settings(app: AppHandle) -> Result<(), String> {
    let path = settings_path(&app)?;
    if path.is_file() {
        std::fs::remove_file(&path).map_err(|e| format!("删除配置失败：{e}"))?;
    }
    Ok(())
}
