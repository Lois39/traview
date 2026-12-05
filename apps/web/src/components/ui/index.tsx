/**
 * Traview UI kit. Every screen builds from these primitives so the application
 * looks and behaves consistently. Keep new shared components here.
 */
import clsx from 'clsx';
import { AlertTriangle, ChevronLeft, ChevronRight, Inbox, Loader2, X } from 'lucide-react';
import {
  createContext, forwardRef, useContext, useEffect, useId, useState,
  type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes,
} from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { money } from '@/lib/format';

export const cx = clsx;

// ───────────────────────── Buttons ─────────────────────────

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'subtle';
type Size = 'sm' | 'md';
const variants: Record<Variant, string> = {
  primary: 'bg-brand-600 text-white hover:bg-brand-700 shadow-card disabled:bg-brand-300',
  secondary: 'bg-surface text-body border border-line-strong hover:bg-subtle shadow-card disabled:text-faint',
  ghost: 'text-body hover:bg-subtle disabled:text-faint',
  danger: 'bg-bad text-white hover:bg-red-800 shadow-card disabled:opacity-50',
  subtle: 'bg-brand-50 text-brand-700 hover:bg-brand-100 disabled:opacity-50',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  icon?: ReactNode;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', loading, icon, className, children, disabled, type = 'button', ...rest }, ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      className={cx(
        'inline-flex items-center justify-center gap-1.5 rounded-lg font-medium whitespace-nowrap transition-colors disabled:cursor-not-allowed',
        size === 'sm' ? 'h-8 px-2.5 text-xs' : 'h-9 px-3.5 text-sm',
        variants[variant], className,
      )}
      {...rest}
    >
      {loading ? <Loader2 className="size-4 animate-spin" /> : icon}
      {children}
    </button>
  );
});

export function IconButton({ label, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return <button type="button" aria-label={label} title={label} className={cx('inline-flex size-8 items-center justify-center rounded-lg text-muted hover:bg-subtle hover:text-ink', className)} {...rest} />;
}

// ───────────────────────── Form controls ─────────────────────────

const controlBase = 'rounded-lg border border-line-strong bg-surface px-3 text-ink placeholder:text-faint shadow-card focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100 disabled:bg-subtle disabled:text-muted';

/**
 * Default sizing for form controls. A width, height or text size passed by the caller
 * replaces the default instead of fighting it (Tailwind can't tell which class "wins").
 */
function sized(className: string | undefined, height: string | null) {
  const c = className ?? '';
  const has = (re: RegExp) => re.test(c);
  return cx(
    controlBase,
    !has(/(^|s)(w-|flex-1|grow)/) && 'w-full',
    height && !has(/(^|s)h-/) && height,
    !has(/(^|s)text-(xs|sm|base|lg)/) && 'text-sm',
  );
}

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }>(function Input({ className, invalid, ...rest }, ref) {
  return <input ref={ref} className={cx(sized(className, 'h-9'), invalid && 'border-bad focus:ring-red-100', className)} {...rest} />;
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement> & { invalid?: boolean }>(function Textarea({ className, invalid, rows = 3, ...rest }, ref) {
  return <textarea ref={ref} rows={rows} className={cx(sized(className, null), 'py-2', invalid && 'border-bad', className)} {...rest} />;
});

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement> & { invalid?: boolean; options?: { value: string; label: string }[]; placeholder?: string }>(
  function Select({ className, invalid, options, placeholder, children, ...rest }, ref) {
    return (
      <select ref={ref} className={cx(sized(className, 'h-9'), 'pr-8', invalid && 'border-bad', className)} {...rest}>
        {placeholder !== undefined && <option value="">{placeholder}</option>}
        {options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        {children}
      </select>
    );
  },
);

/** Label + control + hint/error. Pass the control as children. */
export function Field({ label, hint, error, required, children, className, htmlFor }: { label?: ReactNode; hint?: ReactNode; error?: string; required?: boolean; children: ReactNode; className?: string; htmlFor?: string }) {
  return (
    <div className={cx('space-y-1.5', className)}>
      {label && (
        <label htmlFor={htmlFor} className="block text-xs font-medium text-body">
          {label} {required && <span className="text-bad">*</span>}
        </label>
      )}
      {children}
      {error ? <p className="text-xs text-bad">{error}</p> : hint ? <p className="text-xs text-muted">{hint}</p> : null}
    </div>
  );
}

export function Checkbox({ label, description, className, ...rest }: InputHTMLAttributes<HTMLInputElement> & { label: ReactNode; description?: ReactNode }) {
  const id = useId();
  return (
    <label htmlFor={id} className={cx('flex cursor-pointer items-start gap-2.5', className)}>
      <input id={id} type="checkbox" className="mt-0.5 size-4 rounded border-line-strong accent-brand-600" {...rest} />
      <span>
        <span className="text-sm text-ink">{label}</span>
        {description && <span className="block text-xs text-muted">{description}</span>}
      </span>
    </label>
  );
}

// ───────────────────────── Surfaces ─────────────────────────

export function Card({ className, children, ...rest }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cx('rounded-xl border border-line bg-surface shadow-card', className)} {...rest}>{children}</div>;
}

export function CardHeader({ title, description, actions, className }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; className?: string }) {
  return (
    <div className={cx('flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-3.5', className)}>
      <div className="min-w-0">
        <h3 className="text-sm font-semibold text-ink">{title}</h3>
        {description && <p className="mt-0.5 text-xs text-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function CardBody({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cx('px-5 py-4', className)}>{children}</div>;
}

export function PageHeader({ title, description, actions, back, children }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; back?: { to: string; label: string }; children?: ReactNode }) {
  return (
    <div className="mb-5">
      {back && (
        <Link to={back.to} className="mb-2 inline-flex items-center gap-1 text-xs font-medium text-muted hover:text-ink">
          <ChevronLeft className="size-3.5" /> {back.label}
        </Link>
      )}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-tight text-ink">{title}</h1>
          {description && <div className="mt-1 text-sm text-muted">{description}</div>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </div>
  );
}

/** Label/value list used on detail pages. */
export function DetailList({ items, cols = 2 }: { items: { label: ReactNode; value: ReactNode; hidden?: boolean }[]; cols?: 1 | 2 | 3 }) {
  return (
    <dl className={cx('grid gap-x-6 gap-y-3', cols === 1 ? 'grid-cols-1' : cols === 2 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3')}>
      {items.filter((i) => !i.hidden).map((i, idx) => (
        <div key={idx} className="min-w-0">
          <dt className="text-xs text-muted">{i.label}</dt>
          <dd className="mt-0.5 break-words text-sm text-ink">{i.value ?? '—'}</dd>
        </div>
      ))}
    </dl>
  );
}

export function StatCard({ label, value, hint, tone = 'default', icon, to, onClick }: { label: ReactNode; value: ReactNode; hint?: ReactNode; tone?: 'default' | 'ok' | 'warn' | 'risk' | 'bad' | 'info'; icon?: ReactNode; to?: string; onClick?: () => void }) {
  const toneCls = { default: 'text-ink', ok: 'text-ok', warn: 'text-warn', risk: 'text-risk', bad: 'text-bad', info: 'text-info' }[tone];
  const inner = (
    <>
      <div className="flex items-center justify-between gap-2 text-xs font-medium text-muted">
        <span className="truncate">{label}</span>
        {icon && <span className="text-faint">{icon}</span>}
      </div>
      <div className={cx('mt-1.5 text-xl font-semibold tabular', toneCls)}>{value}</div>
      {hint && <div className="mt-0.5 truncate text-xs text-muted">{hint}</div>}
    </>
  );
  const cls = 'block rounded-xl border border-line bg-surface p-4 shadow-card text-left';
  if (to) return <Link to={to} className={cx(cls, 'hover:border-brand-300 transition-colors')}>{inner}</Link>;
  if (onClick) return <button type="button" onClick={onClick} className={cx(cls, 'w-full hover:border-brand-300 transition-colors')}>{inner}</button>;
  return <div className={cls}>{inner}</div>;
}

// ───────────────────────── Badges ─────────────────────────

export type Tone = 'neutral' | 'ok' | 'warn' | 'risk' | 'bad' | 'info' | 'brand';
const tones: Record<Tone, string> = {
  neutral: 'bg-subtle text-body ring-line',
  ok: 'bg-ok-bg text-ok ring-green-200',
  warn: 'bg-warn-bg text-warn ring-amber-200',
  risk: 'bg-risk-bg text-risk ring-orange-200',
  bad: 'bg-bad-bg text-bad ring-red-200',
  info: 'bg-info-bg text-info ring-blue-200',
  brand: 'bg-brand-50 text-brand-700 ring-brand-200',
};

export function Badge({ tone = 'neutral', children, className, dot }: { tone?: Tone; children: ReactNode; className?: string; dot?: boolean }) {
  return (
    <span className={cx('inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset', tones[tone], className)}>
      {dot && <span className="size-1.5 rounded-full bg-current" />}
      {children}
    </span>
  );
}

export const HEALTH: Record<string, { label: string; tone: Tone; description: string }> = {
  HEALTHY: { label: 'Healthy', tone: 'ok', description: 'No known outstanding issues' },
  ATTENTION: { label: 'Needs attention', tone: 'warn', description: 'Something needs action' },
  AT_RISK: { label: 'At risk', tone: 'risk', description: 'A deadline, payment or confirmation could affect the service' },
  BLOCKED: { label: 'Blocked', tone: 'bad', description: 'A critical dependency prevents progress' },
};
export function HealthBadge({ state }: { state: string }) {
  const h = HEALTH[state] ?? { label: state, tone: 'neutral' as Tone, description: '' };
  return <span title={h.description}><Badge tone={h.tone} dot>{h.label}</Badge></span>;
}

export const SEVERITY: Record<string, { label: string; tone: Tone }> = {
  CRITICAL: { label: 'Critical', tone: 'bad' }, HIGH: { label: 'High', tone: 'risk' }, MEDIUM: { label: 'Medium', tone: 'warn' }, LOW: { label: 'Low', tone: 'neutral' },
};
export function SeverityBadge({ severity }: { severity: string }) {
  const s = SEVERITY[severity] ?? { label: severity, tone: 'neutral' as Tone };
  return <Badge tone={s.tone}>{s.label}</Badge>;
}

/** Generic status → tone mapping for the many status enums. */
const STATUS_TONE: Record<string, Tone> = {
  PAID: 'ok', COMPLETE: 'ok', CONFIRMED: 'ok', ACTIVE: 'ok', COMPLETED: 'ok', APPROVED: 'ok', SENT: 'info', DELIVERED: 'ok', READ: 'ok', DONE: 'ok', ISSUED: 'info', ACCEPTED: 'ok', CONVERTED: 'ok', POSTED: 'ok', RECEIVED: 'ok', VERIFIED: 'ok', WAIVED: 'neutral', RESOLVED: 'ok', AUTO_RESOLVED: 'ok', PUBLISHED: 'ok', TRIALING: 'info',
  PARTIALLY_PAID: 'warn', INCOMPLETE: 'warn', PENDING: 'warn', AWAITING_SUPPLIER: 'warn', IN_PROGRESS: 'info', QUEUED: 'neutral', REQUESTED: 'info', OPEN: 'warn', SNOOZED: 'neutral', GRACE: 'warn', PAST_DUE: 'risk', AWAITING_APPROVAL: 'warn',
  OVERDUE: 'bad', MISSING: 'bad', FAILED: 'bad', REJECTED: 'bad', REFUSED: 'bad', BLOCKED: 'bad', CANCELLED: 'neutral', VOID: 'neutral', REVERSED: 'neutral', EXPIRED: 'bad', SUSPENDED: 'bad', LOST: 'neutral',
  UNPAID: 'risk', NOT_INVOICED: 'neutral', NOT_REQUIRED: 'neutral', NONE: 'neutral', DRAFT: 'neutral', TODO: 'neutral', REFUNDED: 'neutral', PARTIALLY_REFUNDED: 'warn', ESTIMATED: 'warn',
};
export function StatusBadge({ status, label }: { status: string | null | undefined; label?: string }) {
  if (!status) return <span className="text-faint">—</span>;
  return <Badge tone={STATUS_TONE[status] ?? 'neutral'}>{label ?? status.charAt(0) + status.slice(1).toLowerCase().replace(/_/g, ' ')}</Badge>;
}

// ───────────────────────── Money ─────────────────────────

export function Money({ value, currency = 'NGN', className, compact, muted }: { value: string | number | null | undefined; currency?: string; className?: string; compact?: boolean; muted?: boolean }) {
  return <span className={cx('tabular whitespace-nowrap', muted && 'text-muted', className)}>{money(value, currency, { compact })}</span>;
}

// ───────────────────────── Feedback ─────────────────────────

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cx('size-5 animate-spin text-brand-600', className)} />;
}

export function Loading({ label = 'Loading…' }: { label?: string }) {
  return <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted"><Spinner /> {label}</div>;
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 py-14 text-center">
      <AlertTriangle className="size-8 text-risk" />
      <div className="text-sm text-body">{(error as Error)?.message ?? 'Something went wrong'}</div>
      {onRetry && <Button size="sm" onClick={onRetry}>Try again</Button>}
    </div>
  );
}

export function EmptyState({ title, description, action, icon }: { title: string; description?: ReactNode; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
      <div className="mb-3 flex size-11 items-center justify-center rounded-full bg-subtle text-muted">{icon ?? <Inbox className="size-5" />}</div>
      <div className="text-sm font-medium text-ink">{title}</div>
      {description && <div className="mt-1 max-w-sm text-sm text-muted">{description}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Alert({ tone = 'info', title, children, action, className }: { tone?: 'info' | 'warn' | 'bad' | 'ok'; title?: ReactNode; children?: ReactNode; action?: ReactNode; className?: string }) {
  const cls = { info: 'bg-info-bg border-blue-200 text-info', warn: 'bg-warn-bg border-amber-200 text-warn', bad: 'bg-bad-bg border-red-200 text-bad', ok: 'bg-ok-bg border-green-200 text-ok' }[tone];
  return (
    <div className={cx('flex flex-wrap items-start justify-between gap-3 rounded-lg border px-4 py-3', cls, className)}>
      <div className="min-w-0 text-sm">
        {title && <div className="font-medium">{title}</div>}
        {children && <div className={cx(title && 'mt-0.5', 'text-body')}>{children}</div>}
      </div>
      {action}
    </div>
  );
}

// ───────────────────────── Table ─────────────────────────

export interface Column<T> {
  key: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  className?: string;
  align?: 'left' | 'right' | 'center';
  hideOnMobile?: boolean;
}

export function DataTable<T>({ columns, rows, rowKey, onRowClick, empty, loading, footer }: {
  columns: Column<T>[]; rows: T[] | undefined; rowKey: (r: T) => string; onRowClick?: (r: T) => void; empty?: ReactNode; loading?: boolean; footer?: ReactNode;
}) {
  if (loading) return <Loading />;
  if (!rows?.length) return <>{empty ?? <EmptyState title="Nothing here yet" />}</>;
  return (
    <div className="overflow-x-auto scroll-thin">
      <table className="w-full min-w-[640px] text-sm">
        <thead>
          <tr className="border-b border-line bg-subtle/60 text-left text-xs font-medium text-muted">
            {columns.map((c) => (
              <th key={c.key} className={cx('px-4 py-2.5 font-medium', c.align === 'right' && 'text-right', c.align === 'center' && 'text-center', c.hideOnMobile && 'hidden md:table-cell', c.className)}>{c.header}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={rowKey(r)} onClick={onRowClick ? () => onRowClick(r) : undefined} className={cx('border-b border-line last:border-0', onRowClick && 'cursor-pointer hover:bg-subtle/60')}>
              {columns.map((c) => (
                <td key={c.key} className={cx('px-4 py-3 align-middle', c.align === 'right' && 'text-right', c.align === 'center' && 'text-center', c.hideOnMobile && 'hidden md:table-cell', c.className)}>{c.cell(r)}</td>
              ))}
            </tr>
          ))}
        </tbody>
        {footer && <tfoot>{footer}</tfoot>}
      </table>
    </div>
  );
}

export function Pagination({ page, pages, total, onChange }: { page: number; pages: number; total: number; onChange: (p: number) => void }) {
  if (pages <= 1) return <div className="px-4 py-3 text-xs text-muted">{total} record{total === 1 ? '' : 's'}</div>;
  return (
    <div className="flex items-center justify-between border-t border-line px-4 py-2.5 text-xs text-muted">
      <span>{total} records · page {page} of {pages}</span>
      <div className="flex gap-1">
        <IconButton label="Previous page" disabled={page <= 1} onClick={() => onChange(page - 1)}><ChevronLeft className="size-4" /></IconButton>
        <IconButton label="Next page" disabled={page >= pages} onClick={() => onChange(page + 1)}><ChevronRight className="size-4" /></IconButton>
      </div>
    </div>
  );
}

// ───────────────────────── Tabs ─────────────────────────

export function Tabs({ tabs, value, onChange, className }: { tabs: { value: string; label: ReactNode; count?: number; hidden?: boolean }[]; value: string; onChange: (v: string) => void; className?: string }) {
  return (
    <div className={cx('flex gap-1 overflow-x-auto border-b border-line scroll-thin', className)} role="tablist">
      {tabs.filter((t) => !t.hidden).map((t) => (
        <button
          key={t.value} role="tab" aria-selected={value === t.value} type="button" onClick={() => onChange(t.value)}
          className={cx('-mb-px flex items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium transition-colors',
            value === t.value ? 'border-brand-600 text-brand-700' : 'border-transparent text-muted hover:text-ink')}
        >
          {t.label}
          {t.count !== undefined && t.count > 0 && <span className={cx('rounded-full px-1.5 text-xs', value === t.value ? 'bg-brand-100 text-brand-700' : 'bg-subtle text-muted')}>{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

/** Pill-style segmented filter */
export function Segmented({ options, value, onChange }: { options: { value: string; label: ReactNode }[]; value: string; onChange: (v: string) => void }) {
  return (
    <div className="inline-flex rounded-lg border border-line bg-subtle p-0.5">
      {options.map((o) => (
        <button key={o.value} type="button" onClick={() => onChange(o.value)}
          className={cx('rounded-md px-2.5 py-1 text-xs font-medium', value === o.value ? 'bg-surface text-ink shadow-card' : 'text-muted hover:text-ink')}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

// ───────────────────────── Modal & drawer ─────────────────────────

export function Modal({ open, onClose, title, description, children, footer, size = 'md' }: {
  open: boolean; onClose: () => void; title: ReactNode; description?: ReactNode; children: ReactNode; footer?: ReactNode; size?: 'sm' | 'md' | 'lg' | 'xl';
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = ''; };
  }, [open, onClose]);
  if (!open) return null;
  const w = { sm: 'max-w-md', md: 'max-w-lg', lg: 'max-w-2xl', xl: 'max-w-4xl' }[size];
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink/40 p-0 sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" className={cx('flex max-h-[92vh] w-full flex-col rounded-t-2xl bg-surface shadow-pop sm:rounded-2xl', w)}>
        <div className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-ink">{title}</h2>
            {description && <p className="mt-0.5 text-sm text-muted">{description}</p>}
          </div>
          <IconButton label="Close" onClick={onClose}><X className="size-4" /></IconButton>
        </div>
        <div className="overflow-y-auto px-5 py-4 scroll-thin">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function Drawer({ open, onClose, title, children, footer, width = 'max-w-xl' }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; width?: string }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex justify-end bg-ink/30" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={cx('flex h-full w-full flex-col bg-surface shadow-pop', width)}>
        <div className="flex items-center justify-between gap-4 border-b border-line px-5 py-4">
          <h2 className="min-w-0 truncate text-base font-semibold text-ink">{title}</h2>
          <IconButton label="Close" onClick={onClose}><X className="size-4" /></IconButton>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4 scroll-thin">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

/** Confirmation dialog with optional required reason (used for reversals, overrides, cancellations). */
export function ConfirmDialog({ open, onClose, onConfirm, title, description, confirmLabel = 'Confirm', tone = 'primary', reason, reasonLabel = 'Reason', loading }: {
  open: boolean; onClose: () => void; onConfirm: (reason: string) => void; title: ReactNode; description?: ReactNode; confirmLabel?: string; tone?: 'primary' | 'danger'; reason?: boolean; reasonLabel?: string; loading?: boolean;
}) {
  const [text, setText] = useState('');
  useEffect(() => { if (open) setText(''); }, [open]);
  return (
    <Modal open={open} onClose={onClose} title={title} size="sm"
      footer={<>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant={tone} loading={loading} disabled={reason && text.trim().length < 3} onClick={() => onConfirm(text.trim())}>{confirmLabel}</Button>
      </>}>
      {description && <div className="text-sm text-body">{description}</div>}
      {reason && <Field label={reasonLabel} required className="mt-3"><Textarea autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder="This will be recorded in the audit trail" /></Field>}
    </Modal>
  );
}

// ───────────────────────── Misc ─────────────────────────

export function Avatar({ name, className }: { name: string; className?: string }) {
  const parts = name.split(' ').filter(Boolean);
  const ini = ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase() || '?';
  return <span className={cx('inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-brand-100 text-xs font-semibold text-brand-700', className)} title={name}>{ini}</span>;
}

export function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return <div className="mb-2 flex items-center justify-between gap-2"><h4 className="text-xs font-semibold uppercase tracking-wide text-muted">{children}</h4>{action}</div>;
}

export function Divider({ className }: { className?: string }) {
  return <hr className={cx('my-4 border-line', className)} />;
}

/** Inline key metric with label, for financial summaries */
export function Metric({ label, value, tone, sub }: { label: ReactNode; value: ReactNode; tone?: 'ok' | 'bad' | 'warn' | 'muted'; sub?: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5">
      <span className="text-sm text-muted">{label}</span>
      <span className={cx('text-right text-sm font-medium tabular', tone === 'ok' && 'text-ok', tone === 'bad' && 'text-bad', tone === 'warn' && 'text-warn', tone === 'muted' && 'text-muted', !tone && 'text-ink')}>
        {value}
        {sub && <span className="block text-xs font-normal text-muted">{sub}</span>}
      </span>
    </div>
  );
}

// Simple disclosure context for dropdown menus
const MenuCtx = createContext<() => void>(() => {});
export function Menu({ trigger, children, align = 'right' }: { trigger: ReactNode; children: ReactNode; align?: 'left' | 'right' }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [open]);
  return (
    <div className="relative inline-block" onClick={(e) => e.stopPropagation()}>
      <span onClick={() => setOpen((o) => !o)}>{trigger}</span>
      {open && (
        <div className={cx('absolute z-40 mt-1 min-w-48 rounded-lg border border-line bg-surface py-1 shadow-pop', align === 'right' ? 'right-0' : 'left-0')}>
          <MenuCtx.Provider value={() => setOpen(false)}>{children}</MenuCtx.Provider>
        </div>
      )}
    </div>
  );
}
export function MenuItem({ onClick, children, danger, icon, disabled }: { onClick: () => void; children: ReactNode; danger?: boolean; icon?: ReactNode; disabled?: boolean }) {
  const close = useContext(MenuCtx);
  return (
    <button type="button" disabled={disabled} onClick={() => { close(); onClick(); }}
      className={cx('flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-subtle disabled:opacity-40', danger ? 'text-bad' : 'text-body')}>
      {icon}{children}
    </button>
  );
}
