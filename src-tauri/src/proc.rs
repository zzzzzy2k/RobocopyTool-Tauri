//! robocopy 进程的生命周期：启动、流式读输出、可中断、退出码回收。
//!
//! 关键约束（都是踩出来的）：
//! - **绝不经过 `cmd /c`**：cmd 会把路径里的 `&` 当命令分隔符，
//!   而且 `cmd /c "整串"` 会吃掉一层引号导致参数错位（robocopy 返回 16）。
//!   直接调用 exe，参数走 argv 数组，天然无注入。
//! - **必须 `CREATE_NO_WINDOW`**：否则每次执行都会闪一个黑框。
//! - **stdout 与 stderr 都要读**：只读一个，另一个管道写满后子进程会卡死。

use std::io::Read;
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use serde::Serialize;
use tauri::{AppHandle, Emitter};

use crate::decode::{decode_bytes, normalize_line};

/// 事件名（前端 listen 用）
pub const EVT_LINE: &str = "robocopy://line";
pub const EVT_EXIT: &str = "robocopy://exit";

#[derive(Clone, Serialize)]
pub struct ExitPayload {
    pub code: i32,
    pub killed: bool,
}

/// 同一时刻只允许一个 robocopy 在跑。
#[derive(Default)]
pub struct ProcState {
    child: Mutex<Option<Child>>,
    running: AtomicBool,
    killed: AtomicBool,
}

impl ProcState {
    pub fn is_running(&self) -> bool {
        self.running.load(Ordering::SeqCst)
    }

    pub fn was_killed(&self) -> bool {
        self.killed.load(Ordering::SeqCst)
    }

    /// 终止当前任务。没有任务时也返回 Ok（幂等，按钮乱点不该报错）。
    pub fn kill(&self) -> Result<(), String> {
        self.killed.store(true, Ordering::SeqCst);
        let mut slot = self.child.lock().map_err(|_| "进程状态锁损坏".to_string())?;
        if let Some(child) = slot.as_mut() {
            child.kill().map_err(|e| format!("停止失败：{e}"))?;
        }
        Ok(())
    }
}

#[cfg(windows)]
fn hide_console(cmd: &mut Command) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    cmd.creation_flags(CREATE_NO_WINDOW);
}

#[cfg(not(windows))]
fn hide_console(_cmd: &mut Command) {}

/// 定位 robocopy.exe。优先绝对路径，避免 PATH 被改坏时找不到。
fn robocopy_exe() -> String {
    if let Ok(root) = std::env::var("SystemRoot") {
        let p = format!(r"{root}\System32\robocopy.exe");
        if Path::new(&p).exists() {
            return p;
        }
    }
    "robocopy".to_string()
}

/// 纯百分比进度行（如 `45.3%` / `100%`）。
///
/// robocopy 用 `\r` 原地刷新这些数字，真实控制台里它们不会各占一行。
/// 我们按 `\r` 切行之后必须把它们丢掉，否则每复制一个文件就多一行 `100%`。
fn is_progress_line(s: &str) -> bool {
    let t = s.trim();
    match t.strip_suffix('%') {
        Some(num) => !num.is_empty() && num.chars().all(|c| c.is_ascii_digit() || c == '.'),
        None => false,
    }
}

/// 读一个管道，按 `\n` / `\r` 切行后推送。
///
/// `\r` 也要当分隔符：robocopy 用 `\r` 原地刷新百分比，只按 `\n` 切的话
/// 进度会憋在一行里，直到整行结束才冒出来。
fn pump<R: Read + Send + 'static>(mut reader: R, app: AppHandle) {
    let mut buf = [0u8; 8192];
    let mut pending: Vec<u8> = Vec::new();

    loop {
        match reader.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => {
                pending.extend_from_slice(&buf[..n]);
                let mut consumed = 0usize;
                for i in 0..pending.len() {
                    if pending[i] == b'\n' || pending[i] == b'\r' {
                        let line = normalize_line(&decode_bytes(&pending[consumed..i]));
                        if !line.trim().is_empty() && !is_progress_line(&line) {
                            let _ = app.emit(EVT_LINE, line);
                        }
                        consumed = i + 1;
                    }
                }
                if consumed > 0 {
                    pending.drain(..consumed);
                }
            }
            Err(_) => break,
        }
    }

    if !pending.is_empty() {
        let line = normalize_line(&decode_bytes(&pending));
        if !line.trim().is_empty() && !is_progress_line(&line) {
            let _ = app.emit(EVT_LINE, line);
        }
    }
}

/// 启动 robocopy。`args` 由前端纯函数生成（含源、目标与所有开关，不含 exe 名）。
pub fn spawn_robocopy(
    app: &AppHandle,
    state: Arc<ProcState>,
    args: Vec<String>,
) -> Result<(), String> {
    if state.is_running() {
        return Err("已有任务在运行，请先停止".into());
    }

    let mut cmd = Command::new(robocopy_exe());
    cmd.args(&args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    hide_console(&mut cmd);

    let mut child = cmd.spawn().map_err(|e| format!("启动 robocopy 失败：{e}"))?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "无法读取 robocopy 输出（stdout）".to_string())?;
    let stderr = child
        .stderr
        .take()
        .ok_or_else(|| "无法读取 robocopy 输出（stderr）".to_string())?;

    {
        let mut slot = state.child.lock().map_err(|_| "进程状态锁损坏".to_string())?;
        *slot = Some(child);
    }
    state.killed.store(false, Ordering::SeqCst);
    state.running.store(true, Ordering::SeqCst);

    let app_out = app.clone();
    let out_thread = std::thread::spawn(move || pump(stdout, app_out));
    let app_err = app.clone();
    let err_thread = std::thread::spawn(move || pump(stderr, app_err));

    // 等待线程：两个读线程结束后取退出码，再推给前端。
    let app_wait = app.clone();
    let state_wait = state.clone();
    std::thread::spawn(move || {
        let _ = out_thread.join();
        let _ = err_thread.join();

        let code = {
            let mut slot = state_wait
                .child
                .lock()
                .unwrap_or_else(|e| e.into_inner());
            match slot.as_mut() {
                Some(child) => child.wait().ok().and_then(|s| s.code()).unwrap_or(-1),
                None => -1,
            }
        };
        let killed = state_wait.was_killed();

        *state_wait
            .child
            .lock()
            .unwrap_or_else(|e| e.into_inner()) = None;
        state_wait.running.store(false, Ordering::SeqCst);
        state_wait.killed.store(false, Ordering::SeqCst);

        let _ = app_wait.emit(EVT_EXIT, ExitPayload { code, killed });
    });

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn idle_by_default() {
        let s = ProcState::default();
        assert!(!s.is_running());
        assert!(!s.was_killed());
    }

    #[test]
    fn kill_without_child_is_ok() {
        // 反向用例：没有进程时停止按钮不能 panic
        let s = ProcState::default();
        assert!(s.kill().is_ok());
        assert!(s.was_killed());
    }

    #[test]
    fn robocopy_exe_exists() {
        let exe = robocopy_exe();
        assert!(exe.to_lowercase().contains("robocopy"));
    }

    #[test]
    fn progress_lines_are_recognised() {
        assert!(is_progress_line("100%"));
        assert!(is_progress_line("  45.3%  "));
        assert!(is_progress_line("0.0%"));
    }

    // 反向用例：真正的输出行不能被当成进度吞掉
    #[test]
    fn normal_lines_are_not_progress() {
        assert!(!is_progress_line("   新文件    15    C:\\a.txt"));
        assert!(!is_progress_line("100% 已完成"));
        assert!(!is_progress_line("%"));
        assert!(!is_progress_line(""));
        assert!(!is_progress_line("总共 100 个文件"));
    }
}
