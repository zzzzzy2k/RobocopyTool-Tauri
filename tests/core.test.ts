import { describe, expect, it } from 'vitest';

import {
  buildArgs,
  buildCommand,
  checkPaths,
  formatCmd,
  quote,
  splitPatterns,
  stampName,
  BuildError,
} from '../src/core/build';
import {
  DANGER_FLAGS,
  FLAG_OPTS,
  NUM_OPTS,
  PRESETS,
  applyPreset,
  dangerList,
  defaultNums,
  emptyFlags,
  type Flags,
} from '../src/core/options';
import {
  collectErrors,
  explainExit,
  formatBytes,
  hasFailure,
  makeVerdict,
  parseSummary,
} from '../src/core/parse';
import { normalizeSettings, defaultSettings } from '../src/settings';

const baseFlags: Flags = emptyFlags();
const baseNums = defaultNums();

function args(over: Partial<Flags> = {}, nums = baseNums, extra: { xd?: string[]; xf?: string[]; log?: string } = {}) {
  return buildArgs({
    src: 'C:\\a',
    dst: 'D:\\b',
    flags: { ...baseFlags, ...over },
    nums,
    xd: extra.xd ?? [],
    xf: extra.xf ?? [],
    log: extra.log ?? null,
  });
}

/* ------------------------------------------------------------ 参数构造 */

describe('buildArgs', () => {
  it('前三个参数是 源 / 目标 / *.*', () => {
    expect(args().slice(0, 3)).toEqual(['C:\\a', 'D:\\b', '*.*']);
  });

  it('/MT:1 不输出（单线程是默认行为）', () => {
    expect(args()).not.toContain('/MT:1');
  });

  it('/MT:16 正常输出', () => {
    expect(args({}, { ...baseNums, num_mt: 16 })).toContain('/MT:16');
  });

  it('/IPG:0 不输出', () => {
    expect(args().some((a) => a.startsWith('/IPG'))).toBe(false);
  });

  it('/IPG:20 正常输出', () => {
    expect(args({}, { ...baseNums, num_ipg: 20 })).toContain('/IPG:20');
  });

  it('数值超范围会被夹到边界', () => {
    expect(args({}, { ...baseNums, num_mt: 999 })).toContain('/MT:128');
    expect(args({}, { ...baseNums, num_r: -5 })).toContain('/R:0');
  });

  // 反向用例：该拦的必须拦
  it('空源目录必须抛错', () => {
    expect(() =>
      buildArgs({ src: '  ', dst: 'D:\\b', flags: baseFlags, nums: baseNums, xd: [], xf: [] }),
    ).toThrow(BuildError);
  });

  it('空目标目录必须抛错', () => {
    expect(() =>
      buildArgs({ src: 'C:\\a', dst: '', flags: baseFlags, nums: baseNums, xd: [], xf: [] }),
    ).toThrow(BuildError);
  });

  it('/E 与 /S 互斥会被拦下', () => {
    expect(() => args({ opt_e: true, opt_s: true })).toThrow(/互斥/);
  });

  it('/MIR 与 /PURGE 重复会被拦下', () => {
    expect(() => args({ opt_mir: true, opt_purge: true })).toThrow(/已经包含/);
  });

  it('/XD /XF 成对出现', () => {
    const a = args({}, baseNums, { xd: ['node_modules', 'temp'], xf: ['*.tmp'] });
    expect(a.filter((x) => x === '/XD')).toHaveLength(2);
    expect(a.filter((x) => x === '/XF')).toHaveLength(1);
    // 每个 /XD 后面紧跟它的值
    expect(a[a.indexOf('/XD') + 1]).toBe('node_modules');
  });

  it('/LOG 只在填了路径时出现', () => {
    expect(args().some((a) => a.startsWith('/LOG'))).toBe(false);
    expect(args({}, baseNums, { log: 'C:\\log.txt' })).toContain('/LOG:C:\\log.txt');
  });

  it('forceDryRun 会补上 /L 而不改原 flags', () => {
    const flags = emptyFlags();
    const out = buildArgs({
      src: 'C:\\a',
      dst: 'D:\\b',
      flags,
      nums: baseNums,
      xd: [],
      xf: [],
      forceDryRun: true,
    });
    expect(out).toContain('/L');
    expect(flags.opt_l).toBe(false);
  });
});

/* ------------------------------------------------------------ 格式化与路径 */

describe('quote / formatCmd', () => {
  it('含空格加引号', () => {
    expect(quote('C:\\a b')).toBe('"C:\\a b"');
  });

  it('不含空格不加引号', () => {
    expect(quote('C:\\ab')).toBe('C:\\ab');
  });

  it('末尾反斜杠会被剥掉，避免 "D:\\x\\" 把引号转义掉', () => {
    expect(quote('D:\\My Dir\\')).toBe('"D:\\My Dir"');
  });

  it('含 & 的路径也加引号（cmd 里 & 是命令分隔符）', () => {
    expect(quote('C:\\a&b')).toBe('"C:\\a&b"');
  });

  it('formatCmd 带 robocopy 前缀', () => {
    expect(formatCmd(['C:\\a', 'D:\\b', '*.*'])).toBe('robocopy C:\\a D:\\b *.*');
  });
});

describe('splitPatterns', () => {
  it('支持换行 / 分号 / 多余空项', () => {
    expect(splitPatterns('a\n"b c" ; d;;')).toEqual(['a', 'b c', 'd']);
  });

  it('空输入返回空数组', () => {
    expect(splitPatterns('')).toEqual([]);
    expect(splitPatterns('  \n ; ')).toEqual([]);
  });

  it('保留路径内部空格，只剥外层引号', () => {
    expect(splitPatterns('"C:\\Program Files\\x"')).toEqual(['C:\\Program Files\\x']);
  });
});

describe('checkPaths', () => {
  it('同一目录（大小写与尾斜杠无关）', () => {
    expect(checkPaths('C:\\a', 'c:\\a\\')).toContain('源和目标是同一个目录');
  });

  it('目标在源内部会告警', () => {
    expect(checkPaths('C:\\a', 'C:\\a\\sub').join()).toMatch(/内部/);
  });

  // 反向用例：只是前缀相同的兄弟目录不能误报
  it('同级的 C:\\ab 不算 C:\\a 的内部', () => {
    expect(checkPaths('C:\\a', 'C:\\ab')).toEqual([]);
  });

  it('源在目标内部会告警', () => {
    expect(checkPaths('C:\\a\\sub', 'C:\\a').join()).toMatch(/内部/);
  });

  it('不相关路径无告警', () => {
    expect(checkPaths('C:\\a', 'D:\\b')).toEqual([]);
  });

  it('空路径不告警（还没填完，不该报警）', () => {
    expect(checkPaths('', 'D:\\b')).toEqual([]);
  });
});

/* ------------------------------------------------------------ 危险项 */

describe('dangerList', () => {
  it('MIR / PURGE / MOV 都算危险', () => {
    for (const key of Object.keys(DANGER_FLAGS) as Array<keyof Flags>) {
      expect(dangerList({ ...baseFlags, [key]: true })).toHaveLength(1);
    }
  });

  it('普通配置不危险', () => {
    expect(dangerList({ ...baseFlags, opt_e: true, opt_xo: true })).toEqual([]);
  });
});

/* ------------------------------------------------------------ 退出码 */

describe('explainExit', () => {
  it('0 / 1 是 ok', () => {
    expect(explainExit(0).level).toBe('ok');
    expect(explainExit(1).level).toBe('ok');
  });

  it('8 是 fail', () => {
    expect(explainExit(8).level).toBe('fail');
  });

  it('16 是 fatal', () => {
    expect(explainExit(16).level).toBe('fatal');
  });

  // 反向用例：位掩码不能被"大于 16 就是致命"误伤
  it('42（32+8+2）是 fail 而不是 fatal', () => {
    const r = explainExit(42);
    expect(r.level).toBe('fail');
    expect(r.detail).toMatch(/失败/);
  });

  it('34（32+2）是 warn', () => {
    expect(explainExit(34).level).toBe('warn');
  });

  it('48（含 16 位）是 fatal', () => {
    expect(explainExit(48).level).toBe('fatal');
  });

  it('-1 是 fatal', () => {
    expect(explainExit(-1).level).toBe('fatal');
  });
});

/* ------------------------------------------------------------ 统计解析 */

const SAMPLE_CN = `
                  总数        复制        跳过       不匹配        失败        其他
       目录:         3         3         0         0         0         0
       文件:         4         4         0         0         0         0
       字节:        15        15         0         0         0         0
       时间:   0:00:00   0:00:00                       0:00:00   0:00:00
       速度:               1,666 字节/秒。
   已结束: 2026年12月6日 16:08:25
`;

const SAMPLE_EN = `
               Total    Copied   Skipped  Mismatch    FAILED    Extras
    Dirs :         5         2         3         0         0         0
   Files :        12         4         8         0         0         0
   Ended : 2026-12-06 16:00:00
`;

describe('parseSummary', () => {
  it('解析中文表头', () => {
    const s = parseSummary(SAMPLE_CN);
    expect(s.dirs?.total).toBe(3);
    expect(s.files?.copied).toBe(4);
    expect(s.bytes?.total).toBe(15);
    expect(s.speed).toContain('1,666');
    expect(s.ended).toMatch(/^2026/);
  });

  it('解析英文表头', () => {
    const s = parseSummary(SAMPLE_EN);
    expect(s.dirs?.total).toBe(5);
    expect(s.files?.copied).toBe(4);
    expect(s.ended).toMatch(/^2026/);
  });

  it('解析不到时返回空对象', () => {
    expect(parseSummary('nothing here')).toEqual({});
  });

  // 反向用例：字节行带单位（真实输出就是 `195.3 k`），
  // 天真的 \d+ 会把 195.3 拆成 195 和 3，后面整排错位一格
  it('字节行带单位时不错位', () => {
    const s = parseSummary(
      '       字节:      195.3 k   195.3 k         0         0         0         0',
    );
    expect(s.bytes?.total).toBe(199987); // 195.3 * 1024
    expect(s.bytes?.copied).toBe(199987);
    expect(s.bytes?.skipped).toBe(0);
    expect(s.bytes?.failed).toBe(0);
  });

  it('千分位数字也能解析', () => {
    const s = parseSummary(
      '       文件:      1,234     1,200        34         0         0         0',
    );
    expect(s.files?.total).toBe(1234);
    expect(s.files?.copied).toBe(1200);
    expect(s.files?.skipped).toBe(34);
  });

  it('失败列非零时 hasFailure 为真', () => {
    const s = parseSummary(`
       文件:        12        10         0         0         2         0
`);
    expect(s.files?.failed).toBe(2);
    expect(hasFailure(s)).toBe(true);
  });

  it('全 0 时 hasFailure 为假', () => {
    expect(hasFailure(parseSummary(SAMPLE_CN))).toBe(false);
  });
});

describe('collectErrors', () => {
  it('提取真正的错误行', () => {
    const errs = collectErrors('ok line\n2026/12/06 错误 5 (0x00000005) 拒绝访问\nfine');
    expect(errs.some((e) => e.includes('拒绝访问'))).toBe(true);
  });

  it('普通输出里没有错误', () => {
    expect(collectErrors('all good\n100%')).toEqual([]);
  });

  // 反向用例：统计行本身含「失败」二字，不能被当错误
  it('统计表头不被误判成错误', () => {
    expect(collectErrors('       文件:         4         4         0         0         0         0')).toEqual([]);
  });

  it('成功行末尾的 0 0 不算错误', () => {
    expect(collectErrors('  新文件        1024  good.txt        0  0')).toEqual([]);
  });
});

describe('makeVerdict', () => {
  it('退出码 1 + 有复制 → ok', () => {
    const v = makeVerdict(SAMPLE_CN, 1, false);
    expect(v.level).toBe('ok');
    expect(v.copiedFiles).toBe(4);
    expect(v.code).toBe(1);
  });

  it('退出码 0 但统计里有失败 → 升级为 fail', () => {
    const txt = '       文件:        12        10         0         0         3         0';
    const v = makeVerdict(txt, 0, false);
    expect(v.level).toBe('fail');
    expect(v.failedFiles).toBe(3);
  });

  it('手动停止时 headline 是「已手动停止」', () => {
    expect(makeVerdict('', -1, true).headline).toBe('已手动停止');
  });
});

describe('formatBytes', () => {
  it('按 1024 进位', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1024)).toBe('1.0 KB');
    expect(formatBytes(1024 * 1024 * 3)).toBe('3.0 MB');
  });
});

/* ------------------------------------------------------------ 预设与配置 */

describe('PRESETS', () => {
  it('每个预设的键都合法（拼错会让勾选静默失效）', () => {
    const valid = new Set<string>([...FLAG_OPTS.map((o) => o.key), ...NUM_OPTS.map((o) => o.key)]);
    for (const p of PRESETS) {
      for (const k of Object.keys(p.values)) {
        expect(valid.has(k), `预设 ${p.id} 里 ${k} 不是合法键`).toBe(true);
      }
    }
  });

  it('套用预设会重置未列出的开关', () => {
    const mirror = PRESETS.find((p) => p.id === 'mirror')!;
    const { flags, nums } = applyPreset(mirror);
    expect(flags.opt_mir).toBe(true);
    expect(flags.opt_mov).toBe(false);
    expect(nums.num_mt).toBe(8);
  });

  it('预设里标了危险的项确实会被 dangerList 认出来', () => {
    for (const p of PRESETS.filter((x) => x.danger)) {
      const { flags } = applyPreset(p);
      expect(dangerList(flags).length).toBeGreaterThan(0);
    }
  });

  it('危险预设都能生成合法参数', () => {
    for (const p of PRESETS) {
      const { flags, nums } = applyPreset(p);
      expect(() =>
        buildArgs({ src: 'C:\\a', dst: 'D:\\b', flags, nums, xd: [], xf: [] }),
      ).not.toThrow();
    }
  });
});

describe('buildCommand', () => {
  it('成功时返回命令、不返回错误', () => {
    const r = buildCommand({
      src: 'C:\\a',
      dst: 'D:\\b',
      flags: baseFlags,
      nums: baseNums,
      xd: [],
      xf: [],
    });
    expect(r.error).toBe('');
    expect(r.cmd.startsWith('robocopy C:\\a D:\\b')).toBe(true);
    expect(r.args).not.toBeNull();
  });

  it('失败时 args 为 null 且给出中文原因', () => {
    const r = buildCommand({
      src: '',
      dst: 'D:\\b',
      flags: baseFlags,
      nums: baseNums,
      xd: [],
      xf: [],
    });
    expect(r.args).toBeNull();
    expect(r.error).toMatch(/不能为空/);
  });
});

describe('normalizeSettings', () => {
  it('null / 非对象退化成默认值', () => {
    expect(normalizeSettings(null)).toEqual(defaultSettings());
    expect(normalizeSettings('x')).toEqual(defaultSettings());
  });

  it('脏数据不会让界面崩：类型不对就取默认', () => {
    const s = normalizeSettings({
      src: 123,
      flags: { opt_e: 'yes', opt_mir: 0, 不存在的键: true },
      nums: { num_mt: 'abc', num_r: 9999 },
      theme: 'purple',
    });
    expect(s.src).toBe('');
    expect(s.flags.opt_e).toBe(true);
    expect(s.flags.opt_mir).toBe(false);
    expect(s.nums.num_mt).toBe(8); // 非法值回默认
    expect(s.nums.num_r).toBe(1000); // 超上限被夹住
    expect(s.theme).toBe('light');
  });

  it('正常数据原样读回', () => {
    const s = normalizeSettings({ src: 'C:\\a', dst: 'D:\\b', xd: 'node_modules', theme: 'dark' });
    expect(s.src).toBe('C:\\a');
    expect(s.xd).toBe('node_modules');
    expect(s.theme).toBe('dark');
  });
});

describe('stampName', () => {
  it('生成不含非法字符的文件名', () => {
    const n = stampName(new Date(2026, 11, 6, 16, 54, 1));
    expect(n).toBe('robocopy_20261206_165401');
    expect(n).not.toMatch(/[\\/:*?"<>|]/);
  });
});
