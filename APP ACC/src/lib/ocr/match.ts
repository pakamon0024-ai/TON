import type { Driver, Vehicle } from '../types'

export type Conf = 'high' | 'medium' | 'low'

export const normalizePlate = (s: string) => s.replace(/[\s\-–.·_/]/g, '').toUpperCase()
const normalizeName = (s: string) =>
  s.replace(/^(นาย|นางสาว|น\.ส\.|นาง|Mr\.?|Mrs\.?|Ms\.?|Miss)\s*/i, '').replace(/\s+/g, ' ').trim().toLowerCase()

/** ความเหมือนของข้อความ 0–1 (Levenshtein) */
export function similarity(a: string, b: string) {
  if (!a || !b) return 0
  if (a === b) return 1
  const m = a.length, n = b.length
  const dp = Array.from({ length: n + 1 }, (_, j) => j)
  for (let i = 1; i <= m; i++) {
    let prev = dp[0]
    dp[0] = i
    for (let j = 1; j <= n; j++) {
      const tmp = dp[j]
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1))
      prev = tmp
    }
  }
  return 1 - dp[n] / Math.max(m, n)
}

/** จับคู่ทะเบียน: ตัดช่องว่าง/ขีดแล้วเทียบ */
export function matchVehicle(plate: string | null | undefined, vehicles: Vehicle[]): { id: string; conf: Conf } {
  if (!plate) return { id: '', conf: 'low' }
  const p = normalizePlate(plate)
  const exact = vehicles.find((v) => normalizePlate(v.plate_no) === p)
  if (exact) return { id: exact.id, conf: 'high' }
  const partial = vehicles.find((v) => { const q = normalizePlate(v.plate_no); return q.length >= 4 && (p.includes(q) || q.includes(p)) })
  if (partial) return { id: partial.id, conf: 'medium' }
  return { id: '', conf: 'low' }
}

/** จับคู่พนักงาน: ชื่อ-นามสกุล หรือชื่อเล่น แบบ fuzzy ≥ 80% ถ้าไม่เจอใช้พนักงานประจำรถ */
export function matchDriver(name: string | null | undefined, drivers: Driver[], vehicleId?: string): { id: string; conf: Conf } {
  if (name) {
    const n = normalizeName(name)
    let best: { d: Driver; s: number } | null = null
    for (const d of drivers) {
      const s = Math.max(
        similarity(n, normalizeName(d.full_name)),
        d.nickname ? similarity(n, d.nickname.toLowerCase()) : 0,
        d.nickname && n.split(' ').includes(d.nickname.toLowerCase()) ? 0.85 : 0,
      )
      if (!best || s > best.s) best = { d, s }
    }
    if (best && best.s >= 0.95) return { id: best.d.id, conf: 'high' }
    if (best && best.s >= 0.8) return { id: best.d.id, conf: 'medium' }
  }
  const def = vehicleId && drivers.find((d) => d.default_vehicle_id === vehicleId && d.status === 'active')
  if (def) return { id: def.id, conf: 'medium' }
  return { id: '', conf: 'low' }
}
