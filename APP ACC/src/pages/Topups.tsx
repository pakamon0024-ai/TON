import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Download, Paperclip, Pencil, Plus, Trash2, Upload } from 'lucide-react'
import { fetchAll, signedUrl, supabase } from '@/lib/supabase'
import { useMaster } from '@/lib/master'
import { useAuth } from '@/lib/auth'
import { useAsync } from '@/lib/useAsync'
import { fmtDate, fmtMoney, thaiError, todayISO } from '@/lib/format'
import { downloadTemplate, exportXlsx, parseDateCell, readSheet, toNumber } from '@/lib/excel'
import { applyFilters, emptyFilters, FilterBar, type Filters } from '@/components/FilterBar'
import { ExcelButton } from '@/components/Summary'
import { Badge, Button, Card, Col, DataList, EmptyState, Field, Input, PageHeader, Select, Sheet, Stat, Textarea, cn } from '@/components/ui'
import type { Balance, Topup } from '@/lib/types'

export default function Topups() {
  const m = useMaster()
  const { can } = useAuth()
  // ค่าเริ่มต้น: ทั้งปีนี้ (รายการโอนมีไม่บ่อย ดูเป็นรายเดือนแล้วมักว่าง)
  const y = todayISO().slice(0, 4)
  const [f, setF] = useState<Filters>(emptyFilters(`${y}-01-01`, `${y}-12-31`))
  const [q, setQ] = useState('')
  const [editing, setEditing] = useState<Partial<Topup> | null>(null)
  const [importOpen, setImportOpen] = useState(false)

  const { data, loading, reload } = useAsync(async () => {
    const [topups, balances] = await Promise.all([
      fetchAll<Topup>((a, b) => supabase.from('topups').select('*').gte('transfer_date', f.from).lte('transfer_date', f.to)
        .order('transfer_date', { ascending: false }).order('created_at', { ascending: false }).range(a, b)),
      fetchAll<Balance>((a, b) => supabase.from('v_wallet_balance').select('*').range(a, b)),
    ])
    return { topups, balances }
  }, [f.from, f.to])

  const rows = useMemo(() => {
    const list = applyFilters(data?.topups ?? [], f, m.vMap)
    const s = q.trim().toLowerCase()
    return s ? list.filter((t) => [t.reference_no, t.note, m.plate(t.vehicle_id), m.driverName(t.driver_id)].some((x) => x?.toLowerCase().includes(s))) : list
  }, [data, f, q, m])
  const sum = rows.reduce((s, t) => s + Number(t.amount), 0)
  const balance = applyFilters(data?.balances ?? [], f, m.vMap).reduce((s, b) => s + Number(b.balance), 0)
  const writable = can('admin', 'account')

  async function openSlip(path: string) {
    try { window.open(path.startsWith('pdf:') ? await signedUrl('charging-pdfs', path.slice(4)) : await signedUrl('slips', path), '_blank') } catch (e) { toast.error(thaiError(e)) }
  }
  async function remove(t: Topup) {
    if (!confirm(`ลบรายการโอน ${fmtMoney(t.amount)} บาท ของ ${m.plate(t.vehicle_id)} ?`)) return
    const { error } = await supabase.from('topups').delete().eq('id', t.id)
    if (error) return toast.error(thaiError(error))
    toast.success('ลบรายการแล้ว')
    reload()
  }

  const cols: Col<Topup>[] = [
    { key: 'transfer_date', label: 'วันที่โอน', render: (t) => fmtDate(t.transfer_date) },
    { key: 'vehicle', label: 'ทะเบียน', hideOnMobile: true, render: (t) => m.plate(t.vehicle_id) },
    { key: 'driver', label: 'พนักงาน', render: (t) => t.driver_id ? m.driverName(t.driver_id) : <span className="text-slate-400">ไม่ระบุ</span> },
    { key: 'app', label: 'แอป', render: (t) => m.appName(t.app_id) },
    { key: 'amount', label: 'ยอดเงิน', num: true, render: (t) => <span className="font-medium">{fmtMoney(t.amount)}</span> },
    { key: 'reference_no', label: 'เลขอ้างอิง', render: (t) => t.reference_no || '-' },
    { key: 'note', label: 'หมายเหตุ', hideOnMobile: true, render: (t) => <span className="text-slate-500">{t.note || ''}</span> },
    {
      key: 'actions', label: '', render: (t) => (
        <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
          {t.slip_url && <Button size="icon" variant="ghost" title="ดูสลิป" onClick={() => openSlip(t.slip_url!)}><Paperclip className="h-4 w-4" /></Button>}
          {writable && <Button size="icon" variant="ghost" title="แก้ไข" onClick={() => setEditing(t)}><Pencil className="h-4 w-4" /></Button>}
          {writable && <Button size="icon" variant="ghost" title="ลบ" onClick={() => remove(t)}><Trash2 className="h-4 w-4 text-red-500" /></Button>}
        </div>
      ),
    },
  ]

  return (
    <div>
      <PageHeader title="โอนเงินเข้าแอป" desc="บันทึกทุกครั้งที่ฝ่ายบัญชีโอนเงินเข้าแอปชาร์จ"
        actions={<>
          <ExcelButton onClick={() => exportXlsx('การโอนเงินเข้าแอป', [{
            name: 'โอนเงิน', rows: rows.map((t) => ({
              'วันที่โอน': fmtDate(t.transfer_date), 'ทะเบียน': m.plate(t.vehicle_id), 'พนักงาน': m.driverName(t.driver_id),
              'แอป': m.appName(t.app_id), 'ยอดเงิน': Number(t.amount), 'เลขอ้างอิง': t.reference_no ?? '', 'หมายเหตุ': t.note ?? '',
            })),
          }])} />
          {writable && <Button variant="outline" onClick={() => setImportOpen(true)}><Upload className="h-4 w-4" />นำเข้า Excel</Button>}
          {writable && <Button onClick={() => setEditing({ transfer_date: todayISO() })}><Plus className="h-4 w-4" />บันทึกการโอน</Button>}
        </>} />

      <FilterBar value={f} onChange={setF} show={['from', 'to', 'vehicle_id', 'driver_id', 'app_id']}
        extra={<Field label="ค้นหา"><Input placeholder="เลขอ้างอิง/หมายเหตุ" value={q} onChange={(e) => setQ(e.target.value)} /></Field>} />

      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3">
        <Stat label="ยอดโอนรวม (ตามตัวกรอง)" value={`฿${fmtMoney(sum)}`} sub={`${rows.length} รายการ`} />
        <Stat label="ยอดคงเหลือในแอป (รถ/พนักงาน/แอปที่เลือก)" value={`฿${fmtMoney(balance)}`} tone={balance < 0 ? 'red' : 'green'}
          sub={f.vehicle_id || f.driver_id || f.app_id ? 'สะสมทั้งหมด' : 'ทุกคัน ทุกแอป (สะสม)'} />
      </div>

      <Card bodyClass="p-2 md:p-3">
        <DataList rows={rows} cols={cols} loading={loading} rowKey={(t) => t.id}
          mobileTitle={(t) => <span className="flex justify-between"><span>{m.plate(t.vehicle_id)}</span><span className="tnum text-emerald-700">฿{fmtMoney(t.amount)}</span></span>}
          empty={<EmptyState title="ยังไม่มีรายการโอนในช่วงวันที่นี้" desc="รายการที่นำเข้าอาจอยู่นอกช่วงวันที่ที่เลือก"
            action={<Button variant="outline" onClick={() => setF({ ...f, from: '2000-01-01', to: '2100-12-31' })}>แสดงทุกช่วงวันที่</Button>} />} />
      </Card>

      {editing && <TopupForm initial={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload() }} />}
      {importOpen && <TopupImport onClose={() => setImportOpen(false)} onSaved={(from, to) => {
        setImportOpen(false)
        // ขยายช่วงวันที่ให้ครอบคลุมรายการที่เพิ่งนำเข้า
        const nf = { ...f, from: from < f.from ? from : f.from, to: to > f.to ? to : f.to }
        if (nf.from !== f.from || nf.to !== f.to) setF(nf); else reload()
      }} />}
    </div>
  )
}

function TopupForm({ initial, onClose, onSaved }: { initial: Partial<Topup>; onClose: () => void; onSaved: () => void }) {
  const m = useMaster()
  const [f, setF] = useState<any>({ transfer_date: todayISO(), vehicle_id: '', driver_id: '', app_id: '', amount: '', reference_no: '', note: '', ...initial })
  const [slip, setSlip] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const set = (k: string, v: any) => setF((p: any) => ({ ...p, [k]: v }))

  function pickVehicle(id: string) {
    const d = m.defaultDriverFor(id)
    setF((p: any) => ({ ...p, vehicle_id: id, driver_id: d?.id ?? p.driver_id }))
  }

  async function save() {
    if (!f.transfer_date || !f.vehicle_id || !f.app_id) return toast.error('กรุณากรอกข้อมูลที่มีเครื่องหมาย * ให้ครบ')
    const amount = Number(f.amount)
    if (!(amount > 0)) return toast.error('ยอดเงินต้องมากกว่า 0')
    setBusy(true)
    try {
      // เตือนรายการซ้ำ: ทะเบียน + แอป + วันที่ + ยอดเงินเดียวกัน
      let dq = supabase.from('topups').select('id').eq('vehicle_id', f.vehicle_id).eq('app_id', f.app_id).eq('transfer_date', f.transfer_date).eq('amount', amount)
      if (f.id) dq = dq.neq('id', f.id)
      const { data: dup } = await dq
      if (dup?.length && !confirm('พบรายการโอนที่ ทะเบียน + แอป + วันที่ + ยอดเงิน เหมือนกันอยู่แล้ว\nต้องการบันทึกซ้ำหรือไม่?')) return

      let slip_url = f.slip_url ?? null
      if (slip) {
        const ext = slip.name.split('.').pop()?.toLowerCase() || 'jpg'
        const path = `${f.transfer_date.slice(0, 4)}/${f.transfer_date.slice(5, 7)}/${crypto.randomUUID()}.${ext}`
        const up = await supabase.storage.from('slips').upload(path, slip, { contentType: slip.type })
        if (up.error) throw up.error
        slip_url = path
      }
      const payload = {
        transfer_date: f.transfer_date, vehicle_id: f.vehicle_id, driver_id: f.driver_id || null, app_id: f.app_id, amount,
        reference_no: f.reference_no?.trim() || null, note: f.note?.trim() || null, slip_url,
      }
      const { error } = f.id ? await supabase.from('topups').update(payload).eq('id', f.id) : await supabase.from('topups').insert(payload)
      if (error) throw error
      toast.success(f.id ? 'บันทึกการแก้ไขแล้ว' : 'บันทึกการโอนเรียบร้อย')
      onSaved()
    } catch (e) {
      toast.error(thaiError(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet open onClose={onClose} title={f.id ? 'แก้ไขการโอน' : 'บันทึกการโอนเงินเข้าแอป'}
      footer={<><Button variant="outline" onClick={onClose}>ยกเลิก</Button><Button onClick={save} loading={busy}>บันทึก</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="วันที่โอน" required><Input type="date" value={f.transfer_date} onChange={(e) => set('transfer_date', e.target.value)} /></Field>
        <Field label="ทะเบียนรถ" required>
          <Select value={f.vehicle_id} onChange={(e) => pickVehicle(e.target.value)}>
            <option value="">— เลือก —</option>
            {m.vehicles.filter((v) => v.status !== 'inactive' || v.id === f.vehicle_id).map((v) => <option key={v.id} value={v.id}>{v.plate_no} {v.plate_province !== '-' ? v.plate_province : ''}</option>)}
          </Select>
        </Field>
        <Field label="พนักงานขับรถ" hint="ไม่บังคับ — เติมจากพนักงานประจำรถให้อัตโนมัติ">
          <Select value={f.driver_id ?? ''} onChange={(e) => set('driver_id', e.target.value)}>
            <option value="">— ไม่ระบุ —</option>
            {m.drivers.filter((d) => d.status === 'active' || d.id === f.driver_id).map((d) => <option key={d.id} value={d.id}>{d.full_name}{d.nickname ? ` (${d.nickname})` : ''}</option>)}
          </Select>
        </Field>
        <Field label="แอป" required>
          <Select value={f.app_id} onChange={(e) => set('app_id', e.target.value)}>
            <option value="">— เลือก —</option>
            {m.apps.filter((a) => a.is_active || a.id === f.app_id).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </Select>
        </Field>
        <Field label="ยอดเงิน (บาท)" required><Input type="number" inputMode="decimal" min="0" step="0.01" className="tnum text-right" value={f.amount} onChange={(e) => set('amount', e.target.value)} /></Field>
        <Field label="เลขอ้างอิงการโอน"><Input value={f.reference_no ?? ''} onChange={(e) => set('reference_no', e.target.value)} /></Field>
        <Field label="แนบสลิป" className="sm:col-span-2" hint={f.slip_url && !slip ? 'มีสลิปแนบอยู่แล้ว — เลือกไฟล์ใหม่เพื่อแทนที่' : 'รูปภาพหรือ PDF ไม่เกิน 5 MB'}>
          <Input type="file" accept="image/*,application/pdf" className="pt-1.5" onChange={(e) => setSlip(e.target.files?.[0] ?? null)} />
        </Field>
        <Field label="หมายเหตุ" className="sm:col-span-2"><Textarea value={f.note ?? ''} onChange={(e) => set('note', e.target.value)} /></Field>
      </div>
    </Sheet>
  )
}

const HEADERS = ['วันที่', 'ทะเบียน', 'รหัสพนักงาน', 'แอป', 'ยอดเงิน', 'เลขอ้างอิง', 'หมายเหตุ']

function TopupImport({ onClose, onSaved }: { onClose: () => void; onSaved: (from: string, to: string) => void }) {
  const m = useMaster()
  const [rows, setRows] = useState<any[]>([])
  const [busy, setBusy] = useState(false)

  async function onFile(file?: File) {
    if (!file) return
    try {
      const raw = await readSheet(file)
      const appKey = (s: string) => s.toLowerCase().replace(/[\s\-_.]/g, '')
      setRows(raw.map((r, i) => {
        const errors: string[] = []
        const date = parseDateCell(r['วันที่'])
        const plate = String(r['ทะเบียน'] ?? '').replace(/\s/g, '')
        const v = m.vehicles.find((x) => x.plate_no.replace(/\s/g, '') === plate)
        const code = String(r['รหัสพนักงาน'] ?? '').trim()
        const d = code ? m.drivers.find((x) => x.employee_code === code) : v ? m.defaultDriverFor(v.id) : undefined
        // แอป: ชื่อตรงกัน / ชื่อย่อ (เช่น "EA" = EA Anywhere) / รหัส parser
        const appName = String(r['แอป'] ?? '').trim()
        const k = appKey(appName)
        const a = k ? m.apps.find((x) => appKey(x.name) === k) ?? m.apps.find((x) => x.pdf_parser === k)
          ?? m.apps.find((x) => appKey(x.name).startsWith(k) || k.startsWith(appKey(x.name))) : undefined
        const amount = toNumber(r['ยอดเงิน'])
        const notes: string[] = []
        if (!date) errors.push('วันที่ไม่ถูกต้อง')
        const plateText = String(r['ทะเบียน'] ?? '').trim()
        if (!plateText) errors.push('ไม่มีทะเบียน')
        if (!appName) errors.push('ไม่มีชื่อแอป')
        if (!(amount > 0)) errors.push('ยอดเงินไม่ถูกต้อง')
        if (!d) notes.push(code ? `ไม่พบรหัส ${code} — กรอกภายหลังได้` : 'ไม่ระบุพนักงาน — กรอกภายหลังได้')
        if (plateText && !v) notes.push(`เพิ่ม "${plateText}" เป็นรายการใหม่ในหน้ารถ`)
        if (appName && !a) notes.push(`แอปใหม่ "${appName}" จะเพิ่มให้อัตโนมัติ`)
        return {
          i: i + 2, errors, notes, date, plate: r['ทะเบียน'], driver: d?.full_name ?? '', app: a?.name ?? appName, newApp: appName && !a ? appName : null, newPlate: plateText && !v ? plateText : null, amount,
          payload: { transfer_date: date, vehicle_id: v?.id, driver_id: d?.id ?? null, app_id: a?.id, amount, reference_no: String(r['เลขอ้างอิง'] ?? '') || null, note: String(r['หมายเหตุ'] ?? '') || null },
        }
      }))
    } catch (e) {
      toast.error('อ่านไฟล์ไม่ได้: ' + thaiError(e))
    }
  }
  const valid = rows.filter((r) => !r.errors.length)

  async function save() {
    setBusy(true)
    try {
      // เพิ่มแอปที่ยังไม่มีในระบบ
      const newApps = [...new Set(valid.map((r) => r.newApp).filter(Boolean))] as string[]
      const created: Record<string, string> = {}
      if (newApps.length) {
        const { data, error } = await supabase.from('charging_apps').insert(newApps.map((name) => ({ name, pdf_parser: 'generic' }))).select('id, name')
        if (error) throw new Error(`เพิ่มแอปใหม่ไม่ได้ (${newApps.join(', ')}): ${thaiError(error)} — ให้ admin เพิ่มในหน้าตั้งค่าก่อน`)
        data!.forEach((a: any) => { created[a.name] = a.id })
      }
      // ทะเบียนที่ไม่มีในระบบ (เช่น "เทรลเลอร์") เพิ่มตามข้อความในไฟล์ แสดงผลตามนั้น
      const newPlates = [...new Set(valid.map((r) => r.newPlate).filter(Boolean))] as string[]
      const plates: Record<string, string> = {}
      if (newPlates.length) {
        const { data, error } = await supabase.from('vehicles').insert(newPlates.map((p) => ({ plate_no: p, plate_province: '-' }))).select('id, plate_no')
        if (error) throw new Error(`เพิ่มทะเบียนใหม่ไม่ได้ (${newPlates.join(', ')}): ${thaiError(error)} — ให้ admin เพิ่มในหน้ารถก่อน`)
        data!.forEach((v: any) => { plates[v.plate_no] = v.id })
      }
      const payload = valid.map((r) => ({ ...r.payload, app_id: r.payload.app_id ?? created[r.newApp], vehicle_id: r.payload.vehicle_id ?? plates[r.newPlate] }))
      const { error } = await supabase.from('topups').insert(payload)
      if (error) {
        if (/driver_id/.test(error.message ?? '') && /null/.test(error.message ?? '')) throw new Error('ฐานข้อมูลยังบังคับให้ระบุพนักงาน — ให้รันไฟล์ supabase/migrations/002_topup_driver_optional.sql ใน Supabase SQL Editor ก่อน')
        throw error
      }
      if (newApps.length || newPlates.length) await m.reload()
      toast.success(`นำเข้า ${valid.length} รายการเรียบร้อย${valid.some((r) => !r.payload.driver_id) ? ' — รายการที่ยังไม่ระบุพนักงาน แก้เพิ่มได้ที่ปุ่มดินสอ' : ''}`)
      const dates = payload.map((p) => p.transfer_date as string).sort()
      onSaved(dates[0], dates[dates.length - 1])
    } catch (e) {
      toast.error(thaiError(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet open wide onClose={onClose} title="นำเข้าการโอนจาก Excel/CSV"
      footer={<><Button variant="outline" onClick={onClose}>ยกเลิก</Button><Button disabled={!valid.length} loading={busy} onClick={save}>บันทึก {valid.length} รายการ</Button></>}>
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
          คอลัมน์: {HEADERS.map((h) => <Badge key={h}>{h}</Badge>)}
          <Button size="sm" variant="ghost" onClick={() => downloadTemplate('แม่แบบนำเข้าการโอน', HEADERS, {
            'วันที่': '04/12/2569', 'ทะเบียน': m.vehicles[0]?.plate_no ?? '70-1234', 'รหัสพนักงาน': m.drivers[0]?.employee_code ?? '', 'แอป': m.apps[0]?.name ?? 'EA Anywhere', 'ยอดเงิน': 1000, 'เลขอ้างอิง': '', 'หมายเหตุ': '',
          })}><Download className="h-4 w-4" />ดาวน์โหลดแม่แบบ</Button>
        </div>
        <Input type="file" accept=".xlsx,.xls,.csv" className="pt-1.5" onChange={(e) => onFile(e.target.files?.[0])} />
        {rows.length > 0 && (
          <div className="max-h-[50vh] overflow-auto rounded-lg border">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-slate-50 text-xs text-slate-500">
                <tr><th className="px-2 py-1 text-left">แถว</th><th className="px-2 text-left">วันที่</th><th className="px-2 text-left">ทะเบียน</th><th className="px-2 text-left">พนักงาน</th><th className="px-2 text-left">แอป</th><th className="px-2 text-right">ยอดเงิน</th><th className="px-2 text-left">ผลตรวจ</th></tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.i} className={cn('border-t', r.errors.length ? 'bg-red-50' : r.notes.length && 'bg-amber-50/50')}>
                    <td className="px-2 py-1">{r.i}</td><td className="px-2">{r.date ? fmtDate(r.date) : '-'}</td><td className="px-2">{r.plate}</td>
                    <td className="px-2">{r.driver || <span className="text-slate-400">ไม่ระบุ</span>}</td><td className="px-2">{r.app}</td><td className="num px-2">{fmtMoney(r.amount)}</td>
                    <td className="px-2">{r.errors.length ? <span className="text-red-600">{r.errors.join(', ')}</span>
                      : r.notes.length ? <span className="text-amber-700">{r.notes.join(', ')}</span> : <Badge tone="green">ถูกต้อง</Badge>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Sheet>
  )
}
