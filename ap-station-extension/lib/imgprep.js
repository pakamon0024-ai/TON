// เตรียมภาพตารางก่อน OCR (ฟังก์ชันล้วนบนอาร์เรย์พิกเซล ทดสอบด้วย node ได้)
//   1) แปลงเป็นเทา แล้วตัดเป็นขาว/ดำด้วยค่าตัด thr
//   2) ลบเส้นตาราง = แถว/คอลัมน์ที่มีพิกเซลเข้มต่อเนื่องยาวเกิน minRatio ของด้าน (เส้นตารางทำให้ OCR อ่านตัวเลขเพี้ยนมาก)
// ผลทดสอบกับตารางจองจริง: ขยาย ~2.5 เท่า + thr 180 อ่านถูกมากที่สุด (thr ต่ำเกินไปทำให้เส้นตัวเลขหาย)
(function (root) {
  // rgba: Uint8ClampedArray/Uint8Array ยาว w*h*4 → Uint8Array ค่าเทา (พิกเซลโปร่งใสนับเป็นขาว)
  function toGray(rgba, w, h) {
    const g = new Uint8Array(w * h);
    for (let p = 0; p < w * h; p++) {
      const a = rgba[p * 4 + 3] / 255;
      const y = 0.299 * rgba[p * 4] + 0.587 * rgba[p * 4 + 1] + 0.114 * rgba[p * 4 + 2];
      g[p] = Math.round(y * a + 255 * (1 - a));
    }
    return g;
  }

  function longestRun(get, n) {
    let best = 0, cur = 0;
    for (let i = 0; i < n; i++) { if (get(i)) { cur++; if (cur > best) best = cur; } else cur = 0; }
    return best;
  }

  // gray → dark (1 = หมึก) โดยลบเส้นตารางออกแล้ว
  function darkWithoutLines(gray, w, h, opts) {
    const o = { thr: 180, minRatio: 0.35, pad: 2, bandFrac: 0.5, minBand: 14, ...(opts || {}) };
    const dark = new Uint8Array(w * h);
    for (let p = 0; p < w * h; p++) dark[p] = gray[p] < o.thr ? 1 : 0;
    // แถบสีทึบหนา (เช่น หัวตารางพื้นน้ำเงิน ตัวอักษรขาวหรือดำ): ไม่ใช่เส้นตาราง → แยกตัวอักษรออกจาก "สีพื้นของแถบนั้น"
    // (พิกเซลที่ต่างจากสีพื้นกลางแถบเกิน bandDelta = ตัวอักษร) แล้วถือเป็นหมึกบนพื้นว่าง
    // (ถ้าไม่แยก ตัวลบเส้นจะนับแถบนี้เป็นเส้นแล้วลบทั้งภาพทิ้ง) · แถบ = แถวต่อเนื่องที่พิกเซลเข้มเกินครึ่งแถว หนาตั้งแต่ minBand พิกเซล
    const bandDelta = o.bandDelta || 45;
    const fixBand = (ya, yb) => {
      const hist = new Uint32Array(256); let tot = 0;
      for (let r = ya; r < yb; r++) for (let x = 0; x < w; x += 3) { hist[gray[r * w + x]]++; tot++; }
      let acc = 0, med = 0;
      for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= tot / 2) { med = v; break; } }
      for (let r = ya; r < yb; r++) for (let x = 0; x < w; x++) dark[r * w + x] = Math.abs(gray[r * w + x] - med) > bandDelta ? 1 : 0;
    };
    let y0 = -1;
    for (let y = 0; y <= h; y++) {
      let on = false;
      if (y < h) { let n = 0; for (let x = 0; x < w; x++) n += dark[y * w + x]; on = n >= w * o.bandFrac; }
      if (on && y0 < 0) y0 = y;
      if (!on && y0 >= 0) { if (y - y0 >= o.minBand) fixBand(y0, y); y0 = -1; }
    }
    const rowLine = new Uint8Array(h), colLine = new Uint8Array(w);
    for (let y = 0; y < h; y++) rowLine[y] = longestRun((x) => dark[y * w + x], w) >= w * o.minRatio ? 1 : 0;
    for (let x = 0; x < w; x++) colLine[x] = longestRun((y) => dark[y * w + x], h) >= h * o.minRatio ? 1 : 0;
    for (let y = 0; y < h; y++) {
      if (!rowLine[y]) continue;
      for (let k = Math.max(0, y - o.pad); k <= Math.min(h - 1, y + o.pad); k++) dark.fill(0, k * w, (k + 1) * w);
    }
    for (let x = 0; x < w; x++) {
      if (!colLine[x]) continue;
      for (let k = Math.max(0, x - o.pad); k <= Math.min(w - 1, x + o.pad); k++) for (let y = 0; y < h; y++) dark[y * w + k] = 0;
    }
    return dark;
  }

  // ภาพ RGBA (ขยายแล้ว) → RGBA ดำบนขาว พร้อมส่งให้ Tesseract
  function prepare(rgba, w, h, opts) {
    const dark = darkWithoutLines(toGray(rgba, w, h), w, h, opts);
    const out = new Uint8ClampedArray(w * h * 4);
    for (let p = 0; p < w * h; p++) {
      const v = dark[p] ? 0 : 255;
      out[p * 4] = out[p * 4 + 1] = out[p * 4 + 2] = v;
      out[p * 4 + 3] = 255;
    }
    return out;
  }

  const api = { toGray, darkWithoutLines, prepare };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ImgPrep = api;
})(this);
