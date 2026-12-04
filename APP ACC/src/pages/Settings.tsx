import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Pencil, Plus } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useMaster } from '@/lib/master'
import { useAuth } from '@/lib/auth'
import { useAsync } from '@/lib/useAsync'
import { fmtNum, thaiError } from '@/lib/format'
import { PARSERS } from '@/lib/ocr/parsers'
import { Badge, Button, Card, Col, DataList, Field, Input, PageHeader, Select, Sheet, Tabs } from '@/components/ui'
import { ROLE_LABEL, type ChargingApp, type Profile, type Role } from '@/lib/types'

export default function SettingsPage() {
  const [tab, setTab] = useState<'apps' | 'rules' | 'users' | 'ocr'>('apps')
  return (
    <div>
      <PageHeader title="ตั้งค่า" />
      <Tabs className="mb-4" value={tab} onChange={setTab} items={[
        { value: 'apps', label: 'แอปชาร์จ' }, { value: 'rules', label: 'เกณฑ์ผิดปกติ' }, { value: 'users', label: 'ผู้ใช้' }, { value: 'ocr', label: 'Gemini' },
      ]} />
      {tab === 'apps' && <AppsTab />}
      {tab === 'rules' && <RulesTab />}
      {tab === 'users' && <UsersTab />}
      {tab === 'ocr' && <GeminiTab />}
    </div>
  )
}

async function saveSetting(key: string, value: any) {
  const { error } = await supabase.from('app_settings').upsert({ key, value })
  if (error) throw error
}

function AppsTab() {
  const m = useMaster()
  const [editing, setEditing] = useState<Partial<ChargingApp> | null>(null)
  const cols: Col<ChargingApp>[] = [
    { key: 'name', label: 'ชื่อแอป', hideOnMobile: true, render: (a) => <span className="font-medium">{a.name}</span> },
    { key: 'price', label: 'ราคาต่อหน่วยตั้งต้น', num: true, render: (a) => fmtNum(a.default_price_per_kwh, 4) },
    { key: 'parser', label: 'Template PDF', render: (a) => PARSERS.find((p) => p.key === a.pdf_parser)?.label ?? '-' },
    { key: 'active', label: 'สถานะ', render: (a) => <Badge tone={a.is_active ? 'green' : 'gray'}>{a.is_active ? 'ใช้งาน' : 'ปิด'}</Badge> },
    { key: 'e', label: '', render: (a) => <Button size="icon" variant="ghost" onClick={() => setEditing(a)}><Pencil className="h-4 w-4" /></Button> },
  ]
  return (
    <Card title="ประเภทแอปชาร์จ" bodyClass="p-2 md:p-3" actions={<Button size="sm" onClick={() => setEditing({ is_active: true, pdf_parser: 'generic' })}><Plus className="h-4 w-4" />เพิ่มแอป</Button>}>
      <DataList rows={m.apps} cols={cols} rowKey={(a) => a.id} mobileTitle={(a) => a.name} />
      {editing && <AppForm initial={editing} onClose={() => setEditing(null)} />}
    </Card>
  )
}

function AppForm({ initial, onClose }: { initial: Partial<ChargingApp>; onClose: () => void }) {
  const m = useMaster()
  const [f, setF] = useState<any>({ name: '', default_price_per_kwh: '', ...initial })
  const [busy, setBusy] = useState(false)
  async function save() {
    if (!f.name?.trim()) return toast.error('กรุณากรอกชื่อแอป')
    setBusy(true)
    const payload = {
      name: f.name.trim(), default_price_per_kwh: f.default_price_per_kwh === '' || f.default_price_per_kwh == null ? null : Number(f.default_price_per_kwh),
      pdf_parser: f.pdf_parser || null, is_active: !!f.is_active,
    }
    const { error } = f.id ? await supabase.from('charging_apps').update(payload).eq('id', f.id) : await supabase.from('charging_apps').insert(payload)
    setBusy(false)
    if (error) return toast.error(thaiError(error))
    toast.success('บันทึกแอปแล้ว')
    await m.reload()
    onClose()
  }
  return (
    <Sheet open onClose={onClose} title={f.id ? `แก้ไข ${f.name}` : 'เพิ่มแอปชาร์จ'}
      footer={<><Button variant="outline" onClick={onClose}>ยกเลิก</Button><Button onClick={save} loading={busy}>บันทึก</Button></>}>
      <div className="space-y-3">
        <Field label="ชื่อแอป" required><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="ราคาต่อหน่วยตั้งต้น (บาท/kWh)" hint="ใช้เติมราคาให้อัตโนมัติ"><Input type="number" step="0.0001" className="tnum text-right" value={f.default_price_per_kwh ?? ''} onChange={(e) => setF({ ...f, default_price_per_kwh: e.target.value })} /></Field>
        <Field label="Template อ่าน PDF">
          <Select value={f.pdf_parser ?? ''} onChange={(e) => setF({ ...f, pdf_parser: e.target.value })}>
            {PARSERS.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
          </Select>
        </Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-emerald-600" checked={!!f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked })} />เปิดใช้งาน</label>
      </div>
    </Sheet>
  )
}

function RulesTab() {
  const m = useMaster()
  const [f, setF] = useState(m.thresholds)
  const [busy, setBusy] = useState(false)
  useEffect(() => setF(m.thresholds), [m.thresholds])
  async function save() {
    setBusy(true)
    try {
      await saveSetting('thresholds', { max_km: Number(f.max_km), min_km_per_kwh: Number(f.min_km_per_kwh), max_km_per_kwh: Number(f.max_km_per_kwh) })
      await m.reload()
      toast.success('บันทึกเกณฑ์แล้ว (มีผลกับรายการที่บันทึก/แก้ไขหลังจากนี้)')
    } catch (e) { toast.error(thaiError(e)) } finally { setBusy(false) }
  }
  return (
    <Card title="เกณฑ์ติดธง “ผิดปกติ”" className="max-w-lg">
      <div className="space-y-3">
        <Field label="ระยะทางต่อครั้งสูงสุด (กม.)"><Input type="number" className="tnum text-right" value={f.max_km} onChange={(e) => setF({ ...f, max_km: e.target.value as any })} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="กม./kWh ต่ำสุด"><Input type="number" step="0.1" className="tnum text-right" value={f.min_km_per_kwh} onChange={(e) => setF({ ...f, min_km_per_kwh: e.target.value as any })} /></Field>
          <Field label="กม./kWh สูงสุด"><Input type="number" step="0.1" className="tnum text-right" value={f.max_km_per_kwh} onChange={(e) => setF({ ...f, max_km_per_kwh: e.target.value as any })} /></Field>
        </div>
        <p className="text-xs text-slate-500">นอกจากนี้ระบบจะติดธงเมื่อชาร์จเกินความจุแบตของรถ และเตือนเมื่อยอดรวมต่างจาก kWh × ราคา เกิน 1 บาท</p>
        <Button onClick={save} loading={busy}>บันทึก</Button>
      </div>
    </Card>
  )
}

function UsersTab() {
  const { profile: me } = useAuth()
  const { data, loading, reload } = useAsync(async () => ((await supabase.from('profiles').select('*').order('created_at')).data ?? []) as Profile[], [])
  async function setRole(p: Profile, role: Role) {
    if (p.id === me?.id && role !== 'admin' && !confirm('คุณกำลังลดสิทธิ์ของตัวเอง จะไม่สามารถกลับมาหน้านี้ได้ ยืนยันหรือไม่?')) return
    const { error } = await supabase.from('profiles').update({ role }).eq('id', p.id)
    if (error) return toast.error(thaiError(error))
    toast.success(`เปลี่ยนสิทธิ์ ${p.full_name || p.email} เป็น ${ROLE_LABEL[role]}`)
    reload()
  }
  async function setName(p: Profile) {
    const name = prompt('ชื่อที่แสดง', p.full_name)
    if (name == null) return
    const { error } = await supabase.from('profiles').update({ full_name: name.trim() }).eq('id', p.id)
    if (error) return toast.error(thaiError(error))
    reload()
  }
  const cols: Col<Profile>[] = [
    { key: 'full_name', label: 'ชื่อ', hideOnMobile: true, render: (p) => <button className="font-medium hover:underline" onClick={() => setName(p)}>{p.full_name || '-'}</button> },
    { key: 'email', label: 'อีเมล' },
    {
      key: 'role', label: 'สิทธิ์', render: (p) => (
        <Select className="h-8 w-48" value={p.role} onChange={(e) => setRole(p, e.target.value as Role)}>
          {(Object.keys(ROLE_LABEL) as Role[]).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
        </Select>
      ),
    },
  ]
  return (
    <Card title="ผู้ใช้และสิทธิ์" bodyClass="p-2 md:p-3">
      <div className="mb-3 rounded-lg bg-sky-50 p-3 text-sm text-sky-800">
        เพิ่มผู้ใช้ใหม่: ไปที่ Supabase → Authentication → Users → “Add user” (ใส่อีเมล/รหัสผ่าน) แล้วกลับมากำหนดสิทธิ์ที่หน้านี้ — ผู้ใช้ใหม่เริ่มต้นเป็น “ผู้บริหาร (ดูอย่างเดียว)”
      </div>
      <DataList rows={data ?? []} cols={cols} loading={loading} rowKey={(p) => p.id} mobileTitle={(p) => p.full_name || p.email} />
    </Card>
  )
}

function GeminiTab() {
  const m = useMaster()
  const [busy, setBusy] = useState(false)
  async function toggle() {
    setBusy(true)
    try {
      await saveSetting('gemini_enabled', !m.geminiEnabled)
      await m.reload()
      toast.success(!m.geminiEnabled ? 'เปิดใช้ Gemini แล้ว' : 'ปิด Gemini แล้ว')
    } catch (e) { toast.error(thaiError(e)) } finally { setBusy(false) }
  }
  return (
    <Card title="อ่าน PDF ด้วย Gemini (ทางเลือก)" className="max-w-xl">
      <p className="text-sm text-slate-600">
        เมื่อเปิด ระบบจะส่งไฟล์ PDF ให้ Gemini ผ่าน Supabase Edge Function <code>gemini-ocr</code> แทนการอ่านบนเบราว์เซอร์ ให้ความแม่นยำสูงกว่าสำหรับเอกสารสแกน
        ต้อง deploy function และตั้ง secret <code>GEMINI_API_KEY</code> ก่อน (ดู README)
      </p>
      <div className="mt-4 flex items-center gap-3">
        <Badge tone={m.geminiEnabled ? 'green' : 'gray'}>{m.geminiEnabled ? 'เปิดอยู่' : 'ปิดอยู่'}</Badge>
        <Button variant={m.geminiEnabled ? 'outline' : 'default'} loading={busy} onClick={toggle}>{m.geminiEnabled ? 'ปิด Gemini' : 'เปิด Gemini'}</Button>
      </div>
    </Card>
  )
}
