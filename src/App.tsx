import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRightLeft,
  ClipboardCopy,
  Download,
  FolderOpen,
  Loader2,
  Moon,
  Play,
  RotateCcw,
  Square,
  Trash2,
  Sun,
} from 'lucide-react';

import * as api from './api';
import {
  buildCommand,
  checkPaths,
  formatCmd,
  splitPatterns,
  stampName,
} from './core/build';
import {
  applyPreset as presetValues,
  dangerList,
  defaultNums,
  emptyFlags,
  type FlagKey,
  type NumKey,
  type Preset,
} from './core/options';
import { makeVerdict, parseSummary, type Level, type Summary, type Verdict } from './core/parse';
import { defaultSettings, normalizeSettings, type Settings } from './settings';
import { Badge, Modal, Panel, Toast, WarnList } from './components/ui';
import { FlagList, NumGrid, PresetGrid } from './components/Options';
import { Terminal, VerdictCard, type ConsoleLine } from './components/Run';

const MAX_LINES = 20000;
/** 每帧最多渲染这么多新行，避免刷屏时把主线程锁死 */
const FLUSH_INTERVAL = 40;

type ToastTone = 'info' | 'error';

interface ConfirmReq {
  title: string;
  subtitle?: string;
  items?: string[];
  kv?: string[];
  danger?: boolean;
  confirmLabel?: string;
}

/** 行的着色规则（统计行先判，避免「失败」二字把统计表染红） */
const RE_STAT_LINE = /^\s*(总数|合计|目录|文件|字节|时间|速度|已结束|Total|Dirs|Files|Bytes|Times|Speed|Ended)\s*[:\s]/i;
const RE_ERR = /(错误|error|失败|denied|拒绝|无法|invalid|不存在|超时|timeout)/i;

function classify(line: string): ConsoleLine['kind'] {
  if (RE_STAT_LINE.test(line)) return 'sum';
  if (RE_ERR.test(line) && !/[ \t]0[ \t]+0[ \t]*$/.test(line)) return 'err';
  return '';
}

function fmtElapsed(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  if (m >= 60) {
    const h = Math.floor(m / 60);
    return `${h}:${String(m % 60).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export default function App() {
  const [st, setSt] = useState<Settings>(defaultSettings);
  const [loaded, setLoaded] = useState(false);

  const [lines, setLines] = useState<ConsoleLine[]>([]);
  const [running, setRunning] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [status, setStatus] = useState<{ text: string; level?: Level }>({ text: '就绪' });
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [summary, setSummary] = useState<Summary>({});
  const [toast, setToast] = useState<{ text: string; tone: ToastTone } | null>(null);
  const [activePreset, setActivePreset] = useState<string | null>(null);
  const [pathInfo, setPathInfo] = useState<{ src?: api.PathInfo; dst?: api.PathInfo }>({});

  const [confirmReq, setConfirmReq] = useState<ConfirmReq | null>(null);
  const confirmResolve = useRef<((v: boolean) => void) | null>(null);

  const idRef = useRef(0);
  const rawRef = useRef<string[]>([]);
  const bufferRef = useRef<ConsoleLine[]>([]);
  const flushTimer = useRef<number | null>(null);
  const startTs = useRef(0);
  const timerRef = useRef<number | null>(null);
  const toastTimer = useRef<number | null>(null);

  // ---------------------------------------------------------------- 派生

  const built = useMemo(
    () =>
      buildCommand({
        src: st.src,
        dst: st.dst,
        flags: st.flags,
        nums: st.nums,
        xd: splitPatterns(st.xd),
        xf: splitPatterns(st.xf),
        log: st.log,
      }),
    [st],
  );

  const pathWarns = useMemo(() => checkPaths(st.src, st.dst), [st.src, st.dst]);
  const dangers = useMemo(() => dangerList(st.flags), [st.flags]);
  /** 路径没填完时不该显示成「参数有误」，那会把首次打开的人吓一跳 */
  const missingPaths = !st.src.trim() || !st.dst.trim();

  // ---------------------------------------------------------------- 基础动作

  const patch = (p: Partial<Settings>) => setSt((s) => ({ ...s, ...p }));

  const notify = (text: string, tone: ToastTone = 'info') => {
    setToast({ text, tone });
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 2400);
  };

  const appendLocal = (text: string, kind: ConsoleLine['kind'] = '') => {
    const item: ConsoleLine = { id: idRef.current++, text, kind };
    bufferRef.current.push(item);
    rawRef.current.push(text);
  };

  const flushLines = () => {
    flushTimer.current = null;
    if (bufferRef.current.length === 0) return;
    const batch = bufferRef.current;
    bufferRef.current = [];
    setLines((prev) => {
      const next = prev.concat(batch);
      return next.length > MAX_LINES ? next.slice(next.length - MAX_LINES) : next;
    });
  };

  const scheduleFlush = () => {
    if (flushTimer.current !== null) return;
    flushTimer.current = window.setTimeout(flushLines, FLUSH_INTERVAL);
  };

  const stopTimer = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  // ---------------------------------------------------------------- 生命周期

  // 读配置（只读一次）
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const raw = await api.loadSettings();
        if (alive && raw) setSt(normalizeSettings(raw));
      } catch {
        /* 读不到就用默认值，不该拦住启动 */
      } finally {
        if (alive) setLoaded(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  // 写配置（防抖，改动停下 800ms 才落盘）
  useEffect(() => {
    if (!loaded || !api.isTauri) return;
    const t = window.setTimeout(() => {
      void api.saveSettings(st).catch(() => {
        /* 保存失败不打扰用户，下次改动会再试 */
      });
    }, 800);
    return () => window.clearTimeout(t);
  }, [st, loaded]);

  // 主题
  useEffect(() => {
    document.documentElement.dataset.theme = st.theme;
  }, [st.theme]);

  // 路径状态探测（防抖 400ms）
  useEffect(() => {
    if (!api.isTauri) return;
    let alive = true;
    const t = window.setTimeout(() => {
      void (async () => {
        try {
          const info = await api.probePaths([st.src, st.dst]);
          if (alive) setPathInfo({ src: info[0], dst: info[1] });
        } catch {
          /* 探测失败只是少个徽章 */
        }
      })();
    }, 400);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [st.src, st.dst]);

  // 后端事件：逐行输出 + 结束
  useEffect(() => {
    const unsubs: Array<() => void> = [];
    let alive = true;

    void api
      .onLine((text) => {
        appendLocal(text, classify(text));
        scheduleFlush();
      })
      .then((u) => (alive ? unsubs.push(u) : u()));

    void api
      .onExit((payload) => {
        flushLines();
        stopTimer();
        setRunning(false);

        const output = rawRef.current.join('\n');
        const v = makeVerdict(output, payload.code, payload.killed);
        setVerdict(v);
        setSummary(parseSummary(output));
        setStatus({
          text: `退出码 ${payload.code} · ${v.headline}`,
          level: v.level,
        });

        const tail = payload.killed
          ? '\n=== 已被手动停止 ==='
          : `\n=== 退出码 ${payload.code}：${v.headline} ===`;
        const item: ConsoleLine = {
          id: idRef.current++,
          text: tail,
          kind: v.level === 'ok' ? 'ok' : 'err',
        };
        setLines((prev) => {
          const next = prev.concat(item);
          return next.length > MAX_LINES ? next.slice(next.length - MAX_LINES) : next;
        });
      })
      .then((u) => (alive ? unsubs.push(u) : u()));

    return () => {
      alive = false;
      unsubs.forEach((u) => u());
    };
    // appendLocal / flushLines 都是 ref 操作，不会过期
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 卸载时清理定时器
  useEffect(
    () => () => {
      stopTimer();
      if (flushTimer.current) window.clearTimeout(flushTimer.current);
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
    },
    [],
  );

  // ---------------------------------------------------------------- 确认弹窗

  const ask = (req: ConfirmReq) =>
    new Promise<boolean>((resolve) => {
      confirmResolve.current = resolve;
      setConfirmReq(req);
    });

  const answer = (ok: boolean) => {
    confirmResolve.current?.(ok);
    confirmResolve.current = null;
    setConfirmReq(null);
  };

  // ---------------------------------------------------------------- 运行

  const doRun = async (args: string[], dryRun: boolean) => {
    const head: ConsoleLine = { id: idRef.current++, text: `$ ${formatCmd(args)}`, kind: 'cmd' };
    bufferRef.current = [];
    rawRef.current = [head.text];
    setLines([head]);
    setVerdict(null);
    setSummary({});
    setRunning(true);
    setElapsed(0);
    setStatus({ text: dryRun ? '试运行中…' : '运行中…' });

    startTs.current = Date.now();
    stopTimer();
    timerRef.current = window.setInterval(() => {
      setElapsed(Math.floor((Date.now() - startTs.current) / 1000));
    }, 500);

    try {
      await api.runRobocopy(args);
    } catch (e) {
      stopTimer();
      setRunning(false);
      const msg = e instanceof Error ? e.message : String(e);
      setStatus({ text: msg, level: 'fatal' });
      appendLocal(msg, 'err');
      flushLines();
    }
  };

  const start = async (dryRun: boolean) => {
    if (running) return;

    const preview = buildCommand({
      src: st.src,
      dst: st.dst,
      flags: st.flags,
      nums: st.nums,
      xd: splitPatterns(st.xd),
      xf: splitPatterns(st.xf),
      log: st.log,
      forceDryRun: dryRun,
    });
    if (!preview.args) {
      setStatus({ text: preview.error, level: 'fatal' });
      notify(preview.error, 'error');
      return;
    }

    // 现查一次路径状态，别拿 400ms 前的缓存做决定
    let srcInfo: api.PathInfo | undefined;
    let dstInfo: api.PathInfo | undefined;
    try {
      const info = await api.probePaths([st.src, st.dst]);
      srcInfo = info[0];
      dstInfo = info[1];
    } catch {
      /* 后端不可用的情况下面仍会尝试执行，由 robocopy 自己报错 */
    }

    if (srcInfo && !srcInfo.exists) {
      setStatus({ text: '源目录不存在', level: 'fatal' });
      notify('源目录不存在，先把路径改对', 'error');
      return;
    }
    if (srcInfo && !srcInfo.is_dir) {
      setStatus({ text: '源路径不是目录', level: 'fatal' });
      notify('源路径不是目录', 'error');
      return;
    }

    if (dstInfo && !dstInfo.exists) {
      const ok = await ask({
        title: '目标目录还不存在',
        subtitle: 'robocopy 会自动创建它。要现在确认继续吗？',
        kv: [st.dst.trim()],
        confirmLabel: '继续',
      });
      if (!ok) return;
    }

    if (pathWarns.length > 0) {
      const ok = await ask({
        title: '发现路径问题',
        subtitle: '这些问题通常意味着复制结果不是你想要的：',
        items: pathWarns,
        kv: [`源：${st.src.trim()}`, `目标：${st.dst.trim()}`],
        danger: true,
        confirmLabel: '仍然继续',
      });
      if (!ok) return;
    }

    if (!dryRun && dangers.length > 0) {
      const ok = await ask({
        title: '危险操作确认',
        subtitle: '以下开关会删除文件，且无法从回收站恢复：',
        items: dangers,
        kv: [`源：${st.src.trim()}`, `目标：${st.dst.trim()}`],
        danger: true,
        confirmLabel: '我已确认，执行',
      });
      if (!ok) return;
    }

    await doRun(preview.args, dryRun);
  };

  const stop = async () => {
    try {
      await api.stopRobocopy();
      setStatus({ text: '正在停止…', level: 'warn' });
    } catch (e) {
      notify(`停止失败：${e instanceof Error ? e.message : String(e)}`, 'error');
    }
  };

  const clearOutput = () => {
    setLines([]);
    rawRef.current = [];
    bufferRef.current = [];
    setVerdict(null);
    setSummary({});
    setStatus({ text: '就绪' });
  };

  // 快捷键：Ctrl+Enter 试运行，Ctrl+Shift+Enter 正式执行，Esc 关弹窗
  const startRef = useRef(start);
  startRef.current = start;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && confirmReq) {
        answer(false);
        return;
      }
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        void startRef.current(!e.shiftKey);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // confirmReq 只在是否打开上有意义
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [confirmReq]);

  // ---------------------------------------------------------------- 其它动作

  const pickDir = async (which: 'src' | 'dst') => {
    try {
      const p = await api.pickDirectory(which === 'src' ? '选择源目录' : '选择目标目录');
      if (p) patch(which === 'src' ? { src: p } : { dst: p });
    } catch (e) {
      notify(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  const swapPaths = () => setSt((s) => ({ ...s, src: s.dst, dst: s.src }));

  const openTarget = async () => {
    const p = st.dst.trim();
    if (!p) {
      notify('目标目录还没填', 'error');
      return;
    }
    try {
      await api.openDirectory(p);
    } catch (e) {
      notify(`打开失败：${e instanceof Error ? e.message : String(e)}`, 'error');
    }
  };

  const copyCmd = async () => {
    if (!built.args) return;
    const text = built.cmd;
    try {
      await navigator.clipboard.writeText(text);
      notify('命令已复制');
    } catch {
      // WebView 里 clipboard API 偶尔被拒，退回到老办法
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      notify(ok ? '命令已复制' : '复制失败，请手动选中', ok ? 'info' : 'error');
    }
  };

  const exportBat = async () => {
    if (!built.args) {
      notify(built.error, 'error');
      return;
    }
    try {
      const p = await api.pickSavePath('导出批处理', `${stampName()}.bat`, 'bat', '批处理');
      if (!p) return;
      const saved = await api.exportBat(p, built.args);
      notify(`已导出到 ${saved}`);
    } catch (e) {
      notify(`导出失败：${e instanceof Error ? e.message : String(e)}`, 'error');
    }
  };

  const pickLog = async () => {
    try {
      const p = await api.pickSavePath('日志保存位置', `${stampName()}.log`, 'log', '日志');
      if (p) patch({ log: p });
    } catch (e) {
      notify(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  const applyPreset = (p: Preset) => {
    const { flags, nums } = presetValues(p);
    setSt((s) => ({ ...s, flags, nums }));
    setActivePreset(p.id);
    setStatus({ text: `已套用预设：${p.name}` });
  };

  const clearOptions = () => {
    setSt((s) => ({ ...s, flags: emptyFlags(), nums: defaultNums() }));
    setActivePreset(null);
    setStatus({ text: '已清空所有选项' });
  };

  const toggleFlag = (k: FlagKey) => {
    setSt((s) => ({ ...s, flags: { ...s.flags, [k]: !s.flags[k] } }));
    setActivePreset(null);
  };

  const setNum = (k: NumKey, v: number) => {
    setSt((s) => ({ ...s, nums: { ...s.nums, [k]: v } }));
    setActivePreset(null);
  };

  const toggleTheme = () => patch({ theme: st.theme === 'dark' ? 'light' : 'dark' });

  // ---------------------------------------------------------------- 渲染

  const srcBadge = renderPathBadge(pathInfo.src, 'src');
  const dstBadge = renderPathBadge(pathInfo.dst, 'dst');
  const allWarns = [...pathWarns, ...dangers];
  const primaryDanger = dangers.length > 0;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">
            <ArrowRightLeft size={17} />
          </span>
          <div>
            <h1>Robocopy 助手</h1>
            <div className="sub">Windows 内置复制引擎 · 图形封装</div>
          </div>
        </div>
        <div className="spacer" />
        <button
          className="btn btn-ghost btn-icon"
          onClick={toggleTheme}
          title={st.theme === 'dark' ? '切换到浅色' : '切换到深色'}
          aria-label="切换主题"
        >
          {st.theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
        </button>
      </header>

      <main className="layout">
        {/* ============================ 左栏 ============================ */}
        <div className="col-left">
          <Panel step="1" title="源 / 目标">
            <div className="field">
              <div className="label">
                源目录 {srcBadge}
              </div>
              <div className="path-row">
                <input
                  className="input"
                  value={st.src}
                  spellCheck={false}
                  placeholder={'例如 D:\\资料\\待备份'}
                  onChange={(e) => patch({ src: e.target.value })}
                />
                <button
                  className="btn btn-icon"
                  onClick={() => void pickDir('src')}
                  title="浏览…"
                  aria-label="选择源目录"
                >
                  <FolderOpen size={15} />
                </button>
              </div>
            </div>

            <div className="field">
              <div className="label">
                目标目录 {dstBadge}
              </div>
              <div className="path-row">
                <input
                  className="input"
                  value={st.dst}
                  spellCheck={false}
                  placeholder={'例如 E:\\备份\\资料'}
                  onChange={(e) => patch({ dst: e.target.value })}
                />
                <button
                  className="btn btn-icon"
                  onClick={() => void pickDir('dst')}
                  title="浏览…"
                  aria-label="选择目标目录"
                >
                  <FolderOpen size={15} />
                </button>
              </div>
            </div>

            <div className="row mt-10">
              <button className="btn btn-sm" onClick={swapPaths} title="把源和目标对调">
                <ArrowRightLeft size={13} /> 交换
              </button>
              <button className="btn btn-sm" onClick={() => void openTarget()} disabled={!st.dst.trim()}>
                <FolderOpen size={13} /> 打开目标
              </button>
              <span className="grow" />
              <span className="muted" style={{ fontSize: 11 }}>
                目标不存在时会自动创建
              </span>
            </div>
          </Panel>

          <Panel step="2" title="预设方案" hint="点一下套用">
            <PresetGrid activeId={activePreset} onApply={applyPreset} />
            <div className="row mt-10">
              <button className="btn btn-sm" onClick={clearOptions}>
                <RotateCcw size={13} /> 清空所有选项
              </button>
              <span className="grow" />
              <span className="muted" style={{ fontSize: 11 }}>
                预设只会重置参数，不会改路径
              </span>
            </div>
          </Panel>

          <Panel step="3" title="参数">
            <FlagList flags={st.flags} onToggle={toggleFlag} />
            <div className="sep" />
            <NumGrid nums={st.nums} onChange={setNum} />
          </Panel>

          <Panel step="4" title="排除 / 日志">
            <div className="field">
              <div className="label">/XD 排除目录</div>
              <textarea
                className="input"
                rows={2}
                spellCheck={false}
                value={st.xd}
                placeholder={'每行一个，或用分号分隔。例如 node_modules'}
                onChange={(e) => patch({ xd: e.target.value })}
              />
            </div>
            <div className="field">
              <div className="label">/XF 排除文件</div>
              <textarea
                className="input"
                rows={2}
                spellCheck={false}
                value={st.xf}
                placeholder={'通配符，例如 *.tmp; *.bak'}
                onChange={(e) => patch({ xf: e.target.value })}
              />
            </div>
            <div className="field">
              <div className="label">/LOG 日志文件</div>
              <div className="path-row">
                <input
                  className="input"
                  value={st.log}
                  spellCheck={false}
                  placeholder="留空 = 不写日志"
                  onChange={(e) => patch({ log: e.target.value })}
                />
                <button className="btn btn-sm" onClick={() => void pickLog()}>
                  选择…
                </button>
              </div>
            </div>
          </Panel>
        </div>

        {/* ============================ 右栏 ============================ */}
        <div className="col-right">
          {/* 命令预览常驻在这里：它属于「执行」这一步，跟着按钮一起看最顺 */}
          <section className="panel" style={{ padding: '10px 12px' }}>
            <div className="cmd-row">
              <span className="cmd-tag">命令</span>
              <div className={built.error && !missingPaths ? 'cmdbox error' : 'cmdbox'}>
                {missingPaths ? (
                  <span className="muted">填好上面两个目录后，这里会实时生成命令</span>
                ) : built.error ? (
                  `参数有误：${built.error}`
                ) : (
                  built.cmd
                )}
              </div>
              <button
                className="btn btn-sm btn-icon"
                onClick={() => void copyCmd()}
                disabled={!built.args}
                title="复制命令"
                aria-label="复制命令"
              >
                <ClipboardCopy size={14} />
              </button>
              <button
                className="btn btn-sm btn-icon"
                onClick={() => void exportBat()}
                disabled={!built.args}
                title="导出 .bat"
                aria-label="导出批处理"
              >
                <Download size={14} />
              </button>
            </div>
            {allWarns.length > 0 && (
              <div className="mt-10">
                <WarnList items={pathWarns} />
                <WarnList items={dangers} danger />
              </div>
            )}
          </section>

          <section className="panel" style={{ padding: '10px 12px' }}>
            <div className="run-bar">
              <button className="btn" onClick={() => void start(true)} disabled={running}>
                <Play size={14} /> 试运行
              </button>
              <button
                className={primaryDanger ? 'btn btn-danger' : 'btn btn-primary'}
                onClick={() => void start(false)}
                disabled={running}
              >
                <Play size={14} /> 正式执行
              </button>
              <button className="btn" onClick={() => void stop()} disabled={!running}>
                <Square size={13} /> 停止
              </button>
              <button
                className="btn btn-ghost btn-icon"
                onClick={clearOutput}
                disabled={running || lines.length === 0}
                title="清空输出"
                aria-label="清空输出"
              >
                <Trash2 size={15} />
              </button>
              <span className="grow" />
              {running && <Loader2 size={14} className="spin" />}
              <span className={status.level ? `status-pill ${status.level}` : 'status-pill'}>
                {status.text}
              </span>
              <span className="elapsed">{fmtElapsed(elapsed)}</span>
            </div>
          </section>

          <Terminal
            lines={lines}
            running={running}
            emptyHint={
              api.isTauri
                ? '点「试运行」先看会动哪些文件（/L 只列清单，不复制）。\n运行输出会实时出现在这里。'
                : '当前是浏览器预览，无法真正调用 robocopy。\n用 npm run dev 启动桌面窗口后再试。'
            }
          />

          {verdict && <VerdictCard verdict={verdict} summary={summary} />}
        </div>
      </main>

      {confirmReq && (
        <Modal
          title={confirmReq.title}
          subtitle={confirmReq.subtitle}
          danger={confirmReq.danger}
          onDismiss={() => answer(false)}
          actions={[
            { label: '取消', onClick: () => answer(false), variant: 'ghost' },
            {
              label: confirmReq.confirmLabel ?? '继续',
              onClick: () => answer(true),
              variant: confirmReq.danger ? 'danger' : 'primary',
            },
          ]}
        >
          {confirmReq.items && <WarnList items={confirmReq.items} danger={confirmReq.danger} />}
          {confirmReq.kv && (
            <div className="kv">
              {confirmReq.kv.map((k) => (
                <span key={k}>{k}</span>
              ))}
            </div>
          )}
        </Modal>
      )}

      {toast && <Toast text={toast.text} tone={toast.tone} />}
    </div>
  );
}

/** 输入框旁边的路径状态徽章 */
function renderPathBadge(info: api.PathInfo | undefined, which: 'src' | 'dst') {
  if (!info || !info.path.trim()) return null;
  if (info.exists && info.is_dir) return <Badge tone="ok">目录存在</Badge>;
  if (info.exists && !info.is_dir) return <Badge tone="err">不是目录</Badge>;
  return <Badge tone="warn">{which === 'dst' ? '不存在（将创建）' : '不存在'}</Badge>;
}
