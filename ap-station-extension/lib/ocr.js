// OCR ภาพตารางจองรถของลูกค้า (ทำงานในเครื่องทั้งหมด ไม่ส่งภาพออกอินเทอร์เน็ต)
// ขั้นตอน: ขยายภาพ ~2.5 เท่า → ลบเส้นตาราง (ImgPrep) → Tesseract อ่านทั้งตาราง → Booking.parseLines แยกช่อง HAWB#/CTN/PACKING NO.
//          → ช่องที่ไม่มั่นใจ ครอบตัดทีละช่อง (เว้นขอบขาว) อ่านซ้ำเฉพาะตัวเลข → Booking.finalize (แก้ตามลำดับเลข + ติดธงเตือน)
// ต้องโหลด vendor/tesseract/tesseract.min.js, lib/imgprep.js, lib/booking.js ก่อน
/* global Tesseract, ImgPrep, Booking, Sgl */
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
    // ภาพแผนที่จัดคันแล้ว (มีหัวคอลัมน์ Truck/Driver) → อ่านรถ/คนขับของแต่ละคันตามเส้นตาราง
    const h = parsed.header;
    let trucks = null, truckError = '';
    if (h && (h.truck != null || h.driver != null) && typeof Sgl !== 'undefined') {
      try { trucks = await readTrucks(file, h, rows); if (!trucks) truckError = 'หาเส้นตารางช่องรถ/คนขับไม่เจอ'; }
      catch (e) { truckError = e.message || String(e); }
    }
    return { rows, hasHeader: parsed.hasHeader, refined: targets.length, trucks, truckError };
  }

  // 1 ช่วงเส้นแนวนอนเต็มตาราง = 1 คัน (เส้นประคั่น HAWB ในคันเดียวกันไม่นับ) · ผูกแถวข้อมูลด้วยตำแหน่งแนวตั้ง (rows[i].truck = ลำดับคัน)
  // คืน [{ plate, name }] ตามข้อความในภาพ (ช่อง Tel/ID card ไม่อ่าน — ใช้ข้อมูลจากฐานข้อมูลคนขับ)
  async function readTrucks(file, header, rows) {
    const R = await openGrid(file);
    const { grid, scale } = R;
    const colAt = (x) => (x == null ? -1 : grid.cols.findIndex(([a, b]) => x >= a * scale && x <= b * scale));
    const totalCol = colAt(header.total);
    if (totalCol < 0) return null;
    const cDriver = colAt(header.driver);
    // ช่อง "Truck" กินสองคอลัมน์ (ทะเบียน + จังหวัด) → ทะเบียนคือคอลัมน์ถัดจาก Total
    const cPlate = totalCol + 1 < grid.cols.length && (header.truck != null || cDriver > totalCol + 1) ? totalCol + 1 : -1;
    const groups = [];
    rows.forEach((row) => {
      const b = row.box && (row.box.hawb || row.box.packing);
      if (!b) return;
      const y = (b.y0 + b.y1) / 2;
      const g = grid.rows.findIndex(([a, z]) => y >= a * scale && y <= z * scale);
      if (g < 0) return;
      let k = groups.indexOf(g);
      if (k < 0) k = groups.push(g) - 1;
      row.truck = k;
    });
    const plateOk = (t) => /\d{1,3}\s*-\s*\d{3,4}/.test(t);
    const readPlate = async (r) => {
      if (cPlate < 0 || cPlate === cDriver) return '';
      const cell = R.cellCanvas(r, cPlate);
      if (!cell) return '';
      const digits = await R.read(await getWorker(), cell, '7', '0123456789-');
      return plateOk(digits) ? digits : (await R.readBest(cell, '7')).text;   // ทะเบียนที่มีตัวอักษรไทย
    };
    const readName = async (r) => {
      const cell = cDriver >= 0 ? R.cellCanvas(r, cDriver) : null;
      return cell ? (await R.readBest(cell, '7')).text.replace(/\s+/g, ' ').trim() : '';
    };
    const out = [];
    for (let k = 0; k < groups.length; k++) {
      onStatus(`กำลังอ่านรถ/คนขับ ${k + 1}/${groups.length} คัน…`);
      out.push({ plate: await readPlate(groups[k]), name: await readName(groups[k]) });
    }
    // คันที่ไม่มีทั้ง PACKING NO. และ HAWB (จัดรถไว้แล้ว รอเลข) ไม่มีแถวข้อมูลให้จับ → ไล่ช่องรถที่เหลือในตาราง มีทะเบียน = หนึ่งคัน
    out.extra = [];
    for (let r = 0; r < grid.rows.length; r++) {
      if (groups.includes(r)) continue;
      const plate = await readPlate(r);
      if (!/[0-9ก-ฮ]\s*-\s*\d{3,4}/.test(plate)) continue;   // แถวหัวตาราง/แถวว่างไม่มีรูปแบบทะเบียน
      onStatus(`กำลังอ่านคันที่ยังไม่มี HAWB (${out.extra.length + 1})…`);
      out.extra.push({ plate, name: await readName(r) });
    }
    if (!out.length && !out.extra.length) return null;
    await (await getWorker()).setParameters({ tessedit_pageseg_mode: '6', tessedit_char_whitelist: '' });
    return out;
  }

  // ---------- อ่านตารางทีละช่องตามเส้นตาราง (แผน Tracking SGL: ภาษาไทย + ช่องหลายบรรทัด) ----------
  let thaiPromise = null;
  function getThaiWorker() {
    if (!thaiPromise) {
      if (typeof Tesseract === 'undefined') return Promise.reject(new Error('โหลดตัวอ่านภาพ (Tesseract) ไม่สำเร็จ — ตรวจโฟลเดอร์ vendor/tesseract'));
      thaiPromise = Tesseract.createWorker(['tha', 'eng'], 1, {
        workerPath: url('vendor/tesseract/worker.min.js'), corePath: url('vendor/tesseract'), langPath: url('vendor/tesseract/lang'),
        gzip: true, workerBlobURL: false, cacheMethod: 'none',
        logger: (m) => { if (/loading|initializ/.test(m.status || '')) onStatus('กำลังโหลดตัวอ่านภาษาไทย (ครั้งแรกอาจใช้เวลาสักครู่)…'); }
      }).catch((e) => { thaiPromise = null; throw e; });
    }
    return thaiPromise;
  }

  // เปิดภาพเป็นตารางตามเส้น: คืนพิกัดเส้น + ตัวช่วยตัดช่อง/อ่านช่อง (พิกัดคูณ scale = พิกัดเดียวกับ prepareCanvas)
  async function openGrid(file) {
    const bmp = await createImageBitmap(file);
    let scale = Math.min(4, Math.max(1, TARGET_W / bmp.width));
    if (bmp.width * scale * bmp.height * scale > MAX_PIXELS) scale = Math.sqrt(MAX_PIXELS / (bmp.width * bmp.height));
    const W = Math.round(bmp.width * scale), H = Math.round(bmp.height * scale);
    // หาเส้นตารางจากภาพขนาดจริง (ภาพขยายแล้วเส้นบาง ๆ จะจางจนหาไม่เจอ) แล้วคูณพิกัดตามสเกล
    const small = newCanvas(bmp.width, bmp.height), sctx = small.getContext('2d', { willReadFrequently: true });
    sctx.fillStyle = '#fff'; sctx.fillRect(0, 0, small.width, small.height); sctx.drawImage(bmp, 0, 0);
    const sGray = ImgPrep.toGray(sctx.getImageData(0, 0, small.width, small.height).data, small.width, small.height);
    const grid = Sgl.findGrid(sGray, small.width, small.height, { minCellW: Math.round(24 / scale) + 6, minCellH: Math.round(18 / scale) + 5 });
    const cv = newCanvas(W, H), ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bmp, 0, 0, W, H);
    if (bmp.close) bmp.close();
    if (grid.cols.length < 4 || grid.rows.length < 2) throw new Error('หาเส้นตารางในภาพไม่เจอ — แคปภาพให้เห็นเส้นตารางครบทุกช่อง (รวมกรอบนอก)');
    const gray = ImgPrep.toGray(ctx.getImageData(0, 0, W, H).data, W, H);

    const thai = await getThaiWorker();
    const eng = await getWorker();
    const cellCanvas = (r, c) => {
      const [y0, y1] = grid.rows[r], [x0, x1] = grid.cols[c];
      const ink = Sgl.cellInk(gray, W, { x0: Math.round(x0 * scale), x1: Math.round(x1 * scale), y0: Math.round(y0 * scale), y1: Math.round(y1 * scale) }, { inset: Math.ceil(scale) + 2 });
      if (!ink) return null;
      const tmp = newCanvas(ink.w + MARGIN * 2, ink.h + MARGIN * 2), t = tmp.getContext('2d');
      t.fillStyle = '#fff'; t.fillRect(0, 0, tmp.width, tmp.height);
      const im = t.createImageData(ink.w, ink.h);
      for (let p = 0; p < ink.w * ink.h; p++) { im.data[p * 4] = im.data[p * 4 + 1] = im.data[p * 4 + 2] = ink.data[p]; im.data[p * 4 + 3] = 255; }
      t.putImageData(im, MARGIN, MARGIN);
      tmp.ink = ink;
      return tmp;
    };
    const params = new Map();
    const read = async (worker, canvas, psm, wl) => {
      const key = psm + '|' + wl;
      if (params.get(worker) !== key) { await worker.setParameters({ tessedit_pageseg_mode: psm, tessedit_char_whitelist: wl, preserve_interword_spaces: '1' }); params.set(worker, key); }
      return (await worker.recognize(canvas)).data.text.trim();
    };

    // ช่องข้อความ: อ่านหลายขนาดแล้วเลือกผลที่มั่นใจที่สุด (ผลทดสอบ: ขนาดเดียวเคยอ่าน NTN เป็น "ผาม" แต่ขนาดอื่นอ่านถูก)
    const SCALES = [0.6, 1, 1.4];
    const readBest = async (canvas, psm) => {
      const results = [];
      for (const f of SCALES) {
        const iw = canvas.width - MARGIN * 2, ih = canvas.height - MARGIN * 2;
        const c2 = newCanvas(Math.round(iw * f) + MARGIN * 2, Math.round(ih * f) + MARGIN * 2), g = c2.getContext('2d');
        g.fillStyle = '#fff'; g.fillRect(0, 0, c2.width, c2.height); g.imageSmoothingQuality = 'high';
        g.drawImage(canvas, MARGIN, MARGIN, iw, ih, MARGIN, MARGIN, Math.round(iw * f), Math.round(ih * f));
        const key = psm + '|';
        if (params.get(thai) !== key) { await thai.setParameters({ tessedit_pageseg_mode: psm, tessedit_char_whitelist: '', preserve_interword_spaces: '1' }); params.set(thai, key); }
        const d = (await thai.recognize(c2)).data;
        results.push({ text: d.text.trim(), conf: d.confidence });
        if (d.confidence >= 94) break;
      }
      const best = results.reduce((a, b) => (b.conf > a.conf ? b : a));
      // ผลที่ตัวอักษรเหมือนกันแต่เว้นวรรคถูกกว่า (เช่น "SGLLCB" กับ "SGL LCB") → ใช้แบบมีเว้นวรรค
      const flat = (x) => x.replace(/\s/g, '');
      const spaced = results.filter((r) => flat(r.text) === flat(best.text)).sort((a, b) => b.text.split(' ').length - a.text.split(' ').length)[0];
      return { text: spaced.text, conf: best.conf };
    };
    // ภาพมีช่องว่างระหว่างคำมากกว่าข้อความที่อ่านได้ (เช่น "SGL LCB" อ่านเป็น "SGLLCB") → อ่านทีละคำแล้วเว้นวรรคให้
    // ใช้ผลใหม่เฉพาะเมื่อตัวอักษรตรงกับที่อ่านทั้งช่องทุกตัว จึงเปลี่ยนได้แค่การเว้นวรรค
    const restoreSpaces = async (canvas, text) => {
      const spans = Sgl.wordSpans(canvas.ink);
      if (spans.length < 2 || spans.length > 6 || text.includes('\n') || spans.length <= text.split(/\s+/).length) return text;
      const parts = [];
      for (const [a, b] of spans) {
        const part = newCanvas(b - a + MARGIN * 2, canvas.height), g = part.getContext('2d');
        g.fillStyle = '#fff'; g.fillRect(0, 0, part.width, part.height);
        g.drawImage(canvas, MARGIN + a, 0, b - a, canvas.height, MARGIN, 0, b - a, canvas.height);
        parts.push((await readBest(part, '7')).text.trim());
      }
      const joined = parts.join(' '), flat = (x) => x.replace(/\s/g, '');
      return flat(joined) === flat(text) ? joined : text;
    };
    return { grid, scale, cellCanvas, read, readBest, restoreSpaces, thai, eng };
  }

  // คืน { table: [[ข้อความของช่อง]] } · แถวแรกของตาราง = หัวตาราง
  async function recognizeGrid(file, statusCb) {
    onStatus = statusCb || (() => {});
    onStatus('กำลังเตรียมภาพ…');
    const { grid, scale, cellCanvas, read, readBest, restoreSpaces, thai, eng } = await openGrid(file);

    const table = [], confs = [];
    let col = {};
    if (grid.cols.length === 16) col = { ...Sgl.REPORT_COLS };   // รายงานของลูกค้า (ไม่มีหัวตารางในกริด): ใช้ตำแหน่งคอลัมน์มาตรฐาน
    const total = grid.rows.length * grid.cols.length;
    let n = 0;
    // คอลัมน์ตัวเลข/อังกฤษ: อ่านด้วยตัวอ่านอังกฤษจำกัดตัวอักษร (แม่นกว่า) ถ้าได้ค่าที่ใช้ไม่ได้ค่อยอ่านแบบไทย (เช่น "ขึ้นค้าง")
    // ช่องเวลาที่รวมหลายแถว (หลายจุดรับ) = หลายบรรทัด ทุกบรรทัดต้องเป็นเวลา · "ขึ้นค้าง" ผ่านด้วย
    const timeLines = (x) => { const ls = String(x || '').split(/\n+/).map((l) => l.trim()).filter(Boolean); return !!ls.length && ls.every((l) => Sgl.parseTime(l) || /ค้าง/.test(l)); };
    const LATIN = { date: ['0123456789/', Sgl.parseDate], planPick: ['0123456789:.', timeLines], planDel: ['0123456789:.', timeLines], total: ['0123456789', (x) => /^\d{1,2}$/.test(x)], type: ['0123456789WwHhLlTtGg', (x) => /^[\dGg]{1,2}\s*[WwHhLlTt]+$/.test(x)] };   // G = เลข 6 ที่ OCR มักอ่านเป็นตัว G (parseTable แปลงกลับเป็น 6)
    for (let r = 0; r < grid.rows.length; r++) {
      const cells = [], cellConf = [];
      for (let c = 0; c < grid.cols.length; c++) {
        onStatus(`กำลังอ่านช่อง ${++n}/${total}…`);
        const canvas = cellCanvas(r, c);
        if (!canvas) { cells.push(''); cellConf.push(100); continue; }
        const key = Object.keys(col).find((k) => col[k] === c);
        const oneLine = canvas.ink.h < 65 * Math.max(1, scale / 2.4);   // ความสูงตัวอักษรจริง ไม่รวมขอบขาว (สองบรรทัดสูงราว 85 ขึ้นไป)
        let text = '', conf = 100;
        if (LATIN[key] && !oneLine && (key === 'planPick' || key === 'planDel')) {
          // หลายจุดรับในรอบเดียว: ช่องเวลามีหลายบรรทัด → อ่านทั้งช่องแบบหลายบรรทัด (ตัวอ่านเลขแบบบรรทัดเดียวใช้ไม่ได้)
          ({ text, conf } = await readBest(canvas, '6'));
          if (!LATIN[key][1](text)) { const alt = await read(eng, canvas, '6', LATIN[key][0]); if (LATIN[key][1](alt)) text = alt; }
        } else if (LATIN[key]) {
          text = await read(eng, canvas, '7', LATIN[key][0]);
          if (!LATIN[key][1](text)) {   // ตัวเล็ก/พื้นสี (เช่น "6W" ในช่องชนิดรถ) อ่านผิดที่ขนาดเดิม → ลองขยาย 3-4 เท่าแล้วอ่านทีละบรรทัด (ทดสอบแล้ว 6W/10W อ่านได้ที่ขนาดนี้ psm 7)
            for (const f of [3, 4, 2, 0.6]) {
              const iw = canvas.width - MARGIN * 2, ih = canvas.height - MARGIN * 2;
              const c2 = newCanvas(Math.round(iw * f) + MARGIN * 2, Math.round(ih * f) + MARGIN * 2), g2 = c2.getContext('2d');
              g2.fillStyle = '#fff'; g2.fillRect(0, 0, c2.width, c2.height); g2.imageSmoothingQuality = 'high';
              g2.drawImage(canvas, MARGIN, MARGIN, iw, ih, MARGIN, MARGIN, Math.round(iw * f), Math.round(ih * f));
              const t2 = await read(eng, c2, '7', LATIN[key][0]);
              if (LATIN[key][1](t2)) { text = t2; break; }
            }
          }
          if (!LATIN[key][1](text)) {
            const alt = await read(thai, canvas, oneLine ? '7' : '6', '');
            if (LATIN[key][1](alt) || /[฀-๿]{2}/.test(alt)) text = alt;
          }
        } else {
          ({ text, conf } = await readBest(canvas, oneLine ? '7' : '6'));
          if (oneLine && (key === 'from' || key === 'to')) text = await restoreSpaces(canvas, text);
        }
        cells.push(text); cellConf.push(Math.round(conf));
      }
      table.push(cells); confs.push(cellConf);
      if (!Object.keys(col).length) { const m = Sgl.mapHeader(cells); if (m.found) col = m.col; }
    }
    await eng.setParameters({ tessedit_pageseg_mode: '6', tessedit_char_whitelist: '' });
    return { table, confs, grid: { cols: grid.cols.length, rows: grid.rows.length } };
  }

  async function terminate() {
    for (const p of [workerPromise, thaiPromise]) {
      if (!p) continue;
      try { (await p).terminate(); } catch (e) { /* ไม่สำคัญ */ }
    }
    workerPromise = thaiPromise = null;
  }

  root.Ocr = { recognizeFile, recognizeGrid, terminate, prepareCanvas };   // prepareCanvas เปิดไว้สำหรับทดสอบ/ดีบัก
})(this);
