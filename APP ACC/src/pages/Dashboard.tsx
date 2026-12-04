import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import { AlertTriangle, FileText } from 'lucide-react'
import { useMaster } from '@/lib/master'
import { useAsync } from '@/lib/useAsync'
import { loadPeriod } from '@/lib/period'
import { bkkDate, fmtDate, fmtDateTime, fmtMoney, fmtNum, monthRange } from '@/lib/format'
import { bahtPerKm, bahtPerKwh, buildSummary, groupBy, kmPerKwh, sumTopups, totals } from '@/lib/stats'
import { exportXlsx } from '@/lib/excel'
import { applyFilters, emptyFilters, FilterBar, type Filters } from '@/components/FilterBar'
import { ExcelButton, SummaryTable } from '@/components/Summary'
import { Badge, Card, Col, DataList, EmptyState, PageHeader, Skeleton, Stat } from '@/components/ui'
import type { Balance, Session } from '@/lib/types'

const money = (v: number) => `฿${fmtMoney(v)}`

export default function Dashboard() {
  const m = useMaster()
  const nav = useNavigate()
  const r = monthRange()
  const [f, setF] = useState<Filters>(emptyFilters(r.from, r.to))
  const { data, loading } = useAsync(() => loadPeriod(f.from, f.to), [f.from, f.to])

  const v = useMemo(() => {
    if (!data) return null
    const sessions = applyFilters(data.sessions, f, m.vMap)
    const topups = applyFilters(data.topups, f, m.vMap)
    const balances = applyFilters(data.balances, f, m.vMap)
    const t = totals(sessions)
    const topupSum = sumTopups(topups)
    const balance = balances.reduce((s, b) => s + Number(b.balance), 0)

    // กราฟรายวัน/รายเดือน
    const days = (new Date(f.to).getTime() - new Date(f.from).getTime()) / 86400000
    const keyOf = (iso: string) => (days > 62 ? bkkDate(new Date(iso)).slice(0, 7) : bkkDate(new Date(iso)))
    const daily = new Map<string, { k: string; charge: number; topup: number }>()
    const bump = (k: string, field: 'charge' | 'topup', n: number) => {
      if (!daily.has(k)) daily.set(k, { k, charge: 0, topup: 0 })
      daily.get(k)![field] += n
    }
    sessions.forEach((s) => bump(keyOf(s.charged_at), 'charge', Number(s.total_amount)))
    topups.forEach((t) => bump(days > 62 ? t.transfer_date.slice(0, 7) : t.transfer_date, 'topup', Number(t.amount)))
    const line = [...daily.values()].sort((a, b) => a.k.localeCompare(b.k))
      .map((d) => ({ ...d, label: d.k.length === 7 ? d.k : fmtDate(d.k).slice(0, 5) }))

    const byApp = [...groupBy(sessions, (s) => s.app_id).entries()].map(([id, a]) => ({ name: m.appName(id), baht: Math.round(a.baht) }))
    const byVehicle = [...groupBy(sessions, (s) => s.vehicle_id).entries()]
      .map(([id, a]) => ({ name: m.plate(id), kpk: kmPerKwh(a) }))
      .filter((x) => x.kpk != null).map((x) => ({ ...x, kpk: Math.round(x.kpk! * 100) / 100 }))
      .sort((a, b) => a.kpk - b.kpk)

    return {
      sessions, t, topupSum, balance, line, byApp, byVehicle,
      vehicleRows: buildSummary(sessions, balances, 'vehicle_id', m.plate),
      driverRows: buildSummary(sessions, balances, 'driver_id', m.driverName),
      flagged: sessions.filter((s) => s.is_flagged),
      negative: balances.filter((b) => Number(b.balance) < 0),
      reviewDocs: data.reviewDocs,
    }
  }, [data, f, m])

  const flagCols: Col<Session>[] = [
    { key: 'charged_at', label: 'วันที่', render: (s) => fmtDateTime(s.charged_at) },
    { key: 'vehicle', label: 'ทะเบียน', render: (s) => m.plate(s.vehicle_id) },
    { key: 'driver', label: 'พนักงาน', render: (s) => m.driverName(s.driver_id) },
    { key: 'kwh', label: 'kWh', num: true, render: (s) => fmtNum(s.kwh, 1) },
    { key: 'distance', label: 'กม.', num: true, render: (s) => fmtNum(s.distance_km, 0) },
    { key: 'kpk', label: 'กม./kWh', num: true, render: (s) => fmtNum(s.km_per_kwh, 2) },
    { key: 'reason', label: 'สาเหตุ', render: (s) => <span className="text-amber-700">{s.flag_reason}</span> },
  ]
  const negCols: Col<Balance>[] = [
    { key: 'vehicle', label: 'ทะเบียน', render: (b) => m.plate(b.vehicle_id) },
    { key: 'driver', label: 'พนักงาน', render: (b) => m.driverName(b.driver_id) },
    { key: 'app', label: 'แอป', render: (b) => m.appName(b.app_id) },
    { key: 'topup', label: 'ยอดโอน', num: true, render: (b) => fmtMoney(b.total_topup) },
    { key: 'spent', label: 'ใช้ไป', num: true, render: (b) => fmtMoney(b.total_spent) },
    { key: 'balance', label: 'คงเหลือ', num: true, render: (b) => <span className="font-semibold text-red-600">{fmtMoney(b.balance)}</span> },
  ]

  return (
    <div>
      <PageHeader title="ภาพรวม" desc={`${fmtDate(f.from)} – ${fmtDate(f.to)}`} />
      <FilterBar value={f} onChange={setF} />

      {!v ? (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">{Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-24" />)}</div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="ยอดโอนเข้าแอป (ช่วงนี้)" value={money(v.topupSum)} />
            <Stat label="ค่าชาร์จที่ใช้ (ช่วงนี้)" value={money(v.t.baht)} sub={`${v.t.count} ครั้ง`} />
            <Stat label="คงเหลือในแอป (สะสม)" value={money(v.balance)} tone={v.balance < 0 ? 'red' : 'green'} />
            <Stat label="หน่วยไฟรวม" value={`${fmtNum(v.t.kwh, 1)} kWh`} />
            <Stat label="ระยะทางรวม" value={`${fmtNum(v.t.km, 0)} กม.`} />
            <Stat label="กม./kWh เฉลี่ย" value={fmtNum(kmPerKwh(v.t), 2)} />
            <Stat label="บาท/กม. เฉลี่ย" value={fmtNum(bahtPerKm(v.t), 2)} />
            <Stat label="ราคาเฉลี่ย (บาท/kWh)" value={fmtNum(bahtPerKwh(v.t), 2)} />
          </div>

          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <Card title="ค่าชาร์จเทียบยอดโอน">
              {v.line.length ? (
                <ResponsiveContainer width="100%" height={260}>
                  <LineChart data={v.line} margin={{ left: -10, right: 8 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="label" fontSize={11} />
                    <YAxis fontSize={11} />
                    <Tooltip formatter={(x: number) => money(x)} />
                    <Legend />
                    <Line type="monotone" dataKey="charge" name="ค่าชาร์จ" stroke="#059669" strokeWidth={2} dot={false} />
                    <Line type="monotone" dataKey="topup" name="ยอดโอน" stroke="#0ea5e9" strokeWidth={2} dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              ) : <EmptyState title="ไม่มีข้อมูลในช่วงนี้" />}
            </Card>
            <Card title="ค่าชาร์จแยกตามแอป">
              {v.byApp.length ? (
                <ResponsiveContainer width="100%" height={260}>
                  <BarChart data={v.byApp} margin={{ left: -10, right: 8 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="name" fontSize={11} />
                    <YAxis fontSize={11} />
                    <Tooltip formatter={(x: number) => money(x)} />
                    <Bar dataKey="baht" name="ค่าชาร์จ" fill="#10b981" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              ) : <EmptyState title="ไม่มีข้อมูลในช่วงนี้" />}
            </Card>
            <Card title="กม./kWh รายคัน (แย่สุดอยู่บน)" className="lg:col-span-2">
              {v.byVehicle.length ? (
                <ResponsiveContainer width="100%" height={Math.max(160, v.byVehicle.length * 30 + 40)}>
                  <BarChart data={v.byVehicle} layout="vertical" margin={{ left: 10, right: 24 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis type="number" fontSize={11} />
                    <YAxis type="category" dataKey="name" fontSize={11} width={80} />
                    <Tooltip />
                    <Bar dataKey="kpk" name="กม./kWh" fill="#059669" radius={[0, 4, 4, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              ) : <EmptyState title="ยังไม่มีข้อมูลระยะทาง" />}
            </Card>
          </div>

          <div className="mt-4 space-y-4">
            <Card title={<span className="flex items-center gap-2"><AlertTriangle className="h-4 w-4 text-amber-500" />รายการผิดปกติ</span>} bodyClass="p-2 md:p-3"
              actions={<ExcelButton onClick={() => exportXlsx('รายการผิดปกติ', [{
                name: 'ผิดปกติ', rows: v.flagged.map((s) => ({
                  'วันที่': fmtDateTime(s.charged_at), 'ทะเบียน': m.plate(s.vehicle_id), 'พนักงาน': m.driverName(s.driver_id),
                  'แอป': m.appName(s.app_id), 'kWh': s.kwh, 'กม.': s.distance_km, 'กม./kWh': s.km_per_kwh, 'สาเหตุ': s.flag_reason,
                })),
              }])} />}>
              {v.reviewDocs.length > 0 && (
                <div className="mb-3 rounded-lg bg-amber-50 p-3 text-sm">
                  <p className="mb-1 font-medium text-amber-800">เอกสาร OCR รอตรวจ {v.reviewDocs.length} ไฟล์</p>
                  <div className="flex flex-wrap gap-2">
                    {v.reviewDocs.slice(0, 10).map((d) => (
                      <Link key={d.id} to={`/documents/${d.id}`} className="inline-flex items-center gap-1 rounded bg-white px-2 py-1 text-xs text-amber-800 ring-1 ring-amber-200 hover:bg-amber-100">
                        <FileText className="h-3 w-3" />{d.file_name}
                      </Link>
                    ))}
                  </div>
                </div>
              )}
              <DataList rows={v.flagged} cols={flagCols} rowKey={(s) => s.id} loading={loading}
                mobileTitle={(s) => <span className="flex justify-between">{m.plate(s.vehicle_id)} <Badge tone="amber">ผิดปกติ</Badge></span>}
                empty={<EmptyState title="ไม่มีรายการผิดปกติ" />} />
            </Card>

            <Card title="คงเหลือติดลบ" bodyClass="p-2 md:p-3"
              actions={<ExcelButton onClick={() => exportXlsx('คงเหลือติดลบ', [{
                name: 'ติดลบ', rows: v.negative.map((b) => ({
                  'ทะเบียน': m.plate(b.vehicle_id), 'พนักงาน': m.driverName(b.driver_id), 'แอป': m.appName(b.app_id),
                  'ยอดโอน': b.total_topup, 'ใช้ไป': b.total_spent, 'คงเหลือ': b.balance,
                })),
              }])} />}>
              <DataList rows={v.negative} cols={negCols} rowKey={(b) => `${b.vehicle_id}-${b.driver_id}-${b.app_id}`}
                mobileTitle={(b) => m.plate(b.vehicle_id)} empty={<EmptyState title="ไม่มียอดติดลบ" />} />
            </Card>

            <div className="grid gap-4 xl:grid-cols-2">
              <SummaryTable title="สรุปรายรถ" labelHead="ทะเบียน" rows={v.vehicleRows} fileName="สรุปรายรถ" onRowClick={(r) => nav(`/vehicles/${r.id}`)} />
              <SummaryTable title="สรุปรายพนักงาน" labelHead="พนักงาน" rows={v.driverRows} fileName="สรุปรายพนักงาน" onRowClick={(r) => nav(`/drivers/${r.id}`)} />
            </div>
          </div>
        </>
      )}
    </div>
  )
}
