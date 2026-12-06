/**
 * 与 Rust 后端通信的唯一入口。
 *
 * 所有 `invoke` 调用都收在这里，好处是：
 * - 组件不直接依赖 @tauri-apps/api，浏览器里跑 `npm run dev:web` 时不至于整个炸掉；
 * - 后端命令改名时只改这一处。
 */

import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { open as openDialog, save as saveDialog } from '@tauri-apps/plugin-dialog';
import { openPath } from '@tauri-apps/plugin-opener';

/** 是否运行在 Tauri 容器里（浏览器调试时为 false） */
export const isTauri =
  typeof window !== 'undefined' && '__TAURI_INTERNALS__' in (window as object);

export const EVT_LINE = 'robocopy://line';
export const EVT_EXIT = 'robocopy://exit';

export interface PathInfo {
  path: string;
  exists: boolean;
  is_dir: boolean;
}

export interface ExitPayload {
  code: number;
  killed: boolean;
}

function needTauri(): void {
  if (!isTauri) {
    throw new Error('当前不在桌面窗口里运行（浏览器预览无法启动 robocopy）');
  }
}

export async function probePaths(paths: string[]): Promise<PathInfo[]> {
  if (!isTauri) return paths.map((p) => ({ path: p, exists: false, is_dir: false }));
  return invoke<PathInfo[]>('probe_paths', { paths });
}

export async function createDir(path: string): Promise<void> {
  needTauri();
  await invoke('create_dir', { path });
}

export async function runRobocopy(args: string[]): Promise<void> {
  needTauri();
  await invoke('run_robocopy', { args });
}

export async function stopRobocopy(): Promise<void> {
  needTauri();
  await invoke('stop_robocopy');
}

export async function queryRunning(): Promise<boolean> {
  if (!isTauri) return false;
  return invoke<boolean>('is_running');
}

export async function loadSettings(): Promise<unknown | null> {
  if (!isTauri) return null;
  return invoke<unknown | null>('load_settings');
}

export async function saveSettings(data: unknown): Promise<string> {
  needTauri();
  return invoke<string>('save_settings', { data });
}

export async function clearSettings(): Promise<void> {
  if (!isTauri) return;
  await invoke('clear_settings');
}

export async function exportBat(path: string, args: string[]): Promise<string> {
  needTauri();
  return invoke<string>('export_bat', { path, args });
}

/** 选目录。取消时返回 null。 */
export async function pickDirectory(title: string): Promise<string | null> {
  if (!isTauri) throw new Error('浏览器预览里不能选目录，请用 npm run dev 启动桌面窗口');
  const picked = await openDialog({ directory: true, multiple: false, title });
  return typeof picked === 'string' ? picked : null;
}

/** 另存为对话框。取消时返回 null。 */
export async function pickSavePath(
  title: string,
  defaultName: string,
  ext: string,
  extLabel: string,
): Promise<string | null> {
  if (!isTauri) throw new Error('浏览器预览里不能保存文件，请用 npm run dev 启动桌面窗口');
  const picked = await saveDialog({
    title,
    defaultPath: defaultName,
    filters: [{ name: extLabel, extensions: [ext] }],
  });
  return typeof picked === 'string' ? picked : null;
}

export async function openDirectory(path: string): Promise<void> {
  await openPath(path);
}

export async function onLine(cb: (line: string) => void): Promise<UnlistenFn> {
  // 浏览器预览里没有 Tauri 的事件系统，直接给个空订阅，
  // 否则 listen() 会抛 transformCallback 未定义
  if (!isTauri) return () => {};
  return listen<string>(EVT_LINE, (e) => cb(e.payload));
}

export async function onExit(cb: (payload: ExitPayload) => void): Promise<UnlistenFn> {
  if (!isTauri) return () => {};
  return listen<ExitPayload>(EVT_EXIT, (e) => cb(e.payload));
}
