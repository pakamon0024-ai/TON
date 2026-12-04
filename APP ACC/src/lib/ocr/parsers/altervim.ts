import type { Parser } from './types'
import { genericParse } from './common'

// Altervim — ปรับ regex ให้ตรงกับใบเสร็จจริงเมื่อได้ตัวอย่าง PDF
const parser: Parser = {
  key: 'altervim',
  label: 'Altervim',
  detect: /Altervim|อัลเทอร์วิม/i,
  parse: (t) => genericParse(t),
}
export default parser
