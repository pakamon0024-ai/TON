import { useMemo, useState } from 'react'
import { Printer } from 'lucide-react'
import { useMaster } from '@/lib/master'
import { useAsync } from '@/lib/useAsync'
import { loadPeriod } from '@/lib/period'
import { fmtDateTime, fmtMoney, fmtNum, monthLabel, monthRange, todayISO } from '@/lib/format'
import { bahtPerKm, bahtPerKwh, buildSummary, groupBy, kmPerKwh, summaryExportRows, sumTopups, totals } from '@/lib/stats'
import { exportXlsx } from '@/lib/excel'
import { applyFilters, emptyFilters } from '@/components/FilterBar'
import { ExcelButton, SummaryTable } from '@/components/Summary'
import { Button, Card, Field, Input, PageHeader, Select, Skeleton } from '@/components/ui'
import { sessionExportRows } from './Sessions'

export default function Reports() {
  const m = useMaster()
  const [ym, setYm] = useState(todayISO().slice(0, 7))
  const [yard, setYard] = useState('')
  const r = monthRange(ym)
  const { data, loading } = useAsync(() => loadPeriod(r.from, r.to), [ym])

  const v = useMemo(() => {
    if (!data) return null
    const f = { ...emptyFilters(r.from, r.to), yard }
    const sessions = applyFilters(data.sessions, f, m.vMap)
    const topups = applyFilters(data.topups, f, m.vMap)
    const balances = applyFilters(data.balances, f, m.vMap)
    const byApp = [...groupBy(sessions, (s) => s.app_id).entries()].map(([id, a]) => ({
      app: m.appName(id), ...a, topup: topups.filter((t) => t.app_id === id).reduce((s, t) => s + Number(t.amount), 0),
    }))
    return {
      sessions, topups, t: totals(sessions), topupSum: sumTopups(topups), balance: balances.reduce((s, b) => s + Number(b.balance), 0), byApp,
      vehicleRows: buildSummary(sessions, balances, 'vehicle_id', m.plate),
      driverRows: buildSummary(sessions, balances, 'driver_id', m.driverName),
      flagged: sessions.filter((s) => s.is_flagged),
    }
  }, [data, yard, m])

  function exportAll() {
    if (!v) return
    exportXlsx(`รายงานค่าชาร์จ-${ym}${yard ? `-${yard}` : ''}`, [
      { name: 'สรุป', rows: [
        { 'รายการ': 'ยอดโอนเข้าแอป (บาท)', 'ค่า': +v.topupSum.toFixed(2) },
        { 'รายการ': 'ค่าชาร์จที่ใช้ (บาท)', 'ค่า': +v.t.baht.toFixed(2) },
        { 'รายการ': 'คงเหลือในแอป สะสม (บาท)', 'ค่า': +v.balance.toFixed(2) },
        { 'รายการ': 'จำนวนครั้ง', 'ค่า': v.t.count },
        { 'รายการ': 'หน่วยไฟรวม (kWh)', 'ค่า': +v.t.kwh.toFixed(3) },
        { 'รายการ': 'ระยะทางรวม (กม.)', 'ค่า': +v.t.km.toFixed(1) },
        { 'รายการ': 'กม./kWh เฉลี่ย', 'ค่า': +(kmPerKwh(v.t) ?? 0).toFixed(3) },
        { 'รายการ': 'บาท/กม. เฉลี่ย', 'ค่า': +(bahtPerKm(v.t) ?? 0).toFixed(3) },
        { 'รายการ': 'ราคาเฉลี่ย (บาท/kWh)', 'ค่า': +(bahtPerKwh(v.t) ?? 0).toFixed(4) },
      ] },
      { name: 'รายรถ', rows: summaryExportRows(v.vehicleRows, 'ทะเบียน') },
      { name: 'รายพนักงาน', rows: summaryExportRows(v.driverRows, 'พนักงาน') },
      { name: 'รายการชาร์จ', rows: sessionExportRows(v.sessions, m) },
      { name: 'การโอนเงิน', rows: v.topups.map((t) => ({ 'วันที่': t.transfer_date, 'ทะเบียน': m.plate(t.vehicle_id), 'พนักงาน': m.driverName(t.driver_id), 'แอป': m.appName(t.app_id), 'ยอดเงิน': Number(t.amount), 'เลขอ้างอิง': t.reference_no ?? '' })) },
    ])
  }

  const Row = ({ l, val }: { l: string; val: string }) => <div className="flex justify-between border-b border-dashed border-slate-200 py-1"><span className="text-slate-600">{l}</span><span className="tnum font-medium">{val}</span></div>

  return (
    <div>
      <PageHeader title="รายงานประจำเดือน" desc={`${monthLabel(ym)}${yard ? ` · ลาน ${yard}` : ''}`} actions={<>
        <ExcelButton onClick={exportAll} />
        <Button variant="outline" onClick={() => window.print()}><Printer className="h-4 w-4" />พิมพ์ (A4)</Button>
      </>} />
      <div className="no-print mb-4 grid max-w-md grid-cols-2 gap-2">
        <Field label="เดือน"><Input type="month" value={ym} onChange={(e) => e.target.value && setYm(e.target.value)} /></Field>
        <Field label="ลานจอด">
          <Select value={yard} onChange={(e) => setYard(e.target.value)}>
            <option value="">ทั้งหมด</option>
            {m.yards.map((y) => <option key={y}>{y}</option>)}
          </Select>
        </Field>
      </div>

      {loading || !v ? <Skeleton className="h-96" /> : (
        <div className="space-y-4">
          <div className="hidden print:block">
            <h1 className="text-lg font-semibold">รายงานค่าไฟชาร์จรถ 6 ล้อ EV — {monthLabel(ym)}{yard ? ` (ลาน ${yard})` : ''}</h1>
            <p className="text-xs text-slate-500">พิมพ์เมื่อ {fmtDateTime(new Date())}</p>
          </div>
          <div className="grid gap-4 md:grid-cols-2 print:grid-cols-2">
            <Card title="สรุปการเงิน">
              <Row l="ยอดโอนเข้าแอป" val={`฿${fmtMoney(v.topupSum)}`} />
              <Row l="ค่าชาร์จที่ใช้" val={`฿${fmtMoney(v.t.baht)}`} />
              <Row l="ส่วนต่างเดือนนี้" val={`฿${fmtMoney(v.topupSum - v.t.baht)}`} />
              <Row l="คงเหลือในแอป (สะสม)" val={`฿${fmtMoney(v.balance)}`} />
            </Card>
            <Card title="สรุปการใช้งาน">
              <Row l="จำนวนครั้งที่ชาร์จ" val={`${v.t.count} ครั้ง`} />
              <Row l="หน่วยไฟรวม" val={`${fmtNum(v.t.kwh, 1)} kWh`} />
              <Row l="ระยะทางรวม" val={`${fmtNum(v.t.km, 0)} กม.`} />
              <Row l="กม./kWh · บาท/กม." val={`${fmtNum(kmPerKwh(v.t), 2)} · ${fmtNum(bahtPerKm(v.t), 2)}`} />
              <Row l="ราคาเฉลี่ย" val={`${fmtNum(bahtPerKwh(v.t), 2)} บาท/kWh`} />
            </Card>
          </div>
          <Card title="แยกตามแอป" bodyClass="overflow-x-auto p-3">
            <table className="w-full text-sm">
              <thead><tr className="border-b text-xs text-slate-500"><th className="py-1 text-left">แอป</th><th className="text-right">ครั้ง</th><th className="text-right">kWh</th><th className="text-right">ค่าชาร์จ</th><th className="text-right">ยอดโอน</th></tr></thead>
              <tbody>{v.byApp.map((a) => (
                <tr key={a.app} className="border-b border-slate-100"><td className="py-1">{a.app}</td><td className="num">{a.count}</td><td className="num">{fmtNum(a.kwh, 1)}</td><td className="num">{fmtMoney(a.baht)}</td><td className="num">{fmtMoney(a.topup)}</td></tr>
              ))}</tbody>
            </table>
          </Card>
          <SummaryTable title="สรุปรายรถ" labelHead="ทะเบียน" rows={v.vehicleRows} fileName={`สรุปรายรถ-${ym}`} />
          <SummaryTable title="สรุปรายพนักงาน" labelHead="พนักงาน" rows={v.driverRows} fileName={`สรุปรายพนักงาน-${ym}`} />
          {v.flagged.length > 0 && (
            <Card title={`รายการผิดปกติ (${v.flagged.length})`} bodyClass="p-3">
              <ul className="space-y-1 text-sm">
                {v.flagged.map((s) => <li key={s.id}>{fmtDateTime(s.charged_at)} · {m.plate(s.vehicle_id)} · {m.driverName(s.driver_id)} — <span className="text-amber-700">{s.flag_reason}</span></li>)}
              </ul>
            </Card>
          )}
          <div className="hidden grid-cols-3 gap-8 pt-12 text-center text-sm print:grid">
            {['ผู้จัดทำ', 'ผู้ตรวจสอบ', 'ผู้อนุมัติ'].map((x) => <div key={x}><div className="border-b border-slate-400 pb-8" /><p className="mt-1">{x}</p></div>)}
          </div>
        </div>
      )}
    </div>
  )
}
