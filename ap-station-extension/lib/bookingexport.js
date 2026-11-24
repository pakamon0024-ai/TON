// ส่งออกตารางจองรถเป็น .xlsx ตามแบบ "งานสนามบิน-DHL": No. · วันที่ · PACKING NO. · HAWB · Total · Truck · Driver · Tel. · ID card number · งานคุณ
// ต้องโหลด lib/xlsxwriter.js ก่อน
(function (root) {
  const OWNER_HEAD = 'งานคุณ';
  const thDate = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); return m ? `${m[3]}/${m[2]}/${+m[1] + 543}` : ''; };
  // 13 หลัก → 1 2345 67890 12 3 (รูปแบบเดียวกับตัวอย่าง)
  const fmtId = (v) => { const d = String(v || '').replace(/\D/g, ''); return d.length === 13 ? `${d[0]} ${d.slice(1, 5)} ${d.slice(5, 10)} ${d.slice(10, 12)} ${d[12]}` : String(v || ''); };

  // b = { date, title, province, rows: [{ hawb, packing, ctn }], trucks: [{ idx: [rowIndex...], total, owner, plate, driver: { name, phone, idCard } | null }] }
  //   (b.owner ใช้เป็นค่าสำรองเมื่อคันไม่มี owner)
  function build(b) {
    const wb = XlsxWriter.create();
    const BLACK = '000000';
    const hdr = wb.style({ bold: true, fill: 'FFC000', border: true, borderColor: BLACK, h: 'center', v: 'center', wrap: true, sz: 11 });
    const title = wb.style({ color: 'FF0000', sz: 12 });
    const box = (extra) => wb.style({ border: true, borderColor: BLACK, h: 'center', v: 'center', sz: 11, ...(extra || {}) });
    // แถวข้อมูลภายในคันเดียวกัน: ขอบบน/ล่างเป็นเส้นประบาง ขอบคันเป็นเส้นทึบ (เหมือนตัวอย่าง)
    const inner = (first, last, extra) => wb.style({ border: { left: 'thin', right: 'thin', top: first ? 'thin' : 'hair', bottom: last ? 'thin' : 'hair' }, borderColor: BLACK, h: 'center', v: 'center', sz: 11, ...(extra || {}) });

    const ws = wb.sheet('การจองรถ');
    ws.cols([6, 13, 16, 15, 9, 11, 13, 22, 16, 22, 14]);
    ws.set(0, 1, b.title || '', title);
    ws.rowHeight(0, 20);
    ['No.', 'วันที่', 'PACKING NO.', 'HAWB', 'Total'].forEach((t, c) => ws.set(1, c, t, hdr));
    ws.set(1, 5, 'Truck', hdr); ws.merge(1, 5, 1, 6, hdr);
    ['Driver', 'Tel.', 'ID card number', OWNER_HEAD].forEach((t, i) => ws.set(1, 7 + i, t, hdr));
    ws.rowHeight(1, 24);

    let r = 2;
    const dateTxt = thDate(b.date);
    const blocks = [];   // ช่วงแถวของแต่ละงานคุณ (ช่อง "งานคุณ" ผสานเป็นช่วง ๆ) — คันที่ส่งมาต้องเรียงติดกันตามงานคุณ
    (b.trucks || []).forEach((t, n) => {
      const r0 = r, r1 = r + t.idx.length - 1;
      const own = t.owner != null ? t.owner : (b.owner || '');
      if (blocks.length && blocks[blocks.length - 1].owner === own) blocks[blocks.length - 1].r1 = r1; else blocks.push({ owner: own, r0, r1 });
      t.idx.forEach((ri, k) => {
        const row = b.rows[ri], first = k === 0, last = k === t.idx.length - 1;
        ws.set(r, 1, dateTxt, inner(first, last));
        // เลขล้วน ≤15 หลักเก็บเป็นตัวเลข (ไม่ขึ้นสามเหลี่ยมเขียว "ตัวเลขเก็บเป็นข้อความ") เลขอื่นเก็บเป็นข้อความ
        const idCell = (v) => (/^\d{1,15}$/.test(v || '') ? Number(v) : (v || ''));
        ws.set(r, 2, idCell(row.packing), inner(first, last, { numFmt: '0' }));
        ws.set(r, 3, idCell(row.hawb), inner(first, last, { numFmt: '0' }));
        ws.set(r, 4, row.ctn == null || row.ctn === '' ? '' : Number(row.ctn), inner(first, last, { numFmt: '0' }));
        ws.rowHeight(r, 21);
        r++;
      });
      const d = t.driver || {};
      ws.set(r0, 0, n + 1, box({ numFmt: '0' })); ws.merge(r0, 0, r1, 0, box());
      ws.set(r0, 5, t.plate || '', box()); ws.merge(r0, 5, r1, 5, box());
      ws.set(r0, 6, b.province || '', box()); ws.merge(r0, 6, r1, 6, box());
      ws.set(r0, 7, d.name || '', box({ bold: true })); ws.merge(r0, 7, r1, 7, box({ bold: true }));
      ws.set(r0, 8, d.phone || '', box()); ws.merge(r0, 8, r1, 8, box());
      ws.set(r0, 9, fmtId(d.idCard), box()); ws.merge(r0, 9, r1, 9, box());
    });
    // งานคุณ: ผสานตามช่วงของแต่ละงานคุณ
    blocks.forEach((k) => { ws.set(k.r0, 10, k.owner, box({ bold: true })); ws.merge(k.r0, 10, k.r1, 10, box({ bold: true })); });
    return wb.toBytes();
  }

  // แบบย่อ: No. · PACKING NO. · HAWB · Total · Truck (ทะเบียน | จังหวัด) · Driver · Tel. · ID card number
  // ไม่มีหัวเรื่อง ไม่มีคอลัมน์วันที่/งานคุณ (ตามตัวอย่างที่ลูกค้าใช้) · รับข้อมูลรูปแบบเดียวกับ build()
  function buildCompact(b) {
    const wb = XlsxWriter.create();
    const BLACK = '000000';
    const hdr = wb.style({ bold: true, fill: 'FFC000', border: true, borderColor: BLACK, h: 'center', v: 'center', wrap: true, sz: 11 });
    const box = (extra) => wb.style({ border: true, borderColor: BLACK, h: 'center', v: 'center', sz: 11, ...(extra || {}) });
    const inner = (first, last, extra) => wb.style({ border: { left: 'thin', right: 'thin', top: first ? 'thin' : 'hair', bottom: last ? 'thin' : 'hair' }, borderColor: BLACK, h: 'center', v: 'center', sz: 11, ...(extra || {}) });
    const idCell = (v) => (/^\d{1,15}$/.test(v || '') ? Number(v) : (v || ''));

    const ws = wb.sheet('การจองรถ');
    ws.cols([6, 16, 15, 9, 11, 13, 22, 16, 22]);
    ['No.', 'PACKING NO.', 'HAWB', 'Total'].forEach((t, c) => ws.set(0, c, t, hdr));
    ws.set(0, 4, 'Truck', hdr); ws.merge(0, 4, 0, 5, hdr);
    ['Driver', 'Tel.', 'ID card number'].forEach((t, i) => ws.set(0, 6 + i, t, hdr));
    ws.rowHeight(0, 24);

    let r = 1;
    (b.trucks || []).forEach((t, n) => {
      const r0 = r, r1 = r + t.idx.length - 1, d = t.driver || {};
      t.idx.forEach((ri, k) => {
        const row = b.rows[ri], first = k === 0, last = k === t.idx.length - 1;
        ws.set(r, 1, idCell(row.packing), inner(first, last, { numFmt: '0' }));
        ws.set(r, 2, idCell(row.hawb), inner(first, last, { numFmt: '0' }));
        ws.set(r, 3, row.ctn == null || row.ctn === '' ? '' : Number(row.ctn), inner(first, last, { numFmt: '0' }));
        ws.rowHeight(r, 21);
        r++;
      });
      ws.set(r0, 0, n + 1, box({ numFmt: '0' })); ws.merge(r0, 0, r1, 0, box());
      ws.set(r0, 4, t.plate || '', box()); ws.merge(r0, 4, r1, 4, box());
      ws.set(r0, 5, b.province || '', box()); ws.merge(r0, 5, r1, 5, box());
      ws.set(r0, 6, d.name || '', box({ bold: true })); ws.merge(r0, 6, r1, 6, box({ bold: true }));
      ws.set(r0, 7, d.phone || '', box()); ws.merge(r0, 7, r1, 7, box());
      ws.set(r0, 8, fmtId(d.idCard), box()); ws.merge(r0, 8, r1, 8, box());
    });
    return wb.toBytes();
  }

  // ใบแจ้งรถเข้า (Driver Name / Role / Contact / Company / Last 4 digit ID / Truck Type / Plate): ตารางแยกต่อคัน คั่นด้วยบรรทัด "เลขซิล : ..."
  // b = { date, dateTo?, truckType, company, role, trucks: [{ plate, seal, driver: { name, phone, idCard } | null }] } · Date To = Date From ถ้าไม่ระบุ
  function buildAccess(b) {
    const wb = XlsxWriter.create();
    const BLACK = '000000';
    const hdr = wb.style({ bold: true, fill: 'E7E6E6', border: true, borderColor: BLACK, h: 'center', v: 'center', wrap: true, sz: 11 });
    const box = (extra) => wb.style({ border: true, borderColor: BLACK, h: 'center', v: 'center', wrap: true, sz: 11, ...(extra || {}) });
    const note = wb.style({ sz: 11, h: 'left', v: 'center' });
    const ws = wb.sheet('ใบแจ้งรถเข้า');
    ws.cols([6, 12, 12, 26, 24, 16, 22, 16, 12, 14]);
    const from = thDate(b.date), to = thDate(b.dateTo || b.date);
    const HEAD = ['No.', 'Date From', 'Date To', 'Driver Name', 'Role (Driver, Visitor)', 'Contact no.', 'Company', 'Last 4 digit ID', 'Truck / Car Type', 'Truck / Car Plate'];
    let r = 0;
    (b.trucks || []).forEach((t, n) => {
      const d = t.driver || {};
      const id = String(d.idCard || '').replace(/\D/g, '');
      HEAD.forEach((h, c) => ws.set(r, c, h, hdr));
      ws.rowHeight(r, 48);
      const row = [n + 1, from, to, d.name || '', b.role || 'Driver', d.phone || '', b.company || 'Expeditors | Thailand', id.length >= 4 ? id.slice(-4) : '', b.truckType || '6W', t.plate || ''];
      row.forEach((v, c) => ws.set(r + 1, c, v, box(c === 0 ? { bold: true, numFmt: '0' } : c === 3 ? { bold: true } : c === 7 ? { numFmt: '@' } : {})));
      ws.rowHeight(r + 1, 36);
      ws.set(r + 2, 0, 'เลขซิล : ' + (t.seal || ''), note); ws.merge(r + 2, 0, r + 2, 5, note);
      ws.rowHeight(r + 2, 22);
      r += 4;   // เว้น 1 แถวระหว่างตาราง
    });
    if (!(b.trucks || []).length) ws.set(0, 0, '', note);
    return wb.toBytes();
  }

  const api = { build, buildCompact, buildAccess, thDate, fmtId };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BookingExport = api;
})(this);
