export const TZ = 'Asia/Bangkok'
const pad = (n: number) => String(n).padStart(2, '0')

const dFmt = new Intl.DateTimeFormat('th-TH', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric' })
const dtFmt = new Intl.DateTimeFormat('th-TH', {
  timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
})
const isoDay = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' })

function toDate(v: string | Date) {
  if (v instanceof Date) return v
  return /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(v + 'T00:00:00+07:00') : new Date(v)
}
/** วว/ดด/ปปปป (พ.ศ.) */
export function fmtDate(v?: string | Date | null) {
  if (!v) return '-'
  const d = toDate(v)
  return isNaN(+d) ? '-' : dFmt.format(d)
}
export function fmtDateTime(v?: string | Date | null) {
  if (!v) return '-'
  const d = toDate(v)
  return isNaN(+d) ? '-' : dtFmt.format(d).replace(',', '')
}
export function fmtNum(v: any, digits = 2) {
  if (v === null || v === undefined || v === '' || isNaN(Number(v))) return '-'
  return Number(v).toLocaleString('th-TH', { minimumFractionDigits: digits, maximumFractionDigits: digits })
}
export const fmtMoney = (v: any) => fmtNum(v, 2)
export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

/** วันที่ (YYYY-MM-DD) ตามเวลาไทย */
export const bkkDate = (d: Date = new Date()) => isoDay.format(d)
export const todayISO = () => bkkDate()
export function monthRange(ym?: string) {
  const [y, m] = (ym ?? todayISO().slice(0, 7)).split('-').map(Number)
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return { from: `${y}-${pad(m)}-01`, to: `${y}-${pad(m)}-${pad(last)}` }
}
export const dayStart = (d: string) => `${d}T00:00:00+07:00`
export const dayEnd = (d: string) => `${d}T23:59:59.999+07:00`

/** แปลงเวลา ISO -> ค่า input datetime-local (เวลาไทย) */
export function toLocalInput(iso?: string | null) {
  if (!iso) return ''
  const d = new Date(iso)
  if (isNaN(+d)) return ''
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(d)
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? '00'
  const h = g('hour') === '24' ? '00' : g('hour')
  return `${g('year')}-${g('month')}-${g('day')}T${h}:${g('minute')}`
}
export const fromLocalInput = (v: string) => (v ? new Date(`${v}:00+07:00`).toISOString() : null)
export const nowLocalInput = () => toLocalInput(new Date().toISOString())

const THAI_MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม']
export const monthLabel = (ym: string) => {
  const [y, m] = ym.split('-').map(Number)
  return `${THAI_MONTHS[m - 1]} ${y + 543}`
}

/** แปลง error เป็นข้อความภาษาไทยที่เข้าใจง่าย */
export function thaiError(e: any): string {
  const m: string = e?.message ?? e?.error_description ?? String(e ?? '')
  const all = `${m} ${e?.details ?? ''}`
  if (/receipt/i.test(all) && /duplicate key/i.test(all)) return 'เลขที่ใบเสร็จนี้ถูกบันทึกแล้ว (อาจเป็นรายการซ้ำ)'
  if (/file_hash/i.test(all) && /duplicate key/i.test(all)) return 'ไฟล์นี้เคยอัปโหลดแล้ว'
  if (/plate_no/i.test(all) && /duplicate key/i.test(all)) return 'ทะเบียนรถนี้มีอยู่ในระบบแล้ว'
  if (/employee_code/i.test(all) && /duplicate key/i.test(all)) return 'รหัสพนักงานนี้มีอยู่ในระบบแล้ว'
  if (/charging_apps_name/i.test(all) && /duplicate key/i.test(all)) return 'ชื่อแอปนี้มีอยู่แล้ว'
  if (/duplicate key/i.test(all)) return 'ข้อมูลซ้ำกับที่มีอยู่แล้ว'
  if (/row-level security|permission denied|42501/i.test(all)) return 'คุณไม่มีสิทธิ์ทำรายการนี้'
  if (/foreign key/i.test(all)) return 'ข้อมูลนี้ถูกใช้งานอยู่ในรายการอื่น จึงลบไม่ได้'
  if (/check constraint/i.test(all)) return 'ข้อมูลไม่ถูกต้องตามเงื่อนไข (เช่น จำนวนเงิน/หน่วยไฟต้องมากกว่า 0)'
  if (/Invalid login credentials/i.test(all)) return 'อีเมลหรือรหัสผ่านไม่ถูกต้อง'
  if (/Email not confirmed/i.test(all)) return 'อีเมลยังไม่ได้ยืนยัน กรุณาตรวจสอบกล่องจดหมาย'
  if (/Failed to fetch|NetworkError|fetch failed/i.test(all)) return 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาตรวจสอบอินเทอร์เน็ต'
  if (/JWT|session.*expired/i.test(all)) return 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่'
  return m || 'เกิดข้อผิดพลาดที่ไม่ทราบสาเหตุ'
}
