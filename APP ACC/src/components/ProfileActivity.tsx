import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { FileText } from 'lucide-react'
import { fetchAll, signedUrl, supabase } from '@/lib/supabase'
import { useMaster } from '@/lib/master'
import { useAsync } from '@/lib/useAsync'
import { fmtDate, fmtDateTime, fmtMoney, fmtNum, thaiError } from '@/lib/format'
import { bahtPerKm, kmPerKwh, totals } from '@/lib/stats'
import { exportXlsx } from '@/lib/excel'
import { sessionExportRows } from '@/pages/Sessions'
import type { Balance, Doc, Session, Topup } from '@/lib/types'
import { ExcelButton } from './Summary'
import { Badge, Button, Card, Col, DataList, EmptyState, Stat } from './ui'

/** กิจกรรมของรถ/พนักงาน: KPI, คงเหลือ, กราฟ กม./kWh, ประวัติชาร์จ, เอกสาร PDF */
export default function ProfileActivity({ by, id, name }: { by: 'vehicle_id' | 'driver_id'; id: string; name: string }) {
  const m = useMaster()
  const { data, loading } = useAsync(async () => {
    const [sessions, topups, balances] = await Promise.all([
      fetchAll<Session>((a, b) => supabase.from('charging_sessions').select('*').eq(by, id).neq('status', 'void').order('charged_at', { ascending: false }).range(a, b)),
      fetchAll<Topup>((a, b) => supabase.from('topups').select('*').eq(by, id).order('transfer_date', { ascending: false }).range(a, b)),
      fetchAll<Balance>((a, b) => supabase.from('v_wallet_balance').select('*').eq(by, id).range(a, b)),
    ])
    const docIds = [...new Set(sessions.map((s) => s.document_id).filter(Boolean))] as string[]
    const docs = docIds.length
      ? ((await supabase.from('documents').select('id, file_name, file_path, created_at, status').in('id', docIds).order('created_at', { ascending: false })).data ?? []) as Doc[]
      : []
    return { sessions, topups, balances, docs }
  }, [by, id])

  const v = useMemo(() => {
    if (!data) return null
    const confirmed = data.sessions.filter((s) => s.status === 'confirmed')
    const t = totals(confirmed)
    const chart = [...confirmed].reverse().filter((s) => s.km_per_kwh != null)
      .map((s) => ({ label: fmtDate(s.charged_at).slice(0, 5), kpk: Number(s.km_per_kwh) }))
    return { t, chart, balance: data.balances.reduce((s, b) => s + Number(b.balance), 0), topupSum: data.topups.reduce((s, x) => s + Number(x.amount), 0) }
  }, [data])

  async function openPdf(d: Doc) {
    try { window.open(await signedUrl('charging-pdfs', d.file_path), '_blank') } catch (e) { toast.error(thaiError(e)) }
  }

  const other = by === 'vehicle_id' ? 'driver_id' : 'vehicle_id'
  const otherLabel = (x: string) => (other === 'driver_id' ? m.driverName(x) : m.plate(x))
  const sCols: Col<Session>[] = [
    { key: 'charged_at', label: 'วันที่-เวลา', render: (s) => fmtDateTime(s.charged_at) },
    { key: 'other', label: other === 'driver_id' ? 'พนักงาน' : 'ทะเบียน', render: (s) => otherLabel(s[other]) },
    { key: 'app', label: 'แอป', render: (s) => m.appName(s.app_id) },
    { key: 'kwh', label: 'kWh', num: true, render: (s) => fmtNum(s.kwh, 2) },
    { key: 'total', label: 'บาท', num: true, render: (s) => fmtMoney(s.total_amount) },
    { key: 'distance', label: 'กม.', num: true, render: (s) => fmtNum(s.distance_km, 0) },
    { key: 'kpk', label: 'กม./kWh', num: true, render: (s) => fmtNum(s.km_per_kwh, 2) },
    { key: 'flag', label: '', render: (s) => (s.is_flagged ? <Badge tone="amber" title={s.flag_reason ?? ''}>ผิดปกติ</Badge> : null) },
  ]
  const bCols: Col<Balance>[] = [
    { key: 'other', label: other === 'driver_id' ? 'พนักงาน' : 'ทะเบียน', render: (b) => otherLabel(b[other]) },
    { key: 'app', label: 'แอป', render: (b) => m.appName(b.app_id) },
    { key: 'topup', label: 'ยอดโอน', num: true, render: (b) => fmtMoney(b.total_topup) },
    { key: 'spent', label: 'ใช้ไป', num: true, render: (b) => fmtMoney(b.total_spent) },
    { key: 'bal', label: 'คงเหลือ', num: true, render: (b) => <span className={Number(b.balance) < 0 ? 'font-semibold text-red-600' : 'font-medium'}>{fmtMoney(b.balance)}</span> },
  ]

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="ยอดโอนสะสม" value={`฿${fmtMoney(v?.topupSum)}`} />
        <Stat label="ค่าชาร์จสะสม" value={`฿${fmtMoney(v?.t.baht)}`} sub={`${v?.t.count ?? 0} ครั้ง`} />
        <Stat label="คงเหลือในแอป" value={`฿${fmtMoney(v?.balance)}`} tone={(v?.balance ?? 0) < 0 ? 'red' : 'green'} />
        <Stat label="กม./kWh · บาท/กม." value={`${fmtNum(v ? kmPerKwh(v.t) : null, 2)} · ${fmtNum(v ? bahtPerKm(v.t) : null, 2)}`} sub={`${fmtNum(v?.t.km, 0)} กม. / ${fmtNum(v?.t.kwh, 1)} kWh`} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="คงเหลือแยกตามแอป" bodyClass="p-2 md:p-3">
          <DataList rows={data?.balances ?? []} cols={bCols} loading={loading} rowKey={(b) => `${b.vehicle_id}${b.driver_id}${b.app_id}`}
            mobileTitle={(b) => m.appName(b.app_id)} empty={<EmptyState title="ยังไม่มียอดโอน/การชาร์จ" />} />
        </Card>
        <Card title="กม./kWh แต่ละครั้ง">
          {v?.chart.length ? (
            <ResponsiveContainer width="100%" height={220}>
              <LineChart data={v.chart} margin={{ left: -15, right: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="label" fontSize={11} />
                <YAxis fontSize={11} />
                <Tooltip />
                <Line type="monotone" dataKey="kpk" name="กม./kWh" stroke="#059669" strokeWidth={2} />
              </LineChart>
            </ResponsiveContainer>
          ) : <EmptyState title="ยังไม่มีข้อมูล" />}
        </Card>
      </div>

      <Card title="ประวัติการชาร์จ" bodyClass="p-2 md:p-3"
        actions={<ExcelButton onClick={() => exportXlsx(`ประวัติชาร์จ-${name}`, [{ name: 'การชาร์จ', rows: sessionExportRows(data?.sessions ?? [], m) }])} />}>
        <DataList rows={data?.sessions ?? []} cols={sCols} loading={loading} rowKey={(s) => s.id}
          mobileTitle={(s) => fmtDateTime(s.charged_at)} empty={<EmptyState title="ยังไม่มีการชาร์จ" />} />
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="การโอนเงินเข้าแอป" bodyClass="p-2 md:p-3">
          <DataList rows={data?.topups ?? []} loading={loading} rowKey={(t) => t.id}
            cols={[
              { key: 'd', label: 'วันที่', render: (t) => fmtDate(t.transfer_date) },
              { key: 'app', label: 'แอป', render: (t) => m.appName(t.app_id) },
              { key: 'amt', label: 'ยอดเงิน', num: true, render: (t) => fmtMoney(t.amount) },
              { key: 'ref', label: 'เลขอ้างอิง', render: (t) => t.reference_no ?? '-' },
            ]}
            empty={<EmptyState title="ยังไม่มีรายการโอน" />} />
        </Card>
        <Card title="เอกสาร PDF ที่เกี่ยวข้อง">
          {data?.docs.length ? (
            <ul className="divide-y text-sm">
              {data.docs.map((d) => (
                <li key={d.id} className="flex items-center justify-between gap-2 py-2">
                  <Link to={`/documents/${d.id}`} className="flex min-w-0 items-center gap-2 text-emerald-700 hover:underline">
                    <FileText className="h-4 w-4 shrink-0" /><span className="truncate">{d.file_name}</span>
                  </Link>
                  <Button size="sm" variant="ghost" onClick={() => openPdf(d)}>เปิด PDF</Button>
                </li>
              ))}
            </ul>
          ) : <EmptyState title="ไม่มีเอกสาร" />}
        </Card>
      </div>
    </div>
  )
}
