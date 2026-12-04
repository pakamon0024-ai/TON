import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { AlertTriangle, ArrowLeft, CheckCheck, ExternalLink, Plus, Trash2, Wallet } from 'lucide-react'
import { signedUrl, supabase } from '@/lib/supabase'
import { useMaster } from '@/lib/master'
import { useAsync } from '@/lib/useAsync'
import { fmtDate, fmtDateTime, fmtMoney, fmtNum, fromLocalInput, round2, thaiError, toLocalInput } from '@/lib/format'
import { evaluate, getPrevOdometer, numOrNull } from '@/lib/sessions'
import { matchDriver, matchVehicle, type Conf } from '@/lib/ocr/match'
import { detectParser, getParser, parseTopupReceipt, type ParsedSession, type ParsedTopup } from '@/lib/ocr/parsers'
import { useAuth } from '@/lib/auth'
import { Badge, Button, Card, EmptyState, Field, Input, PageHeader, Select, Skeleton, Tabs, cn } from '@/components/ui'
import { DOC_STATUS, type Doc, type Session, type Topup } from '@/lib/types'
import { docTone } from './Documents'

type FieldKey = 'charged_at' | 'vehicle_id' | 'driver_id' | 'app_id' | 'station_name' | 'kwh' | 'price_per_kwh' | 'total_amount' | 'odometer_current' | 'receipt_no'
interface Row { key: string; v: Record<FieldKey, string>; conf: Partial<Record<FieldKey, Conf>> }

const CONF_LABEL: Record<Conf, string> = { high: 'มั่นใจสูง', medium: 'มั่นใจกลาง', low: 'มั่นใจต่ำ/ไม่พบ' }
const CONF_DOT: Record<Conf, string> = { high: 'bg-emerald-500', medium: 'bg-amber-400', low: 'bg-red-500' }

export default function DocumentReview() {
  const { id } = useParams()
  const nav = useNavigate()
  const m = useMaster()
  const [tab, setTab] = useState<'pdf' | 'data'>('data')
  const [rows, setRows] = useState<Row[] | null>(null)
  const [prevs, setPrevs] = useState<Record<string, number | null>>({})
  const [busy, setBusy] = useState(false)
  const [showRaw, setShowRaw] = useState(false)
  const [mode, setMode] = useState<'sessions' | 'topup' | null>(null)

  const { data, loading } = useAsync(async () => {
    const { data: doc, error } = await supabase.from('documents').select('*').eq('id', id).single()
    if (error) throw error
    const [url, linked, topups] = await Promise.all([
      signedUrl('charging-pdfs', doc.file_path).catch(() => null),
      supabase.from('charging_sessions').select('*').eq('document_id', id).order('charged_at'),
      supabase.from('topups').select('*').eq('slip_url', `pdf:${doc.file_path}`),
    ])
    return { doc: doc as Doc, url, linked: (linked.data ?? []) as Session[], topups: (topups.data ?? []) as Topup[] }
  }, [id])
  const doc = data?.doc

  // สร้างแถวฟอร์มจากผลที่ parser อ่านได้ + จับคู่ข้อมูลหลัก
  // แอป: ที่บันทึกไว้ หรือเดาจากเนื้อหา PDF
  const docAppId = useMemo(() => {
    if (!doc) return null
    if (doc.app_id) return doc.app_id
    const det = doc.raw_text ? detectParser(doc.raw_text) : null
    return det ? m.apps.find((a) => a.pdf_parser === det.key)?.id ?? null : null
  }, [doc, m.apps])

  // ใบเสร็จเติมเงิน (Prepaid): อ่านจากผลเดิม หรืออ่านซ้ำจากข้อความดิบ (เอกสารที่อัปโหลดก่อนรองรับ)
  const topupParsed = useMemo<ParsedTopup | null>(() => {
    if (!doc) return null
    if (doc.parsed_json?.kind === 'topup') return doc.parsed_json.topup
    if (!doc.parsed_json?.sessions?.length && doc.raw_text) return parseTopupReceipt(doc.raw_text)
    return null
  }, [doc])

  useEffect(() => {
    if (!doc || m.loading || rows) return
    let parsed: ParsedSession[] = doc.parsed_json?.sessions ?? []
    if (!parsed.length && doc.raw_text && doc.parsed_json?.parser !== 'gemini') {
      parsed = getParser(doc.parsed_json?.parser).parse(doc.raw_text)
    }
    const list = (parsed.length ? parsed : [{} as ParsedSession]).map((p) => buildRow(p, docAppId))
    setRows(list)
    setMode(topupParsed ? 'topup' : 'sessions')
  }, [doc, m.loading])

  function buildRow(p: Partial<ParsedSession>, appId: string | null): Row {
    const veh = matchVehicle(p.plate, m.vehicles)
    const drv = matchDriver(p.driver_name, m.drivers, veh.id)
    const app = appId ? m.aMap[appId] : undefined
    const price = p.price_per_kwh ?? app?.default_price_per_kwh ?? null
    const total = p.total ?? (p.kwh != null && price != null ? round2(p.kwh * price) : null)
    const has = (x: any): Conf => (x != null && x !== '' ? 'high' : 'low')
    return {
      key: crypto.randomUUID(),
      v: {
        charged_at: toLocalInput(p.charged_at), vehicle_id: veh.id, driver_id: drv.id, app_id: appId ?? '',
        station_name: p.station ?? '', kwh: p.kwh?.toString() ?? '', price_per_kwh: price?.toString() ?? '',
        total_amount: total?.toString() ?? '', odometer_current: p.odometer?.toString() ?? '', receipt_no: p.receipt_no ?? '',
      },
      conf: {
        charged_at: has(p.charged_at), vehicle_id: veh.conf, driver_id: drv.conf, app_id: appId ? 'high' : 'low',
        station_name: p.station ? 'high' : 'medium', kwh: has(p.kwh),
        price_per_kwh: p.price_per_kwh != null ? 'high' : price != null ? 'medium' : 'low',
        total_amount: p.total != null ? 'high' : total != null ? 'medium' : 'low',
        odometer_current: has(p.odometer), receipt_no: p.receipt_no ? 'high' : 'medium',
      },
    }
  }

  const setField = (key: string, k: FieldKey, val: string) => setRows((rs) => rs!.map((r) => {
    if (r.key !== key) return r
    const v = { ...r.v, [k]: val }
    if (k === 'vehicle_id' && val && !r.v.driver_id) v.driver_id = m.defaultDriverFor(val)?.id ?? ''
    if (k === 'app_id' && val && !r.v.price_per_kwh) v.price_per_kwh = m.aMap[val]?.default_price_per_kwh?.toString() ?? ''
    if ((k === 'kwh' || k === 'price_per_kwh') && r.conf.total_amount !== 'high') {
      const a = numOrNull(v.kwh), b = numOrNull(v.price_per_kwh)
      if (a != null && b != null) v.total_amount = String(round2(a * b))
    }
    return { ...r, v, conf: { ...r.conf, [k]: 'high' } }
  }))

  // เลขไมล์ก่อนหน้าจากฐานข้อมูล (ต่อแถว)
  const prevKeys = useMemo(() => (rows ?? []).map((r) => `${r.v.vehicle_id}|${fromLocalInput(r.v.charged_at) ?? ''}`), [rows])
  useEffect(() => {
    prevKeys.forEach((pk) => {
      if (pk in prevs) return
      const [vid, iso] = pk.split('|')
      const veh = m.vMap[vid]
      if (!veh || !iso) { setPrevs((p) => ({ ...p, [pk]: null })); return }
      setPrevs((p) => ({ ...p, [pk]: null }))
      getPrevOdometer(veh, iso).then((r) => setPrevs((p) => ({ ...p, [pk]: r.value }))).catch(() => {})
    })
  }, [prevKeys])

  // รวมแถวที่อยู่ในเอกสารเดียวกัน: ถ้ามีแถวก่อนหน้า (รถคันเดียวกัน) ใช้เลขไมล์ของแถวนั้น
  function prevFor(r: Row): number | null {
    const iso = fromLocalInput(r.v.charged_at)
    let best = prevs[`${r.v.vehicle_id}|${iso ?? ''}`] ?? null
    if (!iso) return best
    for (const o of rows ?? []) {
      if (o.key === r.key || o.v.vehicle_id !== r.v.vehicle_id) continue
      const oi = fromLocalInput(o.v.charged_at)
      const oc = numOrNull(o.v.odometer_current)
      if (oi && oc != null && oi < iso && (best == null || oc > best)) best = oc
    }
    return best
  }

  async function confirmAll() {
    if (!rows?.length) return toast.error('ไม่มีรายการให้ยืนยัน')
    const payload: any[] = []
    for (const [i, r] of rows.entries()) {
      const n = i + 1
      const iso = fromLocalInput(r.v.charged_at)
      const kwh = numOrNull(r.v.kwh), price = numOrNull(r.v.price_per_kwh), total = numOrNull(r.v.total_amount), cur = numOrNull(r.v.odometer_current)
      if (!iso || !r.v.vehicle_id || !r.v.driver_id || !r.v.app_id || kwh == null || price == null || total == null || cur == null)
        return toast.error(`รายการที่ ${n}: กรอกข้อมูลที่จำเป็นให้ครบ (วันที่ ทะเบียน พนักงาน แอป kWh ราคา ยอดรวม เลขไมล์)`)
      const ev = evaluate({ kwh, price, total, prev: prevFor(r), cur, battery: m.vMap[r.v.vehicle_id]?.battery_kwh ?? null }, m.thresholds)
      if (ev.errors.length) return toast.error(`รายการที่ ${n}: ${ev.errors.join(', ')}`)
      payload.push({
        charged_at: iso, vehicle_id: r.v.vehicle_id, driver_id: r.v.driver_id, app_id: r.v.app_id,
        station_name: r.v.station_name.trim() || null, kwh, price_per_kwh: price, total_amount: total,
        odometer_current: cur, receipt_no: r.v.receipt_no.trim() || null, source: 'ocr', document_id: id, status: 'confirmed',
      })
    }
    const warn = rows.flatMap((r, i) => {
      const ev = evaluate({ kwh: numOrNull(r.v.kwh), price: numOrNull(r.v.price_per_kwh), total: numOrNull(r.v.total_amount), prev: prevFor(r), cur: numOrNull(r.v.odometer_current), battery: m.vMap[r.v.vehicle_id]?.battery_kwh ?? null }, m.thresholds)
      return ev.warnings.map((w) => `รายการที่ ${i + 1}: ${w}`)
    })
    if (warn.length && !confirm(`มีคำเตือน:\n• ${warn.join('\n• ')}\n\nรายการเหล่านี้จะถูกติดธง "ผิดปกติ" ยืนยันต่อหรือไม่?`)) return
    payload.sort((a, b) => a.charged_at.localeCompare(b.charged_at))
    setBusy(true)
    try {
      const { error } = await supabase.from('charging_sessions').insert(payload)
      if (error) throw error
      const { error: e2 } = await supabase.from('documents').update({ status: 'confirmed', app_id: payload[0].app_id }).eq('id', id)
      if (e2) throw e2
      toast.success(`ยืนยัน ${payload.length} รายการเรียบร้อย`)
      nav('/documents')
    } catch (e) {
      toast.error(thaiError(e))
    } finally {
      setBusy(false)
    }
  }

  if (loading || !doc) return <div className="space-y-3"><Skeleton className="h-10 w-1/2" /><Skeleton className="h-[60vh]" /></div>

  const confirmed = doc.status === 'confirmed'
  const pdfPane = (
    <Card bodyClass="p-0" className="overflow-hidden" title="เอกสารต้นฉบับ"
      actions={data.url && <a href={data.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm text-emerald-700 hover:underline"><ExternalLink className="h-4 w-4" />เปิดแท็บใหม่</a>}>
      {data.url ? <iframe title="PDF" src={data.url} className="h-[70vh] w-full lg:h-[calc(100vh-200px)]" /> : <EmptyState title="เปิดไฟล์ไม่ได้" />}
    </Card>
  )

  const dataPane = confirmed ? (
    <Card title={`รายการที่สร้างจากเอกสารนี้ (${data.linked.length + data.topups.length})`}>
      <ul className="divide-y text-sm">
        {data.topups.map((t) => (
          <li key={t.id} className="flex flex-wrap justify-between gap-2 py-2">
            <span><Badge tone="blue">เงินโอนเข้าแอป</Badge> {fmtDate(t.transfer_date)} · {m.appName(t.app_id)} · <Link to={`/vehicles/${t.vehicle_id}`} className="text-emerald-700">{m.plate(t.vehicle_id)}</Link> · {m.driverName(t.driver_id)}</span>
            <span className="tnum">฿{fmtMoney(t.amount)}{t.reference_no ? ` · ${t.reference_no}` : ''}</span>
          </li>
        ))}
        {data.linked.map((s) => (
          <li key={s.id} className="flex flex-wrap justify-between gap-2 py-2">
            <span>{fmtDateTime(s.charged_at)} · <Link to={`/vehicles/${s.vehicle_id}`} className="text-emerald-700">{m.plate(s.vehicle_id)}</Link> · {m.driverName(s.driver_id)}</span>
            <span className="tnum">{fmtNum(s.kwh, 2)} kWh · ฿{fmtMoney(s.total_amount)} {s.status === 'void' && <Badge>ยกเลิก</Badge>}</span>
          </li>
        ))}
      </ul>
    </Card>
  ) : (
    <div className="space-y-3">
      {doc.status === 'failed' && <div className="rounded-lg bg-red-50 p-3 text-sm text-red-700">อ่านไฟล์ไม่สำเร็จ: {doc.error_message} — กรอกข้อมูลเองได้ หรือกลับไปกด “ลองใหม่”</div>}
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-slate-600">บันทึกเอกสารนี้เป็น</span>
        <Tabs value={mode ?? 'sessions'} onChange={setMode} items={[{ value: 'sessions', label: 'การชาร์จ' }, { value: 'topup', label: 'เงินโอนเข้าแอป' }]} />
      </div>
      {mode === 'topup' ? (
        <TopupReview doc={doc} parsed={topupParsed} appId={docAppId} onDone={() => nav('/documents')} />
      ) : <>
      <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
        ระดับความมั่นใจ: {(['high', 'medium', 'low'] as Conf[]).map((c) => <span key={c} className="inline-flex items-center gap-1"><span className={cn('h-2 w-2 rounded-full', CONF_DOT[c])} />{CONF_LABEL[c]}</span>)}
        <span>· ช่องสีเหลือง = จับคู่ไม่ได้ ให้เลือกเอง</span>
      </div>
      {(rows ?? []).map((r, i) => <RowEditor key={r.key} idx={i} row={r} prev={prevFor(r)} onChange={(k, v) => setField(r.key, k, v)}
        onRemove={rows!.length > 1 ? () => setRows(rows!.filter((x) => x.key !== r.key)) : undefined} />)}
      <div className="flex flex-wrap justify-between gap-2">
        <Button variant="outline" onClick={() => setRows([...(rows ?? []), buildRow({}, doc.app_id)])}><Plus className="h-4 w-4" />เพิ่มรายการ</Button>
        <Button onClick={confirmAll} loading={busy}><CheckCheck className="h-4 w-4" />ยืนยัน {rows?.length ?? 0} รายการ</Button>
      </div>
      </>}
      {doc.raw_text && (
        <div className="text-sm">
          <button className="text-slate-500 underline" onClick={() => setShowRaw(!showRaw)}>{showRaw ? 'ซ่อน' : 'แสดง'}ข้อความดิบที่อ่านได้ (ใช้ปรับ parser)</button>
          {showRaw && <pre className="mt-2 max-h-80 overflow-auto rounded-lg bg-slate-900 p-3 text-xs whitespace-pre-wrap text-slate-100">{doc.raw_text}</pre>}
        </div>
      )}
    </div>
  )

  return (
    <div>
      <PageHeader title="ตรวจข้อมูลจาก PDF" desc={<span className="break-all">{doc.file_name} · อัปโหลด {fmtDateTime(doc.created_at)} · <Badge tone={docTone(doc.status)}>{DOC_STATUS[doc.status]}</Badge></span>}
        actions={<Button variant="outline" onClick={() => nav('/documents')}><ArrowLeft className="h-4 w-4" />กลับ</Button>} />
      <Tabs className="mb-3 lg:hidden" value={tab} onChange={setTab} items={[{ value: 'pdf', label: 'PDF' }, { value: 'data', label: 'ข้อมูล' }]} />
      <div className="grid gap-4 lg:grid-cols-2">
        <div className={cn(tab !== 'pdf' && 'hidden lg:block')}>{pdfPane}</div>
        <div className={cn(tab !== 'data' && 'hidden lg:block')}>{dataPane}</div>
      </div>
    </div>
  )
}

function RowEditor({ idx, row, prev, onChange, onRemove }: {
  idx: number; row: Row; prev: number | null; onChange: (k: FieldKey, v: string) => void; onRemove?: () => void
}) {
  const m = useMaster()
  const ev = evaluate({
    kwh: numOrNull(row.v.kwh), price: numOrNull(row.v.price_per_kwh), total: numOrNull(row.v.total_amount),
    prev, cur: numOrNull(row.v.odometer_current), battery: m.vMap[row.v.vehicle_id]?.battery_kwh ?? null,
  }, m.thresholds)

  const F = ({ k, label, children, req }: { k: FieldKey; label: string; children: React.ReactNode; req?: boolean }) => {
    const c = row.conf[k] ?? 'medium'
    return (
      <label className="block space-y-1">
        <span className="flex items-center gap-1.5 text-xs font-medium text-slate-600">
          <span className={cn('h-2 w-2 rounded-full', CONF_DOT[c])} title={CONF_LABEL[c]} />{label}{req && <span className="text-red-500">*</span>}
        </span>
        <div className={cn(c === 'low' && req && '[&>*]:border-yellow-400 [&>*]:bg-yellow-50')}>{children}</div>
      </label>
    )
  }

  return (
    <Card title={`รายการที่ ${idx + 1}`} actions={onRemove && <Button size="sm" variant="ghost" onClick={onRemove}><Trash2 className="h-4 w-4 text-red-500" />ลบ</Button>}>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        {F({ k: 'charged_at', label: 'วันที่-เวลา', req: true, children: <Input type="datetime-local" value={row.v.charged_at} onChange={(e) => onChange('charged_at', e.target.value)} /> })}
        {F({
          k: 'vehicle_id', label: 'ทะเบียน', req: true, children: (
            <Select value={row.v.vehicle_id} onChange={(e) => onChange('vehicle_id', e.target.value)}>
              <option value="">— เลือก —</option>
              {m.vehicles.map((v) => <option key={v.id} value={v.id}>{v.plate_no}</option>)}
            </Select>
          ),
        })}
        {F({
          k: 'driver_id', label: 'พนักงาน', req: true, children: (
            <Select value={row.v.driver_id} onChange={(e) => onChange('driver_id', e.target.value)}>
              <option value="">— เลือก —</option>
              {m.drivers.map((d) => <option key={d.id} value={d.id}>{d.full_name}{d.nickname ? ` (${d.nickname})` : ''}</option>)}
            </Select>
          ),
        })}
        {F({
          k: 'app_id', label: 'แอป', req: true, children: (
            <Select value={row.v.app_id} onChange={(e) => onChange('app_id', e.target.value)}>
              <option value="">— เลือก —</option>
              {m.apps.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </Select>
          ),
        })}
        {F({ k: 'kwh', label: 'kWh', req: true, children: <Input type="number" inputMode="decimal" step="0.001" className="tnum text-right" value={row.v.kwh} onChange={(e) => onChange('kwh', e.target.value)} /> })}
        {F({ k: 'price_per_kwh', label: 'ราคา/หน่วย', req: true, children: <Input type="number" inputMode="decimal" step="0.0001" className="tnum text-right" value={row.v.price_per_kwh} onChange={(e) => onChange('price_per_kwh', e.target.value)} /> })}
        {F({ k: 'total_amount', label: 'ยอดรวม (บาท)', req: true, children: <Input type="number" inputMode="decimal" step="0.01" className="tnum text-right" value={row.v.total_amount} onChange={(e) => onChange('total_amount', e.target.value)} /> })}
        {F({ k: 'odometer_current', label: `เลขไมล์ล่าสุด (ก่อนหน้า ${fmtNum(prev, 1)})`, req: true, children: <Input type="number" inputMode="decimal" step="0.1" className="tnum text-right" value={row.v.odometer_current} onChange={(e) => onChange('odometer_current', e.target.value)} /> })}
        {F({ k: 'receipt_no', label: 'เลขที่ใบเสร็จ', children: <Input value={row.v.receipt_no} onChange={(e) => onChange('receipt_no', e.target.value)} /> })}
        {F({ k: 'station_name', label: 'สถานี', children: <Input value={row.v.station_name} onChange={(e) => onChange('station_name', e.target.value)} /> })}
      </div>
      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 rounded-lg bg-slate-50 px-3 py-2 text-sm">
        <span>ระยะทาง <b className="tnum">{fmtNum(ev.distance, 1)}</b> กม.</span>
        <span>กม./kWh <b className="tnum">{fmtNum(ev.kpk, 2)}</b></span>
        <span>บาท/กม. <b className="tnum">{fmtNum(ev.bpk, 2)}</b></span>
      </div>
      {[...ev.errors, ...ev.warnings].map((w) => (
        <p key={w} className={cn('mt-1 flex gap-1.5 text-sm', ev.errors.includes(w) ? 'text-red-600' : 'text-amber-700')}><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{w}</p>
      ))}
    </Card>
  )
}

/** ใบเสร็จเติมเงินเข้าแอป (Prepaid) -> บันทึกเป็นรายการ "เงินโอนเข้าแอป" */
function TopupReview({ doc, parsed, appId, onDone }: { doc: Doc; parsed: ParsedTopup | null; appId: string | null; onDone: () => void }) {
  const m = useMaster()
  const { can } = useAuth()
  const [f, setF] = useState({
    transfer_date: parsed?.date ?? '', app_id: appId ?? '', amount: parsed?.amount?.toString() ?? '',
    reference_no: parsed?.reference_no ?? '', vehicle_id: '', driver_id: '', note: '',
  })
  const [busy, setBusy] = useState(false)
  const set = (k: keyof typeof f, v: string) => setF((p) => {
    const n = { ...p, [k]: v }
    if (k === 'vehicle_id' && v && !p.driver_id) n.driver_id = m.defaultDriverFor(v)?.id ?? ''
    return n
  })
  const need = (v: string) => (!v ? 'border-yellow-400 bg-yellow-50' : '')

  async function save() {
    if (!can('admin', 'account')) return toast.error('บันทึกเงินโอนเข้าแอปได้เฉพาะฝ่ายบัญชีหรือ admin')
    const amount = numOrNull(f.amount)
    if (!f.transfer_date || !f.app_id || !f.vehicle_id || !f.driver_id || !amount || amount <= 0)
      return toast.error('กรอกให้ครบ: วันที่ แอป ยอดเงิน ทะเบียน พนักงาน')
    setBusy(true)
    try {
      if (f.reference_no.trim()) {
        const { data: dup } = await supabase.from('topups').select('id').eq('app_id', f.app_id).eq('reference_no', f.reference_no.trim()).limit(1)
        if (dup?.length) throw new Error(`เลขที่ใบเสร็จ ${f.reference_no} เคยบันทึกเงินโอนแล้ว`)
      }
      const { error } = await supabase.from('topups').insert({
        transfer_date: f.transfer_date, app_id: f.app_id, amount, reference_no: f.reference_no.trim() || null,
        vehicle_id: f.vehicle_id, driver_id: f.driver_id, slip_url: `pdf:${doc.file_path}`,
        note: f.note.trim() || `จากใบเสร็จ ${doc.file_name}`,
      })
      if (error) throw error
      await supabase.from('documents').update({ status: 'confirmed', app_id: f.app_id }).eq('id', doc.id)
      toast.success(`บันทึกเงินโอนเข้าแอป ฿${fmtMoney(amount)} เรียบร้อย`)
      onDone()
    } catch (e) {
      toast.error(thaiError(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card title={<span className="flex items-center gap-2"><Wallet className="h-5 w-5 text-emerald-600" />ใบเสร็จเติมเงินเข้าแอป</span>}>
      <p className="mb-3 rounded-lg bg-sky-50 px-3 py-2 text-sm text-sky-800">
        เอกสารนี้เป็นใบเสร็จ<b>เติมเงิน (Prepaid)</b> ไม่ใช่ใบเสร็จการชาร์จ จึงไม่มี kWh และเลขไมล์ — ระบบอ่านวันที่ ยอดเงิน และเลขที่ใบเสร็จให้แล้ว
        เหลือเลือก<b>ทะเบียนและพนักงาน</b>ที่รับเงินนี้
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="วันที่โอน" required><Input type="date" className={need(f.transfer_date)} value={f.transfer_date} onChange={(e) => set('transfer_date', e.target.value)} />
        </Field>
        <Field label="แอป" required>
          <Select className={need(f.app_id)} value={f.app_id} onChange={(e) => set('app_id', e.target.value)}>
            <option value="">— เลือก —</option>
            {m.apps.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </Select>
        </Field>
        <Field label="ยอดเงิน (บาท)" required hint={parsed?.vat != null ? `รวม VAT 7% (${fmtMoney(parsed.vat)} บาท) แล้ว` : undefined}>
          <Input type="number" inputMode="decimal" step="0.01" className={cn('tnum text-right', need(f.amount))} value={f.amount} onChange={(e) => set('amount', e.target.value)} />
        </Field>
        <Field label="เลขที่ใบเสร็จ / เลขอ้างอิง">
          <Input value={f.reference_no} onChange={(e) => set('reference_no', e.target.value)} />
        </Field>
        <Field label="ทะเบียน" required>
          <Select className={need(f.vehicle_id)} value={f.vehicle_id} onChange={(e) => set('vehicle_id', e.target.value)}>
            <option value="">— เลือก —</option>
            {m.vehicles.map((v) => <option key={v.id} value={v.id}>{v.plate_no}</option>)}
          </Select>
        </Field>
        <Field label="พนักงาน" required>
          <Select className={need(f.driver_id)} value={f.driver_id} onChange={(e) => set('driver_id', e.target.value)}>
            <option value="">— เลือก —</option>
            {m.drivers.filter((d) => d.status === 'active' || d.id === f.driver_id).map((d) => <option key={d.id} value={d.id}>{d.full_name}</option>)}
          </Select>
        </Field>
        <Field label="หมายเหตุ" className="sm:col-span-2">
          <Input value={f.note} placeholder={`จากใบเสร็จ ${doc.file_name}`} onChange={(e) => set('note', e.target.value)} />
        </Field>
      </div>
      <div className="mt-4 flex justify-end">
        <Button onClick={save} loading={busy}><CheckCheck className="h-4 w-4" />บันทึกเงินโอนเข้าแอป</Button>
      </div>
    </Card>
  )
}
