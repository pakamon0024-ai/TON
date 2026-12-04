import { DragEvent, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { CheckCircle2, FileUp, Loader2, RotateCcw, Trash2, XCircle } from 'lucide-react'
import { fetchAll, supabase } from '@/lib/supabase'
import { useMaster } from '@/lib/master'
import { useAuth } from '@/lib/auth'
import { useAsync } from '@/lib/useAsync'
import { fmtDateTime, thaiError } from '@/lib/format'
import { MAX_SIZE, processDocument, uploadDocument } from '@/lib/ocr/pipeline'
import { Badge, Button, Card, Col, DataList, EmptyState, Field, PageHeader, Select, Tabs, cn } from '@/components/ui'
import { DOC_STATUS, type Doc, type DocStatus } from '@/lib/types'

interface QueueItem { key: string; name: string; progress: number; message: string; state: 'running' | 'done' | 'error'; docId?: string }

export const docTone = (s: DocStatus) => ({ uploaded: 'gray', processing: 'blue', review: 'amber', confirmed: 'green', failed: 'red' } as const)[s]

export default function Documents() {
  const m = useMaster()
  const { can } = useAuth()
  const nav = useNavigate()
  const [appId, setAppId] = useState('')
  const [queue, setQueue] = useState<QueueItem[]>([])
  const [drag, setDrag] = useState(false)
  const [tab, setTab] = useState<'pending' | 'confirmed' | 'all'>('pending')
  const input = useRef<HTMLInputElement>(null)

  const { data, loading, reload } = useAsync(() => fetchAll<Doc>((a, b) => supabase.from('documents')
    .select('id, file_name, file_path, file_size, status, app_id, used_ocr, error_message, created_at, parsed_json')
    .order('created_at', { ascending: false }).range(a, b)), [])

  const upd = (key: string, patch: Partial<QueueItem>) => setQueue((q) => q.map((x) => (x.key === key ? { ...x, ...patch } : x)))

  async function handleFiles(files: FileList | File[]) {
    const list = [...files]
    const items = list.map((file) => ({ key: crypto.randomUUID(), name: file.name, progress: 0, message: 'รอคิว', state: 'running' as const }))
    setQueue((q) => [...items, ...q])
    for (let i = 0; i < list.length; i++) {
      const file = list[i]
      const key = items[i].key
      try {
        if (!/\.pdf$/i.test(file.name)) throw new Error('รองรับเฉพาะไฟล์ PDF')
        if (file.size > MAX_SIZE) throw new Error('ไฟล์ใหญ่เกิน 10 MB')
        upd(key, { message: 'กำลังอัปโหลด…', progress: 0.05 })
        const { doc, buffer } = await uploadDocument(file, appId || null)
        upd(key, { docId: doc.id })
        const n = await processDocument(doc, buffer, m.apps, m.geminiEnabled, (p, msg) => upd(key, { progress: 0.1 + p * 0.9, message: msg }))
        upd(key, { state: 'done', progress: 1, message: n ? `พบ ${n} รายการ — พร้อมตรวจ` : 'ไม่พบรายการอัตโนมัติ — กรอกเองในหน้าตรวจ' })
      } catch (e: any) {
        upd(key, { state: 'error', message: thaiError(e), docId: e?.duplicateId })
      }
      reload()
    }
  }

  async function retry(d: Doc) {
    const key = crypto.randomUUID()
    setQueue((q) => [{ key, name: d.file_name, progress: 0, message: 'ลองใหม่…', state: 'running', docId: d.id }, ...q])
    try {
      const n = await processDocument(d, null, m.apps, m.geminiEnabled, (p, msg) => upd(key, { progress: p, message: msg }))
      upd(key, { state: 'done', progress: 1, message: `พบ ${n} รายการ` })
    } catch (e) {
      upd(key, { state: 'error', message: thaiError(e) })
    }
    reload()
  }

  async function remove(d: Doc) {
    if (!confirm(`ลบเอกสาร "${d.file_name}" ?`)) return
    const { error } = await supabase.from('documents').delete().eq('id', d.id)
    if (error) return toast.error(thaiError(error))
    await supabase.storage.from('charging-pdfs').remove([d.file_path])
    toast.success('ลบเอกสารแล้ว')
    reload()
  }

  const onDrop = (e: DragEvent) => { e.preventDefault(); setDrag(false); if (e.dataTransfer.files.length) handleFiles(e.dataTransfer.files) }
  const rows = (data ?? []).filter((d) => tab === 'all' || (tab === 'confirmed' ? d.status === 'confirmed' : d.status !== 'confirmed'))

  const cols: Col<Doc>[] = [
    { key: 'file_name', label: 'ไฟล์', hideOnMobile: true, render: (d) => <span className="font-medium">{d.file_name}</span> },
    { key: 'created_at', label: 'อัปโหลดเมื่อ', render: (d) => fmtDateTime(d.created_at) },
    { key: 'app', label: 'แอป', render: (d) => (d.app_id ? m.appName(d.app_id) : <span className="text-slate-400">ไม่ระบุ</span>) },
    { key: 'items', label: 'รายการที่อ่านได้', num: true, render: (d) => d.parsed_json?.kind === 'topup' ? 'เติมเงิน' : d.parsed_json?.sessions?.length ?? '-' },
    { key: 'ocr', label: 'วิธีอ่าน', hideOnMobile: true, render: (d) => d.used_ocr == null ? '-' : d.parsed_json?.parser === 'gemini' ? 'Gemini' : d.used_ocr ? 'OCR ภาพ' : 'ข้อความ PDF' },
    { key: 'status', label: 'สถานะ', render: (d) => <Badge tone={docTone(d.status)} title={d.error_message ?? ''}>{DOC_STATUS[d.status]}</Badge> },
    {
      key: 'actions', label: '', render: (d) => (
        <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
          {(d.status === 'failed' || d.status === 'processing' || d.status === 'uploaded' || d.status === 'review') && (
            <Button size="sm" variant="ghost" onClick={() => retry(d)} title="อ่านใหม่"><RotateCcw className="h-4 w-4" />{d.status === 'review' ? '' : 'ลองใหม่'}</Button>
          )}
          {d.status !== 'confirmed' && can('admin', 'operator') && <Button size="icon" variant="ghost" title="ลบ" onClick={() => remove(d)}><Trash2 className="h-4 w-4 text-red-500" /></Button>}
        </div>
      ),
    },
  ]

  return (
    <div>
      <PageHeader title="อัปโหลด PDF" desc="อัปโหลดใบเสร็จ/ประวัติการชาร์จจากแอป ระบบอ่านข้อมูลให้ แล้วตรวจก่อนยืนยัน" />

      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <div
          onDragOver={(e) => { e.preventDefault(); setDrag(true) }} onDragLeave={() => setDrag(false)} onDrop={onDrop}
          onClick={() => input.current?.click()}
          className={cn('flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed bg-white p-8 text-center transition',
            drag ? 'border-emerald-500 bg-emerald-50' : 'border-slate-300 hover:border-emerald-400')}>
          <FileUp className="h-10 w-10 text-emerald-600" />
          <p className="font-medium">ลากไฟล์ PDF มาวาง หรือแตะเพื่อเลือกไฟล์</p>
          <p className="text-sm text-slate-500">เลือกได้หลายไฟล์พร้อมกัน · ไม่เกิน 10 MB ต่อไฟล์</p>
          <input ref={input} type="file" accept="application/pdf,.pdf" multiple hidden onChange={(e) => { if (e.target.files) handleFiles(e.target.files); e.target.value = '' }} />
        </div>
        <Card>
          <Field label="แอปชาร์จ (ไม่บังคับ)" hint="ไม่เลือก = ระบบเดาจากเนื้อหาในไฟล์">
            <Select value={appId} onChange={(e) => setAppId(e.target.value)}>
              <option value="">ให้ระบบเดา</option>
              {m.apps.filter((a) => a.is_active).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </Select>
          </Field>
          <p className="mt-3 text-xs text-slate-500">
            วิธีอ่าน: {m.geminiEnabled ? 'Gemini (เปิดในหน้าตั้งค่า)' : 'ข้อความใน PDF ก่อน ถ้าเป็นภาพสแกนจะใช้ OCR บนเบราว์เซอร์ (ครั้งแรกโหลดข้อมูลภาษาไทยสักครู่)'}
          </p>
        </Card>
      </div>

      {queue.length > 0 && (
        <Card title="คิวการอ่านไฟล์" className="mt-4" actions={<Button size="sm" variant="ghost" onClick={() => setQueue((q) => q.filter((x) => x.state === 'running'))}>ล้างที่เสร็จแล้ว</Button>}>
          <ul className="space-y-3">
            {queue.map((q) => (
              <li key={q.key} className="text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-2">
                    {q.state === 'running' ? <Loader2 className="h-4 w-4 shrink-0 animate-spin text-emerald-600" /> : q.state === 'done' ? <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" /> : <XCircle className="h-4 w-4 shrink-0 text-red-500" />}
                    <span className="truncate font-medium">{q.name}</span>
                  </span>
                  {q.docId && q.state !== 'running' && <Button size="sm" variant="secondary" onClick={() => nav(`/documents/${q.docId}`)}>{q.state === 'done' ? 'ตรวจ' : 'เปิด'}</Button>}
                </div>
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100">
                  <div className={cn('h-full transition-all', q.state === 'error' ? 'bg-red-400' : 'bg-emerald-500')} style={{ width: `${Math.round(q.progress * 100)}%` }} />
                </div>
                <p className={cn('mt-0.5 text-xs', q.state === 'error' ? 'text-red-600' : 'text-slate-500')}>{q.message}</p>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card className="mt-4" bodyClass="p-2 md:p-3" title={
        <Tabs value={tab} onChange={setTab} items={[
          { value: 'pending', label: `รอดำเนินการ (${(data ?? []).filter((d) => d.status !== 'confirmed').length})` },
          { value: 'confirmed', label: 'ยืนยันแล้ว' },
          { value: 'all', label: 'ทั้งหมด' },
        ]} />
      }>
        <DataList rows={rows} cols={cols} loading={loading} rowKey={(d) => d.id} onRowClick={(d) => nav(`/documents/${d.id}`)}
          mobileTitle={(d) => <span className="break-all">{d.file_name}</span>}
          empty={<EmptyState title="ยังไม่มีเอกสาร" desc="อัปโหลด PDF จากแอปชาร์จเพื่อเริ่มต้น" />} />
      </Card>
    </div>
  )
}
