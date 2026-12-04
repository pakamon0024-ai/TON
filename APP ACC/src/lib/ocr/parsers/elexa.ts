import type { Parser } from './types'
import { genericParse } from './common'

// EleXA (กฟผ.) — ปรับ regex ให้ตรงกับใบเสร็จจริงเมื่อได้ตัวอย่าง PDF
const parser: Parser = {
  key: 'elexa',
  label: 'EleXA',
  detect: /EleXA|EGAT|การไฟฟ้าฝ่ายผลิต|กฟผ/i,
  parse: (t) => genericParse(t),
}
export default parser
