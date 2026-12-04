import { fetchAll, supabase } from './supabase'
import { dayEnd, dayStart } from './format'
import type { Balance, Doc, Session, Topup } from './types'

/** โหลดข้อมูลของช่วงวันที่ สำหรับ Dashboard / รายงาน */
export async function loadPeriod(from: string, to: string) {
  const [topups, sessions, balances, reviewDocs] = await Promise.all([
    fetchAll<Topup>((a, b) => supabase.from('topups').select('*').gte('transfer_date', from).lte('transfer_date', to).order('transfer_date').range(a, b)),
    fetchAll<Session>((a, b) => supabase.from('charging_sessions').select('*').eq('status', 'confirmed')
      .gte('charged_at', dayStart(from)).lte('charged_at', dayEnd(to)).order('charged_at').range(a, b)),
    fetchAll<Balance>((a, b) => supabase.from('v_wallet_balance').select('*').range(a, b)),
    fetchAll<Doc>((a, b) => supabase.from('documents').select('id, file_name, created_at, status').eq('status', 'review').order('created_at').range(a, b)),
  ])
  return { topups, sessions, balances, reviewDocs }
}
