import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { Ban, FileText, Pencil, Plus, Upload } from 'lucide-react'
import { fetchAll, supabase } from '@/lib/supabase'
import { useMaster } from '@/lib/master'
import { useAuth } from '@/lib/auth'
import { useAsync } from '@/lib/useAsync'
import { dayEnd, dayStart, fmtDateTime, fmtMoney, fmtNum, monthRange, thaiError } from '@/lib/format'
import { exportXlsx } from '@/lib/excel'
import { totals } from '@/lib/stats'
import { applyFilters, emptyFilters, FilterBar, type Filters } from '@/components/FilterBar'
import { ExcelButton } from '@/components/Summary'
import SessionForm from '@/components/SessionForm'
import SessionImport from '@/components/SessionImport'
import { Badge, Button, Card, Col, DataList, EmptyState, Field, PageHeader, Select, Stat } from '@/components/ui'
import { SESSION_STATUS, type Session } from '@/lib/types'

export function sessionExportRows(rows: Session[], m: ReturnType<typeof useMaster>) {
  return rows.map((s) => ({
    'วันที่-เวลา': fmtDateTime(s.charged_at), 'ทะเบียน': m.plate(s.vehicle_id), 'พนักงาน': m.driverName(s.driver_id), 'แอป': m.appName(s.app_id),
    'สถานี': s.station_name ?? '', 'kWh': Number(s.kwh), 'ราคา/หน่วย': Number(s.price_per_kwh), 'ยอดรวม': Number(s.total_amount),
    'ไมล์ก่อนหน้า': s.odometer_prev, 'ไมล์ล่าสุด': s.odometer_current, 'ระยะทาง': s.distance_km, 'กม./kWh': s.km_per_kwh, 'บาท/กม.': s.baht_per_km,
    'เลขที่ใบเสร็จ': s.receipt_no ?? '', 'ที่มา': s.source === 'ocr' ? 'PDF' : 'กรอกเอง/Excel', 'สถานะ': SESSION_STATUS[s.status], 'ผิดปกติ': s.flag_reason ?? '',
  }))
}

export default function Sessions() {
  const m = useMaster()
  const { can } = useAuth()
  const r = monthRange()
  const [f, setF] = useState<Filters>(emptyFilters(r.from, r.to))
  const [status, setStatus] = useState('active')
  const [form, setForm] = useState<{ editing: Session | null } | null>(null)
  const [importOpen, setImportOpen] = useState(false)

  const { data, loading, reload } = useAsync(() => fetchAll<Session>((a, b) => supabase.from('charging_sessions').select('*')
    .gte('charged_at', dayStart(f.from)).lte('charged_at', dayEnd(f.to)).order('charged_at', { ascending: false }).range(a, b)), [f.from, f.to])

  const rows = useMemo(() => applyFilters(data ?? [], f, m.vMap).filter((s) =>
    status === 'all' ? true : status === 'active' ? s.status !== 'void' : status === 'flagged' ? s.is_flagged && s.status !== 'void' : s.status === status), [data, f, status, m])
  const t = totals(rows.filter((s) => s.status === 'confirmed'))
  const writable = can('admin', 'operator')

  async function voidSession(s: Session) {
    if (!confirm(`ยกเลิกรายการชาร์จ ${m.plate(s.vehicle_id)} วันที่ ${fmtDateTime(s.charged_at)} ?\n(ไม่ลบจริง จะเปลี่ยนสถานะเป็น "ยกเลิก")`)) return
    const { error } = await supabase.from('charging_sessions').update({ status: 'void' }).eq('id', s.id)
    if (error) return toast.error(thaiError(error))
    toast.success('ยกเลิกรายการแล้ว')
    reload()
  }

  const cols: Col<Session>[] = [
    { key: 'charged_at', label: 'วันที่-เวลา', render: (s) => fmtDateTime(s.charged_at) },
    { key: 'vehicle', label: 'ทะเบียน', hideOnMobile: true, render: (s) => <Link className="text-emerald-700 hover:underline" to={`/vehicles/${s.vehicle_id}`} onClick={(e) => e.stopPropagation()}>{m.plate(s.vehicle_id)}</Link> },
    { key: 'driver', label: 'พนักงาน', render: (s) => m.driverName(s.driver_id) },
    { key: 'app', label: 'แอป', render: (s) => m.appName(s.app_id) },
    { key: 'kwh', label: 'kWh', num: true, render: (s) => fmtNum(s.kwh, 2) },
    { key: 'price', label: 'ราคา/หน่วย', num: true, hideOnMobile: true, render: (s) => fmtNum(s.price_per_kwh, 2) },
    { key: 'total', label: 'ยอดรวม', num: true, render: (s) => fmtMoney(s.total_amount) },
    { key: 'odo', label: 'ไมล์', num: true, hideOnMobile: true, render: (s) => <span className="text-xs">{fmtNum(s.odometer_prev, 0)} → {fmtNum(s.odometer_current, 0)}</span> },
    { key: 'distance', label: 'กม.', num: true, render: (s) => fmtNum(s.distance_km, 0) },
    { key: 'kpk', label: 'กม./kWh', num: true, render: (s) => fmtNum(s.km_per_kwh, 2) },
    { key: 'bpk', label: 'บาท/กม.', num: true, render: (s) => fmtNum(s.baht_per_km, 2) },
    {
      key: 'status', label: 'สถานะ', render: (s) => (
        <span className="inline-flex flex-wrap justify-end gap-1">
          {s.status === 'void' ? <Badge tone="gray">ยกเลิก</Badge> : s.is_flagged ? <Badge tone="amber" title={s.flag_reason ?? ''}>ผิดปกติ</Badge> : <Badge tone="green">ปกติ</Badge>}
          {s.source === 'ocr' && s.document_id && (
            <Link to={`/documents/${s.document_id}`} onClick={(e) => e.stopPropagation()} title="เปิดเอกสาร PDF"><Badge tone="blue"><FileText className="h-3 w-3" />PDF</Badge></Link>
          )}
        </span>
      ),
    },
    {
      key: 'actions', label: '', render: (s) => writable && s.status !== 'void' ? (
        <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
          <Button size="icon" variant="ghost" title="แก้ไข" onClick={() => setForm({ editing: s })}><Pencil className="h-4 w-4" /></Button>
          <Button size="icon" variant="ghost" title="ยกเลิกรายการ" onClick={() => voidSession(s)}><Ban className="h-4 w-4 text-red-500" /></Button>
        </div>
      ) : null,
    },
  ]

  return (
    <div>
      <PageHeader title="บันทึกการชาร์จ" desc="ทุกการชาร์จหนึ่งครั้ง = หนึ่งรายการ ระบบคำนวณระยะทางและประสิทธิภาพให้อัตโนมัติ"
        actions={<>
          <ExcelButton onClick={() => exportXlsx('รายการชาร์จ', [{ name: 'การชาร์จ', rows: sessionExportRows(rows, m) }])} />
          {writable && <Button variant="outline" onClick={() => setImportOpen(true)}><Upload className="h-4 w-4" />นำเข้า Excel</Button>}
          {writable && <Button onClick={() => setForm({ editing: null })}><Plus className="h-4 w-4" />บันทึกการชาร์จ</Button>}
        </>} />
      <FilterBar value={f} onChange={setF} show={['from', 'to', 'vehicle_id', 'driver_id', 'app_id']}
        extra={
          <Field label="สถานะ">
            <Select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="active">ไม่รวมที่ยกเลิก</option>
              <option value="flagged">เฉพาะผิดปกติ</option>
              <option value="void">เฉพาะยกเลิก</option>
              <option value="all">ทั้งหมด</option>
            </Select>
          </Field>
        } />
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="จำนวนครั้ง" value={t.count} />
        <Stat label="หน่วยไฟรวม" value={`${fmtNum(t.kwh, 1)} kWh`} />
        <Stat label="ค่าชาร์จรวม" value={`฿${fmtMoney(t.baht)}`} />
        <Stat label="ระยะทางรวม" value={`${fmtNum(t.km, 0)} กม.`} />
      </div>
      <Card bodyClass="p-2 md:p-3">
        <DataList rows={rows} cols={cols} loading={loading} rowKey={(s) => s.id}
          rowClass={(s) => (s.status === 'void' ? 'opacity-50 line-through' : s.is_flagged ? 'bg-amber-50/60' : '')}
          mobileTitle={(s) => <span className="flex justify-between"><span>{m.plate(s.vehicle_id)}</span><span className="tnum text-emerald-700">฿{fmtMoney(s.total_amount)}</span></span>}
          empty={<EmptyState title="ยังไม่มีรายการชาร์จในช่วงนี้" desc="กด “บันทึกการชาร์จ” หรืออัปโหลด PDF จากแอป" />} />
      </Card>
      {importOpen && <SessionImport onClose={() => { setImportOpen(false); reload() }} onDone={(from, to) => {
        setImportOpen(false)
        const nf = { ...f, from: from < f.from ? from : f.from, to: to > f.to ? to : f.to }
        if (nf.from !== f.from || nf.to !== f.to) setF(nf); else reload()
      }} />}
      {form && <SessionForm editing={form.editing} onClose={() => setForm(null)} onSaved={() => { setForm(null); reload() }} />}
    </div>
  )
}
