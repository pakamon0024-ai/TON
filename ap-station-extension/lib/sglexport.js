// แบบฟอร์มรายงาน Tracking SGL → .xlsx และภาพ PNG (หน้าตาตามแบบที่ใช้ส่ง SGL)
// model = { title, lines: [{ date, from, planPick, pickIn, pickOut, to, planDel, delIn, delOut, type, plate, driver, tel }] } (ทุกค่าเป็นข้อความพร้อมแสดง)
// ต้องโหลด lib/xlsxwriter.js ก่อน (เฉพาะ buildXlsx)
(function (root) {
  const HEAD_FILL = '92D050', PLACE_FILL = 'E2F0D9';
  // [key, หัวคอลัมน์, หัวกลุ่ม (คอลัมน์ติดกันที่กลุ่มเดียวกันถูกรวมหัว), กว้าง Excel, พื้นเขียวอ่อน]
  const COLS = [
    ['date', 'วันที่', '', 11],
    ['from', 'สถานที่รับ', '', 26, true],
    ['planPick', 'แพลน', 'เวลารับ', 9],
    ['pickIn', 'เข้าจริง', 'เวลารับ', 9],
    ['pickOut', 'ออกจริง', 'เวลารับ', 10],
    ['to', 'สถานที่ส่ง', '', 26, true],
    ['planDel', 'แพลน', 'เวลาส่ง', 9],
    ['delIn', 'เข้าจริง', 'เวลาส่ง', 9],
    ['delOut', 'ออกจริง', 'เวลาส่ง', 10],
    ['type', 'Truck type', '', 8],
    ['plate', 'Truck No.', '', 11],
    ['driver', 'Driver Name', '', 22],
    ['tel', 'Tel.', '', 14]
  ];
  // หัวตาราง 2 ชั้น → [{ text, c0, c1, r0, r1 }] (r = 0 ชั้นบน, 1 ชั้นล่าง)
  function headCells() {
    const out = [];
    COLS.forEach(([, label, group], c) => {
      if (!group) { out.push({ text: label, c0: c, c1: c, r0: 0, r1: 1 }); return; }
      const g = out.find((x) => x.group === group);
      if (g) g.c1 = c; else out.push({ text: group, group, c0: c, c1: c, r0: 0, r1: 0 });
      out.push({ text: label, c0: c, c1: c, r0: 1, r1: 1 });
    });
    return out;
  }

  function buildXlsx(model) {
    const wb = XlsxWriter.create();
    const BLACK = '000000';
    const st = (extra) => wb.style({ border: true, borderColor: BLACK, h: 'center', v: 'center', wrap: true, sz: 11, ...(extra || {}) });
    const title = st({ bold: true, sz: 14, fill: HEAD_FILL });
    const hdr = st({ fill: HEAD_FILL });
    const ws = wb.sheet('Tracking SGL');
    ws.cols(COLS.map((c) => c[3]));
    ws.set(0, 0, model.title || '', title); ws.merge(0, 0, 0, COLS.length - 1, title);
    ws.rowHeight(0, 24);
    for (const h of headCells()) { ws.set(h.r0 + 1, h.c0, h.text, hdr); ws.merge(h.r0 + 1, h.c0, h.r1 + 1, h.c1, hdr); }
    ws.rowHeight(1, 20); ws.rowHeight(2, 20);
    model.lines.forEach((line, i) => {
      COLS.forEach(([key, , , , place], c) => ws.set(3 + i, c, line[key] || '', st(place ? { fill: PLACE_FILL } : {})));
      // ชื่อสถานที่ยาวขึ้น 2 บรรทัด
      ws.rowHeight(3 + i, Math.max(String(line.from || '').length, String(line.to || '').length) > 24 ? 32 : 21);
    });
    ws.freeze(3, 0);
    return wb.toBytes();
  }

  // ---------- ภาพ PNG ----------
  const FONT = '"Sarabun","Noto Sans Thai","Leelawadee UI","Tahoma",sans-serif';
  const TITLE_H = 40, HEAD_H = 28, ROW_H = 32, PAD = 8, SCALE = 2, CELL_PAD = 18, PLACE_MAX = 190;

  function render(model, doc) {
    const d = doc || document;
    const m = d.createElement('canvas').getContext('2d');
    const wid = (s, bold, px) => { m.font = `${bold ? '700 ' : ''}${px || 14}px ${FONT}`; return m.measureText(String(s || '')).width; };
    // ตัดข้อความเป็นบรรทัด: ตัดที่ช่องว่างก่อน ยาวเกินจริง ๆ (ภาษาไทยติดกัน) จึงตัดกลางคำ
    const wrap = (s, maxW) => {
      const lines = [];
      let cur = '';
      for (const word of String(s || '').split(/\s+/).filter(Boolean)) {
        const next = cur ? cur + ' ' + word : word;
        if (wid(next) <= maxW) { cur = next; continue; }
        if (cur) lines.push(cur);
        cur = '';
        for (const ch of word) { if (cur && wid(cur + ch) > maxW && !/[ัิ-ฺ็-๎]/.test(ch)) { lines.push(cur); cur = ''; } cur += ch; }
      }
      if (cur) lines.push(cur);
      return lines.length ? lines : [''];
    };
    const widths = COLS.map(([key, label, , , place]) => {
      let w = wid(label);
      for (const l of model.lines) w = Math.max(w, wid(l[key]));
      return Math.ceil((place ? Math.min(w, PLACE_MAX) : w) + CELL_PAD);
    });
    // หัวกลุ่มต้องไม่กว้างกว่าคอลัมน์ย่อยรวมกัน
    for (const h of headCells()) {
      if (h.c0 === h.c1) continue;
      const have = widths.slice(h.c0, h.c1 + 1).reduce((a, b) => a + b, 0), need = Math.ceil(wid(h.text) + CELL_PAD);
      if (need > have) widths[h.c1] += need - have;
    }
    const X = [0]; widths.forEach((w) => X.push(X[X.length - 1] + w));
    let W = X[X.length - 1];
    const titleW = Math.ceil(wid(model.title, true, 17) + 30);
    if (titleW > W) { widths[widths.length - 1] += titleW - W; X[X.length - 1] = W = titleW; }
    const cellLines = model.lines.map((l) => COLS.map(([key], c) => wrap(l[key], widths[c] - 10)));
    const rowH = cellLines.map((cells) => Math.max(ROW_H, Math.max(...cells.map((x) => x.length)) * 18 + 10));
    const H = TITLE_H + HEAD_H * 2 + rowH.reduce((a, b) => a + b, 0);

    const cv = d.createElement('canvas');
    cv.width = (W + PAD * 2) * SCALE; cv.height = (H + PAD * 2) * SCALE;
    const ctx = cv.getContext('2d');
    ctx.scale(SCALE, SCALE);
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W + PAD * 2, H + PAD * 2);
    ctx.translate(PAD, PAD);
    ctx.strokeStyle = '#000'; ctx.lineWidth = 1;
    const cell = (x0, y0, w, h, lines, fill, bold, px) => {
      if (fill) { ctx.fillStyle = '#' + fill; ctx.fillRect(x0, y0, w, h); }
      ctx.strokeRect(x0 + 0.5, y0 + 0.5, w, h);
      ctx.fillStyle = '#000'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = `${bold ? '700 ' : ''}${px || 14}px ${FONT}`;
      const top = y0 + h / 2 - ((lines.length - 1) * 18) / 2 + 1;
      lines.forEach((t, i) => ctx.fillText(t, x0 + w / 2, top + i * 18));
    };
    cell(0, 0, W, TITLE_H, [model.title || ''], HEAD_FILL, true, 17);
    for (const h of headCells()) cell(X[h.c0], TITLE_H + h.r0 * HEAD_H, X[h.c1 + 1] - X[h.c0], (h.r1 - h.r0 + 1) * HEAD_H, [h.text], HEAD_FILL);
    let y = TITLE_H + HEAD_H * 2;
    cellLines.forEach((cells, i) => {
      cells.forEach((lines, c) => cell(X[c], y, widths[c], rowH[i], lines, COLS[c][4] ? PLACE_FILL : ''));
      y += rowH[i];
    });
    return cv;
  }

  function toBlob(model, doc) {
    const cv = render(model, doc);
    return new Promise((res, rej) => cv.toBlob((x) => (x ? res(x) : rej(new Error('สร้างไฟล์ภาพไม่ได้'))), 'image/png'));
  }

  const api = { COLS, headCells, buildXlsx, render, toBlob };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SglExport = api;
})(this);
