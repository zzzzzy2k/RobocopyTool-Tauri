//! robocopy 输出的字节 → 字符串解码。
//!
//! 中文 Windows 上 robocopy 走控制台 OEM 代码页（GBK/936），英文系统是 437/UTF-8。
//! 这里用「先严格 UTF-8，失败退 GBK；UTF-8 成功但特征可疑时改判 GBK」的策略，
//! 具体为什么不能用天真的「先试 UTF-8」见下方 `decode_bytes` 的注释。

use encoding_rs::GBK;

/// 判断一个字符是否落在 U+0080–U+07FF（GBK 被误当 UTF-8 时的典型落点）。
fn is_latin_extended(c: char) -> bool {
    (0x80..=0x7FF).contains(&(c as u32))
}

fn count_cjk(s: &str) -> usize {
    s.chars()
        .filter(|c| ('\u{4E00}'..='\u{9FFF}').contains(c))
        .count()
}

/// 把一段 robocopy 输出解码成字符串。
///
/// 天真的「先试 UTF-8，失败再退 GBK」在中文 Windows 上会产出一堆假名字符：
/// GBK 的 `目录` = `C4 BF C2 BC`，而 `C4 BF` 恰好是合法的 UTF-8（`Ŀ`），
/// 严格校验根本不会失败，结果就是整片乱码。
///
/// 因此判据是**双重**的（单靠一条都会误伤）：
/// ① UTF-8 解出的非 ASCII 字符**全部**落在 U+0080–U+07FF；
/// ② 同一串用 GBK 解出来能出 ≥2 个 CJK 汉字。
/// 两条同时成立才改判 GBK —— 这样 `café` 这类真 UTF-8 不会被误判（GBK 解不出两个汉字）。
pub fn decode_bytes(raw: &[u8]) -> String {
    match std::str::from_utf8(raw) {
        // 纯 ASCII：两种编码结果一致，直接返回
        Ok(s) if s.is_ascii() => s.to_string(),
        Ok(s) => {
            let all_latin_extended = s
                .chars()
                .filter(|c| !c.is_ascii())
                .all(is_latin_extended);
            if all_latin_extended {
                let (gbk, _, _) = GBK.decode(raw);
                if count_cjk(&gbk) >= 2 {
                    return gbk.into_owned();
                }
            }
            s.to_string()
        }
        // 不是合法 UTF-8，按 GBK 兜底（GBK 几乎什么都能解，最坏是少量替换符）
        Err(_) => GBK.decode(raw).0.into_owned(),
    }
}

/// 清理行尾与进度覆盖符。
///
/// robocopy 用 `\r` 原地刷新百分比，所以一段里可能有多截内容，只留最后一段。
pub fn normalize_line(s: &str) -> String {
    let t = s.trim_end_matches(['\r', '\n']);
    match t.rfind('\r') {
        Some(idx) => t[idx + 1..].to_string(),
        None => t.to_string(),
    }
}

/// 把整块输出按行拆开（给单测和日志统计用）。
#[allow(dead_code)]
pub fn split_lines(raw: &[u8]) -> Vec<String> {
    let text = decode_bytes(raw);
    text.replace('\r', "\n")
        .split('\n')
        .map(normalize_line)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn utf8_passthrough() {
        assert_eq!(decode_bytes("hello 世界".as_bytes()), "hello 世界");
    }

    #[test]
    fn gbk_stat_header() {
        // "目录"：C4 BF 恰好是合法 UTF-8（Ŀ），必须靠双重判据改判
        assert_eq!(decode_bytes(&[0xC4, 0xBF, 0xC2, 0xBC]), "目录");
        // "已结束"
        assert_eq!(
            decode_bytes(&[0xD2, 0xD1, 0xBD, 0xE1, 0xCA, 0xF8]),
            "已结束"
        );
    }

    #[test]
    fn pure_ascii() {
        assert_eq!(decode_bytes(b"   Files :  12"), "   Files :  12");
    }

    #[test]
    fn ascii_plus_gbk() {
        let mut raw = b"       ".to_vec();
        raw.extend_from_slice(&[0xC4, 0xBF, 0xC2, 0xBC]); // 目录
        raw.extend_from_slice(b":   3   3   0");
        assert_eq!(decode_bytes(&raw), "       目录:   3   3   0");
    }

    #[test]
    fn utf8_accented_not_misjudged() {
        // 反向用例：真 UTF-8 变音字符（落在 U+0080–U+07FF），
        // 但 GBK 解不出两个汉字 → 必须保持 UTF-8。
        assert_eq!(decode_bytes("café".as_bytes()), "café");
    }

    #[test]
    fn path_with_ampersand_survives() {
        // 含 & 的路径（cmd /c 方案会当命令分隔符吞掉的那种）
        let mut raw = b"    Dest : C:\\rc a&b\\".to_vec();
        raw.extend_from_slice(&[0xC4, 0xBF, 0xC2, 0xBC]);
        let out = decode_bytes(&raw);
        assert!(out.contains("rc a&b"), "应保留 & ：{out}");
        assert!(out.ends_with("目录"), "中文应正确：{out}");
    }

    #[test]
    fn invalid_bytes_never_panic() {
        let _ = decode_bytes(&[0xFF, 0xFE, 0x00, 0x80]);
        let _ = decode_bytes(&[]);
    }

    #[test]
    fn normalize_crlf() {
        assert_eq!(normalize_line("abc\r\n"), "abc");
        assert_eq!(normalize_line("abc\n"), "abc");
        assert_eq!(normalize_line("abc"), "abc");
    }

    #[test]
    fn normalize_keeps_last_progress() {
        assert_eq!(normalize_line("  0%  \r 50%  \r100%"), "100%");
        assert_eq!(normalize_line(""), "");
    }

    #[test]
    fn split_lines_handles_cr_only() {
        let lines = split_lines(b"a\rb\nc\r\n");
        assert_eq!(lines.iter().filter(|s| !s.is_empty()).count(), 3);
    }
}
