/**
 * robocopy 选项的全集定义。
 *
 * 这里只放「数据」，不放逻辑 —— 界面怎么画、参数怎么拼都在别处。
 * 开关顺序 = 界面展示顺序 = 生成命令行时追加的顺序，改一处即可。
 */

export type FlagKey =
  | 'opt_e'
  | 'opt_s'
  | 'opt_xj'
  | 'opt_mir'
  | 'opt_purge'
  | 'opt_mov'
  | 'opt_xo'
  | 'opt_xn'
  | 'opt_xc'
  | 'opt_z'
  | 'opt_zb'
  | 'opt_fft'
  | 'opt_dcopyt'
  | 'opt_copyall'
  | 'opt_sec'
  | 'opt_l'
  | 'opt_np'
  | 'opt_nfl'
  | 'opt_ndl'
  | 'opt_tee'
  | 'opt_v';

export type FlagGroup = 'scope' | 'sync' | 'transfer' | 'attr' | 'output';

export interface FlagOpt {
  key: FlagKey;
  sw: string;
  /** 列表上的短标签（一行放得下） */
  short: string;
  /** 悬停显示的完整说明 */
  desc: string;
  group: FlagGroup;
  /** 会删文件/删源的开关，界面上标红并触发二次确认 */
  danger?: boolean;
}

export interface NumOpt {
  key: NumKey;
  sw: string;
  desc: string;
  /** 数值的语义说明，展示在输入框下面 */
  hint: string;
  min: number;
  max: number;
  dflt: number;
}

export type NumKey = 'num_mt' | 'num_r' | 'num_w' | 'num_ipg';

export const GROUP_LABEL: Record<FlagGroup, string> = {
  scope: '目录范围',
  sync: '同步方式',
  transfer: '传输与容错',
  attr: '属性与权限',
  output: '输出控制',
};

export const GROUP_ORDER: FlagGroup[] = ['scope', 'sync', 'transfer', 'attr', 'output'];

export const FLAG_OPTS: FlagOpt[] = [
  // 目录范围
  { key: 'opt_e', sw: '/E', short: '含子目录（含空）', desc: '包含所有子目录，包括空目录', group: 'scope' },
  { key: 'opt_s', sw: '/S', short: '含子目录（非空）', desc: '包含子目录，但跳过空目录', group: 'scope' },
  { key: 'opt_xj', sw: '/XJ', short: '跳过联接点', desc: '跳过目录联接点（junction / 符号链接），避免绕圈', group: 'scope' },

  // 同步方式
  { key: 'opt_mir', sw: '/MIR', short: '镜像（会删）', desc: '镜像目录树：目标里源中没有的文件和目录会被删除', group: 'sync', danger: true },
  { key: 'opt_purge', sw: '/PURGE', short: '清除多余', desc: '删除目标中源里没有的文件和目录（/MIR 已包含）', group: 'sync', danger: true },
  { key: 'opt_mov', sw: '/MOV', short: '移动（删源）', desc: '复制成功后删除源文件，等效于剪切', group: 'sync', danger: true },
  { key: 'opt_xo', sw: '/XO', short: '跳过更旧的', desc: '跳过比源文件更旧的（目标端时间更新的不覆盖）', group: 'sync' },
  { key: 'opt_xn', sw: '/XN', short: '跳过更新的', desc: '跳过比源文件更新的文件', group: 'sync' },
  { key: 'opt_xc', sw: '/XC', short: '跳过相同的', desc: '跳过大小与时间戳都相同的文件', group: 'sync' },

  // 传输与容错
  { key: 'opt_z', sw: '/Z', short: '断点续传', desc: '可重启模式：中断后重跑能接着传', group: 'transfer' },
  { key: 'opt_zb', sw: '/ZB', short: '备份模式', desc: '权限不足时自动退化为备份模式（需备份权限）', group: 'transfer' },
  { key: 'opt_fft', sw: '/FFT', short: '时间容差', desc: '按 FAT 的 2 秒精度比较时间，跨系统/网络盘必备', group: 'transfer' },

  // 属性与权限
  { key: 'opt_dcopyt', sw: '/DCOPY:T', short: '目录时间戳', desc: '保留目录时间戳（默认不保留）', group: 'attr' },
  { key: 'opt_copyall', sw: '/COPYALL', short: '全部属性', desc: '复制数据、属性、时间戳、ACL、所有者、审计信息', group: 'attr' },
  { key: 'opt_sec', sw: '/SEC', short: '复制权限', desc: '复制文件权限（等同 /COPY:DATS）', group: 'attr' },

  // 输出控制
  { key: 'opt_l', sw: '/L', short: '只列清单', desc: '试运行：只列出「将要做」什么，不实际复制/删除', group: 'output' },
  { key: 'opt_np', sw: '/NP', short: '不显示百分比', desc: '不显示每个文件的复制百分比（输出干净很多）', group: 'output' },
  { key: 'opt_nfl', sw: '/NFL', short: '不列文件名', desc: '不列出文件名，只保留统计', group: 'output' },
  { key: 'opt_ndl', sw: '/NDL', short: '不列目录名', desc: '不列出目录名，只保留统计', group: 'output' },
  { key: 'opt_tee', sw: '/TEE', short: '同时打印', desc: '同时输出到控制台（配合 /LOG 用）', group: 'output' },
  { key: 'opt_v', sw: '/V', short: '详细输出', desc: '产生详细输出，包含被跳过的文件与失败原因', group: 'output' },
];

export const NUM_OPTS: NumOpt[] = [
  { key: 'num_mt', sw: '/MT', desc: '多线程数', hint: '1 = 单线程；建议 8—32', min: 1, max: 128, dflt: 8 },
  { key: 'num_r', sw: '/R', desc: '失败重试次数', hint: '0 = 不重试', min: 0, max: 1000, dflt: 2 },
  { key: 'num_w', sw: '/W', desc: '重试间隔（秒）', hint: '0 = 立刻重试', min: 0, max: 600, dflt: 2 },
  { key: 'num_ipg', sw: '/IPG', desc: '带宽节流（毫秒/包）', hint: '0 = 不节流（局域网保持 0）', min: 0, max: 10000, dflt: 0 },
];

export type Flags = Record<FlagKey, boolean>;
export type Nums = Record<NumKey, number>;

export function emptyFlags(): Flags {
  return Object.fromEntries(FLAG_OPTS.map((o) => [o.key, false])) as Flags;
}

export function defaultNums(): Nums {
  return Object.fromEntries(NUM_OPTS.map((o) => [o.key, o.dflt])) as Nums;
}

/** 危险开关 → 二次确认里的说明文案 */
export const DANGER_FLAGS: Partial<Record<FlagKey, string>> = {
  opt_mir: '/MIR 会删除目标目录里源中没有的文件',
  opt_purge: '/PURGE 会删除目标目录里源中没有的目录和文件',
  opt_mov: '/MOV 会在复制成功后删除源文件',
};

// ---------------------------------------------------------------- 预设

export interface Preset {
  id: string;
  name: string;
  desc: string;
  /** 概览里展示的等效命令（只展示关键开关） */
  brief: string;
  danger?: boolean;
  values: Partial<Flags & Nums>;
}

export const PRESETS: Preset[] = [
  {
    id: 'incremental',
    name: '增量备份',
    desc: '日常首选：只拷新增和更新的，不动目标里的旧备份',
    brief: '/E /XO /MT:8',
    values: {
      opt_e: true,
      opt_xo: true,
      opt_np: true,
      opt_ndl: true,
      num_mt: 8,
      num_r: 2,
      num_w: 2,
    },
  },
  {
    id: 'append',
    name: '追加同步',
    desc: '目标里多出来的文件保留不删，只补齐缺的',
    brief: '/E /XO /XC /MT:8',
    values: {
      opt_e: true,
      opt_xo: true,
      opt_xc: true,
      opt_np: true,
      opt_ndl: true,
      num_mt: 8,
      num_r: 2,
      num_w: 2,
    },
  },
  {
    id: 'mirror',
    name: '完整镜像',
    desc: '让目标与源完全一致 —— 目标里多出的文件会被删除',
    brief: '/MIR /MT:8',
    danger: true,
    values: {
      opt_mir: true,
      opt_np: true,
      opt_ndl: true,
      num_mt: 8,
      num_r: 2,
      num_w: 2,
    },
  },
  {
    id: 'move',
    name: '移动',
    desc: '复制成功后删除源文件，相当于剪切整个目录',
    brief: '/E /MOV /MT:8',
    danger: true,
    values: {
      opt_e: true,
      opt_mov: true,
      opt_np: true,
      opt_ndl: true,
      num_mt: 8,
      num_r: 2,
      num_w: 2,
    },
  },
  {
    id: 'network',
    name: '大文件 / 网络盘',
    desc: '断点续传 + 单线程 + 放宽时间容差，适合 NAS 和跨机器',
    brief: '/E /Z /ZB /FFT /MT:1',
    values: {
      opt_e: true,
      opt_z: true,
      opt_zb: true,
      opt_fft: true,
      opt_np: true,
      num_mt: 1,
      num_r: 10,
      num_w: 5,
    },
  },
  {
    id: 'dryrun',
    name: '只看清单',
    desc: '试运行，列出会动哪些文件但一个都不拷',
    brief: '/E /XO /L',
    values: {
      opt_e: true,
      opt_xo: true,
      opt_l: true,
      opt_ndl: true,
      num_mt: 8,
      num_r: 1,
      num_w: 1,
    },
  },
];

/** 把预设套成完整状态（未列出的开关一律关掉，数值回到默认） */
export function applyPreset(preset: Preset): { flags: Flags; nums: Nums } {
  const flags = emptyFlags();
  const nums = defaultNums();
  for (const [k, v] of Object.entries(preset.values)) {
    if (k in flags) flags[k as FlagKey] = Boolean(v);
    else if (k in nums) nums[k as NumKey] = Number(v);
  }
  return { flags, nums };
}

/** 当前勾选里有哪些危险项（返回说明列表，空数组 = 安全） */
export function dangerList(flags: Flags): string[] {
  const out: string[] = [];
  for (const key of Object.keys(DANGER_FLAGS) as FlagKey[]) {
    if (flags[key]) out.push(DANGER_FLAGS[key]!);
  }
  return out;
}
