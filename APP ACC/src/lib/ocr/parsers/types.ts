/** ผลที่ parser อ่านได้ต่อ 1 รายการชาร์จ (ค่าดิบ ยังไม่จับคู่กับข้อมูลหลัก) */
export interface ParsedSession {
  charged_at: string | null   // ISO 8601
  plate: string | null
  driver_name: string | null
  station: string | null
  kwh: number | null
  price_per_kwh: number | null
  total: number | null
  receipt_no: string | null
  odometer: number | null
}

export interface Parser {
  key: string
  label: string
  /** ใช้เดาว่าเอกสารมาจากแอปนี้หรือไม่ */
  detect: RegExp | null
  parse: (text: string) => ParsedSession[]
}
