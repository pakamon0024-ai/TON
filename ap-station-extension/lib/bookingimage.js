// บันทึกตารางจองรถเป็นภาพ PNG สำหรับส่งลูกค้า (วาดลง canvas ตรง ๆ จากข้อมูล ไม่ต้องแคปหน้าจอ)
// รูปแบบเดียวกับ Excel แบบย่อ: No. · PACKING NO. · HAWB · Total · Truck (ทะเบียน | จังหวัด) · Driver · Tel. · ID card number
// ต้องโหลด lib/bookingexport.js ก่อน (ใช้ fmtId)
(function (root) {
  const FONT = '"Sarabun","Noto Sans Thai","Leelawadee UI","Tahoma",sans-serif';
  const HEAD_H = 38, ROW_H = 32, PAD = 8, SCALE = 2, CELL_PAD = 26, NAME_MAX = 210;

  // ความกว้างแต่ละคอลัมน์ = กว้างพอดีข้อความที่ยาวที่สุดในคอลัมน์ (รวมหัวตาราง) + ช่องไฟ — ไม่ใช้ค่าตายตัว ตารางจึงกระชับ
  // ชื่อคนขับที่ยาวเกิน NAME_MAX จะไม่ขยายคอลัมน์เพิ่ม แต่ขึ้นเป็น 2 บรรทัดในช่อง
  function measureCols(b, trucks, d) {
    const m = d.createElement('canvas').getContext('2d');
    const wid = (s, bold) => { m.font = `${bold ? '700 ' : ''}15px ${FONT}`; return m.measureText(String(s == null ? '' : s)).width; };
    const mx = Array(9).fill(0);
    const upd = (i, s, bold) => { const w = wid(s, bold); if (w > mx[i]) mx[i] = w; };
    ['No.', 'PACKING NO.', 'HAWB', 'Total'].forEach((t, i) => upd(i, t, true));
    upd(6, 'Driver', true); upd(7, 'Tel.', true); upd(8, 'ID card number', true);
    trucks.forEach((t, n) => {
      const dv = t.driver || {};
      upd(0, n + 1);
      t.idx.forEach((ri) => { const r = b.rows[ri]; upd(1, r.packing); upd(2, r.hawb); upd(3, r.ctn == null ? '' : r.ctn); });
      upd(4, t.plate); upd(5, b.province); upd(6, dv.name, true); upd(7, dv.phone);
      upd(8, root.BookingExport ? root.BookingExport.fmtId(dv.idCard) : dv.idCard);
    });
    mx[6] = Math.min(mx[6], NAME_MAX);
    const cols = mx.map((w) => Math.ceil(w + CELL_PAD));
    const truckHead = Math.ceil(wid('Truck', true) + CELL_PAD);   // หัว "Truck" คร่อมคอลัมน์ทะเบียน+จังหวัด ต้องกว้างพอ
    if (cols[4] + cols[5] < truckHead) cols[5] += truckHead - cols[4] - cols[5];
    return cols;
  }

  // หัวภาพ (เหนือตาราง): วันที่ · งานคุณ · เส้นทาง — เรียงในบรรทัดเดียวถ้าพอ ไม่พอขึ้นบรรทัดใหม่ทีละรายการ
  const LINE_H = 26, GAP = 32;
  function infoLayout(b, d, W) {
    const m = d.createElement('canvas').getContext('2d');
    const wid = (s, bold, px) => { m.font = `${bold ? '700 ' : ''}${px}px ${FONT}`; return m.measureText(s).width; };
    const items = [];
    if (b.date && root.BookingExport) items.push(['วันที่', root.BookingExport.thDate(b.date)]);
    if (b.owners && b.owners.length) items.push(['งานคุณ', b.owners.join(', ')]);
    if (b.routes && b.routes.length) items.push(['เส้นทาง', b.routes.join('  /  ')]);
    if (!items.length) return { items: [], lines: [], h: 0, w: 0, iw: () => 0 };
    const iw = (it) => wid(it[0] + ':', false, 15) + 6 + wid(it[1], true, 16);
    const limit = Math.max(W, 520), lines = [];
    let cur = [], curW = 0;
    items.forEach((it) => {
      const w = iw(it);
      if (cur.length && curW + GAP + w > limit) { lines.push(cur); cur = []; curW = 0; }
      curW += (cur.length ? GAP : 0) + w; cur.push(it);
    });
    if (cur.length) lines.push(cur);
    const maxW = Math.max(...lines.map((l) => l.reduce((a, it, i) => a + iw(it) + (i ? GAP : 0), 0)));
    return { items, lines, h: lines.length * LINE_H + 8, w: Math.ceil(maxW), iw };
  }

  // b = { date, owners: [ชื่องานคุณ], routes: [ชื่อเส้นทาง], province, rows: [{ hawb, packing, ctn }], trucks: [{ idx: [rowIndex...], plate, driver: { name, phone, idCard } | null }] }
  function render(b, doc) {
    const d = doc || document;
    const trucks = b.trucks || [];
    const COLS = measureCols(b, trucks, d);
    const nRows = trucks.reduce((n, t) => n + t.idx.length, 0);
    const W = COLS.reduce((a, c) => a + c, 0), H = HEAD_H + nRows * ROW_H;
    const info = infoLayout(b, d, W);
    const CW = Math.max(W, info.w);   // ความกว้างภาพ (ถ้าหัวภาพยาวกว่าตาราง ขยายภาพ ไม่ตัดข้อความ)
    const cv = d.createElement('canvas');
    cv.width = (CW + PAD * 2) * SCALE; cv.height = (H + info.h + PAD * 2) * SCALE;
    const ctx = cv.getContext('2d');
    ctx.scale(SCALE, SCALE);
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, CW + PAD * 2, H + info.h + PAD * 2);
    ctx.translate(PAD, PAD);
    // วาดหัวภาพ แล้วเลื่อนลงมาวาดตาราง
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    info.lines.forEach((line, li) => {
      let x = 0;
      const y = li * LINE_H + LINE_H / 2;
      line.forEach((it) => {
        ctx.font = `15px ${FONT}`; ctx.fillStyle = '#555';
        ctx.fillText(it[0] + ':', x, y);
        x += ctx.measureText(it[0] + ':').width + 6;
        ctx.font = `700 16px ${FONT}`; ctx.fillStyle = '#000';
        ctx.fillText(it[1], x, y);
        x += ctx.measureText(it[1]).width + GAP;
      });
    });
    ctx.translate(0, info.h);
    const X = [0]; COLS.forEach((c) => X.push(X[X.length - 1] + c));   // X[i] = ขอบซ้ายของคอลัมน์ i

    // ข้อความกึ่งกลางช่อง: ถ้ายาวเกินช่องให้ลดขนาดตัวอักษรลงจนพอดี (ไม่ต่ำกว่า 11px)
    // (ถ้ายาวเกินช่อง: 1) ลดขนาดตัวอักษร ไม่ต่ำกว่า 12px 2) ยังไม่พอ ตัดเป็น 2 บรรทัดที่ช่องว่าง 3) ยังไม่พอ ตัดท้ายด้วย …)
    const text = (s, x0, x1, y0, y1, bold, px) => {
      s = String(s == null ? '' : s);
      if (!s) return;
      const maxW = x1 - x0 - 12, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2 + 1, MIN = 12;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#000';
      const setFont = (size) => { ctx.font = `${bold ? '700 ' : ''}${size}px ${FONT}`; };
      const w = (t) => ctx.measureText(t).width;
      const clip = (t) => { while (t.length > 1 && w(t + '…') > maxW) t = t.slice(0, -1); return t + '…'; };
      let size = px || 15;
      for (; size > MIN; size--) { setFont(size); if (w(s) <= maxW) break; }
      setFont(size);
      if (w(s) <= maxW) { ctx.fillText(s, cx, cy); return; }
      const parts = s.split(/\s+/);
      if (parts.length > 1 && y1 - y0 >= ROW_H) {
        const mid = Math.ceil(parts.length / 2), lines = [parts.slice(0, mid).join(' '), parts.slice(mid).join(' ')];
        setFont(13);
        lines.forEach((ln, i) => ctx.fillText(w(ln) <= maxW ? ln : clip(ln), cx, cy + (i ? 9 : -9)));
        return;
      }
      ctx.fillText(clip(s), cx, cy);
    };

    // หัวตาราง
    ctx.fillStyle = '#FFC000'; ctx.fillRect(0, 0, W, HEAD_H);
    const heads = [['No.', 0, 1], ['PACKING NO.', 1, 2], ['HAWB', 2, 3], ['Total', 3, 4], ['Truck', 4, 6], ['Driver', 6, 7], ['Tel.', 7, 8], ['ID card number', 8, 9]];
    heads.forEach(([t, a, c]) => text(t, X[a], X[c], 0, HEAD_H, true, 15));

    // ข้อมูล: 1 คัน = หลายแถว (HAWB) ช่อง No./Truck/Driver/Tel./ID ผสานแนวตั้ง
    let y = HEAD_H;
    const blocks = [];
    trucks.forEach((t, n) => {
      const h = t.idx.length * ROW_H, d0 = t.driver || {};
      blocks.push({ y, h });
      t.idx.forEach((ri, k) => {
        const row = b.rows[ri], y0 = y + k * ROW_H, y1 = y0 + ROW_H;
        text(row.packing, X[1], X[2], y0, y1, false, 15);
        text(row.hawb, X[2], X[3], y0, y1, false, 15);
        text(row.ctn == null || row.ctn === '' ? '' : row.ctn, X[3], X[4], y0, y1, false, 15);
      });
      text(n + 1, X[0], X[1], y, y + h, false, 15);
      text(t.plate || '', X[4], X[5], y, y + h, false, 15);
      text(b.province || '', X[5], X[6], y, y + h, false, 15);
      text(d0.name || '', X[6], X[7], y, y + h, true, 15);
      text(d0.phone || '', X[7], X[8], y, y + h, false, 15);
      text(root.BookingExport ? root.BookingExport.fmtId(d0.idCard) : (d0.idCard || ''), X[8], X[9], y, y + h, false, 15);
      y += h;
    });

    // เส้นตาราง: เส้นทึบรอบนอก/คั่นหัว/คั่นคัน · เส้นประคั่นแถว HAWB ภายในคันเดียวกัน (เฉพาะคอลัมน์ PACKING/HAWB/Total)
    ctx.strokeStyle = '#000'; ctx.lineWidth = 1; ctx.setLineDash([]);
    const line = (x0, y0, x1, y1) => { ctx.beginPath(); ctx.moveTo(x0 + 0.5, y0 + 0.5); ctx.lineTo(x1 + 0.5, y1 + 0.5); ctx.stroke(); };
    ctx.strokeRect(0.5, 0.5, W, H);
    line(0, HEAD_H, W, HEAD_H);
    X.forEach((x, i) => { if (i === 0 || i === X.length - 1) return; line(x, i === 5 ? HEAD_H : 0, x, H); });   // เส้นแบ่ง Truck ในหัวตาราง (คอลัมน์ 5) ไม่ตัดผ่านหัวที่ผสาน
    blocks.forEach((bl) => line(0, bl.y, W, bl.y));
    ctx.setLineDash([2, 2]);
    trucks.forEach((t, i) => { for (let k = 1; k < t.idx.length; k++) line(X[1], blocks[i].y + k * ROW_H, X[4], blocks[i].y + k * ROW_H); });
    ctx.setLineDash([]);
    return cv;
  }

  function toBlob(b, doc) {
    const cv = render(b, doc);
    return new Promise((res, rej) => cv.toBlob((x) => (x ? res(x) : rej(new Error('สร้างไฟล์ภาพไม่ได้'))), 'image/png'));
  }

  const api = { render, toBlob };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BookingImage = api;
})(this);
