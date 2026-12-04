import { useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft } from 'lucide-react'
import { useMaster } from '@/lib/master'
import { fmtNum } from '@/lib/format'
import { VEHICLE_STATUS } from '@/lib/types'
import ProfileActivity from '@/components/ProfileActivity'
import { Badge, Button, EmptyState, PageHeader } from '@/components/ui'

export default function VehicleProfile() {
  const { id } = useParams()
  const m = useMaster()
  const nav = useNavigate()
  const v = m.vMap[id!]
  if (!v) return m.loading ? null : <EmptyState title="ไม่พบข้อมูลรถ" />
  const d = m.defaultDriverFor(v.id)
  return (
    <div>
      <PageHeader title={`${v.plate_no} ${v.plate_province}`}
        desc={<span className="flex flex-wrap items-center gap-2">
          <Badge tone={v.status === 'active' ? 'green' : 'amber'}>{VEHICLE_STATUS[v.status]}</Badge>
          {v.brand_model && <span>{v.brand_model}</span>}
          {v.battery_kwh && <span>แบต {fmtNum(v.battery_kwh, 0)} kWh</span>}
          {v.yard && <span>ลาน {v.yard}</span>}
          <span>ไมล์ตั้งต้น {fmtNum(v.initial_odometer, 0)}</span>
          {d && <span>พนักงานประจำ: {d.full_name}</span>}
        </span>}
        actions={<Button variant="outline" onClick={() => nav(-1)}><ArrowLeft className="h-4 w-4" />กลับ</Button>} />
      <ProfileActivity by="vehicle_id" id={v.id} name={v.plate_no} />
    </div>
  )
}
