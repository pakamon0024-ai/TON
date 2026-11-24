// ตารางจองรถจากภาพตารางลูกค้า: แยกช่อง HAWB# / CTN / PACKING NO. จากผล OCR แล้วจัดกลุ่มเป็นคันละไม่เกิน 12 CTN
// ฟังก์ชันล้วน (ไม่แตะ DOM/OCR) ทดสอบด้วย node ได้
(function (root) {
  const CAP = 12;   // 1 คัน = CTN รวมไม่เกิน 12

  // ตัวอักษรที่ OCR มักอ่านสลับกับเลข → เลข แล้วเก็บเฉพาะหลัก
  const digitsOf = (s) => String(s == null ? '' : s).replace(/[Oo]/g, '0').replace(/[lI|!]/g, '1').replace(/S/g, '5').replace(/B/g, '8').replace(/\D/g, '');
  const isDigitLike = (s) => { const t = String(s || '').trim(); return t.length > 0 && digitsOf(t).length >= t.length * 0.8; };
  const cx = (w) => (w.x0 + w.x1) / 2;
  const boxOf = (w) => ({ x0: w.x0, y0: w.y0, x1: w.x1, y1: w.y1 });

  // ค่า CTN จากข้อความในช่อง: รองรับ "6" · "1.00" / "1,00" (ตารางบางแบบมีทศนิยม) · "100" (OCR ทำจุดหาย) · มีวงเล็บ/ขีดติดมา → เลขจำนวนเต็ม
  // ได้เลขไม่ใช่จำนวนเต็ม (เช่น 1.5) คืนตามจริงเพื่อให้ถูกตรวจว่าผิดรูปแบบ · ไม่ใช่เลข/ยาวเกิน → null
  function parseCtn(text) {
    const t = String(text == null ? '' : text).replace(/[\[\]|()\s]/g, '').replace(',', '.');
    if (/^\d{1,2}(\.\d{1,3})?$/.test(t)) return Number(t);
    if (/^[1-9]00$/.test(t)) return Number(t[0]);
    if (isDigitLike(t)) { const d = digitsOf(t); if (d && d.length <= 2) return Number(d); }
    return null;
  }

  // lines = [{ words: [{ text, conf, x0, y0, x1, y1 }] }] (เรียงตามบรรทัดบนลงล่าง)
  function parseLines(lines) {
    // ชื่อหัวคอลัมน์ที่ลูกค้าใช้ต่างกัน: CTN = PALLET (ตัวเดียวกัน) · PACKING NO. = INV
    const RE_HAWB = /^hawb/i, RE_CTN = /^(ctns?|pallets?)$/i, RE_PACK = /^(packing|inv(oice)?)\b/i;
    const hdrIdx = lines.findIndex((l) => l.words.some((w) => RE_CTN.test(w.text)) && l.words.some((w) => RE_HAWB.test(w.text) || RE_PACK.test(w.text)));
    let cols = null;
    if (hdrIdx >= 0) {
      const ws = lines[hdrIdx].words;
      const pick = (re) => ws.find((w) => re.test(w.text));
      const h = pick(RE_HAWB), c = pick(RE_CTN), p = pick(RE_PACK);
      const no = p && ws.find((w) => /^no\.?$/i.test(w.text) && w.x0 > p.x0 && w.x0 - p.x1 < (p.x1 - p.x0));
      if (h && c && p) {
        cols = { hawb: cx(h), ctn: cx(c), packing: no ? (p.x0 + no.x1) / 2 : cx(p) };
        // ขอบเขตแนวนอนของแต่ละคอลัมน์ = กึ่งกลางระหว่างหัวคอลัมน์ข้างเคียง (ไม่หยิบเลขจากคอลัมน์ข้างเคียง เช่น G.W. ที่อยู่ติดกับ CTN)
        const centers = ws.filter((w) => w !== no).map(cx).sort((a, b) => a - b);
        const bounds = (x) => {
          const lo = centers.filter((v) => v < x - 1).pop(), hi = centers.find((v) => v > x + 1);
          return [lo == null ? -Infinity : (lo + x) / 2, hi == null ? Infinity : (x + hi) / 2];
        };
        cols.bound = { hawb: bounds(cols.hawb), ctn: bounds(cols.ctn), packing: bounds(cols.packing) };
      }
    }
    const rows = [];
    for (let i = hdrIdx + 1; i < lines.length; i++) {
      const ws = lines[i].words;
      const longNum = (w) => isDigitLike(w.text) && digitsOf(w.text).length >= 8 && digitsOf(w.text).length <= 12;
      const smallNum = (w) => parseCtn(w.text) != null && String(w.text).replace(/[\[\]|()\s]/g, '').length <= 5;
      let hw, cw, pw;
      if (cols) {
        const near = (list, x, [lo, hi]) => list.filter((w) => cx(w) >= lo && cx(w) <= hi).sort((a, b) => Math.abs(cx(a) - x) - Math.abs(cx(b) - x))[0];
        hw = near(ws.filter(longNum), cols.hawb, cols.bound.hawb);
        pw = near(ws.filter(longNum), cols.packing, cols.bound.packing);
        cw = near(ws.filter(smallNum), cols.ctn, cols.bound.ctn);
      } else {
        const nums = ws.filter(longNum);
        hw = nums[0]; pw = nums.length > 1 ? nums[nums.length - 1] : null;
        const pk = ws.findIndex((w) => /^(plt|pkg|ctns?|box|pcs|pallet)$/i.test(w.text));
        cw = pk > 0 && smallNum(ws[pk - 1]) ? ws[pk - 1] : ws.slice(ws.indexOf(hw) + 1).find(smallNum);
      }
      if (!hw && !pw) continue;   // ไม่ใช่บรรทัดข้อมูล
      if (!hw) continue;
      rows.push({
        hawb: digitsOf(hw.text), packing: pw ? digitsOf(pw.text) : '',
        ctn: cw ? parseCtn(cw.text) : null,
        conf: { hawb: hw.conf, packing: pw ? pw.conf : 0, ctn: cw ? cw.conf : 0 },
        box: { hawb: boxOf(hw), packing: pw ? boxOf(pw) : null, ctn: cw ? boxOf(cw) : null },
        flags: {}, orig: {}
      });
    }
    return { rows, hasHeader: !!cols };
  }

  // ช่องไหนควรอ่านซ้ำ (ครอบตัดช่องเดียวแล้ว OCR เฉพาะตัวเลข): ความเชื่อมั่นต่ำหรือรูปแบบผิด
  const CONF_REFINE = 92;
  function modalLen(rows, f) {
    const c = new Map();
    rows.forEach((r) => { if (r[f]) c.set(String(r[f]).length, (c.get(String(r[f]).length) || 0) + 1); });
    return [...c.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || 0;
  }
  function validField(rows, r, f) {
    if (f === 'ctn') return Number.isInteger(r.ctn) && r.ctn >= 1 && r.ctn <= CAP;
    const L = modalLen(rows, f);
    return !!r[f] && /^\d+$/.test(r[f]) && (!L || r[f].length === L);
  }
  function refineTargets(rows) {
    const t = [];
    rows.forEach((r, i) => ['hawb', 'ctn', 'packing'].forEach((f) => {
      if (r.box[f] && (r.conf[f] < CONF_REFINE || !validField(rows, r, f))) t.push({ row: i, field: f, box: r.box[f] });
    }));
    return t;
  }
  // ผลอ่านซ้ำ (เฉพาะตัวเลข) → ใส่กลับถ้าได้ค่าที่ใช้ได้
  // ถ้าค่าเดิมใช้ได้อยู่แล้วแต่อ่านซ้ำได้ไม่ตรงกัน → ใช้ค่าอ่านซ้ำ แต่ติดธง "ตรวจ" ให้คนยืนยัน (ไม่ปล่อยผ่านเงียบ ๆ)
  function applyRefine(r, field, text, rows) {
    const d = String(text || '').replace(/\D/g, '');
    if (!d) return false;
    const next = field === 'ctn' ? parseCtn(text) : d;
    if (next == null) return false;
    const before = r[field], wasValid = rows ? validField(rows, r, field) : !!before;
    if (wasValid && before !== next) r.conflict = Object.assign(r.conflict || {}, { [field]: true });
    r.orig[field] = before; r[field] = next;
    r.refined = Object.assign(r.refined || {}, { [field]: true });
    return true;
  }

  // เลขเรียงกัน (+1) ในตารางจอง: ถ้าแถวก่อน/หลังต่อเนื่องกันพอดี (ห่าง 2) แต่แถวกลางไม่ใช่ → แก้เป็นค่าตรงกลาง
  function repairSequence(rows, f) {
    const num = (r) => (/^\d{6,15}$/.test(r[f] || '') ? Number(r[f]) : null);
    for (let i = 1; i < rows.length - 1; i++) {
      const p = num(rows[i - 1]), n = num(rows[i + 1]), v = num(rows[i]);
      if (p == null || n == null || n - p !== 2 || v === p + 1) continue;
      rows[i].orig[f] = rows[i][f]; rows[i][f] = String(p + 1); rows[i].flags[f] = 'fixed';
    }
  }

  // ติดธงเตือนแต่ละช่อง: ok / fixed (แก้จากลำดับ) / low (ไม่มั่นใจ) / bad (รูปแบบผิดหรือไม่พบ)
  function finalize(rows) {
    ['hawb', 'packing'].forEach((f) => repairSequence(rows, f));
    rows.forEach((r) => {
      ['hawb', 'packing', 'ctn'].forEach((f) => {
        if (r.flags[f] === 'fixed') return;
        if (!validField(rows, r, f)) r.flags[f] = 'bad';
        else if (r.conflict?.[f]) r.flags[f] = 'low';
        else if (!r.refined?.[f] && r.conf[f] < 85) r.flags[f] = 'low';
        else r.flags[f] = 'ok';
      });
    });
    return rows;
  }

  // จัดกลุ่มเป็นคัน: เรียงตามลำดับในตาราง สะสม CTN จนครบ cap แล้วขึ้นคันใหม่ · ถ้าแถวถัดไปทำให้เกิน cap ปิดคันเดิมแล้วเริ่มคันใหม่ (ไม่แบ่งแถวเดียวกัน)
  function groupTrucks(rows, cap) {
    const C = cap || CAP, trucks = [];
    let cur = { idx: [], total: 0 };
    const close = () => { if (cur.idx.length) trucks.push({ ...cur, status: cur.total === C ? 'full' : cur.total > C ? 'over' : 'partial' }); cur = { idx: [], total: 0 }; };
    rows.forEach((r, i) => {
      const c = Number(r.ctn) || 0;
      if (cur.idx.length && cur.total + c > C) close();
      cur.idx.push(i); cur.total += c;
      if (cur.total >= C) close();
    });
    close();
    return trucks;
  }

  const api = { CAP, parseLines, parseCtn, refineTargets, applyRefine, finalize, groupTrucks, digitsOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Booking = api;
})(this);
