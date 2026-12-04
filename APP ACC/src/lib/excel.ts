import * as XLSX from 'xlsx'

/** ส่งออก Excel หลายชีต */
export function exportXlsx(filename: string, sheets: { name: string; rows: Record<string, any>[] }[]) {
  const wb = XLSX.utils.book_new()
  for (const s of sheets) {
    const ws = XLSX.utils.json_to_sheet(s.rows.length ? s.rows : [{ '': 'ไม่มีข้อมูล' }])
    const keys = Object.keys(s.rows[0] ?? {})
    ws['!cols'] = keys.map((k) => ({ wch: Math.max(10, k.length + 2, ...s.rows.slice(0, 200).map((r) => String(r[k] ?? '').length + 1)) }))
    XLSX.utils.book_append_sheet(wb, ws, s.name.slice(0, 31))
  }
  XLSX.writeFile(wb, filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`)
}

/** อ่านชีตแรกของไฟล์ Excel/CSV เป็น array ของ object (หัวคอลัมน์ = key) */
export async function readSheet(file: File): Promise<Record<string, any>[]> {
  const buf = await file.arrayBuffer()
  const wb = XLSX.read(buf, { type: 'array', cellDates: true, codepage: 65001 })
  const ws = wb.Sheets[wb.SheetNames[0]]
  const rows = XLSX.utils.sheet_to_json<Record<string, any>>(ws, { defval: '', raw: true })
  return rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [String(k).trim(), typeof v === 'string' ? v.trim() : v])))
}

/** อ่านชีตแรกเป็นตารางดิบ (array ของแถว) — ใช้กับไฟล์ที่หัวตารางไม่ได้อยู่แถวแรก */
export async function readSheetRows(file: File): Promise<any[][]> {
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true, codepage: 65001 })
  return XLSX.utils.sheet_to_json<any[]>(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '', raw: true })
}

export function downloadTemplate(filename: string, headers: string[], example?: Record<string, any>) {
  exportXlsx(filename, [{ name: 'แม่แบบ', rows: [example ?? Object.fromEntries(headers.map((h) => [h, '']))] }])
}

const pad = (n: number) => String(n).padStart(2, '0')
/** แปลงค่าวันที่จาก Excel (Date, เลขซีเรียล, วว/ดด/ปปปป พ.ศ./ค.ศ., YYYY-MM-DD) -> YYYY-MM-DD */
export function parseDateCell(v: any): string | null {
  if (v === null || v === undefined || v === '') return null
  if (v instanceof Date && !isNaN(+v)) {
    // SheetJS สร้าง Date ตามเวลาท้องถิ่นของเครื่อง
    let y = v.getFullYear()
    if (y > 2400) y -= 543
    return `${y}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`
  }
  if (typeof v === 'number') {
    const d = XLSX.SSF.parse_date_code(v)
    if (!d) return null
    return `${d.y > 2400 ? d.y - 543 : d.y}-${pad(d.m)}-${pad(d.d)}`
  }
  const s = String(v).trim()
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/)
  if (m) {
    const y = +m[1] > 2400 ? +m[1] - 543 : +m[1]
    return `${y}-${pad(+m[2])}-${pad(+m[3])}`
  }
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/)
  if (m) {
    let y = +m[3]
    if (y < 100) y += y > 60 ? 2500 : 2000
    if (y > 2400) y -= 543
    return `${y}-${pad(+m[2])}-${pad(+m[1])}`
  }
  return null
}

export const toNumber = (v: any): number | null => {
  if (v === null || v === undefined || v === '') return null
  const n = typeof v === 'number' ? v : Number(String(v).replace(/[,\s฿]/g, ''))
  return isNaN(n) ? null : n
}
