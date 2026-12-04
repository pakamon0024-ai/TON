import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { Pencil, Plus, Upload } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useMaster } from '@/lib/master'
import { useAuth } from '@/lib/auth'
import { thaiError } from '@/lib/format'
import { exportXlsx } from '@/lib/excel'
import { ExcelButton } from '@/components/Summary'
import { Badge, Button, Card, Col, DataList, EmptyState, Field, Input, PageHeader, Select, Sheet } from '@/components/ui'
import type { Driver } from '@/lib/types'
import { ImportSheet } from './Vehicles'

const HEADERS = ['รหัสพนักงาน', 'ชื่อ-นามสกุล', 'ชื่อเล่น', 'เบอร์โทร', 'ทะเบียนรถประจำ', 'สถานะ']

export default function Drivers() {
  const m = useMaster()
  const { can } = useAuth()
  const nav = useNavigate()
  const [q, setQ] = useState('')
  const [editing, setEditing] = useState<Partial<Driver> | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const admin = can('admin')
  const rows = m.drivers.filter((d) => !q || [d.employee_code, d.full_name, d.nickname, d.phone].some((x) => x?.toLowerCase().includes(q.toLowerCase())))

  const cols: Col<Driver>[] = [
    { key: 'employee_code', label: 'รหัส' },
    { key: 'full_name', label: 'ชื่อ-นามสกุล', hideOnMobile: true, render: (d) => <span className="font-medium">{d.full_name}</span> },
    { key: 'nickname', label: 'ชื่อเล่น', render: (d) => d.nickname || '-' },
    { key: 'phone', label: 'โทร', render: (d) => d.phone ? <a href={`tel:${d.phone}`} onClick={(e) => e.stopPropagation()} className="text-emerald-700">{d.phone}</a> : '-' },
    { key: 'vehicle', label: 'รถประจำ', render: (d) => m.plate(d.default_vehicle_id) },
    { key: 'status', label: 'สถานะ', render: (d) => <Badge tone={d.status === 'active' ? 'green' : 'gray'}>{d.status === 'active' ? 'ทำงาน' : 'พ้นสภาพ'}</Badge> },
    { key: 'a', label: '', render: (d) => admin && <Button size="icon" variant="ghost" onClick={(e) => { e.stopPropagation(); setEditing(d) }}><Pencil className="h-4 w-4" /></Button> },
  ]

  return (
    <div>
      <PageHeader title="พนักงานขับรถ" desc={`${m.drivers.length} คน`} actions={<>
        <ExcelButton onClick={() => exportXlsx('พนักงานขับรถ', [{ name: 'พนักงาน', rows: m.drivers.map((d) => ({ 'รหัสพนักงาน': d.employee_code, 'ชื่อ-นามสกุล': d.full_name, 'ชื่อเล่น': d.nickname ?? '', 'เบอร์โทร': d.phone ?? '', 'ทะเบียนรถประจำ': d.default_vehicle_id ? m.plate(d.default_vehicle_id) : '', 'สถานะ': d.status === 'active' ? 'ทำงาน' : 'พ้นสภาพ' })) }])} />
        {admin && <Button variant="outline" onClick={() => setImportOpen(true)}><Upload className="h-4 w-4" />นำเข้า Excel</Button>}
        {admin && <Button onClick={() => setEditing({ status: 'active' })}><Plus className="h-4 w-4" />เพิ่มพนักงาน</Button>}
      </>} />
      <Input className="mb-3 max-w-sm" placeholder="ค้นหารหัส ชื่อ ชื่อเล่น เบอร์โทร" value={q} onChange={(e) => setQ(e.target.value)} />
      <Card bodyClass="p-2 md:p-3">
        <DataList rows={rows} cols={cols} loading={m.loading} rowKey={(d) => d.id} onRowClick={(d) => nav(`/drivers/${d.id}`)}
          mobileTitle={(d) => `${d.full_name}${d.nickname ? ` (${d.nickname})` : ''}`} empty={<EmptyState title="ยังไม่มีข้อมูลพนักงาน" />} />
      </Card>
      {editing && <DriverForm initial={editing} onClose={() => setEditing(null)} />}
      {importOpen && (
        <ImportSheet title="นำเข้าพนักงานขับรถ" headers={HEADERS} onClose={() => setImportOpen(false)}
          example={{ 'รหัสพนักงาน': 'D001', 'ชื่อ-นามสกุล': 'สมชาย ใจดี', 'ชื่อเล่น': 'ชาย', 'เบอร์โทร': '0812345678', 'ทะเบียนรถประจำ': m.vehicles[0]?.plate_no ?? '', 'สถานะ': 'ทำงาน' }}
          map={(r) => {
            const errors: string[] = []
            const code = String(r['รหัสพนักงาน'] ?? '').trim()
            const name = String(r['ชื่อ-นามสกุล'] ?? '').trim()
            if (!code) errors.push('ไม่มีรหัส')
            if (!name) errors.push('ไม่มีชื่อ')
            const plate = String(r['ทะเบียนรถประจำ'] ?? '').replace(/\s/g, '')
            const v = plate ? m.vehicles.find((x) => x.plate_no.replace(/\s/g, '') === plate) : undefined
            if (plate && !v) errors.push('ไม่พบทะเบียนรถประจำ')
            return {
              label: `${code} ${name}`, errors,
              payload: {
                employee_code: code, full_name: name, nickname: String(r['ชื่อเล่น'] ?? '').trim() || null, phone: String(r['เบอร์โทร'] ?? '').trim() || null,
                default_vehicle_id: v?.id ?? null, status: /พ้น|inactive/i.test(String(r['สถานะ'] ?? '')) ? 'inactive' : 'active',
              },
            }
          }}
          save={(rows) => supabase.from('drivers').upsert(rows, { onConflict: 'employee_code' })} />
      )}
    </div>
  )
}

function DriverForm({ initial, onClose }: { initial: Partial<Driver>; onClose: () => void }) {
  const m = useMaster()
  const [f, setF] = useState<any>({ employee_code: '', full_name: '', nickname: '', phone: '', default_vehicle_id: '', ...initial })
  const [busy, setBusy] = useState(false)
  const set = (k: string, v: any) => setF((p: any) => ({ ...p, [k]: v }))
  async function save() {
    if (!f.employee_code?.trim() || !f.full_name?.trim()) return toast.error('กรุณากรอกรหัสพนักงานและชื่อ-นามสกุล')
    setBusy(true)
    const payload = {
      employee_code: f.employee_code.trim(), full_name: f.full_name.trim(), nickname: f.nickname?.trim() || null,
      phone: f.phone?.trim() || null, default_vehicle_id: f.default_vehicle_id || null, status: f.status,
    }
    const { error } = f.id ? await supabase.from('drivers').update(payload).eq('id', f.id) : await supabase.from('drivers').insert(payload)
    setBusy(false)
    if (error) return toast.error(thaiError(error))
    toast.success('บันทึกข้อมูลพนักงานแล้ว')
    await m.reload()
    onClose()
  }
  return (
    <Sheet open onClose={onClose} title={f.id ? `แก้ไข ${f.full_name}` : 'เพิ่มพนักงาน'}
      footer={<><Button variant="outline" onClick={onClose}>ยกเลิก</Button><Button onClick={save} loading={busy}>บันทึก</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="รหัสพนักงาน" required><Input value={f.employee_code} onChange={(e) => set('employee_code', e.target.value)} /></Field>
        <Field label="ชื่อ-นามสกุล" required><Input value={f.full_name} onChange={(e) => set('full_name', e.target.value)} /></Field>
        <Field label="ชื่อเล่น" hint="ช่วยจับคู่ชื่อตอนอ่าน PDF"><Input value={f.nickname ?? ''} onChange={(e) => set('nickname', e.target.value)} /></Field>
        <Field label="เบอร์โทร"><Input type="tel" value={f.phone ?? ''} onChange={(e) => set('phone', e.target.value)} /></Field>
        <Field label="รถประจำ" hint="ใช้เติมพนักงานให้อัตโนมัติเมื่อเลือกทะเบียน">
          <Select value={f.default_vehicle_id ?? ''} onChange={(e) => set('default_vehicle_id', e.target.value)}>
            <option value="">— ไม่มี —</option>
            {m.vehicles.map((v) => <option key={v.id} value={v.id}>{v.plate_no}</option>)}
          </Select>
        </Field>
        <Field label="สถานะ" required>
          <Select value={f.status} onChange={(e) => set('status', e.target.value)}>
            <option value="active">ทำงาน</option><option value="inactive">พ้นสภาพ</option>
          </Select>
        </Field>
      </div>
    </Sheet>
  )
}
