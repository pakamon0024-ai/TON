import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { Download, Pencil, Plus, Upload } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useMaster } from '@/lib/master'
import { useAuth } from '@/lib/auth'
import { fmtNum, thaiError } from '@/lib/format'
import { downloadTemplate, exportXlsx, readSheet, toNumber } from '@/lib/excel'
import { ExcelButton } from '@/components/Summary'
import { Badge, Button, Card, Col, DataList, EmptyState, Field, Input, PageHeader, Select, Sheet, cn } from '@/components/ui'
import { VEHICLE_STATUS, type Vehicle } from '@/lib/types'

const statusTone = (s: string) => (s === 'active' ? 'green' : s === 'maintenance' ? 'amber' : 'gray') as any
const HEADERS = ['ทะเบียน', 'จังหวัด', 'ยี่ห้อรุ่น', 'ความจุแบต (kWh)', 'ลานจอด', 'สถานะ', 'เลขไมล์ตั้งต้น']
const STATUS_FROM_TH: Record<string, Vehicle['status']> = { 'ใช้งาน': 'active', 'ซ่อมบำรุง': 'maintenance', 'เลิกใช้': 'inactive', active: 'active', maintenance: 'maintenance', inactive: 'inactive' }

export default function Vehicles() {
  const m = useMaster()
  const { can } = useAuth()
  const nav = useNavigate()
  const [q, setQ] = useState('')
  const [editing, setEditing] = useState<Partial<Vehicle> | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const admin = can('admin')
  const rows = m.vehicles.filter((v) => !q || [v.plate_no, v.plate_province, v.brand_model, v.yard].some((x) => x?.toLowerCase().includes(q.toLowerCase())))

  const cols: Col<Vehicle>[] = [
    { key: 'plate_no', label: 'ทะเบียน', hideOnMobile: true, render: (v) => <span className="font-medium">{v.plate_no}</span> },
    { key: 'plate_province', label: 'จังหวัด' },
    { key: 'brand_model', label: 'ยี่ห้อ/รุ่น', render: (v) => v.brand_model || '-' },
    { key: 'battery_kwh', label: 'แบต (kWh)', num: true, render: (v) => fmtNum(v.battery_kwh, 0) },
    { key: 'yard', label: 'ลานจอด', render: (v) => v.yard || '-' },
    { key: 'initial_odometer', label: 'ไมล์ตั้งต้น', num: true, render: (v) => fmtNum(v.initial_odometer, 0) },
    { key: 'driver', label: 'พนักงานประจำ', render: (v) => m.defaultDriverFor(v.id)?.full_name ?? '-' },
    { key: 'status', label: 'สถานะ', render: (v) => <Badge tone={statusTone(v.status)}>{VEHICLE_STATUS[v.status]}</Badge> },
    { key: 'a', label: '', render: (v) => admin && <Button size="icon" variant="ghost" onClick={(e) => { e.stopPropagation(); setEditing(v) }}><Pencil className="h-4 w-4" /></Button> },
  ]

  return (
    <div>
      <PageHeader title="ทะเบียนรถ" desc={`${m.vehicles.length} คัน`} actions={<>
        <ExcelButton onClick={() => exportXlsx('ทะเบียนรถ', [{ name: 'รถ', rows: m.vehicles.map((v) => ({ 'ทะเบียน': v.plate_no, 'จังหวัด': v.plate_province, 'ยี่ห้อรุ่น': v.brand_model ?? '', 'ความจุแบต (kWh)': v.battery_kwh ?? '', 'ลานจอด': v.yard ?? '', 'สถานะ': VEHICLE_STATUS[v.status], 'เลขไมล์ตั้งต้น': v.initial_odometer })) }])} />
        {admin && <Button variant="outline" onClick={() => setImportOpen(true)}><Upload className="h-4 w-4" />นำเข้า Excel</Button>}
        {admin && <Button onClick={() => setEditing({ status: 'active', initial_odometer: 0 })}><Plus className="h-4 w-4" />เพิ่มรถ</Button>}
      </>} />
      <Input className="mb-3 max-w-sm" placeholder="ค้นหาทะเบียน จังหวัด รุ่น ลานจอด" value={q} onChange={(e) => setQ(e.target.value)} />
      <Card bodyClass="p-2 md:p-3">
        <DataList rows={rows} cols={cols} loading={m.loading} rowKey={(v) => v.id} onRowClick={(v) => nav(`/vehicles/${v.id}`)}
          mobileTitle={(v) => v.plate_no} empty={<EmptyState title="ยังไม่มีข้อมูลรถ" desc={admin ? 'กด “เพิ่มรถ” หรือนำเข้าจาก Excel' : undefined} />} />
      </Card>
      {editing && <VehicleForm initial={editing} onClose={() => setEditing(null)} />}
      {importOpen && (
        <ImportSheet title="นำเข้าทะเบียนรถ" headers={HEADERS} onClose={() => setImportOpen(false)}
          example={{ 'ทะเบียน': '70-1234', 'จังหวัด': 'ฉะเชิงเทรา', 'ยี่ห้อรุ่น': '', 'ความจุแบต (kWh)': 200, 'ลานจอด': 'ABC', 'สถานะ': 'ใช้งาน', 'เลขไมล์ตั้งต้น': 0 }}
          map={(r) => {
            const errors: string[] = []
            const plate = String(r['ทะเบียน'] ?? '').trim()
            if (!plate) errors.push('ไม่มีทะเบียน')
            if (!String(r['จังหวัด'] ?? '').trim()) errors.push('ไม่มีจังหวัด')
            const st = STATUS_FROM_TH[String(r['สถานะ'] ?? '').trim()] ?? 'active'
            return {
              label: plate, errors,
              payload: {
                plate_no: plate, plate_province: String(r['จังหวัด'] ?? '').trim(), brand_model: String(r['ยี่ห้อรุ่น'] ?? '').trim() || null,
                battery_kwh: toNumber(r['ความจุแบต (kWh)']), yard: String(r['ลานจอด'] ?? '').trim() || null, status: st,
                initial_odometer: toNumber(r['เลขไมล์ตั้งต้น']) ?? 0,
              },
            }
          }}
          save={(rows) => supabase.from('vehicles').upsert(rows, { onConflict: 'plate_no' })} />
      )}
    </div>
  )
}

function VehicleForm({ initial, onClose }: { initial: Partial<Vehicle>; onClose: () => void }) {
  const m = useMaster()
  const [f, setF] = useState<any>({ plate_no: '', plate_province: '', brand_model: '', battery_kwh: '', yard: '', ...initial })
  const [busy, setBusy] = useState(false)
  const set = (k: string, v: any) => setF((p: any) => ({ ...p, [k]: v }))
  async function save() {
    if (!f.plate_no?.trim() || !f.plate_province?.trim()) return toast.error('กรุณากรอกทะเบียนและจังหวัด')
    setBusy(true)
    const payload = {
      plate_no: f.plate_no.trim(), plate_province: f.plate_province.trim(), brand_model: f.brand_model?.trim() || null,
      battery_kwh: toNumber(f.battery_kwh), yard: f.yard?.trim() || null, status: f.status, initial_odometer: toNumber(f.initial_odometer) ?? 0,
    }
    const { error } = f.id ? await supabase.from('vehicles').update(payload).eq('id', f.id) : await supabase.from('vehicles').insert(payload)
    setBusy(false)
    if (error) return toast.error(thaiError(error))
    toast.success('บันทึกข้อมูลรถแล้ว')
    await m.reload()
    onClose()
  }
  return (
    <Sheet open onClose={onClose} title={f.id ? `แก้ไขรถ ${f.plate_no}` : 'เพิ่มรถ'}
      footer={<><Button variant="outline" onClick={onClose}>ยกเลิก</Button><Button onClick={save} loading={busy}>บันทึก</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="ทะเบียน" required hint="เช่น 70-1234"><Input value={f.plate_no} onChange={(e) => set('plate_no', e.target.value)} /></Field>
        <Field label="จังหวัด" required><Input value={f.plate_province} onChange={(e) => set('plate_province', e.target.value)} /></Field>
        <Field label="ยี่ห้อ/รุ่น"><Input value={f.brand_model ?? ''} onChange={(e) => set('brand_model', e.target.value)} /></Field>
        <Field label="ความจุแบต (kWh)" hint="ใช้ตรวจว่าชาร์จเกินจริงหรือไม่"><Input type="number" className="tnum text-right" value={f.battery_kwh ?? ''} onChange={(e) => set('battery_kwh', e.target.value)} /></Field>
        <Field label="ลานจอด/หน่วยงาน">
          <Input list="yards" value={f.yard ?? ''} onChange={(e) => set('yard', e.target.value)} />
          <datalist id="yards">{['ABC', 'ARC', 'APC', ...m.yards].filter((x, i, a) => a.indexOf(x) === i).map((y) => <option key={y} value={y} />)}</datalist>
        </Field>
        <Field label="สถานะ" required>
          <Select value={f.status} onChange={(e) => set('status', e.target.value)}>
            {Object.entries(VEHICLE_STATUS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </Select>
        </Field>
        <Field label="เลขไมล์ตั้งต้น" required hint="เลขไมล์ตอนเริ่มใช้ระบบ"><Input type="number" className="tnum text-right" value={f.initial_odometer ?? 0} onChange={(e) => set('initial_odometer', e.target.value)} /></Field>
      </div>
    </Sheet>
  )
}

/** หน้าต่างนำเข้า Excel ใช้ร่วมกันระหว่างข้อมูลหลัก */
export function ImportSheet({ title, headers, example, map, save, onClose }: {
  title: string; headers: string[]; example: Record<string, any>
  map: (r: Record<string, any>) => { label: string; errors: string[]; payload: any }
  save: (rows: any[]) => PromiseLike<{ error: any }>
  onClose: () => void
}) {
  const m = useMaster()
  const [rows, setRows] = useState<ReturnType<typeof map>[]>([])
  const [busy, setBusy] = useState(false)
  const valid = rows.filter((r) => !r.errors.length)
  async function onFile(file?: File) {
    if (!file) return
    try { setRows((await readSheet(file)).map(map)) } catch (e) { toast.error('อ่านไฟล์ไม่ได้: ' + thaiError(e)) }
  }
  async function doSave() {
    setBusy(true)
    const { error } = await save(valid.map((r) => r.payload))
    setBusy(false)
    if (error) return toast.error(thaiError(error))
    toast.success(`นำเข้า ${valid.length} รายการเรียบร้อย (ข้อมูลที่ซ้ำจะถูกอัปเดต)`)
    await m.reload()
    onClose()
  }
  return (
    <Sheet open wide onClose={onClose} title={title}
      footer={<><Button variant="outline" onClick={onClose}>ยกเลิก</Button><Button disabled={!valid.length} loading={busy} onClick={doSave}>บันทึก {valid.length} รายการ</Button></>}>
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
          คอลัมน์: {headers.map((h) => <Badge key={h}>{h}</Badge>)}
          <Button size="sm" variant="ghost" onClick={() => downloadTemplate(`แม่แบบ-${title}`, headers, example)}><Download className="h-4 w-4" />ดาวน์โหลดแม่แบบ</Button>
        </div>
        <Input type="file" accept=".xlsx,.xls,.csv" className="pt-1.5" onChange={(e) => onFile(e.target.files?.[0])} />
        {rows.length > 0 && (
          <ul className="max-h-[50vh] divide-y overflow-auto rounded-lg border text-sm">
            {rows.map((r, i) => (
              <li key={i} className={cn('flex justify-between gap-2 px-3 py-1.5', r.errors.length && 'bg-red-50')}>
                <span>แถว {i + 2}: {r.label || '-'}</span>
                {r.errors.length ? <span className="text-red-600">{r.errors.join(', ')}</span> : <Badge tone="green">ถูกต้อง</Badge>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Sheet>
  )
}
