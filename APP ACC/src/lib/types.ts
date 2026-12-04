export type Role = 'admin' | 'account' | 'operator' | 'viewer'
export const ROLE_LABEL: Record<Role, string> = {
  admin: 'ผู้ดูแลระบบ',
  account: 'บัญชี',
  operator: 'ธุรการ/หัวหน้างาน',
  viewer: 'ผู้บริหาร (ดูอย่างเดียว)',
}

export interface Profile { id: string; email: string | null; full_name: string; role: Role }

export interface Vehicle {
  id: string; plate_no: string; plate_province: string; brand_model: string | null
  battery_kwh: number | null; yard: string | null; status: 'active' | 'maintenance' | 'inactive'
  initial_odometer: number
}
export interface Driver {
  id: string; employee_code: string; full_name: string; nickname: string | null; phone: string | null
  default_vehicle_id: string | null; status: 'active' | 'inactive'
}
export interface ChargingApp {
  id: string; name: string; default_price_per_kwh: number | null; pdf_parser: string | null; is_active: boolean
}
export interface Topup {
  id: string; transfer_date: string; vehicle_id: string; driver_id: string | null; app_id: string
  amount: number; reference_no: string | null; slip_url: string | null; note: string | null; created_at: string
}
export interface Session {
  id: string; charged_at: string; vehicle_id: string; driver_id: string; app_id: string
  station_name: string | null; kwh: number; price_per_kwh: number; total_amount: number
  odometer_prev: number | null; odometer_current: number; distance_km: number | null
  km_per_kwh: number | null; baht_per_km: number | null; receipt_no: string | null
  source: 'manual' | 'ocr'; document_id: string | null; status: 'draft' | 'confirmed' | 'void'
  is_flagged: boolean; flag_reason: string | null
}
export type DocStatus = 'uploaded' | 'processing' | 'review' | 'confirmed' | 'failed'
export interface Doc {
  id: string; file_path: string; file_name: string; file_hash: string; file_size: number | null
  app_id: string | null; status: DocStatus; used_ocr: boolean | null; raw_text: string | null
  parsed_json: any; error_message: string | null; created_at: string
}
export interface Balance {
  vehicle_id: string; driver_id: string; app_id: string
  total_topup: number; total_spent: number; balance: number
}
export interface Thresholds { max_km: number; min_km_per_kwh: number; max_km_per_kwh: number }

export const VEHICLE_STATUS: Record<string, string> = { active: 'ใช้งาน', maintenance: 'ซ่อมบำรุง', inactive: 'เลิกใช้' }
export const DOC_STATUS: Record<DocStatus, string> = {
  uploaded: 'อัปโหลดแล้ว', processing: 'กำลังอ่าน', review: 'รอตรวจ', confirmed: 'ยืนยันแล้ว', failed: 'ล้มเหลว',
}
export const SESSION_STATUS: Record<string, string> = { draft: 'ร่าง', confirmed: 'ยืนยัน', void: 'ยกเลิก' }
