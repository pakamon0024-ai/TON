import type { Parser } from './types'
import { genericParse } from './common'

// PTT EV Station PluZ — ปรับ regex ให้ตรงกับใบเสร็จจริงเมื่อได้ตัวอย่าง PDF
const parser: Parser = {
  key: 'ptt',
  label: 'PTT EV Station PluZ',
  detect: /PluZ|PTT\s*EV|EV\s*Station\s*PluZ|ปตท|PTT\s*Oil/i,
  parse: (t) => genericParse(t),
}
export default parser
