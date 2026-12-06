import type { ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Info, XCircle } from 'lucide-react';

/* ---------------------------------------------------------------- 卡片 */

export function Panel({
  step,
  title,
  hint,
  children,
  className = '',
}: {
  step?: string;
  title: ReactNode;
  hint?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`panel ${className}`}>
      <div className="panel-head">
        {step && <span className="panel-step">{step}</span>}
        <span className="panel-title">{title}</span>
        {hint && <span className="panel-hint">{hint}</span>}
      </div>
      {children}
    </section>
  );
}

/* ---------------------------------------------------------------- 徽章 */

type Tone = 'ok' | 'warn' | 'err' | 'muted';

export function Badge({ tone = 'muted', children }: { tone?: Tone; children: ReactNode }) {
  const cls = tone === 'err' ? 'badge-err' : `badge-${tone}`;
  return <span className={`badge ${cls}`}>{children}</span>;
}

export function Dot({ tone = 'muted' }: { tone?: Tone }) {
  const color =
    tone === 'ok' ? 'var(--ok)' : tone === 'warn' ? 'var(--warn)' : tone === 'err' ? 'var(--danger)' : 'var(--text-3)';
  return <span className="dot" style={{ color }} />;
}

/* ---------------------------------------------------------------- 警告列表 */

export function WarnList({ items, danger = false }: { items: string[]; danger?: boolean }) {
  if (items.length === 0) return null;
  return (
    <ul className="warn-list">
      {items.map((t) => (
        <li key={t} className={danger ? 'danger' : undefined}>
          <AlertTriangle size={13} />
          <span>{t}</span>
        </li>
      ))}
    </ul>
  );
}

/* ---------------------------------------------------------------- 弹窗 */

export interface ModalAction {
  label: string;
  onClick: () => void;
  variant?: 'primary' | 'danger' | 'ghost';
}

export function Modal({
  title,
  subtitle,
  danger = false,
  children,
  actions,
  onDismiss,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  danger?: boolean;
  children?: ReactNode;
  actions: ModalAction[];
  onDismiss?: () => void;
}) {
  return (
    <div className="modal-mask" onMouseDown={onDismiss}>
      <div
        className={danger ? 'modal danger' : 'modal'}
        role="dialog"
        aria-modal="true"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <h3>
          {danger ? <AlertTriangle size={17} /> : <Info size={17} />}
          {title}
        </h3>
        {subtitle && <div className="modal-sub">{subtitle}</div>}
        {children && <div className="modal-body">{children}</div>}
        <div className="modal-actions">
          {actions.map((a) => (
            <button
              key={a.label}
              className={
                a.variant === 'danger'
                  ? 'btn btn-danger'
                  : a.variant === 'ghost'
                    ? 'btn btn-ghost'
                    : 'btn btn-primary'
              }
              onClick={a.onClick}
            >
              {a.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- Toast */

export function Toast({ text, tone }: { text: string; tone: 'info' | 'error' }) {
  return (
    <div className={tone === 'error' ? 'toast error' : 'toast'} role="status">
      {tone === 'error' ? <XCircle size={15} /> : <CheckCircle2 size={15} />}
      <span>{text}</span>
    </div>
  );
}
