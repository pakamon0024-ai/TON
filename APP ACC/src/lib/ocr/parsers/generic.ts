import type { Parser } from './types'
import { genericParse } from './common'

const parser: Parser = { key: 'generic', label: 'ทั่วไป (เดาจากคำสำคัญ)', detect: null, parse: (t) => genericParse(t) }
export default parser
