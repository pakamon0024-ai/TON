import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { AlertTriangle, Gauge } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useMaster } from '@/lib/master'
import { fmtDateTime, fmtMoney, fmtNum, fromLocalInput, nowLocalInput, round2, thaiError, toLocalInput } from '@/lib/format'
import { evaluate, findNearDuplicate, findReceiptDuplicate, getPrevOdometer, numOrNull } from '@/lib/sessions'
import type { Session } from '@/lib/types'
import { Button, Field, Input, Select, Sheet, cn } from './ui'

/** ฟอร์มกรอกการชาร์จเอง: เลือกทะเบียน → เติมพนักงาน/แอป → แสดงไมล์ก่อนหน้า → คำนวณทันที */
export default function SessionForm({ editing, onClose, onSaved }: { editing?: Session | null; onClose: () => void; onSaved: () => void }) {
  const m = useMaster()
  const [f, setF] = useState(() => ({
    charged_at: editing ? toLocalInput(editing.charged_at) : nowLocalInput(),
    vehicle_id: editing?.vehicle_id ?? '',
    driver_id: editing?.driver_id ?? '',
    app_id: editing?.app_id ?? '',
    station_name: editing?.station_name ?? '',
    kwh: editing?.kwh?.toString() ?? '',
    price_per_kwh: editing?.price_per_kwh?.toString() ?? '',
    total_amount: editing?.total_amount?.toString() ?? '',
    odometer_current: editing?.odometer_current?.toString() ?? '',
    receipt_no: editing?.receipt_no ?? '',
  }))
  const [totalTouched, setTotalTouched] = useState(!!editing)
  const [prev, setPrev] = useState<{ value: number; at: string | null } | null>(null)
  const [busy, setBusy] = useState(false)
  const set = (k: keyof typeof f, v: string) => setF((p) => ({ ...p, [k]: v }))
  const vehicle = m.vMap[f.vehicle_id]

  // ดึงเลขไมล์ก่อนหน้าทุกครั้งที่เปลี่ยนรถหรือเวลา
  useEffect(() => {
    const iso = fromLocalInput(f.charged_at)
    if (!vehicle || !iso) { setPrev(null); return }
    let alive = true
    getPrevOdometer(vehicle, iso, editing?.id).then((p) => alive && setPrev(p)).catch(() => alive && setPrev(null))
    return () => { alive = false }
  }, [f.vehicle_id, f.charged_at])

  async function pickVehicle(id: string) {
    const d = m.defaultDriverFor(id)
    setF((p) => ({ ...p, vehicle_id: id, driver_id: d?.id ?? p.driver_id }))
    if (!id) return
    // แอปที่รถคันนี้ใช้ล่าสุด
    const { data } = await supabase.from('charging_sessions').select('app_id').eq('vehicle_id', id).neq('status', 'void')
      .order('charged_at', { ascending: false }).limit(1)
    const appId = data?.[0]?.app_id
    if (appId) pickApp(appId)
  }
  function pickApp(id: string) {
    const price = m.aMap[id]?.default_price_per_kwh
    setF((p) => ({ ...p, app_id: id, price_per_kwh: p.price_per_kwh || (price != null ? String(price) : '') }))
  }

  const kwh = numOrNull(f.kwh)
  const price = numOrNull(f.price_per_kwh)
  const autoTotal = kwh != null && price != null ? round2(kwh * price) : null
  const total = totalTouched ? numOrNull(f.total_amount) : autoTotal
  const cur = numOrNull(f.odometer_current)
  const ev = useMemo(() => evaluate({ kwh, price, total, prev: prev?.value ?? null, cur, battery: vehicle?.battery_kwh ?? null }, m.thresholds),
    [kwh, price, total, prev, cur, vehicle, m.thresholds])

  async function save() {
    const iso = fromLocalInput(f.charged_at)
    if (!iso || !f.vehicle_id || !f.driver_id || !f.app_id || kwh == null || price == null || total == null || cur == null)
      return toast.error('กรุณากรอกข้อมูลที่มีเครื่องหมาย * ให้ครบ')
    if (!(kwh > 0)) return toast.error('หน่วยไฟต้องมากกว่า 0')
    if (ev.errors.length) return toast.error(ev.errors.join('\n'))
    setBusy(true)
    try {
      if (f.receipt_no.trim() && await findReceiptDuplicate(f.app_id, f.receipt_no.trim(), editing?.id))
        throw new Error('เลขที่ใบเสร็จนี้ถูกบันทึกแล้วในแอปเดียวกัน (รายการซ้ำ)')
      const near = await findNearDuplicate(f.vehicle_id, iso, editing?.id)
      if (near.length && !confirm(`รถคันนี้มีรายการชาร์จในช่วง ±10 นาที อยู่แล้ว (${near.map((n) => fmtDateTime(n.charged_at)).join(', ')})\nอาจเป็นรายการซ้ำ ต้องการบันทึกต่อหรือไม่?`)) return
      if (ev.warnings.length && !confirm(`มีคำเตือน:\n• ${ev.warnings.join('\n• ')}\n\nรายการจะถูกติดธง "ผิดปกติ" ต้องการบันทึกหรือไม่?`)) return

      const payload = {
        charged_at: iso, vehicle_id: f.vehicle_id, driver_id: f.driver_id, app_id: f.app_id,
        station_name: f.station_name.trim() || null, kwh, price_per_kwh: price, total_amount: total,
        odometer_current: cur, receipt_no: f.receipt_no.trim() || null,
      }
      const { error } = editing
        ? await supabase.from('charging_sessions').update(payload).eq('id', editing.id)
        : await supabase.from('charging_sessions').insert({ ...payload, source: 'manual', status: 'confirmed' })
      if (error) throw error
      toast.success(editing ? 'บันทึกการแก้ไขแล้ว' : 'บันทึกการชาร์จเรียบร้อย')
      onSaved()
    } catch (e) {
      toast.error(thaiError(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet open onClose={onClose} title={editing ? 'แก้ไขการชาร์จ' : 'บันทึกการชาร์จ'}
      footer={<><Button variant="outline" onClick={onClose}>ยกเลิก</Button><Button onClick={save} loading={busy}>บันทึก</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="ทะเบียนรถ" required>
          <Select value={f.vehicle_id} onChange={(e) => pickVehicle(e.target.value)} autoFocus={!editing}>
            <option value="">— เลือก —</option>
            {m.vehicles.filter((v) => v.status !== 'inactive' || v.id === f.vehicle_id).map((v) => <option key={v.id} value={v.id}>{v.plate_no} {v.plate_province}</option>)}
          </Select>
        </Field>
        <Field label="วันที่-เวลาชาร์จ" required><Input type="datetime-local" value={f.charged_at} onChange={(e) => set('charged_at', e.target.value)} /></Field>
        <Field label="พนักงานขับรถ" required>
          <Select value={f.driver_id} onChange={(e) => set('driver_id', e.target.value)}>
            <option value="">— เลือก —</option>
            {m.drivers.filter((d) => d.status === 'active' || d.id === f.driver_id).map((d) => <option key={d.id} value={d.id}>{d.full_name}{d.nickname ? ` (${d.nickname})` : ''}</option>)}
          </Select>
        </Field>
        <Field label="แอป" required>
          <Select value={f.app_id} onChange={(e) => pickApp(e.target.value)}>
            <option value="">— เลือก —</option>
            {m.apps.filter((a) => a.is_active || a.id === f.app_id).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </Select>
        </Field>

        <div className="flex items-center gap-3 rounded-lg bg-slate-50 p-3 sm:col-span-2">
          <Gauge className="h-8 w-8 text-emerald-600" />
          <div className="text-sm">
            <p className="text-slate-500">เลขไมล์ก่อนหน้า</p>
            <p className="tnum text-lg font-semibold">{prev ? fmtNum(prev.value, 1) : '-'}</p>
            {prev && <p className="text-xs text-slate-500">{prev.at ? `จากการชาร์จ ${fmtDateTime(prev.at)}` : 'เลขไมล์ตั้งต้นของรถ'}</p>}
          </div>
        </div>

        <Field label="หน่วยไฟ (kWh)" required><Input type="number" inputMode="decimal" step="0.001" className="tnum text-right" value={f.kwh} onChange={(e) => set('kwh', e.target.value)} /></Field>
        <Field label="ราคาต่อหน่วย (บาท)" required><Input type="number" inputMode="decimal" step="0.0001" className="tnum text-right" value={f.price_per_kwh} onChange={(e) => set('price_per_kwh', e.target.value)} /></Field>
        <Field label="ยอดรวม (บาท)" required hint={totalTouched ? <button type="button" className="text-emerald-700 underline" onClick={() => setTotalTouched(false)}>คำนวณอัตโนมัติ ({fmtMoney(autoTotal)})</button> : 'คำนวณจาก kWh × ราคา (แก้ได้ถ้าใบเสร็จต่าง)'}>
          <Input type="number" inputMode="decimal" step="0.01" className="tnum text-right" value={totalTouched ? f.total_amount : autoTotal ?? ''}
            onChange={(e) => { setTotalTouched(true); set('total_amount', e.target.value) }} />
        </Field>
        <Field label="เลขไมล์ล่าสุด" required><Input type="number" inputMode="decimal" step="0.1" className="tnum text-right" value={f.odometer_current} onChange={(e) => set('odometer_current', e.target.value)} /></Field>
        <Field label="สถานีชาร์จ"><Input value={f.station_name} onChange={(e) => set('station_name', e.target.value)} /></Field>
        <Field label="เลขที่ใบเสร็จ"><Input value={f.receipt_no} onChange={(e) => set('receipt_no', e.target.value)} /></Field>

        <div className="grid grid-cols-2 gap-2 rounded-lg border border-emerald-200 bg-emerald-50/60 p-3 text-sm sm:col-span-2 sm:grid-cols-4">
          <div><p className="text-slate-500">ยอดรวม</p><p className="tnum font-semibold">฿{fmtMoney(total)}</p></div>
          <div><p className="text-slate-500">ระยะทาง</p><p className={cn('tnum font-semibold', ev.errors.length && 'text-red-600')}>{fmtNum(ev.distance, 1)} กม.</p></div>
          <div><p className="text-slate-500">กม./kWh</p><p className="tnum font-semibold">{fmtNum(ev.kpk, 2)}</p></div>
          <div><p className="text-slate-500">บาท/กม.</p><p className="tnum font-semibold">{fmtNum(ev.bpk, 2)}</p></div>
        </div>
        {(ev.errors.length > 0 || ev.warnings.length > 0) && (
          <div className="space-y-1 text-sm sm:col-span-2">
            {ev.errors.map((x) => <p key={x} className="flex gap-1.5 text-red-600"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{x}</p>)}
            {ev.warnings.map((x) => <p key={x} className="flex gap-1.5 text-amber-700"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{x}</p>)}
          </div>
        )}
      </div>
    </Sheet>
  )
}
