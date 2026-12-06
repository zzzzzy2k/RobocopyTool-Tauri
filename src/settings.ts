/**
 * 持久化到磁盘的设置结构（存 app config 目录的 settings.json）。
 *
 * 读回来的东西一律当「不可信输入」处理：字段缺失、类型不对、
 * 或者是上一个版本的格式，都要能退化成默认值而不是让界面崩掉。
 */

import { defaultNums, emptyFlags, FLAG_OPTS, NUM_OPTS, type Flags, type Nums } from './core/options';

export type Theme = 'light' | 'dark';

export interface Settings {
  version: number;
  src: string;
  dst: string;
  flags: Flags;
  nums: Nums;
  xd: string;
  xf: string;
  log: string;
  theme: Theme;
}

export const SETTINGS_VERSION = 2;

export function defaultSettings(): Settings {
  return {
    version: SETTINGS_VERSION,
    src: '',
    dst: '',
    flags: emptyFlags(),
    nums: defaultNums(),
    xd: '',
    xf: '',
    log: '',
    theme: 'light',
  };
}

function asString(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

/** 把任意 JSON 洗成合法的 Settings（这是唯一该被信任的入口） */
export function normalizeSettings(raw: unknown): Settings {
  const base = defaultSettings();
  if (!raw || typeof raw !== 'object') return base;
  const o = raw as Record<string, unknown>;

  const flags = emptyFlags();
  if (o.flags && typeof o.flags === 'object') {
    const f = o.flags as Record<string, unknown>;
    for (const opt of FLAG_OPTS) {
      if (f[opt.key] !== undefined) flags[opt.key] = Boolean(f[opt.key]);
    }
  }

  const nums = defaultNums();
  if (o.nums && typeof o.nums === 'object') {
    const n = o.nums as Record<string, unknown>;
    for (const opt of NUM_OPTS) {
      const v = Number(n[opt.key]);
      if (Number.isFinite(v)) {
        nums[opt.key] = Math.min(opt.max, Math.max(opt.min, Math.trunc(v)));
      }
    }
  }

  return {
    version: SETTINGS_VERSION,
    src: asString(o.src),
    dst: asString(o.dst),
    flags,
    nums,
    xd: asString(o.xd),
    xf: asString(o.xf),
    log: asString(o.log),
    theme: o.theme === 'dark' ? 'dark' : 'light',
  };
}
