import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { normalizeThai } from './parsers/common'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

export type Progress = (fraction: number, message: string) => void

/** จัดข้อความจาก text layer เป็นบรรทัดตามตำแหน่งแกน Y */
function itemsToLines(items: any[]): string {
  const rows: { y: number; parts: { x: number; s: string }[] }[] = []
  for (const it of items) {
    if (!('str' in it) || !it.str.trim()) continue
    const x = it.transform[4]
    const y = it.transform[5]
    let row = rows.find((r) => Math.abs(r.y - y) < 3)
    if (!row) { row = { y, parts: [] }; rows.push(row) }
    row.parts.push({ x, s: it.str })
  }
  rows.sort((a, b) => b.y - a.y)
  return rows.map((r) => r.parts.sort((a, b) => a.x - b.x).map((p) => p.s).join(' ').replace(/\s+/g, ' ').trim()).join('\n')
}

let ocrWorker: any = null
async function getOcrWorker(onProgress?: (p: number) => void) {
  if (!ocrWorker) {
    const { createWorker } = await import('tesseract.js')
    ocrWorker = await createWorker('tha+eng', 1, {
      logger: (m: any) => m.status === 'recognizing text' && onProgress?.(m.progress),
    })
  }
  return ocrWorker
}

/**
 * ดึงข้อความจาก PDF: ใช้ text layer ก่อน
 * ถ้าหน้าใดได้ข้อความน้อยกว่า 50 ตัวอักษร (ภาพสแกน) -> render เป็นภาพแล้ว OCR ด้วย tesseract.js (tha+eng)
 */
export async function extractPdfText(data: ArrayBuffer, progress: Progress) {
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(data.slice(0)) }).promise
  const pages: string[] = []
  let usedOcr = false
  for (let i = 1; i <= pdf.numPages; i++) {
    const base = (i - 1) / pdf.numPages
    progress(base, `อ่านหน้า ${i}/${pdf.numPages}`)
    const page = await pdf.getPage(i)
    const content = await page.getTextContent()
    let text = itemsToLines(content.items as any[])
    if (text.replace(/\s/g, '').length < 50) {
      usedOcr = true
      progress(base, `OCR หน้า ${i}/${pdf.numPages} (ภาพสแกน)`)
      const viewport = page.getViewport({ scale: 2.5 })
      const canvas = document.createElement('canvas')
      canvas.width = viewport.width
      canvas.height = viewport.height
      await page.render({ canvasContext: canvas.getContext('2d')!, viewport }).promise
      const worker = await getOcrWorker((p) => progress(base + p / pdf.numPages, `OCR หน้า ${i}/${pdf.numPages} ${Math.round(p * 100)}%`))
      const { data: r } = await worker.recognize(canvas)
      text = r.text
    }
    pages.push(text)
  }
  progress(1, 'อ่านข้อความเสร็จ')
  return { text: normalizeThai(pages.join('\n\n--- หน้าใหม่ ---\n\n')), pages: pdf.numPages, usedOcr }
}

export async function sha256(buf: ArrayBuffer) {
  const h = await crypto.subtle.digest('SHA-256', buf)
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('')
}
