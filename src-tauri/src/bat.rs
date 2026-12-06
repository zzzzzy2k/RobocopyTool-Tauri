//! 导出 .bat：把当前命令固化成可双击的批处理。
//!
//! 两个必须做对的细节：
//! 1. **编码必须是 GBK**。中文路径写进 UTF-8 的 bat 后，cmd 按 936 解析会变成乱码；
//!    而 cmd 读 bat 文件的动作发生在 `chcp` 生效之前，所以「UTF-8 bat + chcp 65001」也行不通。
//! 2. **`%` 要转义成 `%%`**，否则路径里的 `%` 会被当成变量引用吃掉。
//! 3. 行尾必须 CRLF —— 只有 LF 的 bat 在 cmd 里会整行吞掉。

use std::path::Path;

use encoding_rs::GBK;

/// 含空白就加引号（与前端 `formatCmd` 的规则保持一致）。
fn quote_arg(s: &str) -> String {
    if s.contains(' ') || s.contains('\t') {
        format!("\"{s}\"")
    } else {
        s.to_string()
    }
}

/// bat 里 `%` 是变量前缀，必须写成 `%%`。
fn escape_percent(s: &str) -> String {
    s.replace('%', "%%")
}

/// 生成 bat 文本（CRLF 行尾）。
pub fn render_bat(args: &[String]) -> String {
    let cmd = format!(
        "robocopy {}",
        args.iter()
            .map(|a| quote_arg(a))
            .collect::<Vec<_>>()
            .join(" ")
    );
    let lines = [
        "@echo off".to_string(),
        "chcp 936 >NUL".to_string(),
        escape_percent(&cmd),
        "set \"RC=%ERRORLEVEL%\"".to_string(),
        "echo.".to_string(),
        "echo robocopy exit code = %RC%".to_string(),
        "pause".to_string(),
        "exit /b %RC%".to_string(),
    ];
    lines.join("\r\n") + "\r\n"
}

/// 写出 bat 文件，返回落盘路径。目标目录不存在时自动创建。
#[tauri::command]
pub fn export_bat(path: String, args: Vec<String>) -> Result<String, String> {
    if args.is_empty() {
        return Err("当前没有可导出的命令".into());
    }
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("导出路径为空".into());
    }
    let target = Path::new(trimmed);
    if let Some(dir) = target.parent() {
        if !dir.as_os_str().is_empty() && !dir.exists() {
            std::fs::create_dir_all(dir).map_err(|e| format!("创建目录失败：{e}"))?;
        }
    }

    let text = render_bat(&args);
    let (bytes, _enc, _had_errors) = GBK.encode(&text);
    std::fs::write(target, bytes.as_ref()).map_err(|e| format!("写入 bat 失败：{e}"))?;
    Ok(target.display().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> Vec<String> {
        vec![
            r"C:\源 目录".into(),
            r"D:\目标".into(),
            "*.*".into(),
            "/E".into(),
            "/MT:8".into(),
        ]
    }

    #[test]
    fn bat_uses_crlf() {
        let text = render_bat(&sample());
        assert!(text.contains("\r\n"), "必须 CRLF");
        assert!(!text.replace("\r\n", "").contains('\n'), "不能有裸 LF");
    }

    #[test]
    fn bat_quotes_paths_with_space() {
        let text = render_bat(&sample());
        assert!(text.contains("\"C:\\源 目录\""), "{text}");
    }

    #[test]
    fn bat_escapes_percent() {
        let args = vec![r"C:\100%备份".into(), r"D:\out".into()];
        let text = render_bat(&args);
        assert!(text.contains("100%%备份"), "路径里的 % 必须转义：{text}");
    }

    #[test]
    fn bat_keeps_exit_code_lines_literal() {
        let text = render_bat(&sample());
        // 这两行是给用户看的，不能被转义成 %%%%RC%%%%
        assert!(text.contains("set \"RC=%ERRORLEVEL%\""));
        assert!(text.contains("exit /b %RC%"));
    }

    #[test]
    fn gbk_encodes_chinese_path() {
        let text = render_bat(&sample());
        let (bytes, _, _) = GBK.encode(&text);
        // "源" 的 GBK 是 D4 B4
        assert!(bytes.windows(2).any(|w| w == [0xD4, 0xB4]));
    }

    #[test]
    fn export_rejects_empty_args() {
        assert!(export_bat("x.bat".into(), vec![]).is_err());
    }
}
