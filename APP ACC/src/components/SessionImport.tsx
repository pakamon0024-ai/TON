import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { supabase } from '@/lib/supabase'
import { useMaster } from '@/lib/master'
import { useAuth } from '@/lib/auth'
import { fmtDate, fmtMoney, fmtNum, round2, thaiError } from '@/lib/format'
import { readSheetRows } from '@/lib/excel'
import { parseFuelSheet, type FuelParse, type FuelRow } from '@/lib/fuelImport'
import { normalizePlate } from '@/lib/ocr/match'
import { nextCodes } from '@/pages/Drivers'
import { Badge, Button, Field, Input, Select, Sheet, cn } from './ui'

const normName = (s: string) => s.replace(/^(นาย|นางสาว|น\.ส\.|นาง)\s*/, '').replace(/\s+/g, ' ').trim()
const pad = (n: number) => String(n).padStart(2, '0')

type State = 'new' | 'exists' | 'done' | 'error'

/** นำเข้าการชาร์จจากไฟล์ "Report Fuel + Daily" ของ TMS */
export default function SessionImport({ onClose, onDone }: { onClose: () => void; onDone: (from: string, to: string) => void }) {
  const m = useMaster()
  const { can } = useAuth()
  const admin = can('admin')
  const [parsed, setParsed] = useState<FuelParse | null>(null)
  const [fileName, setFileName] = useState('')
  const [appId, setAppId] = useState(() => (m.apps.find((a) => a.pdf_parser === 'ea') ?? m.apps[0])?.id ?? '')
  const [existing, setExisting] = useState<Set<string>>(new Set())
  const [result, setResult] = useState<Record<number, { state: State; msg?: string }>>({})
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState('')

  const vehicleByPlate = useMemo(() => new Map(m.vehicles.map((v) => [normalizePlate(v.plate_no), v])), [m.vehicles])
  const driverByName = useMemo(() => new Map(m.drivers.map((d) => [normName(d.full_name), d])), [m.drivers])
  const rows = parsed?.rows ?? []
  const missingPlates = [...new Set(rows.map((r) => r.plate).filter((p) => !vehicleByPlate.has(normalizePlate(p))))]
  const missingDrivers = [...new Set(rows.map((r) => normName(r.driver)).filter((n) => n && !driverByName.has(n)))]
  const noDriver = rows.filter((r) => !r.driver).length

  // ตรวจรายการที่เคยนำเข้าแล้ว (รถคันเดียวกัน + เลขไมล์เดียวกัน)
  useEffect(() => {
    const vids = [...new Set(rows.map((r) => vehicleByPlate.get(normalizePlate(r.plate))?.id).filter(Boolean))] as string[]
    if (!vids.length) { setExisting(new Set()); return }
    supabase.from('charging_sessions').select('vehicle_id, odometer_current').in('vehicle_id', vids).neq('status', 'void')
      .then(({ data }) => setExisting(new Set((data ?? []).map((s: any) => `${s.vehicle_id}|${Number(s.odometer_current)}`))))
  }, [parsed, vehicleByPlate])

  const stateOf = (r: FuelRow): State => {
    if (result[r.line]) return result[r.line].state
    const v = vehicleByPlate.get(normalizePlate(r.plate))
    return v && existing.has(`${v.id}|${r.cur}`) ? 'exists' : 'new'
  }
  const toImport = rows.filter((r) => stateOf(r) === 'new')

  async function onFile(file?: File) {
    if (!file) return
    setResult({})
    try {
      const p = parseFuelSheet(await readSheetRows(file))
      if (!p.headerFound) return toast.error('ไม่พบหัวตาราง (ต้องมีคอลัมน์ "ทะเบียน" และ "วันที่")')
      setParsed(p)
      setFileName(file.name)
      if (!p.rows.length) toast.error('ไม่พบแถวที่มีการชาร์จ (คอลัมน์ "จำนวนลิตร" ต้องมากกว่า 0)')
    } catch (e) {
      toast.error('อ่านไฟล์ไม่ได้: ' + thaiError(e))
    }
  }

  async function doImport() {
    if (!appId) return toast.error('เลือกแอปที่ใช้ชาร์จก่อน')
    if (noDriver) return toast.error(`มี ${noDriver} แถวที่ไม่มีชื่อพนักงาน`)
    if ((missingPlates.length || missingDrivers.length) && !admin) return toast.error('มีทะเบียน/พนักงานใหม่ที่ยังไม่มีในระบบ — ให้ admin เพิ่มก่อน')
    setBusy(true)
    try {
      // 1) เพิ่มรถ/พนักงานที่ยังไม่มี
      const vMap = new Map(vehicleByPlate)
      const dMap = new Map(driverByName)
      if (missingPlates.length) {
        setProgress('เพิ่มทะเบียนรถใหม่…')
        const ins = missingPlates.map((p) => {
          const first = rows.filter((r) => r.plate === p).sort((a, b) => a.cur - b.cur)[0]
          return { plate_no: p, plate_province: '-', initial_odometer: first.prev ?? 0 }
        })
        const { data, error } = await supabase.from('vehicles').insert(ins).select()
        if (error) throw error
        data!.forEach((v: any) => vMap.set(normalizePlate(v.plate_no), v))
      }
      if (missingDrivers.length) {
        setProgress('เพิ่มพนักงานใหม่…')
        const codes = nextCodes(m.drivers, missingDrivers.length)
        const { data, error } = await supabase.from('drivers').insert(missingDrivers.map((n, i) => ({ full_name: n, employee_code: codes[i], status: 'active' }))).select()
        if (error) throw error
        data!.forEach((d: any) => dMap.set(normName(d.full_name), d))
      }
      // รถที่ยังไม่มีประวัติชาร์จและเลขไมล์เริ่มต้นเป็น 0: ใช้เลขไมล์ "ครั้งก่อน" ของแถวแรกเป็นจุดเริ่ม
      for (const p of new Set(toImport.map((r) => r.plate))) {
        const v = vMap.get(normalizePlate(p))
        if (!v || missingPlates.includes(p) || Number(v.initial_odometer) > 0 || [...existing].some((k) => k.startsWith(v.id + '|'))) continue
        const first = toImport.filter((r) => r.plate === p).sort((a, b) => a.cur - b.cur)[0]
        if (first.prev && admin) await supabase.from('vehicles').update({ initial_odometer: first.prev }).eq('id', v.id)
      }

      // 2) บันทึกทีละรายการตามลำดับเวลา (ให้ trigger คำนวณเลขไมล์ก่อนหน้าได้ถูกต้อง)
      const seq = new Map<string, number>()
      let ok = 0
      for (const [i, r] of toImport.entries()) {
        setProgress(`บันทึก ${i + 1}/${toImport.length}`)
        const v = vMap.get(normalizePlate(r.plate))!
        const d = dMap.get(normName(r.driver))!
        const k = `${v.id}|${r.date}`
        const n = seq.get(k) ?? 0
        seq.set(k, n + 1)
        // ไฟล์มีแต่วันที่ ไม่มีเวลา: เรียงในวันเดียวกันตามเลขไมล์ เริ่ม 12:00 ห่างกัน 1 นาที
        const charged_at = `${r.date}T12:${pad(n)}:00+07:00`
        const { error } = await supabase.from('charging_sessions').insert({
          charged_at, vehicle_id: v.id, driver_id: d.id, app_id: appId,
          kwh: Math.round(r.kwh * 1000) / 1000, price_per_kwh: Math.round((r.amount / r.kwh) * 10000) / 10000,
          total_amount: round2(r.amount), odometer_current: r.cur,
          receipt_no: r.bill || r.job || null, station_name: null, source: 'manual', status: 'confirmed',
        })
        setResult((x) => ({ ...x, [r.line]: error ? { state: 'error', msg: thaiError(error) } : { state: 'done' } }))
        if (!error) ok++
      }
      await m.reload()
      const failed = toImport.length - ok
      if (failed) toast.error(`นำเข้าสำเร็จ ${ok} รายการ ไม่สำเร็จ ${failed} รายการ (ดูสาเหตุในตาราง)`)
      else { toast.success(`นำเข้าการชาร์จ ${ok} รายการเรียบร้อย`); const ds = toImport.map((r) => r.date).sort(); onDone(ds[0], ds[ds.length - 1]) }
    } catch (e) {
      toast.error(thaiError(e))
    } finally {
      setBusy(false)
      setProgress('')
    }
  }

  const tone: Record<State, any> = { new: 'blue', exists: 'gray', done: 'green', error: 'red' }
  const label: Record<State, string> = { new: 'จะนำเข้า', exists: 'มีในระบบแล้ว', done: 'สำเร็จ', error: 'ไม่สำเร็จ' }

  return (
    <Sheet open wide onClose={onClose} title="นำเข้าการชาร์จจาก Excel (Report Fuel + Daily)"
      footer={<>
        {progress && <span className="mr-auto self-center text-sm text-slate-500">{progress}</span>}
        <Button variant="outline" onClick={onClose}>ปิด</Button>
        <Button disabled={!toImport.length} loading={busy} onClick={doImport}>นำเข้า {toImport.length} รายการ</Button>
      </>}>
      <div className="space-y-3">
        <p className="text-sm text-slate-600">
          ใช้ไฟล์ <b>Report Fuel + Daily</b> จาก TMS ได้เลย — ระบบเลือกเฉพาะแถวที่มี <b>จำนวนลิตร</b> (= kWh) และ <b>ผลรวมของจำนวนเงิน</b>
          ใช้ <b>เลขไมล์เติมครั้งล่าสุด</b> เป็นเลขไมล์ และตัดแถวที่ซ้ำ (การชาร์จเดียวกันที่แสดงในหลายเที่ยวงาน) ให้อัตโนมัติ
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="ไฟล์ Excel" required>
            <Input type="file" accept=".xlsx,.xls,.csv" className="pt-1.5" onChange={(e) => onFile(e.target.files?.[0])} />
          </Field>
          <Field label="แอปที่ใช้ชาร์จ" required hint="ไฟล์ไม่มีชื่อแอป — รายการทั้งหมดในไฟล์จะใช้แอปนี้">
            <Select value={appId} onChange={(e) => setAppId(e.target.value)}>
              <option value="">— เลือก —</option>
              {m.apps.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </Select>
          </Field>
        </div>

        {parsed && (
          <>
            <div className="flex flex-wrap gap-2 text-sm">
              <Badge tone="gray">{fileName}</Badge>
              <Badge tone="blue">พบการชาร์จ {rows.length} รายการ</Badge>
              <Badge tone="green">จะนำเข้า {toImport.length}</Badge>
              {rows.length - toImport.length > 0 && <Badge>มีในระบบแล้ว/ทำแล้ว {rows.length - toImport.length}</Badge>}
              {parsed.skipped.length > 0 && <Badge tone="amber">ข้าม {parsed.skipped.length} แถว</Badge>}
            </div>
            {(missingPlates.length > 0 || missingDrivers.length > 0) && (
              <div className={cn('rounded-lg px-3 py-2 text-sm', admin ? 'bg-sky-50 text-sky-800' : 'bg-red-50 text-red-700')}>
                {admin ? 'ระบบจะเพิ่มให้อัตโนมัติ: ' : 'ยังไม่มีในระบบ (ให้ admin เพิ่มก่อน): '}
                {missingPlates.length > 0 && <>รถ <b>{missingPlates.join(', ')}</b> </>}
                {missingDrivers.length > 0 && <>พนักงาน <b>{missingDrivers.join(', ')}</b></>}
              </div>
            )}
            {parsed.skipped.length > 0 && (
              <details className="text-sm text-amber-800">
                <summary className="cursor-pointer">แถวที่ข้าม</summary>
                <ul className="mt-1 list-disc pl-5">{parsed.skipped.map((s) => <li key={s.line}>แถว {s.line}: {s.reason}</li>)}</ul>
              </details>
            )}
            <div className="max-h-[45vh] overflow-auto rounded-lg border">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-slate-50 text-left text-xs text-slate-500">
                  <tr>
                    <th className="px-2 py-1.5">แถว</th><th className="px-2">วันที่</th><th className="px-2">ทะเบียน</th><th className="px-2">พนักงาน</th>
                    <th className="px-2 text-right">ไมล์ก่อน → ล่าสุด</th><th className="px-2 text-right">kWh</th><th className="px-2 text-right">บาท</th>
                    <th className="px-2 text-right">บาท/kWh</th><th className="px-2">Job / บิล</th><th className="px-2">สถานะ</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const st = stateOf(r)
                    return (
                      <tr key={r.line} className={cn('border-t', st === 'exists' && 'text-slate-400', st === 'error' && 'bg-red-50')}>
                        <td className="px-2 py-1">{r.line}</td>
                        <td className="px-2 whitespace-nowrap">{fmtDate(r.date)}</td>
                        <td className="px-2 whitespace-nowrap">{r.plate}</td>
                        <td className="px-2">{r.driver}</td>
                        <td className="tnum px-2 text-right whitespace-nowrap">{fmtNum(r.prev, 0)} → {fmtNum(r.cur, 0)}</td>
                        <td className="tnum px-2 text-right">{fmtNum(r.kwh, 2)}</td>
                        <td className="tnum px-2 text-right">{fmtMoney(r.amount)}</td>
                        <td className="tnum px-2 text-right">{fmtNum(r.amount / r.kwh, 2)}</td>
                        <td className="px-2 text-xs">{r.bill || r.job}</td>
                        <td className="px-2"><Badge tone={tone[st]} title={result[r.line]?.msg}>{label[st]}</Badge>
                          {result[r.line]?.msg && <div className="text-xs text-red-600">{result[r.line].msg}</div>}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </Sheet>
  )
}
