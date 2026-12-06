import { useEffect, useState, type ReactNode } from 'react';
import { ArrowRightLeft, Copy, Eye, Layers, MoveRight, Wifi } from 'lucide-react';

import {
  FLAG_OPTS,
  GROUP_LABEL,
  GROUP_ORDER,
  NUM_OPTS,
  PRESETS,
  type FlagKey,
  type Flags,
  type NumKey,
  type NumOpt,
  type Nums,
  type Preset,
} from '../core/options';
import { clamp } from '../core/build';
import { Badge } from './ui';

/* ---------------------------------------------------------------- 预设 */

const PRESET_ICON: Record<string, ReactNode> = {
  incremental: <ArrowRightLeft size={14} />,
  append: <Copy size={14} />,
  mirror: <Layers size={14} />,
  move: <MoveRight size={14} />,
  network: <Wifi size={14} />,
  dryrun: <Eye size={14} />,
};

export function PresetGrid({
  activeId,
  onApply,
}: {
  activeId: string | null;
  onApply: (p: Preset) => void;
}) {
  return (
    <div className="preset-grid">
      {PRESETS.map((p) => {
        const cls = ['preset'];
        if (p.danger) cls.push('danger');
        if (activeId === p.id) cls.push('active');
        return (
          <button
            key={p.id}
            className={cls.join(' ')}
            onClick={() => onApply(p)}
            title={`${p.desc}\n等效命令：robocopy 源 目标 ${p.brief}`}
          >
            <span className="preset-ico">{PRESET_ICON[p.id]}</span>
            <span className="preset-body">
              <span className="preset-name">
                {p.name}
                {p.danger && <Badge tone="err">危险</Badge>}
              </span>
              <span className="preset-desc">{p.desc}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

/* ---------------------------------------------------------------- 开关列表 */

export function FlagList({
  flags,
  onToggle,
}: {
  flags: Flags;
  onToggle: (key: FlagKey) => void;
}) {
  return (
    <>
      {GROUP_ORDER.map((group) => {
        const items = FLAG_OPTS.filter((o) => o.group === group);
        if (items.length === 0) return null;
        return (
          <div className="opt-group" key={group}>
            <div className="opt-group-title">{GROUP_LABEL[group]}</div>
            <div className="opt-list">
              {items.map((o) => {
                const on = flags[o.key];
                const cls = ['opt-item'];
                if (on) cls.push('on');
                if (o.danger) cls.push('danger');
                return (
                  <label key={o.key} className={cls.join(' ')} title={`${o.sw} — ${o.desc}`}>
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={() => onToggle(o.key)}
                      aria-label={`${o.sw} ${o.short}`}
                    />
                    <code>{o.sw}</code>
                    <span>{o.short}</span>
                  </label>
                );
              })}
            </div>
          </div>
        );
      })}
    </>
  );
}

/* ---------------------------------------------------------------- 数值参数 */

function NumField({
  opt,
  value,
  onCommit,
}: {
  opt: NumOpt;
  value: number;
  onCommit: (v: number) => void;
}) {
  const [text, setText] = useState(String(value));

  // 外部（预设 / 恢复默认 / 读取配置）改了值就同步显示
  useEffect(() => {
    setText(String(value));
  }, [value]);

  const commit = (raw: string) => {
    const n = Number(raw);
    if (raw === '' || Number.isNaN(n)) return;
    onCommit(clamp(Math.trunc(n), opt.min, opt.max));
  };

  return (
    <div className="num-item" title={opt.desc}>
      <div className="num-head">
        <label>{opt.sw}</label>
        <span className="muted" style={{ fontSize: 11 }}>
          {opt.desc}
        </span>
      </div>
      <input
        type="text"
        inputMode="numeric"
        value={text}
        aria-label={opt.desc}
        onChange={(e) => {
          const t = e.target.value.replace(/[^\d]/g, '');
          setText(t);
          commit(t);
        }}
        onBlur={() => setText(String(value))}
        onKeyDown={(e) => {
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            const next = clamp(value + (e.key === 'ArrowUp' ? 1 : -1), opt.min, opt.max);
            onCommit(next);
            setText(String(next));
          }
        }}
      />
      <div className="hint">{opt.hint}</div>
    </div>
  );
}

export function NumGrid({
  nums,
  onChange,
}: {
  nums: Nums;
  onChange: (key: NumKey, value: number) => void;
}) {
  return (
    <div className="num-grid">
      {NUM_OPTS.map((o) => (
        <NumField key={o.key} opt={o} value={nums[o.key]} onCommit={(v) => onChange(o.key, v)} />
      ))}
    </div>
  );
}
