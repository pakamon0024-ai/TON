import { supabase } from '../supabase'
import { bkkDate } from '../format'
import type { ChargingApp, Doc } from '../types'
import { extractPdfText, sha256, type Progress } from './extract'
import { detectParser, getParser, parseTopupReceipt, type ParsedTopup } from './parsers'

export const MAX_SIZE = 10 * 1024 * 1024

/** อัปโหลดไฟล์เข้า Storage + สร้างแถว documents (ตรวจไฟล์ซ้ำด้วย SHA-256) */
export async function uploadDocument(file: File, appId: string | null): Promise<{ doc: Doc; buffer: ArrayBuffer }> {
  if (file.type && file.type !== 'application/pdf') throw new Error('รองรับเฉพาะไฟล์ PDF')
  if (file.size > MAX_SIZE) throw new Error('ไฟล์ใหญ่เกิน 10 MB')
  const buffer = await file.arrayBuffer()
  const hash = await sha256(buffer)

  const { data: dup } = await supabase.from('documents').select('id, file_name, status').eq('file_hash', hash).maybeSingle()
  if (dup) throw Object.assign(new Error(`ไฟล์ซ้ำ: เคยอัปโหลดแล้วในชื่อ "${dup.file_name}"`), { duplicateId: dup.id })

  const [y, m] = bkkDate().split('-')
  const path = `${y}/${m}/${hash}.pdf`
  const up = await supabase.storage.from('charging-pdfs').upload(path, file, { contentType: 'application/pdf', upsert: true })
  if (up.error) throw up.error

  const { data, error } = await supabase.from('documents')
    .insert({ file_path: path, file_name: file.name, file_hash: hash, file_size: file.size, app_id: appId || null })
    .select().single()
  if (error) throw error
  return { doc: data as Doc, buffer }
}

/** อ่านข้อความ + แยกข้อมูล แล้วเปลี่ยนสถานะเป็น review (หรือ failed) */
export async function processDocument(doc: Doc, buffer: ArrayBuffer | null, apps: ChargingApp[], useGemini: boolean, progress: Progress) {
  await supabase.from('documents').update({ status: 'processing', error_message: null }).eq('id', doc.id)
  try {
    let raw = ''
    let usedOcr = false
    let sessions: any[] = []
    let parserKey = ''
    let appId = doc.app_id
    let topup: ParsedTopup | null = null

    if (useGemini) {
      progress(0.2, 'ส่งให้ Gemini อ่านเอกสาร…')
      const { data, error } = await supabase.functions.invoke('gemini-ocr', { body: { document_id: doc.id } })
      if (error) throw new Error('Gemini: ' + (error.message ?? error))
      if (data?.error) throw new Error('Gemini: ' + data.error)
      raw = data.raw_text ?? ''
      sessions = data.sessions ?? []
      parserKey = 'gemini'
      usedOcr = true
      if (!appId && data.app_name) {
        const hit = apps.find((a) => a.name.toLowerCase().includes(String(data.app_name).toLowerCase()) || String(data.app_name).toLowerCase().includes(a.name.toLowerCase()))
        appId = hit?.id ?? null
      }
    } else {
      if (!buffer) {
        progress(0, 'ดาวน์โหลดไฟล์…')
        const { data, error } = await supabase.storage.from('charging-pdfs').download(doc.file_path)
        if (error) throw error
        buffer = await data.arrayBuffer()
      }
      const r = await extractPdfText(buffer, progress)
      raw = r.text
      usedOcr = r.usedOcr
      // เลือก parser: จากแอปที่ผู้ใช้เลือก > เดาจากเนื้อหา > ทั่วไป
      const chosen = appId ? apps.find((a) => a.id === appId) : null
      const detected = detectParser(raw)
      const parser = chosen?.pdf_parser ? getParser(chosen.pdf_parser) : detected ?? getParser('generic')
      parserKey = parser.key
      if (!appId && detected) appId = apps.find((a) => a.pdf_parser === detected.key)?.id ?? null
      sessions = parser.parse(raw)
    }
    // ใบเสร็จเติมเงิน (Prepaid) ไม่มีรายการชาร์จ -> บันทึกเป็นเงินโอนเข้าแอป
    if (!sessions.length) {
      topup = parseTopupReceipt(raw)
      if (topup && !appId) {
        const det = detectParser(raw)
        appId = det ? apps.find((a) => a.pdf_parser === det.key)?.id ?? null : null
      }
    }

    if (!raw.trim() && !sessions.length && !topup) throw new Error('อ่านข้อความจากไฟล์ไม่ได้')
    const { error } = await supabase.from('documents').update({
      status: 'review', raw_text: raw, used_ocr: usedOcr, app_id: appId,
      parsed_json: { kind: topup ? 'topup' : 'sessions', parser: parserKey, sessions, topup, parsed_at: new Date().toISOString() },
    }).eq('id', doc.id)
    if (error) throw error
    progress(1, topup ? 'ใบเสร็จเติมเงินเข้าแอป รอตรวจ' : sessions.length ? `พบ ${sessions.length} รายการ รอตรวจ` : 'ไม่พบรายการอัตโนมัติ — กรอกเองในหน้าตรวจ')
    return topup ? 1 : sessions.length
  } catch (e: any) {
    await supabase.from('documents').update({ status: 'failed', error_message: e?.message ?? String(e) }).eq('id', doc.id)
    throw e
  }
}
