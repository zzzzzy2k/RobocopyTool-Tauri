//! Robocopy 助手 —— Tauri 后端入口。
//!
//! 职责划分（这条边界是刻意划的）：
//! - **前端负责「算出要跑什么」**：参数构造、互斥校验、路径自检、危险标记、
//!   退出码解读、统计表解析 —— 全是 `src/core/` 里的纯函数，能在 Node 里单测。
//! - **后端负责「真的去跑」**：起进程、解码输出、流式推事件、停进程、读写配置。
//!
//! 后端**不重新拼参数**，避免同一份逻辑在两端各算一遍然后不一致。

mod bat;
mod decode;
mod fsops;
mod proc;
mod settings;

use std::sync::Arc;

use tauri::{Manager, State};

use proc::ProcState;

// 导出给集成测试用
pub use decode::{decode_bytes, normalize_line};

type SharedProc = Arc<ProcState>;

/// 启动一次 robocopy。`args` 由前端生成，后端原样透传。
#[tauri::command]
fn run_robocopy(
    app: tauri::AppHandle,
    state: State<'_, SharedProc>,
    args: Vec<String>,
) -> Result<(), String> {
    if args.is_empty() {
        return Err("参数为空，无法启动".into());
    }
    if args.len() < 2 {
        return Err("至少需要源目录和目标目录".into());
    }
    proc::spawn_robocopy(&app, state.inner().clone(), args)
}

/// 停止当前任务（幂等）。
#[tauri::command]
fn stop_robocopy(state: State<'_, SharedProc>) -> Result<(), String> {
    state.kill()
}

/// 当前是否有任务在跑。
#[tauri::command]
fn is_running(state: State<'_, SharedProc>) -> bool {
    state.is_running()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();

    // 单实例必须第一个注册。
    // 不做这件事的后果实测过：双击两次 → 两个进程共用同一个 WebView2 用户目录，
    // 第二个窗口直接白屏（渲染进程起不来），看起来像程序坏了。
    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.unminimize();
                let _ = win.show();
                let _ = win.set_focus();
            }
        }));
    }

    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(Arc::new(ProcState::default()) as SharedProc)
        .invoke_handler(tauri::generate_handler![
            run_robocopy,
            stop_robocopy,
            is_running,
            fsops::probe_paths,
            fsops::create_dir,
            settings::load_settings,
            settings::save_settings,
            settings::clear_settings,
            bat::export_bat,
        ])
        .setup(|app| {
            // 关窗口时把还在跑的 robocopy 杀掉，别留孤儿进程继续改文件。
            if let Some(win) = app.get_webview_window("main") {
                let state = app.state::<SharedProc>().inner().clone();
                win.on_window_event(move |event| {
                    if matches!(event, tauri::WindowEvent::CloseRequested { .. }) {
                        let _ = state.kill();
                    }
                });
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("启动 Tauri 应用失败");
}
