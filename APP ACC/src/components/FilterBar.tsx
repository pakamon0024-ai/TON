import { useMaster } from '@/lib/master'
import { Field, Input, Select } from './ui'

export interface Filters { from: string; to: string; yard: string; vehicle_id: string; driver_id: string; app_id: string }
export const emptyFilters = (from: string, to: string): Filters => ({ from, to, yard: '', vehicle_id: '', driver_id: '', app_id: '' })

type Key = keyof Filters
export function FilterBar({ value, onChange, show = ['from', 'to', 'yard', 'vehicle_id', 'driver_id', 'app_id'], extra }: {
  value: Filters; onChange: (f: Filters) => void; show?: Key[]; extra?: React.ReactNode
}) {
  const m = useMaster()
  const set = (k: Key, v: string) => onChange({ ...value, [k]: v })
  const has = (k: Key) => show.includes(k)
  return (
    <div className="no-print mb-4 grid grid-cols-2 gap-2 rounded-xl border border-slate-200 bg-white p-3 shadow-sm sm:grid-cols-3 lg:grid-cols-6">
      {has('from') && <Field label="ตั้งแต่"><Input type="date" value={value.from} onChange={(e) => set('from', e.target.value)} /></Field>}
      {has('to') && <Field label="ถึง"><Input type="date" value={value.to} onChange={(e) => set('to', e.target.value)} /></Field>}
      {has('yard') && (
        <Field label="ลานจอด">
          <Select value={value.yard} onChange={(e) => set('yard', e.target.value)}>
            <option value="">ทั้งหมด</option>
            {m.yards.map((y) => <option key={y}>{y}</option>)}
          </Select>
        </Field>
      )}
      {has('vehicle_id') && (
        <Field label="ทะเบียนรถ">
          <Select value={value.vehicle_id} onChange={(e) => set('vehicle_id', e.target.value)}>
            <option value="">ทั้งหมด</option>
            {m.vehicles.map((v) => <option key={v.id} value={v.id}>{v.plate_no}</option>)}
          </Select>
        </Field>
      )}
      {has('driver_id') && (
        <Field label="พนักงาน">
          <Select value={value.driver_id} onChange={(e) => set('driver_id', e.target.value)}>
            <option value="">ทั้งหมด</option>
            {m.drivers.map((d) => <option key={d.id} value={d.id}>{d.full_name}{d.nickname ? ` (${d.nickname})` : ''}</option>)}
          </Select>
        </Field>
      )}
      {has('app_id') && (
        <Field label="แอป">
          <Select value={value.app_id} onChange={(e) => set('app_id', e.target.value)}>
            <option value="">ทั้งหมด</option>
            {m.apps.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </Select>
        </Field>
      )}
      {extra}
    </div>
  )
}

/** กรองแถวตาม รถ/พนักงาน/แอป/ลานจอด (ไม่รวมวันที่) */
export function applyFilters<T extends { vehicle_id: string; driver_id: string; app_id: string }>(
  rows: T[], f: Filters, vMap: Record<string, { yard: string | null }>,
) {
  return rows.filter((r) =>
    (!f.vehicle_id || r.vehicle_id === f.vehicle_id) &&
    (!f.driver_id || r.driver_id === f.driver_id) &&
    (!f.app_id || r.app_id === f.app_id) &&
    (!f.yard || vMap[r.vehicle_id]?.yard === f.yard))
}
