/**
 * robocopy 输出解析：退出码解读、统计表提取、错误行收集。
 *
 * 两个「必须两套都认」的地方：
 * - 中文 Windows 的输出表头是 `目录/文件/字节/时间/已结束`，英文系统是 `Dirs/Files/Bytes/Times/Ended`。
 * - 退出码是**位掩码**不是顺序编号，不能写 `>= 16 就是致命错误`。
 */

export type Level = 'ok' | 'warn' | 'fail' | 'fatal';

export interface ExitInfo {
  code: number;
  level: Level;
  /** 短标题，放状态栏 */
  title: string;
  /** 完整解释 */
  detail: string;
}

/**
 * 0—16 的全部组合。
 * 位含义：1=有文件复制  2=目标有多余文件  4=有不匹配文件  8=有文件复制失败  16=严重错误
 */
const EXIT_TABLE: Record<number, [Level, string, string]> = {
  0: ['ok', '目标已是最新', '没有需要复制的文件'],
  1: ['ok', '复制成功', '文件已全部复制完成'],
  2: ['warn', '有额外文件', '目标里存在源中没有的文件/目录（未处理）'],
  3: ['ok', '复制成功', '另有目标中多出的文件（未处理）'],
  4: ['warn', '有不匹配文件', '存在大小/时间不一致的文件'],
  5: ['warn', '复制成功但不匹配', '复制完成，但有不匹配的文件'],
  6: ['warn', '额外 + 不匹配', '目标有多余文件，且存在不匹配文件'],
  7: ['warn', '复制成功 · 有额外与不匹配', '文件已复制，另有额外文件与不匹配文件'],
  8: ['fail', '部分文件失败', '有文件复制失败，请查看输出里的错误行'],
  9: ['fail', '部分复制 · 有失败', '复制了部分文件，另有文件失败'],
  10: ['fail', '有额外文件 · 有失败', '目标有多余文件，且有文件复制失败'],
  11: ['fail', '部分复制 · 额外 · 失败', '同时存在复制、额外文件与失败'],
  12: ['fail', '不匹配 · 有失败', '有不匹配文件，且有文件复制失败'],
  13: ['fail', '部分复制 · 不匹配 · 失败', '三项问题同时存在'],
  14: ['fail', '额外 · 不匹配 · 失败', '三项问题同时存在'],
  15: ['fail', '全部异常', '复制部分完成，额外/不匹配/失败同时存在'],
  16: ['fatal', '严重错误', '一个文件都没复制：参数、权限或磁盘有问题'],
};

/** 解读退出码。`killed` 表示是用户点了停止。 */
export function explainExit(code: number, killed = false): ExitInfo {
  const known = EXIT_TABLE[code];
  if (known) {
    const [level, title, detail] = known;
    return { code, level, title, detail };
  }
  if (code < 0) {
    return { code, level: 'fatal', title: '进程异常终止', detail: `退出码 ${code}，进程可能被强制结束` };
  }
  if (code & 16) {
    return {
      code,
      level: 'fatal',
      title: '严重错误',
      detail: `退出码 ${code}：未复制任何文件（参数/权限/磁盘问题）`,
    };
  }

  const parts: string[] = [];
  if (code & 1) parts.push('部分文件已复制');
  if (code & 2) parts.push('目标有多余文件');
  if (code & 4) parts.push('有不匹配文件');
  if (code & 8) parts.push('有文件复制失败');

  const level: Level = code & 8 ? 'fail' : 'warn';
  const detail = parts.length ? parts.join(' + ') : '未知的位组合';
  return {
    code,
    level,
    title: killed ? '已手动停止' : `退出码 ${code}`,
    detail,
  };
}

// ---------------------------------------------------------------- 统计表

export interface StatRow {
  total: number;
  copied: number;
  skipped: number;
  mismatch: number;
  failed: number;
  extras: number;
}

export interface Summary {
  dirs?: StatRow;
  files?: StatRow;
  bytes?: StatRow;
  /** 时间行原样保留（形如 0:00:03） */
  times?: string;
  speed?: string;
  ended?: string;
}

const RE_STAT = /^[ \t]*(目录|文件|字节|Dirs|Files|Bytes)[ \t]*:[ \t]*(.+)$/i;
const RE_TIMES = /^[ \t]*(时间|Times)[ \t]*:[ \t]*(.+)$/i;
const RE_ENDED = /^[ \t]*(已结束|Ended)[ \t]*:[ \t]*(.+)$/i;
const RE_SPEED = /^[ \t]*(速度|Speed)[ \t]*:[ \t]*(.+)$/i;

const STAT_ALIAS: Record<string, 'dirs' | 'files' | 'bytes'> = {
  '目录': 'dirs',
  dirs: 'dirs',
  '文件': 'files',
  files: 'files',
  '字节': 'bytes',
  bytes: 'bytes',
};

/**
 * 从统计行里抽数值。
 *
 * robocopy 的**字节行会带单位**（`195.3 k` / `1.2 m`），直接抓 `\d+` 会把
 * `195.3` 拆成 `195` 和 `3` 两个数，导致后面所有列整体错位一格 ——
 * 表现出来就是「已复制」跑到了「跳过」的位置。所以必须把小数和单位一起认。
 */
const NUM_WITH_UNIT = /([\d][\d,]*(?:\.\d+)?)[ \t]*([kmgt])?/gi;

const UNIT_SCALE: Record<string, number> = {
  '': 1,
  k: 1024,
  m: 1024 ** 2,
  g: 1024 ** 3,
  t: 1024 ** 4,
};

function toRow(raw: string): StatRow {
  const nums: number[] = [];
  for (const m of raw.matchAll(NUM_WITH_UNIT)) {
    const v = Number(m[1].replace(/,/g, ''));
    if (!Number.isFinite(v)) continue;
    nums.push(v * (UNIT_SCALE[(m[2] ?? '').toLowerCase()] ?? 1));
  }
  const at = (i: number) => Math.round(nums[i] ?? 0);
  return {
    total: at(0),
    copied: at(1),
    skipped: at(2),
    mismatch: at(3),
    failed: at(4),
    extras: at(5),
  };
}

/** 从完整输出里提取统计表（兼容中英文系统）。解析不到时返回空对象。 */
export function parseSummary(text: string): Summary {
  const out: Summary = {};
  // 表头行也长这样（"文件: 总数 复制 ..." 不会出现，但保险起见取最后一次匹配）
  for (const line of text.split(/\r?\n/)) {
    let m = RE_STAT.exec(line);
    if (m) {
      const key = STAT_ALIAS[m[1].toLowerCase()];
      if (key) out[key] = toRow(m[2]);
      continue;
    }
    m = RE_TIMES.exec(line);
    if (m) {
      out.times = m[2].trim();
      continue;
    }
    m = RE_ENDED.exec(line);
    if (m) {
      out.ended = m[2].trim();
      continue;
    }
    m = RE_SPEED.exec(line);
    if (m) {
      out.speed = m[2].trim();
    }
  }
  return out;
}

/** 统计里是否有失败（FAILED 列 > 0）。文件行优先，其次目录行。 */
export function hasFailure(s: Summary): boolean {
  return (s.files?.failed ?? 0) > 0 || (s.dirs?.failed ?? 0) > 0;
}

/** 有没有真的动了东西（复制数 > 0） */
export function hasCopied(s: Summary): boolean {
  return (s.files?.copied ?? 0) > 0;
}

// ---------------------------------------------------------------- 错误行

const RE_ERROR = /(错误|error|失败|denied|拒绝|无法|invalid|不存在|超时|timeout)/i;
/** 统计表相关的行本身带「失败」二字，不能当错误行 */
const RE_STAT_ISH = /^[ \t]*(总数|合计|Total|目录|文件|字节|时间|Dirs|Files|Bytes|Times)\s*[:\s]/i;

/** 收集疑似错误行，最多 `limit` 条。 */
export function collectErrors(text: string, limit = 30): string[] {
  const errs: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (RE_STAT_ISH.test(line)) continue;
    if (!RE_ERROR.test(line)) continue;
    // 成功行末尾常见 "...  0  0"，这类不算错误
    if (/[ \t]0[ \t]+0[ \t]*$/.test(line)) continue;
    if (errs.length >= limit) break;
    errs.push(line.trimEnd());
  }
  return errs;
}

// ---------------------------------------------------------------- 派生展示

export interface Verdict {
  level: Level;
  headline: string;
  /** 一句话副标题，例如「文件 12 个 · 复制 12 · 失败 0」 */
  subline: string;
  code: number;
  failedFiles: number;
  copiedFiles: number;
  errors: string[];
}

/** 把退出码 + 统计表合成一个「结论」，界面直接渲染这个。 */
export function makeVerdict(output: string, code: number, killed: boolean): Verdict {
  const info = explainExit(code, killed);
  const sum = parseSummary(output);
  const failedFiles = sum.files?.failed ?? 0;
  const copiedFiles = sum.files?.copied ?? 0;

  const bits: string[] = [];
  if (sum.files) bits.push(`文件 ${sum.files.total} 个 · 复制 ${copiedFiles} · 失败 ${failedFiles}`);
  if (killed) bits.push('已手动停止');

  const level: Level = failedFiles > 0 && info.level === 'ok' ? 'fail' : info.level;

  return {
    level,
    headline: killed ? '已手动停止' : info.title,
    subline: bits.join(' · ') || info.detail,
    code,
    failedFiles,
    copiedFiles,
    errors: collectErrors(output),
  };
}

/** 字节数带单位（统计表里是纯数字） */
export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}
