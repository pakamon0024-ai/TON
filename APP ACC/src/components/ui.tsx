import {
  ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes, useEffect,
} from 'react'
import { Inbox, Loader2, X } from 'lucide-react'

export const cn = (...c: any[]) => c.filter(Boolean).join(' ')

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'default' | 'outline' | 'ghost' | 'destructive' | 'secondary'
  size?: 'sm' | 'md' | 'icon'
  loading?: boolean
}
export function Button({ variant = 'default', size = 'md', className, loading, children, disabled, type, ...p }: BtnProps) {
  const v = {
    default: 'bg-emerald-600 text-white hover:bg-emerald-700 shadow-sm',
    outline: 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50',
    ghost: 'text-slate-600 hover:bg-slate-100',
    destructive: 'bg-red-600 text-white hover:bg-red-700',
    secondary: 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100',
  }[variant]
  const s = { sm: 'h-8 px-3 text-sm', md: 'h-10 px-4 text-sm', icon: 'h-9 w-9' }[size]
  return (
    <button
      type={type ?? 'button'}
      disabled={disabled || loading}
      className={cn('inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg font-medium transition-colors disabled:pointer-events-none disabled:opacity-50', v, s, className)}
      {...p}
    >
      {loading && <Loader2 className="h-4 w-4 animate-spin" />}
      {children}
    </button>
  )
}

const fieldCls = 'h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm outline-none transition focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 disabled:bg-slate-100'

export function Input({ className, ...p }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cn(fieldCls, className)} {...p} />
}
export function Select({ className, children, ...p }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className={cn(fieldCls, 'pr-8', className)} {...p}>{children}</select>
}
export function Textarea({ className, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cn(fieldCls, 'h-auto min-h-[72px] py-2', className)} {...p} />
}

export function Field({ label, required, hint, children, className }: {
  label: string; required?: boolean; hint?: ReactNode; children: ReactNode; className?: string
}) {
  return (
    <label className={cn('block space-y-1', className)}>
      <span className="text-sm font-medium text-slate-700">
        {label} {required && <span className="text-red-500">*</span>}
      </span>
      {children}
      {hint && <span className="block text-xs text-slate-500">{hint}</span>}
    </label>
  )
}

export function Card({ title, actions, children, className, bodyClass }: {
  title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; bodyClass?: string
}) {
  return (
    <section className={cn('rounded-xl border border-slate-200 bg-white shadow-sm', className)}>
      {(title || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
          <h2 className="font-semibold text-slate-800">{title}</h2>
          <div className="flex flex-wrap gap-2">{actions}</div>
        </header>
      )}
      <div className={cn('p-4', bodyClass)}>{children}</div>
    </section>
  )
}

const tones = {
  green: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
  red: 'bg-red-50 text-red-700 ring-red-600/20',
  amber: 'bg-amber-50 text-amber-800 ring-amber-600/20',
  blue: 'bg-sky-50 text-sky-700 ring-sky-600/20',
  gray: 'bg-slate-100 text-slate-600 ring-slate-500/20',
}
export function Badge({ tone = 'gray', children, title }: { tone?: keyof typeof tones; children: ReactNode; title?: string }) {
  return <span title={title} className={cn('inline-flex items-center gap-1 whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-medium ring-1 ring-inset', tones[tone])}>{children}</span>
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('animate-pulse rounded-md bg-slate-200/70', className)} />
}

export function EmptyState({ title = 'ยังไม่มีข้อมูล', desc, action }: { title?: string; desc?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
      <Inbox className="h-10 w-10 text-slate-300" />
      <p className="font-medium text-slate-600">{title}</p>
      {desc && <p className="max-w-sm text-sm text-slate-500">{desc}</p>}
      {action}
    </div>
  )
}

export function PageHeader({ title, desc, actions }: { title: string; desc?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold text-slate-900 md:text-2xl">{title}</h1>
        {desc && <p className="mt-0.5 text-sm text-slate-500">{desc}</p>}
      </div>
      {actions && <div className="no-print flex flex-wrap gap-2">{actions}</div>}
    </div>
  )
}

/** โมดัลบนเดสก์ท็อป / bottom sheet บนมือถือ */
export function Sheet({ open, onClose, title, children, footer, wide }: {
  open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; wide?: boolean
}) {
  useEffect(() => {
    if (!open) return
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', h)
    document.body.style.overflow = 'hidden'
    return () => { window.removeEventListener('keydown', h); document.body.style.overflow = '' }
  }, [open, onClose])
  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center md:items-center md:p-4">
      <div className="absolute inset-0 bg-slate-900/40" onClick={onClose} />
      <div className={cn('relative flex max-h-[92vh] w-full flex-col rounded-t-2xl bg-white shadow-2xl md:rounded-2xl', wide ? 'md:max-w-4xl' : 'md:max-w-lg')}>
        <div className="mx-auto mt-2 h-1.5 w-10 rounded-full bg-slate-300 md:hidden" />
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
          <h3 className="text-base font-semibold">{title}</h3>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="ปิด"><X className="h-5 w-5" /></Button>
        </div>
        <div className="flex-1 overflow-y-auto p-4">{children}</div>
        {footer && (
          <div className="flex justify-end gap-2 border-t border-slate-100 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">{footer}</div>
        )}
      </div>
    </div>
  )
}

export function Tabs<T extends string>({ value, onChange, items, className }: {
  value: T; onChange: (v: any) => void; items: { value: T; label: ReactNode }[]; className?: string
}) {
  return (
    <div className={cn('inline-flex rounded-lg bg-slate-100 p-1', className)}>
      {items.map((it) => (
        <button key={it.value} type="button" onClick={() => onChange(it.value)}
          className={cn('rounded-md px-3 py-1.5 text-sm font-medium transition', value === it.value ? 'bg-white text-emerald-700 shadow-sm' : 'text-slate-600 hover:text-slate-900')}>
          {it.label}
        </button>
      ))}
    </div>
  )
}

export function Stat({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: 'red' | 'green' }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <p className="text-xs font-medium text-slate-500">{label}</p>
      <p className={cn('tnum mt-1 text-xl font-semibold md:text-2xl', tone === 'red' ? 'text-red-600' : tone === 'green' ? 'text-emerald-700' : 'text-slate-900')}>{value}</p>
      {sub && <p className="mt-0.5 text-xs text-slate-500">{sub}</p>}
    </div>
  )
}

// ---------- ตาราง (เดสก์ท็อป) / การ์ด (มือถือ) ----------
export interface Col<T> {
  key: string
  label: string
  render?: (r: T) => ReactNode
  num?: boolean
  className?: string
  hideOnMobile?: boolean
}
export function DataList<T>({ rows, cols, loading, rowKey, onRowClick, empty, mobileTitle, footer, rowClass }: {
  rows: T[]; cols: Col<T>[]; loading?: boolean; rowKey: (r: T) => string
  onRowClick?: (r: T) => void; empty?: ReactNode; mobileTitle?: (r: T) => ReactNode
  footer?: ReactNode; rowClass?: (r: T) => string
}) {
  const val = (c: Col<T>, r: T) => (c.render ? c.render(r) : ((r as any)[c.key] ?? '-'))
  if (loading) {
    return <div className="space-y-2 p-2">{Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}</div>
  }
  if (!rows.length) return <>{empty ?? <EmptyState />}</>
  return (
    <>
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
              {cols.map((c) => (
                <th key={c.key} className={cn('whitespace-nowrap px-3 py-2 font-medium', c.num && 'text-right', c.className)}>{c.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={rowKey(r)} onClick={onRowClick ? () => onRowClick(r) : undefined}
                className={cn('border-b border-slate-100 last:border-0', onRowClick && 'cursor-pointer hover:bg-emerald-50/50', rowClass?.(r))}>
                {cols.map((c) => (
                  <td key={c.key} className={cn('px-3 py-2 align-middle', c.num && 'num', c.className)}>{val(c, r)}</td>
                ))}
              </tr>
            ))}
          </tbody>
          {footer && <tfoot>{footer}</tfoot>}
        </table>
      </div>
      <div className="space-y-2 md:hidden">
        {rows.map((r) => (
          <div key={rowKey(r)} onClick={onRowClick ? () => onRowClick(r) : undefined}
            className={cn('rounded-lg border border-slate-200 bg-white p-3', onRowClick && 'active:bg-emerald-50', rowClass?.(r))}>
            {mobileTitle && <div className="mb-2 font-medium">{mobileTitle(r)}</div>}
            <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
              {cols.filter((c) => !c.hideOnMobile).map((c) => (
                <div key={c.key} className="contents">
                  <dt className="text-slate-500">{c.label}</dt>
                  <dd className={cn('text-right', c.num && 'tnum')}>{val(c, r)}</dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </div>
    </>
  )
}
