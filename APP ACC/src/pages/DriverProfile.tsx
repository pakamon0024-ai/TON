import { useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { useMaster } from '@/lib/master'
import ProfileActivity from '@/components/ProfileActivity'
import { Badge, Button, EmptyState, PageHeader } from '@/components/ui'

export default function DriverProfile() {
  const { id } = useParams()
  const m = useMaster()
  const nav = useNavigate()
  const d = m.dMap[id!]
  if (!d) return m.loading ? null : <EmptyState title="ไม่พบข้อมูลพนักงาน" />
  return (
    <div>
      <PageHeader title={`${d.full_name}${d.nickname ? ` (${d.nickname})` : ''}`}
        desc={<span className="flex flex-wrap items-center gap-2">
          <Badge tone={d.status === 'active' ? 'green' : 'gray'}>{d.status === 'active' ? 'ทำงาน' : 'พ้นสภาพ'}</Badge>
          <span>รหัส {d.employee_code}</span>
          {d.phone && <a className="text-emerald-700" href={`tel:${d.phone}`}>{d.phone}</a>}
          {d.default_vehicle_id && <span>รถประจำ: {m.plate(d.default_vehicle_id)}</span>}
        </span>}
        actions={<Button variant="outline" onClick={() => nav(-1)}><ArrowLeft className="h-4 w-4" />กลับ</Button>} />
      <ProfileActivity by="driver_id" id={d.id} name={d.full_name} />
    </div>
  )
}
