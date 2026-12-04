import type { Parser } from './types'
import { genericParse } from './common'

// EA Anywhere — ปรับ regex ให้ตรงกับใบเสร็จจริงเมื่อได้ตัวอย่าง PDF
const parser: Parser = {
  key: 'ea',
  label: 'EA Anywhere',
  detect: /EA\s*Anywhere|Energy\s*Absolute|Energy\s*Mahanakhon|พลังงานมหานคร|อีเอ\s*เอนี่แวร์/i,
  parse: (t) => genericParse(t, {
    receipt: [/(?:Charging\s*ID|Session\s*ID)\s*[:：#]?\s*([A-Z0-9\-]{5,})/i],
  }),
}
export default parser
