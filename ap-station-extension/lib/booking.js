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

  // วันที่ (12/11/2026) และขนาดกล่อง (100*80*128) มีเลขครบ 8 หลักได้ แต่ไม่ใช่ HAWB/Packing
  const notRef = (t) => /^\D?0[689]\d[-\s]?\d{3}[-\s]?\d{4}\D?$|\d{1,2}\/\d{1,2}\/\d{2,4}|\d\s*[*×]\s*\d|\d\s*\([LWH]\)/i.test(t);
  const isRefNum = (w) => !notRef(w.text) && isDigitLike(w.text) && digitsOf(w.text).length >= 8 && digitsOf(w.text).length <= 12;
  // lines = [{ words: [{ text, conf, x0, y0, x1, y1 }] }] (เรียงตามบรรทัดบนลงล่าง)
  function parseLines(lines) {
    // ชื่อหัวคอลัมน์ที่ลูกค้าใช้ต่างกัน: HAWB = WAYBILL_NUMBER · CTN = PALLET (ตัวเดียวกัน) · PACKING NO. = INV NO.
    // ลูกค้าบางแบบเขียนจำนวนเป็น PLT หรือ QTY และเลข Packing เป็น PK/L (OCR อาจอ่าน / เป็น I, l, 1)
    const RE_HAWB = /^(hawb|waybill)/i, RE_CTN = /^(ctns?|pallets?|plts?|qty)$/i, RE_PACK = /^(packing|inv(oice)?\b|pk[\/\\|il1!]?l$|p\/l$)/i;
    const CTN_ORDER = [/^(ctns?|pallets?)$/i, /^plts?$/i, /^qty$/i];   // มีหลายคอลัมน์จำนวน → ใช้ CTN/PALLET ก่อน   // OCR อาจอ่านติดกันเป็น PACKINGNO.
    const RE_TOTAL = /^total$/i;   // ภาพแผนที่ทำเสร็จแล้ว (แบบเดียวกับที่ระบบส่งออก) ใช้ "Total" แทน CTN
    const hdrIdx = lines.findIndex((l) => l.words.some((w) => RE_CTN.test(w.text) || RE_TOTAL.test(w.text)) && l.words.some((w) => RE_HAWB.test(w.text) || RE_PACK.test(w.text)));
    let cols = null, header = null;
    if (hdrIdx >= 0) {
      const ws = lines[hdrIdx].words;
      const pick = (re) => ws.find((w) => re.test(w.text));
      const h = pick(RE_HAWB), c = pick(CTN_ORDER[0]) || pick(CTN_ORDER[1]) || pick(CTN_ORDER[2]) || pick(RE_TOTAL), p = pick(RE_PACK);
      // ตำแหน่งหัวคอลัมน์รถ/คนขับ (ถ้ามี) = ภาพแผนที่จัดคันแล้ว → อ่านทะเบียน/คนขับตามเส้นตารางต่อ
      const at = (re) => { const w = pick(re); return w ? cx(w) : null; };
      if (c) header = { total: cx(c), truck: at(/^t\w{1,2}ck$/i), driver: at(/^driver/i) };
      // หัวคอลัมน์ที่ OCR แยกเป็น 2 คำ ("PACKING"+"NO." / "WAYBILL_"+"NUMBER") → ใช้กึ่งกลางของทั้งสองคำรวมกัน
      const nextOf = (w, re) => w && ws.find((x) => x !== w && re.test(x.text) && x.x0 >= w.x1 - 2 && x.x0 - w.x1 < Math.max(40, w.x1 - w.x0));
      const hNext = nextOf(h, /^(number|no\.?|#)$/i), pNext = nextOf(p, /^(no\.?|number)$/i);
      let hx = h ? (hNext ? (h.x0 + hNext.x1) / 2 : cx(h)) : null, px = p ? (pNext ? (p.x0 + pNext.x1) / 2 : cx(p)) : null;
      if (c && (hx == null) !== (px == null)) {
        const known = hx == null ? px : hx, w0 = h || p, gap = Math.max(40, w0.x1 - w0.x0);
        const xs = lines.slice(hdrIdx + 1).flatMap((l) => l.words).filter((w) => isRefNum(w) && Math.abs(cx(w) - known) > gap).map(cx);
        // กลุ่มเลขที่อยู่ใกล้คอลัมน์ที่รู้ที่สุด = อีกคอลัมน์ (ตัดเลขคอลัมน์ไกล ๆ ทิ้ง)
        const near = xs.sort((a, b) => Math.abs(a - known) - Math.abs(b - known))[0];
        if (near != null) {
          const group = xs.filter((x) => Math.abs(x - near) <= gap).sort((a, b) => a - b), mid = group[Math.floor(group.length / 2)];
          if (hx == null) hx = mid; else px = mid;
        }
      }
      if (c && hx != null && px != null) {
        cols = { hawb: hx, ctn: cx(c), packing: px };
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
      const longNum = isRefNum;
      const smallNum = (w) => parseCtn(w.text) != null && String(w.text).replace(/[\[\]|()\s]/g, '').length <= 5;
      // เลขอ้างอิงที่เป็นตัวอักษรผสมตัวเลข เช่น INV NO. "MN60001TAF" (ต้องมีทั้งตัวอักษรและตัวเลข ไม่ใช่เลขล้วน)
      const alnumTok = (w) => { const t = String(w.text).replace(/[^A-Za-z0-9\-_/]/g, ''); return !notRef(w.text) && t.length >= 4 && t.length <= 25 && /\d/.test(t) && /[A-Za-z]/.test(t) && !isDigitLike(w.text); };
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
    if (!cols) orderByYear(rows);
    return { rows, hasHeader: !!cols, header: cols ? header : null };
  }

  const YEAR_REF = /^20[2-9]\d{7}$/;
  function orderByYear(rows) {
    // เส้นตารางมักถูกอ่านเป็น "1" นำหน้า (12026363759)
    const clean = (v) => (/^120[2-9]\d{7}$/.test(v || '') ? v.slice(1) : v || '');
    const count = (f) => rows.filter((r) => YEAR_REF.test(clean(r[f]))).length;
    const inHawb = count('hawb'), inPack = count('packing');
    if (!(inHawb > rows.length / 2 && inPack < inHawb)) return;
    rows.forEach((r) => {
      [r.hawb, r.packing] = [r.packing, clean(r.hawb)];
      [r.conf.hawb, r.conf.packing] = [r.conf.packing, r.conf.hawb];
      [r.box.hawb, r.box.packing] = [r.box.packing, r.box.hawb];
    });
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
  // แก้เฉพาะเมื่อค่าที่อ่านได้น่าสงสัยจริง (อ่านไม่มั่นใจ/อ่านซ้ำไม่ตรง/รูปแบบผิด) และต่างจากค่าตามลำดับไม่เกิน 2 หลัก (ลักษณะอ่านเลขผิด)
  // ตารางที่เลขไม่เรียงจริง (เช่น แทรกเลขชุดอื่นเข้ามา) ต้องคงเลขตามภาพ ห้ามเขียนทับ
  const digitDiff = (a, b) => (a.length !== b.length ? Math.abs(a.length - b.length) : [...a].filter((ch, k) => ch !== b[k]).length);
  function repairSequence(rows, f) {
    const num = (r) => (/^\d{6,15}$/.test(r[f] || '') ? Number(r[f]) : null);
    for (let i = 1; i < rows.length - 1; i++) {
      const p = num(rows[i - 1]), n = num(rows[i + 1]), v = num(rows[i]);
      if (p == null || n == null || n - p !== 2 || v === p + 1) continue;
      const cur = String(rows[i][f] || ''), want = String(p + 1);
      if (v != null && cur.length === want.length) {
        const sure = (rows[i].conf ? rows[i].conf[f] >= CONF_REFINE : false) && !(rows[i].conflict && rows[i].conflict[f]);
        if (sure || digitDiff(cur, want) > 2) continue;
      }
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
    // เส้นตารางหน้าเลขถูกอ่านเป็น "1" (12026363759) → ตัดออกเมื่อแถวส่วนใหญ่ยาว 10 หลัก
    ['hawb', 'packing'].forEach((f) => {
      if (modalLen(rows, f) !== 10) return;
      rows.forEach((r) => { if (/^120[2-9]\d{7}$/.test(r[f] || '')) { r.orig[f] = r[f]; r[f] = r[f].slice(1); r.flags[f] = 'fixed'; } });
    });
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

  const statusOf = (total, C) => (total === C ? 'full' : total > C ? 'over' : 'partial');

  // จัดตามลำดับ: สะสม CTN จนครบ cap · ถ้าแถวถัดไปทำให้เกิน ปิดคันเดิมแล้วเริ่มคันใหม่ (วิธีเดิม — ใช้กับ "เศษ" ท้ายตาราง และใช้คงกลุ่มของตารางเก่าที่ใส่ทะเบียนไว้แล้ว)
  function groupSequential(rows, cap) {
    const C = cap || CAP, trucks = [];
    let cur = { idx: [], total: 0 };
    const close = () => { if (cur.idx.length) trucks.push({ ...cur, status: statusOf(cur.total, C) }); cur = { idx: [], total: 0 }; };
    rows.forEach((r, i) => {
      const c = Number(r.ctn) || 0;
      if (cur.idx.length && cur.total + c > C) close();
      cur.idx.push(i); cur.total += c;
      if (cur.total >= C) close();
    });
    close();
    return trucks;
  }

  // ทุกวิธีรวมจำนวนเต็มให้ได้ C (เรียงจากมากไปน้อย) จัดกลุ่มตามตัวที่ใหญ่สุด
  function patternsByMax(C) {
    const out = Array.from({ length: C + 1 }, () => []);
    const walk = (rest, max, parts) => {
      if (!rest) { out[parts[0]].push(parts.slice()); return; }
      for (let p = Math.min(rest, max); p >= 1; p--) { parts.push(p); walk(rest - p, p, parts); parts.pop(); }
    };
    walk(C, C, []);
    return out;
  }
  // จำนวนคันที่รวมได้ C พอดี "มากที่สุด" จากจำนวนแถวของแต่ละขนาด counts[ขนาด]
  function makeMaxFull(C) {
    const pats = patternsByMax(C), memo = new Map();
    return function maxFull(c) {
      let sum = 0, top = 0;
      for (let w = 1; w <= C; w++) if (c[w]) { sum += w * c[w]; top = w; }
      const bound = Math.floor(sum / C);
      if (!bound) return 0;
      const key = c.join(',');
      if (memo.has(key)) return memo.get(key);
      if (memo.size > 400000) throw new Error('too-complex');
      let best = 0;
      for (const p of pats[top]) {
        let k = 0;
        for (; k < p.length; k++) { if (!c[p[k]]) break; c[p[k]]--; }
        if (k === p.length) best = Math.max(best, 1 + maxFull(c));
        while (k > 0) c[p[--k]]++;
        if (best === bound) break;
      }
      if (best < bound) { c[top]--; best = Math.max(best, maxFull(c)); c[top]++; }   // หรือไม่ใช้แถวขนาดใหญ่สุดแถวหนึ่ง
      memo.set(key, best);
      return best;
    };
  }

  // จัดกลุ่มเป็นคัน: ทุกคันต้องรวมได้ cap (12) พอดี ให้ได้จำนวนคันมากที่สุด · ไม่แบ่งแถว (HAWB) แต่สลับลำดับได้
  // เลือกชุดที่คงลำดับ HAWB มากที่สุด (แต่ละคันเริ่มจากแถวแรกสุดที่เหลือ แล้วเติมด้วยแถวถัด ๆ ไปที่เร็วที่สุดโดยไม่ทำให้จำนวนคันครบ 12 ลดลง)
  // แถวที่เหลือ (เศษ) อยู่คันท้าย ๆ · แถวที่ CTN เกิน cap อยู่คันของตัวเอง · แถวที่ CTN ว่าง/ผิดรูปแบบ ไปรวมกับเศษ
  // คืน [{ idx: [ลำดับแถว...], total, status: 'full' | 'partial' | 'over', rest }] (rest = คันเศษ)
  function groupTrucks(rows, cap) {
    const C = cap || CAP;
    const size = (i) => { const c = Number(rows[i].ctn); return Number.isInteger(c) && c >= 1 && c <= C ? c : null; };
    const over = [], odd = [], valid = [];
    rows.forEach((r, i) => { if (Number(r.ctn) > C) over.push(i); else if (size(i) == null) odd.push(i); else valid.push(i); });
    const counts = new Array(C + 1).fill(0);
    valid.forEach((i) => counts[size(i)]++);
    const full = [], rest = [];
    try {
      const maxFull = makeMaxFull(C);
      let target = maxFull(counts);
      const free = new Set(valid);
      for (const a of valid) {
        if (!free.has(a)) continue;
        free.delete(a); counts[size(a)]--;
        if (!target) { rest.push(a); continue; }
        const later = valid.filter((i) => i > a && free.has(i));
        const pick = [];
        const search = (from, need) => {
          if (!need) return maxFull(counts) === target - 1;
          const tried = new Set();   // ขนาดเดียวกันในตำแหน่งเดียวกันให้ผลเหมือนกัน ลองแค่แถวแรกสุด
          for (let j = from; j < later.length; j++) {
            const w = size(later[j]);
            if (w > need || tried.has(w)) continue;
            tried.add(w); pick.push(later[j]); counts[w]--;
            if (search(j + 1, need - w)) return true;
            counts[w]++; pick.pop();
          }
          return false;
        };
        if (search(0, C - size(a))) { pick.forEach((i) => free.delete(i)); full.push([a, ...pick]); target--; }
        else rest.push(a);
      }
    } catch (e) {
      if (e.message !== 'too-complex') throw e;
      return groupSequential(rows, C);   // ข้อมูลแปลกจนคำนวณไม่ไหว (ไม่เกิดกับตารางจองปกติ) → จัดตามลำดับ
    }
    const make = (idx, isRest) => { const total = idx.reduce((s, i) => s + (Number(rows[i].ctn) || 0), 0); return { idx, total, status: statusOf(total, C), rest: !!isRest }; };
    const head = [...full.map((g) => make(g.sort((x, y) => x - y))), ...over.map((i) => make([i]))].sort((a, b) => a.idx[0] - b.idx[0]);
    const tail = [...rest, ...odd].sort((x, y) => x - y);
    const tailTrucks = groupSequential(tail.map((i) => rows[i]), C).map((t) => make(t.idx.map((k) => tail[k]), true));
    return [...head, ...tailTrucks];
  }

  // ---------- จับคู่ทะเบียน/คนขับจากภาพกับฐานข้อมูล (ไม่แน่ใจ = ไม่ใส่ ให้ผู้ใช้เลือกเอง) ----------
  const plain = (s) => String(s || '').replace(/[^0-9A-Za-zก-๙]/g, '').toLowerCase();
  const plateNum = (s) => { const m = String(s || '').match(/(\d{1,3})\s*[-–—]\s*(\d{3,4})(?!\d)/); return m ? m[1] + '-' + m[2] : ''; };
  // ทะเบียนต้องตรงทุกตัว (ต่างหลักเดียว = รถคนละคัน) · ชื่อในฐานข้อมูลอาจมีจังหวัดต่อท้าย จึงเทียบที่ชุดตัวเลขด้วย
  function matchPlate(text, choices) {
    const n = plain(text), num = plateNum(text);
    if (!n) return '';
    const exact = choices.find((c) => plain(c) === n);
    if (exact) return exact;
    if (!num) return '';
    const hits = choices.filter((c) => plateNum(c) === num);
    return hits.length && new Set(hits.map(plain)).size === 1 ? hits[0] : '';
  }
  // ชื่อสำหรับเทียบ: ตัดคำนำหน้า ช่องว่าง และวรรณยุกต์ (OCR ภาษาไทยพลาดตรงนี้บ่อย)
  const nameKey = (s) => String(s || '').replace(/ํา/g, 'ำ').replace(/^\s*(นางสาว|นาง|นาย|น\.ส\.)/, '').replace(/[^A-Za-zก-๙]/g, '').replace(/[\u0E47-\u0E4E]/g, '').toLowerCase();
  function distance(a, b) {
    let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[b.length];
  }
  // จับคู่คนขับด้วยชื่ออย่างเดียว (เบอร์โทร/เลขบัตรดึงจากฐานข้อมูลของคนที่จับคู่ได้ ไม่อ่านจากภาพ)
  // ชื่อตรง → ชื่อต่างเล็กน้อยและใกล้เคียงอยู่คนเดียว · ชื่อซ้ำที่เบอร์/เลขบัตรต่างกัน = ไม่รู้ว่าคนไหน → null
  function matchDriver(name, drivers) {
    const list = (drivers || []).filter((d) => d && d.name);
    const key = nameKey(name);
    if (key.length < 4) return null;
    const digits = (s) => String(s || '').replace(/\D/g, '');
    const same = (hits) => (new Set(hits.map((d) => digits(d.phone) + '|' + digits(d.idCard))).size === 1 ? hits[0] : null);
    const exact = list.filter((d) => nameKey(d.name) === key);
    if (exact.length) return same(exact);
    if (key.length < 8) return null;
    const near = list.map((d) => ({ d, k: nameKey(d.name), n: distance(key, nameKey(d.name)) })).sort((a, b) => a.n - b.n);
    if (!near.length || near[0].n > 2) return null;
    if (near.some((x) => x.k !== near[0].k && x.n <= near[0].n + 1)) return null;   // มีอีกคนชื่อใกล้พอ ๆ กัน
    return same(near.filter((x) => x.k === near[0].k).map((x) => x.d));
  }

  const api = { matchPlate, matchDriver, CAP, parseLines, parseCtn, refineTargets, applyRefine, voteText, finalize, groupTrucks, groupSequential, digitsOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Booking = api;
})(this);
