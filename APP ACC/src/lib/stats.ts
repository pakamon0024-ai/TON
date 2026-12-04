import type { Balance, Session, Topup } from './types'

export interface Agg { count: number; kwh: number; baht: number; km: number }
const zero = (): Agg => ({ count: 0, kwh: 0, baht: 0, km: 0 })

export const kmPerKwh = (a: Agg) => (a.kwh ? a.km / a.kwh : null)
export const bahtPerKm = (a: Agg) => (a.km ? a.baht / a.km : null)
export const bahtPerKwh = (a: Agg) => (a.kwh ? a.baht / a.kwh : null)

export function add(a: Agg, s: Session) {
  a.count++
  a.kwh += Number(s.kwh) || 0
  a.baht += Number(s.total_amount) || 0
  a.km += Number(s.distance_km) || 0
}
export function totals(sessions: Session[]): Agg {
  const a = zero()
  sessions.forEach((s) => add(a, s))
  return a
}
export function groupBy(sessions: Session[], key: (s: Session) => string) {
  const m = new Map<string, Agg>()
  for (const s of sessions) {
    const k = key(s)
    if (!m.has(k)) m.set(k, zero())
    add(m.get(k)!, s)
  }
  return m
}
export function sumBalance(rows: Balance[], key: 'vehicle_id' | 'driver_id' | 'app_id') {
  const m = new Map<string, number>()
  for (const r of rows) m.set(r[key], (m.get(r[key]) ?? 0) + Number(r.balance))
  return m
}
export const sumTopups = (rows: Topup[]) => rows.reduce((s, r) => s + Number(r.amount), 0)

export interface SummaryRow { id: string; label: string; count: number; kwh: number; baht: number; km: number; kpk: number | null; bpk: number | null; balance: number }

/** ตารางสรุปรายรถ/รายพนักงาน */
export function buildSummary(sessions: Session[], balances: Balance[], by: 'vehicle_id' | 'driver_id', label: (id: string) => string): SummaryRow[] {
  const g = groupBy(sessions, (s) => s[by])
  const bal = sumBalance(balances, by)
  const ids = new Set([...g.keys(), ...[...bal.entries()].filter(([, v]) => Math.abs(v) > 0.004).map(([k]) => k)])
  return [...ids].map((id) => {
    const a = g.get(id) ?? zero()
    return { id, label: label(id), ...a, kpk: kmPerKwh(a), bpk: bahtPerKm(a), balance: bal.get(id) ?? 0 }
  }).sort((x, y) => x.label.localeCompare(y.label, 'th'))
}

export const summaryExportRows = (rows: SummaryRow[], labelHead: string) => rows.map((r) => ({
  [labelHead]: r.label, 'จำนวนครั้ง': r.count, 'kWh': +r.kwh.toFixed(3), 'บาท': +r.baht.toFixed(2), 'กม.': +r.km.toFixed(1),
  'กม./kWh': r.kpk == null ? '' : +r.kpk.toFixed(3), 'บาท/กม.': r.bpk == null ? '' : +r.bpk.toFixed(3), 'คงเหลือ (บาท)': +r.balance.toFixed(2),
}))
