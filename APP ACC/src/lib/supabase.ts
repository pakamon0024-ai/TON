import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_ANON_KEY

export const supabaseConfigured = Boolean(url && key)
export const supabase = createClient(url || 'http://localhost:54321', key || 'missing-key')

/** โยน error ถ้า query ล้มเหลว แล้วคืน data */
export function must<T>(res: { data: T; error: any }): T {
  if (res.error) throw res.error
  return res.data
}

/** ดึงข้อมูลทั้งหมดทีละ 1,000 แถว (Supabase จำกัดต่อครั้ง) */
export async function fetchAll<T = any>(page: (from: number, to: number) => PromiseLike<{ data: any; error: any }>): Promise<T[]> {
  const size = 1000
  const out: T[] = []
  for (let from = 0; ; from += size) {
    const { data, error } = await page(from, from + size - 1)
    if (error) throw error
    out.push(...(data ?? []))
    if (!data || data.length < size) break
  }
  return out
}

export async function signedUrl(bucket: string, path: string, expires = 3600) {
  const { data, error } = await supabase.storage.from(bucket).createSignedUrl(path, expires)
  if (error) throw error
  return data.signedUrl
}
