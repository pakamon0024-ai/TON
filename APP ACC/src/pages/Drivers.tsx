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

const HEADERS = ['ชื่อ-นามสกุล', 'สถานะ']
const norm = (s: string) => s.replace(/\s+/g, ' ').trim()

/** รหัสพนักงานสร้างอัตโนมัติ D0001, D0002, ... ต่อจากเลขสูงสุดที่มี */
export function nextCodes(drivers: Driver[], n: number) {
  const max = drivers.reduce((mx, d) => Math.max(mx, Number(/^D(\d+)$/.exec(d.employee_code)?.[1] ?? 0)), 0)
  return Array.from({ length: n }, (_, i) => `D${String(max + i + 1).padStart(4, '0')}`)
}

export default function Drivers() {
  const m = useMaster()
  const { can } = useAuth()
  const nav = useNavigate()
  const [q, setQ] = useState('')
  const [editing, setEditing] = useState<Partial<Driver> | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const admin = can('admin')
  const rows = m.drivers.filter((d) => !q || [d.full_name, d.nickname].some((x) => x?.toLowerCase().includes(q.toLowerCase())))

  const cols: Col<Driver>[] = [
    { key: 'full_name', label: 'ชื่อ-นามสกุล', hideOnMobile: true, render: (d) => <span className="font-medium">{d.full_name}</span> },
    { key: 'status', label: 'สถานะ', render: (d) => <Badge tone={d.status === 'active' ? 'green' : 'gray'}>{d.status === 'active' ? 'ทำงาน' : 'พ้นสภาพ'}</Badge> },
    { key: 'a', label: '', render: (d) => admin && <Button size="icon" variant="ghost" onClick={(e) => { e.stopPropagation(); setEditing(d) }}><Pencil className="h-4 w-4" /></Button> },
  ]

  return (
    <div>
      <PageHeader title="พนักงานขับรถ" desc={`${m.drivers.length} คน`} actions={<>
        <ExcelButton onClick={() => exportXlsx('พนักงานขับรถ', [{ name: 'พนักงาน', rows: m.drivers.map((d) => ({ 'ชื่อ-นามสกุล': d.full_name, 'สถานะ': d.status === 'active' ? 'ทำงาน' : 'พ้นสภาพ' })) }])} />
        {admin && <Button variant="outline" onClick={() => setImportOpen(true)}><Upload className="h-4 w-4" />นำเข้า Excel</Button>}
        {admin && <Button onClick={() => setEditing({ status: 'active' })}><Plus className="h-4 w-4" />เพิ่มพนักงาน</Button>}
      </>} />
      <Input className="mb-3 max-w-sm" placeholder="ค้นหาชื่อพนักงาน" value={q} onChange={(e) => setQ(e.target.value)} />
      <Card bodyClass="p-2 md:p-3">
        <DataList rows={rows} cols={cols} loading={m.loading} rowKey={(d) => d.id} onRowClick={(d) => nav(`/drivers/${d.id}`)}
          mobileTitle={(d) => `${d.full_name}${d.nickname ? ` (${d.nickname})` : ''}`} empty={<EmptyState title="ยังไม่มีข้อมูลพนักงาน" />} />
      </Card>
      {editing && <DriverForm initial={editing} onClose={() => setEditing(null)} />}
      {importOpen && (
        <ImportSheet title="นำเข้าพนักงานขับรถ" headers={HEADERS} onClose={() => setImportOpen(false)}
          example={{ 'ชื่อ-นามสกุล': 'สมชาย ใจดี', 'สถานะ': 'ทำงาน' }}
          map={(r) => {
            const errors: string[] = []
            const name = norm(String(r['ชื่อ-นามสกุล'] ?? ''))
            if (!name) errors.push('ไม่มีชื่อ')
            else if (m.drivers.some((d) => norm(d.full_name) === name)) errors.push('มีชื่อนี้ในระบบแล้ว')
            return {
              label: name, errors,
              payload: { full_name: name, status: /พ้น|inactive/i.test(String(r['สถานะ'] ?? '')) ? 'inactive' : 'active' },
            }
          }}
          save={(rows) => {
            const uniq = rows.filter((r, i) => rows.findIndex((x) => x.full_name === r.full_name) === i)
            const codes = nextCodes(m.drivers, uniq.length)
            return supabase.from('drivers').insert(uniq.map((r, i) => ({ ...r, employee_code: codes[i] })))
          }} />
      )}
    </div>
  )
}

function DriverForm({ initial, onClose }: { initial: Partial<Driver>; onClose: () => void }) {
  const m = useMaster()
  const [f, setF] = useState<any>({ full_name: '', ...initial })
  const [busy, setBusy] = useState(false)
  const set = (k: string, v: any) => setF((p: any) => ({ ...p, [k]: v }))
  async function save() {
    const name = norm(f.full_name ?? '')
    if (!name) return toast.error('กรุณากรอกชื่อพนักงาน')
    if (m.drivers.some((d) => d.id !== f.id && norm(d.full_name) === name)) return toast.error('มีชื่อพนักงานนี้ในระบบแล้ว')
    setBusy(true)
    const { error } = f.id
      ? await supabase.from('drivers').update({ full_name: name, status: f.status }).eq('id', f.id)
      : await supabase.from('drivers').insert({ full_name: name, status: 'active', employee_code: nextCodes(m.drivers, 1)[0] })
    setBusy(false)
    if (error) return toast.error(thaiError(error))
    toast.success('บันทึกข้อมูลพนักงานแล้ว')
    await m.reload()
    onClose()
  }
  return (
    <Sheet open onClose={onClose} title={f.id ? `แก้ไข ${f.full_name}` : 'เพิ่มพนักงาน'}
      footer={<><Button variant="outline" onClick={onClose}>ยกเลิก</Button><Button onClick={save} loading={busy}>บันทึก</Button></>}>
      <div className="space-y-3">
        <Field label="ชื่อพนักงาน" required>
          <Input autoFocus value={f.full_name} onChange={(e) => set('full_name', e.target.value)} onKeyDown={(e) => e.key === 'Enter' && save()} />
        </Field>
        {f.id && (
          <Field label="สถานะ">
            <Select value={f.status} onChange={(e) => set('status', e.target.value)}>
              <option value="active">ทำงาน</option><option value="inactive">พ้นสภาพ</option>
            </Select>
          </Field>
        )}
      </div>
    </Sheet>
  )
}
