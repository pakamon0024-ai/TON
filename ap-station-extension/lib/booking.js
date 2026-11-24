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

  // ค่า PACKING/INV: ถ้าเป็นเลขล้วน (OCR อาจสลับตัวอักษรกับเลข) → แก้เป็นเลข · ถ้าเป็นตัวอักษรผสมเลข (เช่น MN60001TAF) → เก็บตามจริงเป็นตัวพิมพ์ใหญ่
  const packVal = (s) => (isDigitLike(s) ? digitsOf(s) : String(s == null ? '' : s).toUpperCase().replace(/[^A-Z0-9\-_/]/g, ''));
  const isAlnumPack = (v) => /[A-Z]/.test(String(v || ''));

  // lines = [{ words: [{ text, conf, x0, y0, x1, y1 }] }] (เรียงตามบรรทัดบนลงล่าง)
  function parseLines(lines) {
    // ชื่อหัวคอลัมน์ที่ลูกค้าใช้ต่างกัน: HAWB = WAYBILL_NUMBER · CTN = PALLET (ตัวเดียวกัน) · PACKING NO. = INV NO.
    const RE_HAWB = /^(hawb|waybill)/i, RE_CTN = /^(ctns?|pallets?)$/i, RE_PACK = /^(packing|inv(oice)?)\b/i;
    const hdrIdx = lines.findIndex((l) => l.words.some((w) => RE_CTN.test(w.text)) && l.words.some((w) => RE_HAWB.test(w.text) || RE_PACK.test(w.text)));
    let cols = null;
    if (hdrIdx >= 0) {
      const ws = lines[hdrIdx].words;
      const pick = (re) => ws.find((w) => re.test(w.text));
      const h = pick(RE_HAWB), c = pick(RE_CTN), p = pick(RE_PACK);
      // หัวคอลัมน์ที่ OCR แยกเป็น 2 คำ ("PACKING"+"NO." / "WAYBILL_"+"NUMBER") → ใช้กึ่งกลางของทั้งสองคำรวมกัน
      const nextOf = (w, re) => w && ws.find((x) => x !== w && re.test(x.text) && x.x0 >= w.x1 - 2 && x.x0 - w.x1 < Math.max(40, w.x1 - w.x0));
      const hNext = nextOf(h, /^(number|no\.?|#)$/i), pNext = nextOf(p, /^(no\.?|number)$/i);
      if (h && c && p) {
        cols = { hawb: hNext ? (h.x0 + hNext.x1) / 2 : cx(h), ctn: cx(c), packing: pNext ? (p.x0 + pNext.x1) / 2 : cx(p) };
        // ขอบเขตแนวนอนของแต่ละคอลัมน์ = กึ่งกลางระหว่างหัวคอลัมน์ข้างเคียง (ไม่หยิบเลขจากคอลัมน์ข้างเคียง เช่น G.W. ที่อยู่ติดกับ CTN)
        const own = new Set([h, p, hNext, pNext].filter(Boolean));
        const centers = [...ws.filter((w) => !own.has(w)).map(cx), cols.hawb, cols.packing].sort((a, b) => a - b);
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
      // เลขอ้างอิงที่เป็นตัวอักษรผสมตัวเลข เช่น INV NO. "MN60001TAF" (ต้องมีทั้งตัวอักษรและตัวเลข ไม่ใช่เลขล้วน)
      const alnumTok = (w) => { const t = String(w.text).replace(/[^A-Za-z0-9\-_/]/g, ''); return t.length >= 4 && t.length <= 25 && /\d/.test(t) && /[A-Za-z]/.test(t) && !isDigitLike(w.text); };
      const packTok = (w) => longNum(w) || alnumTok(w);
      let hw, cw, pw;
      if (cols) {
        const near = (list, x, [lo, hi]) => list.filter((w) => cx(w) >= lo && cx(w) <= hi).sort((a, b) => Math.abs(cx(a) - x) - Math.abs(cx(b) - x))[0];
        hw = near(ws.filter(longNum), cols.hawb, cols.bound.hawb);
        pw = near(ws.filter(packTok), cols.packing, cols.bound.packing);
        cw = near(ws.filter(smallNum), cols.ctn, cols.bound.ctn);
      } else {
        const nums = ws.filter(longNum);
        hw = nums[0];
        pw = hw ? ws.slice(ws.indexOf(hw) + 1).filter(packTok).pop() || null : null;
        const pk = ws.findIndex((w) => /^(plt|pkg|ctns?|box|pcs|pallet)$/i.test(w.text));
        cw = pk > 0 && smallNum(ws[pk - 1]) ? ws[pk - 1] : ws.slice(ws.indexOf(hw) + 1).find(smallNum);
      }
      if (!hw && !pw) continue;   // ไม่ใช่บรรทัดข้อมูล
      if (!hw) continue;
      rows.push({
        hawb: digitsOf(hw.text), packing: pw ? packVal(pw.text) : '',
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
    if (f === 'packing' && isAlnumPack(r[f])) return /^(?=.*\d)[A-Z0-9][A-Z0-9\-_/]{3,24}$/.test(r[f]);   // ตัวอักษรผสมเลข: ไม่เทียบความยาวกับแถวอื่น
    const L = modalLen(rows, f);
    return !!r[f] && /^\d+$/.test(r[f]) && (!L || r[f].length === L);
  }
  function refineTargets(rows) {
    const t = [];
    rows.forEach((r, i) => ['hawb', 'ctn', 'packing'].forEach((f) => {
      if (r.box[f] && (r.conf[f] < CONF_REFINE || !validField(rows, r, f))) t.push({ row: i, field: f, box: r.box[f], alnum: f === 'packing' && isAlnumPack(r[f]) });   // alnum = อ่านซ้ำแบบอนุญาตตัวอักษร A-Z ด้วย
    }));
    return t;
  }
  // ผลอ่านซ้ำ (เฉพาะตัวเลข) → ใส่กลับถ้าได้ค่าที่ใช้ได้
  // ถ้าค่าเดิมใช้ได้อยู่แล้วแต่อ่านซ้ำได้ไม่ตรงกัน → ใช้ค่าอ่านซ้ำ แต่ติดธง "ตรวจ" ให้คนยืนยัน (ไม่ปล่อยผ่านเงียบ ๆ)
  // ลงคะแนนผลอ่านซ้ำหลายวิธี (ใช้กับ INV แบบตัวอักษรผสมเลข) → { value, agree, total } · ค่าที่ซ้ำมากที่สุดชนะ เสมอกันเลือกอันที่มาก่อน · ไม่มีผลที่ใช้ได้ = null
  function voteText(texts) {
    const c = new Map();
    (texts || []).map((t) => String(t || '').toUpperCase().replace(/[^A-Z0-9\-_/]/g, '')).filter((t) => t.length >= 4 && /\d/.test(t)).forEach((t) => c.set(t, (c.get(t) || 0) + 1));
    let best = null;
    for (const [t, n] of c) if (!best || n > best.n) best = { t, n };
    return best ? { value: best.t, agree: best.n, total: (texts || []).length } : null;
  }
  // uncertain = true → ติดธง "ตรวจ" แม้ค่าที่ได้จะใช้ได้ (เช่น ผลลงคะแนนไม่เป็นเอกฉันท์)
  function applyRefine(r, field, text, rows, uncertain) {
    let next;
    if (field === 'ctn') next = parseCtn(text);
    else if (field === 'packing' && isAlnumPack(r.packing)) {   // INV แบบตัวอักษรผสมเลข: เก็บ A-Z 0-9 - _ /
      const a = String(text || '').toUpperCase().replace(/[^A-Z0-9\-_/]/g, '');
      next = a.length >= 4 && /\d/.test(a) ? a : null;
    } else next = String(text || '').replace(/\D/g, '') || null;
    if (next == null) return false;
    const before = r[field], wasValid = rows ? validField(rows, r, field) : !!before;
    if ((wasValid && before !== next) || uncertain) r.conflict = Object.assign(r.conflict || {}, { [field]: true });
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

  // INV แบบตัวอักษรผสมเลข: OCR มักแทรกตัวอักษรเกินมา 1 ตัว (เช่น MN60001TAF อ่านเป็น MNG60001TAF)
  // ถ้ามีแถวที่ยาวกว่าความยาวส่วนใหญ่ 1 ตัว และ OCR ไม่มั่นใจ (conf < 85) → ลองตัดทีละตัว เลือกแบบที่ตรงกับแถวอื่นมากที่สุด (ตรงอย่างน้อยครบ L-3 ตำแหน่ง) · ติดธง "fixed" ให้ตรวจ
  function repairAlnumLength(rows) {
    const idx = rows.map((r, i) => i).filter((i) => isAlnumPack(rows[i].packing));
    if (idx.length < 2) return;
    const cnt = new Map();
    idx.forEach((i) => { const L = rows[i].packing.length; cnt.set(L, (cnt.get(L) || 0) + 1); });
    const top = Math.max(...cnt.values());
    const lens = [...cnt.entries()].filter(([, n]) => n === top).map(([L]) => L);
    // ความยาวอ้างอิง: ที่พบมากสุด · เสมอกัน → ความยาวของแถวที่ OCR มั่นใจที่สุด
    const L = lens.length === 1 ? lens[0] : rows[idx.slice().sort((a, b) => rows[b].conf.packing - rows[a].conf.packing)[0]].packing.length;
    const refs = idx.filter((i) => rows[i].packing.length === L);
    if (!refs.length) return;
    const match = (a, b) => { let n = 0; for (let k = 0; k < Math.min(a.length, b.length); k++) if (a[k] === b[k]) n++; return n; };
    for (const i of idx) {
      const r = rows[i], s = r.packing;
      if (s.length !== L + 1 || r.conf.packing >= 85) continue;
      let best = null;
      for (let k = 0; k < s.length; k++) {
        const cand = s.slice(0, k) + s.slice(k + 1);
        const score = Math.max(...refs.map((j) => match(cand, rows[j].packing)));
        if (!best || score > best.score) best = { cand, score };
      }
      if (best && best.score >= L - 3) { r.orig.packing = s; r.packing = best.cand; r.flags.packing = 'fixed'; }
    }
  }

  // ติดธงเตือนแต่ละช่อง: ok / fixed (แก้จากลำดับ) / low (ไม่มั่นใจ) / bad (รูปแบบผิดหรือไม่พบ)
  function finalize(rows) {
    ['hawb', 'packing'].forEach((f) => repairSequence(rows, f));
    repairAlnumLength(rows);
    rows.forEach((r) => {
      ['hawb', 'packing', 'ctn'].forEach((f) => {
        if (r.flags[f] === 'fixed') return;
        if (!validField(rows, r, f)) r.flags[f] = 'bad';
        else if (r.conflict?.[f]) r.flags[f] = 'low';
        // INV ตัวอักษรผสมเลข: อ่านซ้ำแล้วได้ค่าเดิมก็ยังไม่ใช่หลักฐานว่าถูก (OCR อาจผิดซ้ำ ๆ) → ถ้าตอนแรกไม่มั่นใจ ต้องเตือนเสมอ
        else if ((!r.refined?.[f] || (f === 'packing' && isAlnumPack(r[f]))) && r.conf[f] < 85) r.flags[f] = 'low';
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

  const api = { CAP, parseLines, parseCtn, refineTargets, applyRefine, voteText, finalize, groupTrucks, digitsOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Booking = api;
})(this);
