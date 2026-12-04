// Supabase Edge Function: อ่าน PDF ใบเสร็จการชาร์จด้วย Gemini แล้วตอบเป็น JSON
// ตั้ง secret ก่อน deploy:  supabase secrets set GEMINI_API_KEY=xxxx
// deploy:                   supabase functions deploy gemini-ocr
import { createClient } from 'jsr:@supabase/supabase-js@2'
import { encodeBase64 } from 'jsr:@std/encoding@1/base64'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

const PROMPT = `คุณคือระบบอ่านใบเสร็จ/ประวัติการชาร์จไฟรถ EV จากแอปในประเทศไทย (เช่น EA Anywhere, PTT EV Station PluZ, EleXA, Altervim)
อ่านเอกสารนี้แล้วตอบเป็น JSON เท่านั้น ตามโครงสร้าง:
{
  "raw_text": "ข้อความทั้งหมดที่อ่านได้",
  "app_name": "ชื่อแอปถ้าระบุได้ หรือ null",
  "sessions": [
    {
      "charged_at": "วันเวลาเริ่มชาร์จ รูปแบบ ISO 8601 พร้อม +07:00 (แปลง พ.ศ. เป็น ค.ศ.)",
      "plate": "ทะเบียนรถ หรือ null",
      "driver_name": "ชื่อผู้ใช้/พนักงาน หรือ null",
      "station": "ชื่อสถานี หรือ null",
      "kwh": ตัวเลขหน่วยไฟ หรือ null,
      "price_per_kwh": ตัวเลขราคาต่อหน่วย หรือ null,
      "total": ตัวเลขยอดรวมบาท หรือ null,
      "receipt_no": "เลขที่ใบเสร็จ/รายการ หรือ null",
      "odometer": ตัวเลขเลขไมล์ หรือ null
    }
  ]
}
หนึ่งเอกสารอาจมีหลายรายการชาร์จ ให้ใส่ทุกรายการ ห้ามเดาค่าที่ไม่มีในเอกสาร`

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    const apiKey = Deno.env.get('GEMINI_API_KEY')
    if (!apiKey) return json({ error: 'ยังไม่ได้ตั้งค่า GEMINI_API_KEY ใน Supabase secrets' }, 500)

    const url = Deno.env.get('SUPABASE_URL')!
    const authHeader = req.headers.get('Authorization') ?? ''
    const userClient = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: authHeader } },
    })
    const { data: role } = await userClient.rpc('app_role')
    if (!['admin', 'operator'].includes(role)) return json({ error: 'ไม่มีสิทธิ์ใช้งาน' }, 403)

    const { document_id } = await req.json()
    const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
    const { data: doc, error } = await admin.from('documents').select('file_path').eq('id', document_id).single()
    if (error || !doc) return json({ error: 'ไม่พบเอกสาร' }, 404)
    const { data: file, error: dlErr } = await admin.storage.from('charging-pdfs').download(doc.file_path)
    if (dlErr || !file) return json({ error: 'ดาวน์โหลดไฟล์ไม่สำเร็จ' }, 500)

    const b64 = encodeBase64(new Uint8Array(await file.arrayBuffer()))
    const model = Deno.env.get('GEMINI_MODEL') ?? 'gemini-2.5-flash'
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ inline_data: { mime_type: 'application/pdf', data: b64 } }, { text: PROMPT }] }],
          generationConfig: { response_mime_type: 'application/json', temperature: 0 },
        }),
      },
    )
    if (!res.ok) return json({ error: `Gemini ตอบกลับผิดพลาด (${res.status})` }, 502)
    const out = await res.json()
    const text = out?.candidates?.[0]?.content?.parts?.[0]?.text ?? '{}'
    return json(JSON.parse(text))
  } catch (e) {
    return json({ error: String(e?.message ?? e) }, 500)
  }
})
