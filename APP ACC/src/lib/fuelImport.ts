import { parseDateCell, toNumber } from './excel'

/**
 * อ่านไฟล์ "Report Fuel + Daily" จาก TMS
 * 1 แถว = 1 เที่ยวงาน; แถวที่มี "จำนวนลิตร" (= kWh สำหรับรถ EV) และ "ผลรวมของจำนวนเงิน" คือการชาร์จ
 */
export interface FuelRow {
  line: number          // เลขแถวใน Excel
  plate: string
  date: string          // YYYY-MM-DD
  driver: string
  job: string
  bill: string
  prev: number | null   // เลขไมล์เติมครั้งก่อน
  cur: number           // เลขไมล์เติมครั้งล่าสุด
  kwh: number
  amount: number
}
export interface FuelParse {
  headerFound: boolean
  rows: FuelRow[]
  skipped: { line: number; reason: string }[]
  totalLines: number
}

const COLS = {
  plate: /ทะเบียน/,
  date: /^วันที่/,
  driver: /ชื่อพนักงาน|พนักงานขับ/,
  job: /Job\s*Order\s*No/i,
  prev: /ไมล์.*ก่อน/,
  cur: /ไมล์.*(ล่าสุด|ปัจจุบัน)/,
  kwh: /จำนวนลิตร|kWh|หน่วยไฟ/i,
  amount: /ผลรวม.*เงิน|จำนวนเงิน|ยอดเงิน/,
  bill: /Doc\s*Bill|เลขที่บิล|เลขที่ใบเสร็จ/i,
}
type ColKey = keyof typeof COLS

const norm = (s: any) => String(s ?? '').replace(/\s+/g, ' ').trim()

export function parseFuelSheet(aoa: any[][]): FuelParse {
  // หาแถวหัวตาราง (ไฟล์จาก TMS มีชื่อรายงานอยู่แถวแรก)
  const hi = aoa.findIndex((r) => r.some((c) => COLS.plate.test(norm(c))) && r.some((c) => COLS.date.test(norm(c))))
  if (hi < 0) return { headerFound: false, rows: [], skipped: [], totalLines: aoa.length }
  const header = aoa[hi].map(norm)
  const idx = {} as Record<ColKey, number>
  for (const k of Object.keys(COLS) as ColKey[]) {
    // เลขไมล์: เลือกคอลัมน์ที่มีคำว่า "เติม" ก่อน (ไม่ใช่ เลขไมล์เริ่มต้น/สิ้นสุด ของเที่ยวงาน)
    const cands = header.map((h, i) => (COLS[k].test(h) ? i : -1)).filter((i) => i >= 0)
    idx[k] = (k === 'prev' || k === 'cur') ? cands.find((i) => /เติม/.test(header[i])) ?? cands[0] ?? -1 : cands[0] ?? -1
  }
  const get = (r: any[], k: ColKey) => (idx[k] >= 0 ? r[idx[k]] : '')

  const rows: FuelRow[] = []
  const skipped: FuelParse['skipped'] = []
  const seen = new Map<string, number>()
  for (let i = hi + 1; i < aoa.length; i++) {
    const r = aoa[i]
    const line = i + 1
    const kwh = toNumber(get(r, 'kwh'))
    const amount = toNumber(get(r, 'amount'))
    if (!kwh || kwh <= 0) continue                     // เที่ยวงานที่ไม่ได้ชาร์จ
    const plate = norm(get(r, 'plate'))
    if (/รวม|Total/i.test(plate)) continue              // แถวผลรวมท้ายกลุ่ม
    const date = parseDateCell(get(r, 'date'))
    const cur = toNumber(get(r, 'cur'))
    if (!plate) { skipped.push({ line, reason: 'ไม่มีทะเบียน' }); continue }
    if (!date) { skipped.push({ line, reason: 'อ่านวันที่ไม่ได้' }); continue }
    if (!cur) { skipped.push({ line, reason: 'ไม่มีเลขไมล์ครั้งล่าสุด' }); continue }
    if (!amount || amount <= 0) { skipped.push({ line, reason: 'ไม่มียอดเงิน' }); continue }
    // รายงานบางครั้งแสดงการเติมครั้งเดียวกันซ้ำในหลายเที่ยวงาน
    const key = `${plate.replace(/[\s-]/g, '')}|${cur}`
    if (seen.has(key)) { skipped.push({ line, reason: `ซ้ำกับแถว ${seen.get(key)} (ไมล์ ${cur.toLocaleString()})` }); continue }
    seen.set(key, line)
    rows.push({
      line, plate, date, cur, kwh, amount,
      driver: norm(get(r, 'driver')), job: norm(get(r, 'job')), bill: norm(get(r, 'bill')),
      prev: toNumber(get(r, 'prev')) || null,
    })
  }
  rows.sort((a, b) => a.plate.localeCompare(b.plate) || a.date.localeCompare(b.date) || a.cur - b.cur)
  return { headerFound: true, rows, skipped, totalLines: aoa.length - hi - 1 }
}
