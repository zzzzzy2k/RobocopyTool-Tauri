import { useEffect, useRef } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, XCircle } from 'lucide-react';

import type { Level, Summary, Verdict } from '../core/parse';
import { formatBytes } from '../core/parse';

export type LineKind = '' | 'err' | 'sum' | 'ok' | 'cmd' | 'dim';

export interface ConsoleLine {
  id: number;
  text: string;
  kind: LineKind;
}

/** 界面上最多渲染这么多行 —— 全量 2 万行会让 WebView 卡住，而人只看末尾 */
const MAX_RENDER = 1200;

const KIND_CLASS: Record<LineKind, string> = {
  '': 'ln',
  err: 'ln ln-err',
  sum: 'ln ln-sum',
  ok: 'ln ln-ok',
  cmd: 'ln ln-cmd',
  dim: 'ln ln-dim',
};

export function Terminal({
  lines,
  running,
  emptyHint,
}: {
  lines: ConsoleLine[];
  running: boolean;
  emptyHint: string;
}) {
  const bodyRef = useRef<HTMLDivElement>(null);
  /** 只有用户本来就贴在底部时才自动滚，否则往上翻历史会被硬拽回来 */
  const pinnedRef = useRef(true);

  useEffect(() => {
    const el = bodyRef.current;
    if (el && pinnedRef.current) el.scrollTop = el.scrollHeight;
  }, [lines]);

  useEffect(() => {
    if (lines.length === 0) pinnedRef.current = true;
  }, [lines.length]);

  const shown = lines.length > MAX_RENDER ? lines.slice(lines.length - MAX_RENDER) : lines;
  const hiddenCount = lines.length - shown.length;

  return (
    <div className="terminal">
      <div className="term-head">
        <span className="term-lights">
          <i />
          <i />
          <i />
        </span>
        <span>robocopy 输出</span>
        <span style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 6 }}>
          {running && <Loader2 size={12} className="spin" />}
          {lines.length > 0 ? `${lines.length} 行` : '空闲'}
        </span>
      </div>
      <div
        className="term-body"
        ref={bodyRef}
        onScroll={() => {
          const el = bodyRef.current;
          if (!el) return;
          pinnedRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
        }}
      >
        {lines.length === 0 ? (
          <div className="term-empty">{emptyHint}</div>
        ) : (
          <>
            {hiddenCount > 0 && (
              <div className="term-more">⋯ 前面还有 {hiddenCount} 行未渲染（完整内容保留在结果统计里）</div>
            )}
            {shown.map((l) => (
              <div key={l.id} className={KIND_CLASS[l.kind] ?? 'ln'}>
                {l.text}
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- 结论 */

const VERDICT_ICON: Record<Level, typeof CheckCircle2> = {
  ok: CheckCircle2,
  warn: AlertTriangle,
  fail: XCircle,
  fatal: XCircle,
};

export function VerdictCard({ verdict, summary }: { verdict: Verdict; summary: Summary }) {
  const Icon = VERDICT_ICON[verdict.level];
  const files = summary.files;
  const dirs = summary.dirs;
  const bytes = summary.bytes;

  return (
    <div className={`verdict ${verdict.level}`}>
      <div className="verdict-head">
        <Icon size={16} />
        <span>{verdict.headline}</span>
        <span className="muted" style={{ fontWeight: 400, fontSize: 11.5, marginLeft: 'auto' }}>
          退出码 {verdict.code}
        </span>
      </div>
      <div className="verdict-sub">{verdict.subline}</div>

      {(files || dirs || bytes) && (
        <div className="stat-grid">
          {dirs && (
            <div className="stat">
              <span className="k">目录</span>
              <span className="v">{dirs.total}</span>
            </div>
          )}
          {files && (
            <>
              <div className="stat">
                <span className="k">文件总数</span>
                <span className="v">{files.total}</span>
              </div>
              <div className="stat">
                <span className="k">已复制</span>
                <span className={files.copied > 0 ? 'v good' : 'v'}>{files.copied}</span>
              </div>
              <div className="stat">
                <span className="k">跳过</span>
                <span className="v">{files.skipped}</span>
              </div>
              <div className="stat">
                <span className="k">失败</span>
                <span className={files.failed > 0 ? 'v bad' : 'v'}>{files.failed}</span>
              </div>
            </>
          )}
          {bytes && (
            <div className="stat">
              <span className="k">字节</span>
              <span className="v">{formatBytes(bytes.total)}</span>
            </div>
          )}
          {summary.times && (
            <div className="stat">
              <span className="k">耗时</span>
              <span className="v" style={{ fontSize: 12 }}>
                {summary.times.split(/\s+/)[0]}
              </span>
            </div>
          )}
          {summary.speed && (
            <div className="stat">
              <span className="k">速度</span>
              <span className="v" style={{ fontSize: 12 }}>
                {summary.speed}
              </span>
            </div>
          )}
        </div>
      )}

      {verdict.errors.length > 0 && (
        <div className="err-snippet">
          {verdict.errors.slice(0, 8).map((e) => (
            <div key={e}>{e}</div>
          ))}
          {verdict.errors.length > 8 && <div>⋯ 还有 {verdict.errors.length - 8} 条</div>}
        </div>
      )}

      {summary.ended && (
        <div className="muted" style={{ fontSize: 11, marginTop: 8 }}>
          结束于 {summary.ended}
        </div>
      )}
    </div>
  );
}
