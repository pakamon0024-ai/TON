/**
 * รวม parser ของแต่ละแอป — เพิ่มแอปใหม่:
 * 1) สร้างไฟล์ใหม่ในโฟลเดอร์นี้ (คัดลอกจาก ptt.ts) 2) import แล้วใส่ใน PARSERS
 * 3) ตั้งค่า "pdf_parser" ของแอปในหน้า ตั้งค่า ให้ตรงกับ key
 */
import ea from './ea'
import ptt from './ptt'
import elexa from './elexa'
import altervim from './altervim'
import generic from './generic'
import type { Parser } from './types'
import { normalizeThai } from './common'

export type { ParsedSession, ParsedTopup, Parser } from './types'
export { normalizeThai, parseTopupReceipt } from './common'
export const PARSERS: Parser[] = [ea, ptt, elexa, altervim, generic]

export const getParser = (key?: string | null) => PARSERS.find((p) => p.key === key) ?? generic

/** เดาแอปจากเนื้อหา */
export function detectParser(text: string): Parser | null {
  const t = normalizeThai(text)
  return PARSERS.find((p) => p.detect && p.detect.test(t)) ?? null
}
