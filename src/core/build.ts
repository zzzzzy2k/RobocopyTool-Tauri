/**
 * 核心纯函数：参数构造、命令格式化、路径自检。
 *
 * 全部无副作用、不碰文件系统 —— 所以能在 vitest 里直接跑，
 * 也可以在界面里每次输入变化时同步重算（命令预览就是这么来的）。
 */

import { FLAG_OPTS, NUM_OPTS, type Flags, type Nums } from './options';

export class BuildError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BuildError';
  }
}

/**
 * 把 /XD /XF 的输入切成数组。
 * 支持换行、分号分隔；去掉首尾空白和外层引号（用户常从别处粘贴带引号的路径）。
 */
export function splitPatterns(text: string): string[] {
  if (!text) return [];
  return text
    .split(/[\r\n;]+/)
    .map((s) => s.trim().replace(/^"(.*)"$/, '$1').trim())
    .filter((s) => s.length > 0);
}

export interface BuildInput {
  src: string;
  dst: string;
  flags: Flags;
  nums: Nums;
  xd: string[];
  xf: string[];
  log?: string | null;
  /** 试运行：即使没勾 /L 也强制加上（不污染用户的勾选状态） */
  forceDryRun?: boolean;
}

/**
 * 生成 robocopy 参数数组（不含可执行文件名）。
 * 顺序：源 目标 通配符 → 开关 → 数值 → 排除 → 日志。
 */
export function buildArgs(input: BuildInput): string[] {
  const { src, dst, flags, nums, xd, xf, log, forceDryRun } = input;

  const s = src.trim();
  const d = dst.trim();
  if (!s || !d) throw new BuildError('源目录和目标目录都不能为空');

  if (flags.opt_e && flags.opt_s) throw new BuildError('/E 与 /S 互斥，只能选一个');
  if (flags.opt_mir && flags.opt_purge) {
    throw new BuildError('/MIR 已经包含 /PURGE，不用重复勾');
  }

  const args: string[] = [s, d, '*.*'];

  for (const o of FLAG_OPTS) {
    const on = flags[o.key] || (o.key === 'opt_l' && forceDryRun === true);
    if (on) args.push(o.sw);
  }

  for (const o of NUM_OPTS) {
    const raw = nums[o.key];
    if (raw === undefined || Number.isNaN(raw)) continue;
    const v = clamp(Math.trunc(raw), o.min, o.max);
    // 单线程、不节流都是默认行为，显式写出来只会让命令变长
    if (o.sw === '/MT' && v <= 1) continue;
    if (o.sw === '/IPG' && v <= 0) continue;
    args.push(`${o.sw}:${v}`);
  }

  for (const p of xd) args.push('/XD', p);
  for (const p of xf) args.push('/XF', p);

  const logPath = (log ?? '').trim();
  if (logPath) args.push(`/LOG:${logPath}`);

  return args;
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/**
 * 显示/复制用引号。
 *
 * 注意末尾反斜杠：`"D:\My Dir\"` 在 cmd 里那个引号会被反斜杠转义掉，
 * 粘进命令行直接错位。所以显示时先剥掉尾部反斜杠再加引号。
 * （真实传参走 argv，不受这里影响。）
 */
export function quote(s: string): string {
  const trimmed = s.replace(/\\+$/, '');
  const needs = /[ \t&^|<>]/.test(trimmed);
  return needs ? `"${trimmed}"` : trimmed;
}

export function formatCmd(args: string[]): string {
  return 'robocopy ' + args.map(quote).join(' ');
}

/** 路径归一化：统一反斜杠、去尾部斜杠、小写（Windows 不区分大小写） */
function norm(p: string): string {
  return p.trim().replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
}

/**
 * 路径关系自检，返回警告列表（空 = 没问题）。只看字符串关系，不访问磁盘。
 * 「源是否存在」由后端的 probe_paths 负责。
 */
export function checkPaths(src: string, dst: string): string[] {
  const s = src.trim();
  const d = dst.trim();
  if (!s || !d) return [];

  const ns = norm(s);
  const nd = norm(d);
  if (!ns || !nd) return [];
  if (ns === nd) return ['源和目标是同一个目录'];

  const warns: string[] = [];
  if (`${nd}\\`.startsWith(`${ns}\\`)) {
    warns.push('目标目录在源目录内部 —— robocopy 会把自己的输出再拷一遍，无限递归');
  } else if (`${ns}\\`.startsWith(`${nd}\\`)) {
    warns.push('源目录在目标目录内部 —— 目录结构容易乱，建议换个目标位置');
  }
  return warns;
}

export interface BuiltCommand {
  args: string[] | null;
  cmd: string;
  error: string;
}

/** 一步到位：算出参数 + 展示命令，出错不抛而是回填 error（界面好处理） */
export function buildCommand(input: BuildInput): BuiltCommand {
  try {
    const args = buildArgs(input);
    return { args, cmd: formatCmd(args), error: '' };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { args: null, cmd: '', error: msg };
  }
}

/** 给「导出 .bat」用的文件名：robocopy_20261206_165401 */
export function stampName(date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `robocopy_${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}_${p(
    date.getHours(),
  )}${p(date.getMinutes())}${p(date.getSeconds())}`;
}

