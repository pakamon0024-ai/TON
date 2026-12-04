import { FileSpreadsheet } from 'lucide-react'
import { fmtMoney, fmtNum } from '@/lib/format'
import { exportXlsx } from '@/lib/excel'
import { summaryExportRows, type SummaryRow } from '@/lib/stats'
import { Button, Card, Col, DataList, EmptyState, cn } from './ui'

export function ExcelButton({ onClick }: { onClick: () => void }) {
  return <Button variant="outline" size="sm" onClick={onClick}><FileSpreadsheet className="h-4 w-4 text-emerald-600" />Excel</Button>
}

export function SummaryTable({ title, rows, labelHead, onRowClick, fileName, loading }: {
  title: string; rows: SummaryRow[]; labelHead: string; onRowClick?: (r: SummaryRow) => void; fileName: string; loading?: boolean
}) {
  const cols: Col<SummaryRow>[] = [
    { key: 'label', label: labelHead, hideOnMobile: true, render: (r) => <span className="font-medium">{r.label}</span> },
    { key: 'count', label: 'ครั้ง', num: true },
    { key: 'kwh', label: 'kWh', num: true, render: (r) => fmtNum(r.kwh, 1) },
    { key: 'baht', label: 'บาท', num: true, render: (r) => fmtMoney(r.baht) },
    { key: 'km', label: 'กม.', num: true, render: (r) => fmtNum(r.km, 0) },
    { key: 'kpk', label: 'กม./kWh', num: true, render: (r) => fmtNum(r.kpk, 2) },
    { key: 'bpk', label: 'บาท/กม.', num: true, render: (r) => fmtNum(r.bpk, 2) },
    { key: 'balance', label: 'คงเหลือ', num: true, render: (r) => <span className={cn(r.balance < 0 && 'font-semibold text-red-600')}>{fmtMoney(r.balance)}</span> },
  ]
  return (
    <Card title={title} bodyClass="p-2 md:p-3"
      actions={<span className="no-print"><ExcelButton onClick={() => exportXlsx(fileName, [{ name: title, rows: summaryExportRows(rows, labelHead) }])} /></span>}>
      <DataList rows={rows} cols={cols} rowKey={(r) => r.id} onRowClick={onRowClick} loading={loading}
        mobileTitle={(r) => r.label} empty={<EmptyState title="ไม่มีข้อมูลในช่วงนี้" />} />
    </Card>
  )
}
