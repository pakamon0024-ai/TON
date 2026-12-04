# EV Charge Log — บันทึกการชาร์จไฟรถ 6 ล้อ EV

ระบบคุมค่าไฟชาร์จรถบรรทุก EV ตั้งแต่เงินที่บัญชีโอนเข้าแอป → ใบเสร็จ PDF → หน่วยไฟและระยะทางของรถแต่ละคัน

**Tech:** React + Vite + TypeScript + Tailwind CSS · Supabase (Auth, Postgres, Storage, RLS) · pdfjs-dist + tesseract.js · Recharts · SheetJS · Vercel

---

## 1. ตั้งค่า Supabase (ทำครั้งเดียว)

1. สมัคร/เข้า https://supabase.com → **New project** (Region: Singapore)
2. เมนู **SQL Editor** → New query → วางเนื้อหาไฟล์ `supabase/migrations/001_init.sql` ทั้งไฟล์ → **Run**
   - สร้างตาราง, trigger เลขไมล์, view ยอดคงเหลือ, RLS, bucket `charging-pdfs` และ `slips`
   - แล้วรันไฟล์อื่นในโฟลเดอร์ `supabase/migrations/` ต่อตามลำดับเลข (`002_...`, `003_...`)
3. (เฉพาะโปรเจกต์ทดสอบ) รัน `supabase/seed.sql` เพื่อใส่ข้อมูลตัวอย่าง — **ห้ามรันในฐานข้อมูลจริง**
4. เมนู **Authentication → Users → Add user** สร้างบัญชีแรก (ติ๊ก Auto Confirm)
5. ตั้งบัญชีแรกเป็น admin: SQL Editor รัน
   ```sql
   update profiles set role = 'admin', full_name = 'ชื่อของคุณ' where email = 'อีเมลของคุณ';
   ```
6. เมนู **Project Settings → API** คัดลอก `Project URL` และ `anon public key`

> ผู้ใช้คนต่อไป: เพิ่มใน Authentication → Users แล้วเข้าแอปหน้า **ตั้งค่า → ผู้ใช้** เพื่อกำหนดสิทธิ์
> (admin / บัญชี / ธุรการ-หัวหน้างาน / ผู้บริหาร)

## 2. รันบนเครื่อง

```bash
npm install
cp .env.example .env      # แล้วใส่ค่า VITE_SUPABASE_URL และ VITE_SUPABASE_ANON_KEY
npm run dev               # เปิด http://localhost:5173
```

## 3. Deploy ขึ้น Vercel

1. push โปรเจกต์ขึ้น GitHub
2. https://vercel.com → **Add New → Project** → เลือก repo (Framework: Vite จะถูกตรวจให้อัตโนมัติ)
3. **Environment Variables** ใส่ `VITE_SUPABASE_URL` และ `VITE_SUPABASE_ANON_KEY` → **Deploy**
4. ทุกครั้งที่ push จะ deploy ใหม่อัตโนมัติ (`vercel.json` ตั้ง SPA rewrite ให้แล้ว)
5. ใน Supabase → Authentication → URL Configuration ใส่โดเมน Vercel ที่ Site URL

## 4. (ทางเลือก) อ่าน PDF ด้วย Gemini

```bash
npm i -g supabase
supabase login
supabase link --project-ref <project-ref>
supabase secrets set GEMINI_API_KEY=<คีย์จาก Google AI Studio>
supabase functions deploy gemini-ocr
```
แล้วเปิดที่หน้า **ตั้งค่า → Gemini** (API key อยู่ใน Supabase secrets เท่านั้น ไม่อยู่ในหน้าเว็บ)

---

## โครงสร้างโปรเจกต์

```
supabase/migrations/001_init.sql   ตาราง, trigger, view, RLS, storage
supabase/seed.sql                  ข้อมูลทดสอบ (ห้ามรันในระบบจริง)
supabase/functions/gemini-ocr/     Edge Function อ่าน PDF ด้วย Gemini
src/lib/ocr/extract.ts             ดึงข้อความ PDF (pdfjs) → ถ้าเป็นภาพสแกนใช้ tesseract (tha+eng)
src/lib/ocr/parsers/               parser แยกไฟล์ต่อแอป (ea, ptt, elexa, altervim, generic)
src/lib/ocr/match.ts               จับคู่ทะเบียน/พนักงานแบบ fuzzy (≥ 80%)
src/lib/sessions.ts                กฎตรวจสอบการชาร์จ, ดึงเลขไมล์ก่อนหน้า, ตรวจรายการซ้ำ
src/pages/                         หน้าจอทั้งหมด
```

## กฎสำคัญที่อยู่ในฐานข้อมูล (ใช้ได้แม้แก้ข้อมูลตรงใน Supabase)

- `odometer_prev` เติมอัตโนมัติจากการชาร์จครั้งก่อนของรถคันเดียวกัน (ไม่มี → `initial_odometer`)
- เลขไมล์ล่าสุดต้องมากกว่าเลขไมล์ก่อนหน้า ไม่งั้นบันทึกไม่ได้
- บันทึกย้อนหลัง/แก้ไข/ยกเลิก → คำนวณ `odometer_prev` ของรายการถัดไปใหม่
- ติดธง "ผิดปกติ" เมื่อระยะทาง > 600 กม., กม./kWh นอก 0.5–3.0, หรือ kWh > ความจุแบต (ปรับเกณฑ์ได้ในหน้าตั้งค่า)
- `receipt_no` ซ้ำในแอปเดียวกันบันทึกไม่ได้ · ยกเลิกรายการใช้สถานะ `void` ไม่ลบจริง
- ทุกการเพิ่ม/แก้/ลบ ถูกเก็บใน `audit_logs` (ค่าเดิม → ค่าใหม่)

## ปรับ parser ให้ตรงกับ PDF จริง

parser ตอนนี้อ่านด้วยคำสำคัญทั่วไป (kWh, ราคาต่อหน่วย, ยอดรวม, เลขที่ใบเสร็จ, วันที่ พ.ศ./ค.ศ.)
เมื่อได้ PDF จริงจากแต่ละแอป 2–3 ไฟล์:
1. อัปโหลดเข้าระบบ แล้วกด “แสดงข้อความดิบที่อ่านได้” ในหน้าตรวจ
2. ปรับ regex ในไฟล์ของแอปนั้นใน `src/lib/ocr/parsers/` (เช่น `ea.ts`)
3. เพิ่มแอปใหม่: คัดลอก `ptt.ts` → แก้ `key/label/detect` → เพิ่มใน `parsers/index.ts` → ตั้ง Template ในหน้าตั้งค่า
