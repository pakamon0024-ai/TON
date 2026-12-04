import { supabase } from './supabase'
import { fmtNum } from './format'
import type { Thresholds, Vehicle } from './types'

/** เลขไมล์ก่อนหน้า = odometer_current ของรายการล่าสุดก่อนเวลานี้ (ไม่มี -> initial_odometer) */
export async function getPrevOdometer(vehicle: Vehicle, chargedAtIso: string, excludeId?: string) {
  let q = supabase.from('charging_sessions').select('odometer_current, charged_at')
    .eq('vehicle_id', vehicle.id).neq('status', 'void').lt('charged_at', chargedAtIso)
    .order('charged_at', { ascending: false }).limit(1)
  if (excludeId) q = q.neq('id', excludeId)
  const { data, error } = await q
  if (error) throw error
  if (data?.[0]) return { value: Number(data[0].odometer_current), at: data[0].charged_at as string }
  return { value: Number(vehicle.initial_odometer), at: null as string | null }
}

/** รายการของรถคันเดียวกันในช่วง ±10 นาที */
export async function findNearDuplicate(vehicleId: string, chargedAtIso: string, excludeId?: string) {
  const t = new Date(chargedAtIso).getTime()
  let q = supabase.from('charging_sessions').select('id, charged_at, kwh, total_amount')
    .eq('vehicle_id', vehicleId).neq('status', 'void')
    .gte('charged_at', new Date(t - 10 * 60000).toISOString())
    .lte('charged_at', new Date(t + 10 * 60000).toISOString())
  if (excludeId) q = q.neq('id', excludeId)
  const { data } = await q
  return data ?? []
}

export async function findReceiptDuplicate(appId: string, receiptNo: string, excludeId?: string) {
  let q = supabase.from('charging_sessions').select('id').eq('app_id', appId).eq('receipt_no', receiptNo).neq('status', 'void')
  if (excludeId) q = q.neq('id', excludeId)
  const { data } = await q
  return (data ?? []).length > 0
}

export interface EvalInput { kwh: number | null; price: number | null; total: number | null; prev: number | null; cur: number | null; battery: number | null }
export interface EvalResult { distance: number | null; kpk: number | null; bpk: number | null; errors: string[]; warnings: string[] }

/** คำนวณระยะทาง/ประสิทธิภาพ และตรวจตามกฎในสเปก */
export function evaluate(i: EvalInput, th: Thresholds): EvalResult {
  const errors: string[] = []
  const warnings: string[] = []
  const distance = i.cur != null && i.prev != null ? i.cur - i.prev : null
  const kpk = distance != null && i.kwh ? distance / i.kwh : null
  const bpk = distance && i.total != null ? i.total / distance : null
  if (i.cur != null && i.prev != null && i.cur <= i.prev) errors.push(`เลขไมล์ล่าสุดต้องมากกว่าเลขไมล์ก่อนหน้า (${fmtNum(i.prev, 1)})`)
  if (distance != null && distance > th.max_km) warnings.push(`ระยะทาง ${fmtNum(distance, 1)} กม. เกิน ${th.max_km} กม.`)
  if (kpk != null && distance > 0 && (kpk < th.min_km_per_kwh || kpk > th.max_km_per_kwh))
    warnings.push(`กม./kWh = ${fmtNum(kpk, 2)} นอกช่วง ${th.min_km_per_kwh}–${th.max_km_per_kwh}`)
  if (i.kwh != null && i.battery && i.kwh > i.battery) warnings.push(`ชาร์จ ${fmtNum(i.kwh, 3)} kWh มากกว่าความจุแบต ${fmtNum(i.battery, 2)} kWh`)
  if (i.kwh != null && i.price != null && i.total != null && Math.abs(i.total - i.kwh * i.price) > 1)
    warnings.push(`ยอดรวมต่างจาก kWh × ราคา (${fmtNum(i.kwh * i.price)}) เกิน 1 บาท`)
  return { distance, kpk, bpk, errors, warnings }
}

export const numOrNull = (v: any) => (v === '' || v === null || v === undefined || isNaN(Number(v)) ? null : Number(v))
