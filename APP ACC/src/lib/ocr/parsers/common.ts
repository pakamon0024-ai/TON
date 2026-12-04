import type { ParsedSession, ParsedTopup } from './types'

/**
 * แก้ข้อความไทยจาก PDF: สระอำบางฟอนต์ออกมาเป็น ํ + า (U+0E4D U+0E32) ทำให้ "จำนวน" ค้นไม่เจอ
 * และรวมช่องว่างซ้ำ
 */
export function normalizeThai(t: string) {
  return t.replace(/\u0E4D\s*\u0E32/g, '\u0E33').replace(/[ \t\u00A0]+/g, ' ')
}

const pad = (n: number) => String(n).padStart(2, '0')
export const num = (s?: string | null) => {
  if (!s) return null
  const n = Number(s.replace(/[,\s]/g, ''))
  return isNaN(n) ? null : n
}

/** หาเลขตัวแรกที่ตรงกับ pattern ใดก็ได้ (group 1) */
export function findNum(text: string, patterns: RegExp[]) {
  for (const p of patterns) {
    const m = text.match(p)
    if (m?.[1]) { const n = num(m[1]); if (n != null) return n }
  }
  return null
}
export function findStr(text: string, patterns: RegExp[]) {
  for (const p of patterns) {
    const m = text.match(p)
    if (m?.[1]?.trim()) return m[1].trim()
  }
  return null
}

const TH_MONTHS: Record<string, number> = {
  'ม.ค.': 1, 'ก.พ.': 2, 'มี.ค.': 3, 'เม.ย.': 4, 'พ.ค.': 5, 'มิ.ย.': 6, 'ก.ค.': 7, 'ส.ค.': 8, 'ก.ย.': 9, 'ต.ค.': 10, 'พ.ย.': 11, 'ธ.ค.': 12,
  'มกราคม': 1, 'กุมภาพันธ์': 2, 'มีนาคม': 3, 'เมษายน': 4, 'พฤษภาคม': 5, 'มิถุนายน': 6, 'กรกฎาคม': 7, 'สิงหาคม': 8, 'กันยายน': 9, 'ตุลาคม': 10, 'พฤศจิกายน': 11, 'ธันวาคม': 12,
}
const EN_MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

const fixYear = (y: number) => (y < 100 ? (y > 60 ? y + 2500 : y + 2000) : y) - ((y < 100 ? (y > 60 ? y + 2500 : y + 2000) : y) > 2400 ? 543 : 0)
const iso = (y: number, mo: number, d: number, h = 0, mi = 0, s = 0) =>
  mo >= 1 && mo <= 12 && d >= 1 && d <= 31 ? `${fixYear(y)}-${pad(mo)}-${pad(d)}T${pad(h)}:${pad(mi)}:${pad(s)}+07:00` : null

const TIME = String.raw`(?:[\s,T]+(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?)?`
export const DATE_PATTERNS: { re: RegExp; build: (m: RegExpMatchArray) => string | null }[] = [
  { re: new RegExp(String.raw`(\d{4})-(\d{1,2})-(\d{1,2})` + TIME), build: (m) => iso(+m[1], +m[2], +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0)) },
  { re: new RegExp(String.raw`(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})` + TIME), build: (m) => iso(+m[3], +m[2], +m[1], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0)) },
  {
    re: new RegExp(String.raw`(\d{1,2})\s*(${Object.keys(TH_MONTHS).map((k) => k.replace(/\./g, '\\.')).join('|')})\s*(\d{2,4})` + TIME),
    build: (m) => iso(+m[3], TH_MONTHS[m[2]], +m[1], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0)),
  },
  {
    re: new RegExp(String.raw`(\d{1,2})\s*(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?,?\s*(\d{4})` + TIME, 'i'),
    build: (m) => iso(+m[3], EN_MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1, +m[1], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0)),
  },
]

export function findDate(text: string): string | null {
  // ให้ความสำคัญกับบรรทัดที่มีคำว่าวันที่/เวลาเริ่มก่อน
  const labelled = text.match(/(?:วันที่|เวลาเริ่ม|เริ่มชาร์จ|Start(?:\s*Time)?|Date)[\s\S]{0,40}/i)?.[0]
  for (const src of [labelled, text]) {
    if (!src) continue
    for (const p of DATE_PATTERNS) {
      const m = src.match(p.re)
      if (m) { const r = p.build(m); if (r) return r }
    }
  }
  return null
}

export const KWH = [
  /([\d,]+(?:\.\d+)?)\s*kWh(?!\s*\/)/i,
  /(?:พลังงาน(?:ที่ใช้)?|หน่วยไฟ|จำนวนหน่วย|Energy(?:\s*Delivered)?)\s*[:：]?\s*([\d,]+(?:\.\d+)?)/i,
]
export const PRICE = [
  /([\d.]+)\s*(?:บาท|THB|฿)?\s*\/\s*(?:kWh|หน่วย)/i,
  /(?:ราคาต่อหน่วย|ราคา\/หน่วย|อัตรา(?:ค่าไฟ)?|Unit\s*Price|Rate)\s*[:：]?\s*([\d.]+)/i,
]
export const TOTAL = [
  /(?:ราคารวมสุทธิ|ยอดสุทธิ|ยอดรวมทั้งสิ้น|รวมทั้งสิ้น|ยอดชำระ(?:สุทธิ)?|ยอดรวม|จำนวนเงินรวม|Grand\s*Total|Total\s*Amount|Amount\s*Paid|Total)\s*(?:\(.*?\))?\s*[:：]?\s*(?:฿|THB)?\s*([\d,]+\.\d{2})/i,
  /([\d,]+\.\d{2})\s*(?:บาท|THB)/i,
]
export const RECEIPT = [
  // ใบกำกับภาษีอิเล็กทรอนิกส์: "เลขที่" แล้วตามด้วยรหัสเอกสาร เช่น IW20261125082004 (อาจอยู่คนละบรรทัด)
  /เลขที่\s*[:：]?\s*\n?\s*([A-Z]{1,5}\d{6,}[A-Z0-9\-]*)/,
  /(?:เลขที่ใบเสร็จ(?:รับเงิน)?|เลขที่ใบกำกับ(?:ภาษี)?|เลขที่เอกสาร|เลขที่รายการ|Receipt\s*(?:No\.?|Number|#)|Invoice\s*(?:No\.?|Number)|Transaction\s*(?:ID|No\.?)|Order\s*(?:ID|No\.?))\s*[:：#]?\s*([A-Z0-9][A-Z0-9\-/]{4,})/i,
]
export const STATION = [
  /(?:สถานีชาร์จ|สถานี|ชื่อสถานี|Station(?:\s*Name)?|Location|สถานที่)\s*[:：]?\s*([^\n]{3,80})/i,
]
export const PLATE = [
  /(?:ทะเบียน(?:รถ)?|License\s*Plate|Plate(?:\s*No\.?)?|Vehicle)\s*[:：]?\s*(\d{0,2}[ก-ฮ]{0,3}\s*[-\s]?\s*\d{1,4})/i,
  /\b(\d{2}\s*-\s*\d{4})\b/,
]
export const NAME = [
  /(?:ชื่อผู้ใช้|ชื่อลูกค้า|ชื่อ-นามสกุล|ผู้ใช้งาน|Customer(?:\s*Name)?|User(?:\s*Name)?|Member)\s*[:：]?\s*([^\n\d]{2,50})/i,
]
export const ODO = [/(?:เลขไมล์|ไมล์|Odometer|Mileage)\s*[:：]?\s*([\d,]{3,9})/i]

/** แยกข้อความเป็นหลายบล็อกเมื่อเอกสารมีหลายรายการ (เช่นประวัติการชาร์จ) */
export function splitBlocks(text: string): string[] {
  const kwhCount = (text.match(/kWh(?!\s*\/)/gi) ?? []).length
  if (kwhCount <= 1) return [text]
  // ใช้ตำแหน่งวันที่เป็นจุดเริ่มบล็อก
  const starts: number[] = []
  for (const p of DATE_PATTERNS) {
    const re = new RegExp(p.re.source, p.re.flags.includes('g') ? p.re.flags : p.re.flags + 'g')
    for (const m of text.matchAll(re)) starts.push(m.index!)
    if (starts.length >= kwhCount) break
    starts.length = 0
  }
  if (starts.length < 2) return [text]
  starts.sort((a, b) => a - b)
  const blocks = starts.map((s, i) => text.slice(s, starts[i + 1] ?? text.length)).filter((b) => /kWh/i.test(b))
  return blocks.length ? blocks : [text]
}

export interface GenericOptions { kwh?: RegExp[]; price?: RegExp[]; total?: RegExp[]; receipt?: RegExp[]; station?: RegExp[] }

export function parseBlock(block: string, o: GenericOptions = {}): ParsedSession {
  const kwh = findNum(block, [...(o.kwh ?? []), ...KWH])
  let price = findNum(block, [...(o.price ?? []), ...PRICE])
  const total = findNum(block, [...(o.total ?? []), ...TOTAL])
  if (price == null && kwh && total) price = Math.round((total / kwh) * 10000) / 10000
  return {
    charged_at: findDate(block),
    plate: findStr(block, PLATE),
    driver_name: findStr(block, NAME),
    station: findStr(block, [...(o.station ?? []), ...STATION]),
    kwh, price_per_kwh: price, total,
    receipt_no: findStr(block, [...(o.receipt ?? []), ...RECEIPT]),
    odometer: findNum(block, ODO),
  }
}

/** ถ้าเป็นใบเสร็จเติมเงิน/Prepaid (ไม่มีหน่วย kWh) คืนข้อมูลเติมเงิน ไม่ใช่ใบเสร็จการชาร์จ */
export function parseTopupReceipt(raw: string): ParsedTopup | null {
  const text = normalizeThai(raw)
  const isTopup = /Prepaid|Pre-paid|เติมเงิน|Top\s*-?\s*up|เติม\s*Wallet|Wallet\s*Top/i.test(text)
  const hasKwh = /\d\s*kWh(?!\s*\/)/i.test(text)
  if (!isTopup || hasKwh) return null
  const d = findDate(text)
  return {
    date: d ? d.slice(0, 10) : null,
    amount: findNum(text, TOTAL),
    reference_no: findStr(text, RECEIPT),
    vat: findNum(text, [/VAT\s*(?:7\s*%)?\s*([\d,]+\.\d{2})/i, /ภาษีมูล\S*\s*[:：]?\s*([\d,]+\.\d{2})/]),
  }
}

export function genericParse(raw: string, o: GenericOptions = {}): ParsedSession[] {
  const text = normalizeThai(raw)
  return splitBlocks(text).map((b) => parseBlock(b, o)).filter((s) => s.kwh != null || s.total != null)
}
