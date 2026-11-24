// OCR ภาพตารางจองรถของลูกค้า (ทำงานในเครื่องทั้งหมด ไม่ส่งภาพออกอินเทอร์เน็ต)
// ขั้นตอน: ขยายภาพ ~2.5 เท่า → ลบเส้นตาราง (ImgPrep) → Tesseract อ่านทั้งตาราง → Booking.parseLines แยกช่อง HAWB#/CTN/PACKING NO.
//          → ช่องที่ไม่มั่นใจ ครอบตัดทีละช่อง (เว้นขอบขาว) อ่านซ้ำเฉพาะตัวเลข → Booking.finalize (แก้ตามลำดับเลข + ติดธงเตือน)
// ต้องโหลด vendor/tesseract/tesseract.min.js, lib/imgprep.js, lib/booking.js ก่อน
/* global Tesseract, ImgPrep, Booking */
(function (root) {
  const TARGET_W = 2600;      // ความกว้างภาพที่ OCR (ผลทดสอบ: ~2.5 เท่าของตารางตัวอย่างแม่นที่สุด)
  const MAX_PIXELS = 14e6;    // กันภาพใหญ่เกินจนเครื่องค้าง
  const MARGIN = 20;          // ขอบขาวรอบช่องตอนอ่านซ้ำ — ไม่มีขอบ Tesseract อ่านเลขตัวเดียวผิดบ่อย

  let workerPromise = null;
  let onStatus = () => {};

  const url = (p) => (typeof chrome !== 'undefined' && chrome.runtime ? chrome.runtime.getURL(p) : p);

  function getWorker() {
    if (!workerPromise) {
      if (typeof Tesseract === 'undefined') return Promise.reject(new Error('โหลดตัวอ่านภาพ (Tesseract) ไม่สำเร็จ — ตรวจโฟลเดอร์ vendor/tesseract'));
      workerPromise = Tesseract.createWorker('eng', 1, {
        workerPath: url('vendor/tesseract/worker.min.js'),
        corePath: url('vendor/tesseract'),            // โฟลเดอร์: เลือก tesseract-core-simd-lstm.wasm.js ให้เอง
        langPath: url('vendor/tesseract/lang'),
        gzip: true,
        workerBlobURL: false,                          // MV3 ไม่ให้สร้าง worker จาก blob
        cacheMethod: 'none',
        logger: (m) => {
          if (m.status === 'recognizing text') onStatus(`กำลังอ่านภาพ ${Math.round((m.progress || 0) * 100)}%`);
          else if (/loading|initializ/.test(m.status || '')) onStatus('กำลังโหลดตัวอ่านภาพ (ครั้งแรกอาจใช้เวลาสักครู่)…');
        }
      }).catch((e) => { workerPromise = null; throw e; });
    }
    return workerPromise;
  }

  const newCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

  // ไฟล์ภาพ → canvas ที่ขยายแล้วและลบเส้นตารางแล้ว
  async function prepareCanvas(file) {
    const bmp = await createImageBitmap(file);
    let scale = Math.min(4, Math.max(1, TARGET_W / bmp.width));
    if (bmp.width * scale * bmp.height * scale > MAX_PIXELS) scale = Math.sqrt(MAX_PIXELS / (bmp.width * bmp.height));
    const W = Math.round(bmp.width * scale), H = Math.round(bmp.height * scale);
    const cv = newCanvas(W, H), ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bmp, 0, 0, W, H);
    if (bmp.close) bmp.close();
    const img = ctx.getImageData(0, 0, W, H);
    ctx.putImageData(new ImageData(ImgPrep.prepare(img.data, W, H), W, H), 0, 0);
    return cv;
  }

  async function recognizeFile(file, statusCb) {
    onStatus = statusCb || (() => {});
    onStatus('กำลังเตรียมภาพ…');
    const cv = await prepareCanvas(file);
    const worker = await getWorker();
    await worker.setParameters({ tessedit_pageseg_mode: '6', tessedit_char_whitelist: '', preserve_interword_spaces: '1' });
    const { data } = await worker.recognize(cv);
    const lines = (data.lines || []).map((l) => ({
      words: l.words.map((w) => ({ text: w.text, conf: w.confidence, x0: w.bbox.x0, y0: w.bbox.y0, x1: w.bbox.x1, y1: w.bbox.y1 }))
    }));
    const parsed = Booking.parseLines(lines);

    // อ่านซ้ำเฉพาะช่องที่ไม่มั่นใจ (ครอบตัดทีละช่อง เฉพาะตัวเลข · ช่อง INV ที่เป็นตัวอักษรผสมเลข อนุญาต A-Z - _ / ด้วย)
    const targets = Booking.refineTargets(parsed.rows);
    if (targets.length) {
      const WL_NUM = '0123456789', WL_ALNUM = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-_/';
      // ช่องตัวอักษรผสมเลข (INV): ผลอ่านซ้ำไวต่อขนาดภาพมาก (ที่ขนาด 1 เท่าเคยอ่าน MN60001TAF เป็น MNG60001TAF) → อ่านหลายขนาด/โหมดแล้วลงคะแนน
      const ALNUM_VARIANTS = [{ psm: '7', sc: 0.75 }, { psm: '7', sc: 1 }, { psm: '7', sc: 1.5 }, { psm: '7', sc: 2 }, { psm: '8', sc: 2 }];
      let curWl = null, curPsm = null;
      const setOcr = async (psm, wl) => {
        if (psm === curPsm && wl === curWl) return;
        await worker.setParameters({ tessedit_pageseg_mode: psm, tessedit_char_whitelist: wl }); curPsm = psm; curWl = wl;
      };
      const readCell = async (sx, sy, sw, sh, sc) => {
        const tmp = newCanvas(Math.round(sw * sc) + MARGIN * 2, Math.round(sh * sc) + MARGIN * 2), tctx = tmp.getContext('2d');
        tctx.fillStyle = '#fff'; tctx.fillRect(0, 0, tmp.width, tmp.height);
        tctx.imageSmoothingEnabled = true; tctx.imageSmoothingQuality = 'high';
        tctx.drawImage(cv, sx, sy, sw, sh, MARGIN, MARGIN, Math.round(sw * sc), Math.round(sh * sc));
        return (await worker.recognize(tmp)).data.text;
      };
      let n = 0;
      for (const t of targets) {
        n++; onStatus(`ตรวจช่องที่ไม่มั่นใจ ${n}/${targets.length}…`);
        const b = t.box, pad = 6;
        const sx = Math.max(0, b.x0 - pad), sy = Math.max(0, b.y0 - pad);
        const sw = Math.min(cv.width, b.x1 + pad) - sx, sh = Math.min(cv.height, b.y1 + pad) - sy;
        if (sw <= 0 || sh <= 0) continue;
        if (t.alnum) {
          const texts = [];
          for (const v of ALNUM_VARIANTS) { await setOcr(v.psm, WL_ALNUM); texts.push(await readCell(sx, sy, sw, sh, v.sc)); }
          const vt = Booking.voteText(texts);
          if (root.OcrDebug) root.OcrDebug.push({ row: t.row, field: t.field, texts: texts.map((x) => x.trim()), vote: vt });   // ใช้ดีบักเท่านั้น (ไม่ตั้ง OcrDebug = ไม่ทำอะไร)
          if (vt) Booking.applyRefine(parsed.rows[t.row], t.field, vt.value, parsed.rows, vt.agree < vt.total);   // ไม่เป็นเอกฉันท์ → ติดธง "ตรวจ"
          continue;
        }
        await setOcr('7', WL_NUM);
        Booking.applyRefine(parsed.rows[t.row], t.field, await readCell(sx, sy, sw, sh, 1), parsed.rows);
      }
      await worker.setParameters({ tessedit_pageseg_mode: '6', tessedit_char_whitelist: '' });
    }
    const rows = Booking.finalize(parsed.rows);
    return { rows, hasHeader: parsed.hasHeader, refined: targets.length };
  }

  async function terminate() {
    if (!workerPromise) return;
    try { (await workerPromise).terminate(); } catch (e) { /* ไม่สำคัญ */ }
    workerPromise = null;
  }

  root.Ocr = { recognizeFile, terminate, prepareCanvas };   // prepareCanvas เปิดไว้สำหรับทดสอบ/ดีบัก
})(this);
