// หน้า "Tracking SGL" — ฟังก์ชันล้วน (ทดสอบด้วย node ได้)
//   1) หาเส้นตารางในภาพแผนของ SGL แล้วแบ่งเป็นช่อง (ตารางมีภาษาไทยและช่องหลายบรรทัด จึงอ่านทีละช่องแม่นกว่าอ่านทั้งภาพ)
//   2) แปลงข้อความทีละช่อง → รายการแผน → แตกตามจำนวน Total เป็นแถว (1 แถว = รถ 1 คัน 1 รอบ)
//   3) จับคู่ชื่อสถานที่กับสถานี GPS และประกอบค่าลงแบบฟอร์มรายงาน
(function (root) {
  // ---------- เส้นตาราง ----------
  // เส้นตารางของภาพแผนเป็นสีเทาอ่อน จึงใช้ค่าตัดสูงกว่า OCR ปกติ (พื้นเหลือง highlight สว่างกว่าค่านี้ ไม่นับเป็นเส้น)
  const GRID = { thr: 215, minRatio: 0.55, minCellW: 24, minCellH: 18 };

  function linePositions(n, len, isDark, minRun) {
    const hit = [];
    for (let i = 0; i < n; i++) {
      let best = 0, cur = 0;
      for (let j = 0; j < len; j++) { if (isDark(i, j)) { cur++; if (cur > best) best = cur; } else cur = 0; }
      if (best >= minRun) hit.push(i);
    }
    const groups = [];
    for (const i of hit) {
      const g = groups[groups.length - 1];
      if (g && i - g[1] <= 2) g[1] = i; else groups.push([i, i]);
    }
    return groups; // [เริ่ม, จบ] ของเส้นแต่ละเส้น
  }

  // ช่วงว่างระหว่างเส้น = ช่อง
  function gaps(lines, min) {
    const out = [];
    for (let i = 0; i + 1 < lines.length; i++) {
      const a = lines[i][1] + 1, b = lines[i + 1][0];
      if (b - a >= min) out.push([a, b]);
    }
    return out;
  }

  // gray: Uint8Array w*h → { cols: [[x0,x1]], rows: [[y0,y1]] }
  function findGrid(gray, w, h, opts) {
    const o = { ...GRID, ...(opts || {}) };
    const dark = (x, y) => gray[y * w + x] < o.thr;
    const hl = linePositions(h, w, (y, x) => dark(x, y), w * o.minRatio);
    const rows = gaps(hl, o.minCellH);
    // เส้นตั้งต้องยาวเกินครึ่งของ "ส่วนที่เป็นตาราง" (ไม่ใช่ทั้งภาพ เผื่อแคปติดที่ว่างด้านล่าง)
    const top = hl.length ? hl[0][0] : 0, bot = hl.length ? hl[hl.length - 1][1] + 1 : h;
    const vl = linePositions(w, bot - top, (x, y) => dark(x, y + top), (bot - top) * o.minRatio);
    // แคปภาพแล้วขอบซ้าย/ขวาของตารางหาย แต่เส้นแนวนอนยังลากไปถึง → ใช้ปลายเส้นแนวนอนเป็นขอบ (ไม่งั้นคอลัมน์ริมสุดหาย)
    if (vl.length && hl.length) {
      const y = hl[0][0];
      let a = -1, b = -1, start = -1, best = 0;
      for (let x = 0; x <= w; x++) {
        const on = x < w && dark(x, y);
        if (on && start < 0) start = x;
        if (!on && start >= 0) { if (x - start > best) { best = x - start; a = start; b = x - 1; } start = -1; }
      }
      if (a >= 0 && vl[0][0] - a > o.minCellW) vl.unshift([Math.max(0, a - 1), Math.max(0, a - 1)]);
      if (b >= 0 && b - vl[vl.length - 1][1] > o.minCellW) vl.push([b + 1, b + 1]);
    }
    return { cols: gaps(vl, o.minCellW), rows };
  }

  // ช่องหนึ่ง → ภาพดำบนขาวเฉพาะส่วนที่มีตัวอักษร (หมึก = ต่างจากสีพื้นของช่อง จึงใช้ได้ทั้งพื้นขาว เหลือง เขียว)
  function cellInk(gray, w, box, opts) {
    const inset = (opts && opts.inset) != null ? opts.inset : 3, delta = (opts && opts.delta) || 70;
    const x0 = box.x0 + inset, x1 = box.x1 - inset, y0 = box.y0 + inset, y1 = box.y1 - inset;
    if (x1 <= x0 || y1 <= y0) return null;
    const hist = new Uint32Array(256);
    let tot = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { hist[gray[y * w + x]]++; tot++; }
    let acc = 0, bg = 255;
    for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= tot / 2) { bg = v; break; } }
    const ink = (x, y) => Math.abs(gray[y * w + x] - bg) > delta;
    let ax = x1, ay = y1, bx = -1, by = -1, count = 0;
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        if (!ink(x, y)) continue;
        count++;
        if (x < ax) ax = x; if (x > bx) bx = x; if (y < ay) ay = y; if (y > by) by = y;
      }
    }
    if (count < 12) return null; // ช่องว่าง
    const cw = bx - ax + 1, ch = by - ay + 1, data = new Uint8Array(cw * ch);
    // คงระดับเทาไว้ (ไม่ตัดขาวดำทันที) ตัวอักษรไทยที่มีสระ/วรรณยุกต์เล็กอ่านแม่นกว่า
    for (let y = 0; y < ch; y++) {
      for (let x = 0; x < cw; x++) {
        const d = Math.abs(gray[(ay + y) * w + (ax + x)] - bg);
        const v = 255 - Math.min(255, Math.round((d * 255) / Math.max(120, bg * 0.8)));
        data[y * cw + x] = v > 200 ? 255 : v;   // พื้นจาง ๆ (เช่น highlight เหลือง) ทำให้เป็นขาว ไม่งั้นกลายเป็นกรอบเทาที่ทำให้อ่านเพี้ยน
      }
    }
    return { w: cw, h: ch, data };
  }

  // OCR ชอบรวมคำอังกฤษติดกัน ("SGL LCB" → "SGLLCB") จึงหาช่องว่างระหว่างคำจากภาพเอง (ใช้กับช่องบรรทัดเดียว)
  // คืนช่วงคอลัมน์ [x0, x1) ของแต่ละคำ · ช่องว่างที่กว้างตั้งแต่ ratio × ความสูงตัวอักษร นับเป็นเว้นวรรค
  function wordSpans(ink, ratio) {
    const minGap = Math.max(4, Math.round(ink.h * (ratio || 0.28)));
    const spans = [];
    let start = -1, last = -1;
    for (let x = 0; x < ink.w; x++) {
      let on = false;
      for (let y = 0; y < ink.h; y++) if (ink.data[y * ink.w + x] < 140) { on = true; break; }
      if (!on) continue;
      if (start < 0) start = x;
      else if (x - last - 1 >= minGap) { spans.push([start, last + 1]); start = x; }
      last = x;
    }
    if (start >= 0) spans.push([start, last + 1]);
    return spans;
  }
  // ชื่อเดียวกันทุกตัวอักษร ต่างแค่เว้นวรรค → ใช้แบบที่เว้นวรรคตามชื่อที่รู้จัก (ไม่เปลี่ยนตัวสะกดหรือตัวพิมพ์)
  function respace(known, text) {
    const flat = (x) => String(x || '').replace(/\s/g, '');
    const words = (x) => String(x || '').trim().split(/\s+/).length;
    let best = text;
    for (const k of known) if (flat(k) === flat(text) && words(k) > words(best)) best = k.trim();
    return best;
  }

  // ---------- ข้อความ ----------
  const TH = '\\u0E00-\\u0E7F';
  const thGap = new RegExp(`([${TH}]) +(?=[${TH}])`, 'g');
  const isTh = (c) => /[฀-๿]/.test(c || '');
  // รวมข้อความหลายบรรทัดในช่องเดียว: ไทยต่อไทยที่ถูกตัดบรรทัดกลางคำ ต่อกันโดยไม่เว้นวรรค
  function cleanText(s) {
    const lines = String(s || '').split(/\n+/).map((x) => x.replace(/[|¦]/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean);
    let out = '';
    for (const l of lines) out += !out ? l : (isTh(out.slice(-1)) && isTh(l[0]) ? '' : ' ') + l;
    return out.replace(thGap, '$1').replace(/ํา/g, 'ำ').trim();
  }

  // 'dd/mm/yyyy' (ค.ศ. หรือ พ.ศ.) → 'yyyy-mm-dd' หรือ ''
  function parseDate(s) {
    const m = String(s || '').replace(/\s/g, '').match(/(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})/);
    if (!m) return '';
    let y = +m[3];
    if (y < 100) y += 2000;
    if (y > 2400) y -= 543;
    const mo = +m[2], d = +m[1];
    if (mo < 1 || mo > 12 || d < 1 || d > 31 || y < 2020 || y > 2100) return '';
    return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }

  // '9:00' / '9.00' / '0900' → 'H:MM' · อ่านไม่ได้ → ''
  function parseTime(s) {
    const t = String(s || '').replace(/\s/g, '').replace(/[.;,]/g, ':');
    let m = t.match(/^(\d{1,2}):(\d{2})$/) || t.match(/^(\d{1,2})(\d{2})$/);
    if (!m || +m[1] > 23 || +m[2] > 59) return '';
    return `${+m[1]}:${m[2]}`;
  }

  // ตัวเลือกในช่องแพลน: "ขึ้นค้าง" + 8:00-18:00 ทุกชั่วโมง (พิมพ์เวลาอื่นหรือช่วงเวลาเองได้)
  const planChoices = () => ['ขึ้นค้าง', ...Array.from({ length: 11 }, (_, i) => `${8 + i}:00`)];

  // เวลาแผนเป็นข้อความอิสระ ("ขึ้นค้าง", "9.00", ช่วง "9:00-11:00" ใช้เวลาเริ่ม) → นาที ใช้เรียงรอบ · "ขึ้นค้าง" = งานค้างจากก่อนหน้า ต้องวิ่งก่อน
  function planMinutes(s) {
    if (/ค้าง/.test(String(s || ''))) return 0;
    const t = parseTime(s) || parseTime(String(s || '').split(/-|–|~|ถึง/)[0]);
    if (!t) return null;
    const [h, m] = t.split(':').map(Number);
    return h * 60 + m;
  }

  // ---------- ตาราง → รายการแผน ----------
  const KEYS = ['date', 'from', 'planPick', 'to', 'planDel', 'type', 'total', 'job', 'remark'];

  // หัวตารางแบบ "จองงาน" (ตารางเดียวกับที่ใช้จองรถ): จุดรับหลายช่อง | เวลารับงาน | จุดส่งหลายช่อง | เวลาส่ง | ชนิดรถ | จำนวนรถ | ชื่องาน | REMARK
  // หาจากตำแหน่งคอลัมน์ "เวลา…" สองช่อง (จำนวนจุดรับ/ส่งเปลี่ยนได้) · จุดแรกของแต่ละฝั่งเป็นสถานที่รับ/ส่ง จุดที่เหลือไปอยู่หมายเหตุ
  function mapPlanHeader(cells) {
    const t = cells.map((c) => String(c || '').replace(/\s/g, ''));
    const hasMark = t.filter((x) => /จุดที่|ชนิดร|จำนวนรถ|จํานวนรถ|rea?mrk|remark/i.test(x)).length >= 2;
    if (!hasMark) return null;
    let times = [];
    t.forEach((x, i) => { if (/^เวล/.test(x)) times.push(i); });
    if (times.length < 2 && cells.length === 13) times = [5, 8];   // OCR อ่านหัวคอลัมน์เวลาเพี้ยน → ใช้ตำแหน่งมาตรฐานของตารางจองงาน (จุดรับ 5 · จุดส่ง 2)
    const [p, q] = times;
    if (!(p >= 1 && q > p + 1)) return null;
    const range = (a, b) => Array.from({ length: b - a }, (_, i) => a + i);
    return {
      col: { from: 0, planPick: p, to: p + 1, planDel: q, type: q + 1, total: q + 2, job: q + 3, remark: q + 4 },
      found: true,
      plan: { fromCols: range(0, p), toCols: range(p + 1, q) }
    };
  }

  // หัวตาราง → ตำแหน่งคอลัมน์ { key: index } · หาไม่ครบแต่มี 9 คอลัมน์ → ใช้ลำดับมาตรฐานของแผน SGL
  function mapHeader(cells) {
    const planMap = mapPlanHeader(cells);
    if (planMap) return planMap;
    const col = {};
    const norm = cells.map((c) => String(c || '').toLowerCase().replace(/\s/g, ''));
    norm.forEach((t, i) => {
      if (col.from === undefined && /from/.test(t)) col.from = i;
      else if (col.to === undefined && /^to|toplace/.test(t)) col.to = i;
      else if (col.date === undefined && /start/.test(t)) col.date = i;
      else if (/time/.test(t)) { if (col.to === undefined) col.planPick = i; else col.planDel = i; }
      else if (col.type === undefined && /type/.test(t)) col.type = i;
      else if (col.total === undefined && /tota/.test(t)) col.total = i;
      else if (col.remark === undefined && /remark|หมายเหตุ/.test(t)) col.remark = i;
      else if (col.job === undefined && /งาน/.test(t)) col.job = i;
    });
    const found = col.from !== undefined && col.to !== undefined;
    if (cells.length === KEYS.length) KEYS.forEach((k, i) => { if (col[k] === undefined && !Object.values(col).includes(i)) col[k] = i; });
    return { col, found };
  }


  // ---------- รายงานของลูกค้า (Q…-SGL-EXTRA): 16 คอลัมน์ ไม่มีหัวตารางในกริด ----------
  // No. | วันที่ | รูท | เวลารายงานตัว | สถานที่รับ | แพลน/เข้าจริง/ออกจริง | สถานที่ส่ง | แพลน/เข้าจริง/ออกจริง | Truck type | Truck No. | Driver | Tel.
  // ใช้เฉพาะ แพลน + ทะเบียน + ชื่อคนขับ · เวลาจริงไม่นำเข้า · เบอร์โทรไม่อ่านและไม่เก็บ
  const REPORT_COLS = { date: 1, from: 4, planPick: 5, to: 8, planDel: 9, type: 12, plate: 13, driver: 14 };
  const REPORT_WIDTH = 16;
  const lineList = (v) => String(v || '').split(/\n+/).map(cleanText).filter(Boolean);
  const reportRow = (cells) => !!cells && cells.length === REPORT_WIDTH && (!!parseDate(lineList(cells[REPORT_COLS.date])[0]) || /\d{2}-\d{4}/.test(String(cells[REPORT_COLS.plate] || '')));
  function isReportTable(table) {
    const good = table.filter(reportRow).length;
    return good >= 2 && good >= table.length / 2;
  }
  // รหัสพนักงานนำหน้าชื่อ ("A5845 ศุภกิตติ์ สุวรรณลี") ไม่ใช่ส่วนของชื่อ
  const stripDriverCode = (s) => String(s || '').replace(/^[A-Za-z]{0,2}\d{3,5}\s+(?=[\u0E00-\u0E7F])/, '').trim();
  const normType = (s) => String(s || '').toUpperCase().replace(/\s/g, '').replace(/^G/, '6').replace(/^(\d+)([A-Z])\2+$/, '$1$2');   // "6WW" (ตัวอักษรซ้ำจากการอ่านขยาย) → "6W"
  function respaceEntries(entries) {
    // ชื่อเดียวกันที่ต่างกันแค่เว้นวรรค ("SGLLCB" / "SGL LCB") → ใช้แบบที่เว้นวรรคครบกว่าทั้งตาราง
    const spelled = new Map();
    const words = (x) => x.split(' ').length;
    for (const e of entries) for (const k of ['from', 'to']) { const n = normPlace(e[k]), cur = spelled.get(n); if (!cur || words(e[k]) > words(cur)) spelled.set(n, e[k]); }
    for (const e of entries) for (const k of ['from', 'to']) e[k] = spelled.get(normPlace(e[k]));
  }
  function parseReport(table, confs) {
    const C = REPORT_COLS, entries = [];
    let lastDate = '';
    table.forEach((cells, r) => {
      if (!reportRow(cells)) return;
      const date = parseDate(lineList(cells[C.date])[0]);
      const pk = lineList(cells[C.from]).filter((v) => !/^[-–—_.]+$/.test(v));
      const dl = lineList(cells[C.to]);
      const from = pk[0] || '', to = dl[0] || '';
      if (!from && !to) return;
      const flags = {};
      const low = (k) => !!(confs && confs[r] && confs[r][C[k]] < LOW_CONF);
      if (low('from')) flags.from = 'ตรวจชื่อสถานที่รับกับภาพ';
      if (low('to')) flags.to = 'ตรวจชื่อสถานที่ส่งกับภาพ';
      if (low('plate')) flags.plate = 'ตรวจทะเบียนกับภาพ';
      if (low('driver')) flags.driver = 'ตรวจชื่อคนขับกับภาพ';
      // ชื่อสั้นและไม่มีตัวอังกฤษเลย (เช่น NTN ที่ OCR อ่านเป็น "ผาม") มักอ่านผิดแม้ OCR มั่นใจ → ให้ตรวจ
      const odd = (v) => !!v && !/[A-Za-z0-9]/.test(v) && String(v).replace(/[\u0E31\u0E34-\u0E3A\u0E47-\u0E4E\s]/g, '').length < 5;
      if (odd(from) && !flags.from) flags.from = 'ชื่อสั้นผิดปกติ ตรวจกับภาพ';
      if (odd(to) && !flags.to) flags.to = 'ชื่อสั้นผิดปกติ ตรวจกับภาพ';
      if (!date && !lastDate) flags.date = 'อ่านวันที่ไม่ได้';
      const pick = lineList(cells[C.planPick])[0] || '', del = lineList(cells[C.planDel])[0] || '';
      if (!parseTime(pick) && !/ค้าง/.test(pick)) flags.planPick = 'ตรวจเวลารับ';
      if (!parseTime(del)) flags.planDel = 'ตรวจเวลาส่ง';
      // ช่องที่รวมหลายแถว (หลายจุดรับ → ส่งที่เดียว) = หนึ่งรอบ: จุดแรกเป็นสถานที่รับ จุดที่เหลือไว้ในหมายเหตุ
      const extra = pk.length > 1 ? 'รับเพิ่ม: ' + pk.slice(1).join(', ') : '';
      entries.push({
        date: date || lastDate, from, to, planPick: parseTime(pick) || pick, planDel: parseTime(del) || del, type: normType(lineList(cells[C.type])[0]),
        total: 1, job: '', remark: extra, plate: cleanText(cells[C.plate]), driver: stripDriverCode(String(cells[C.driver] || '').split(/\n+/)[0].replace(/\s+/g, ' ').trim()), flags
      });
      if (date) lastDate = date;
    });
    respaceEntries(entries);
    return { entries, hasHeader: false, bookingPlan: false, report: true };
  }

  // table = [[ข้อความของช่อง]] · แถวแรกที่มี From/To = หัวตาราง · คืน { entries, hasHeader }
  // confs (ถ้ามี) = ความมั่นใจของ OCR รายช่อง ใช้ติดธงให้ตรวจชื่อสถานที่
  const LOW_CONF = 90;
  function parseTable(table, confs) {
    let head = -1, map = null, plan = null, planDate = '';
    for (let i = 0; i < Math.min(4, table.length); i++) {
      const m = mapHeader(table[i]);
      if (m.found) { head = i; map = m.col; plan = m.plan || null; break; }
    }
    // ตารางจองงาน: วันที่อยู่ในแถวชื่อเรื่องด้านบน ("จองงานวันที่ 4/12/2026") ไม่ใช่คอลัมน์ · ใช้กับทุกแถว
    if (plan) for (let i = 0; i <= head && !planDate; i++) planDate = parseDate(table[i].join(' ')) ? table[i].join(' ') : '';
    if (!map && isReportTable(table)) return parseReport(table, confs);
    if (!map) {
      const first = table[0] || [];
      if (first.length !== KEYS.length) return { entries: [], hasHeader: false };
      map = {}; KEYS.forEach((k, i) => (map[k] = i));
    }
    const entries = [];
    let lastDate = '';
    for (let r = head + 1; r < table.length; r++) {
      const cells = table[r];
      const get = (k) => (map[k] === undefined ? '' : cleanText(cells[map[k]]));
      let from = get('from'), to = get('to'), extra = '';
      if (plan) {
        // หลายจุดในแถวเดียว: จุดแรกเป็นสถานที่รับ/ส่งของรอบ · จุดที่เหลือบันทึกในหมายเหตุ (ช่อง "-" คือว่าง)
        const pts = (cols) => cols.map((c) => cleanText(cells[c])).filter((v) => v && !/^[-–—_.]+$/.test(v));
        const pk = pts(plan.fromCols), dl = pts(plan.toCols);
        from = pk[0] || ''; to = dl[0] || '';
        extra = [pk.length > 1 ? 'รับเพิ่ม: ' + pk.slice(1).join(', ') : '', dl.length > 1 ? 'ส่งเพิ่ม: ' + dl.slice(1).join(', ') : ''].filter(Boolean).join(' · ');
      }
      if (!from && !to) continue;
      const rawDate = plan ? planDate : get('date');
      const date = parseDate(rawDate);
      const flags = {};
      const low = (k) => !!(confs && confs[r] && map[k] !== undefined && confs[r][map[k]] < LOW_CONF);
      if (low('from')) flags.from = 'ตรวจชื่อสถานที่รับกับภาพ';
      if (low('to')) flags.to = 'ตรวจชื่อสถานที่ส่งกับภาพ';
      if (!date) flags.date = 'อ่านวันที่ไม่ได้';
      const totalText = get('total').replace(/\D/g, '');
      let total = totalText ? +totalText : 0;
      if (!(total >= 1 && total <= 30)) { flags.total = 'อ่านจำนวน (Total) ไม่ได้ — ใส่ 1 ไว้ก่อน'; total = 1; }
      const pick = get('planPick'), del = get('planDel');
      const planPick = parseTime(pick) || pick, planDel = parseTime(del) || del;
      if (!parseTime(pick) && !/ค้าง/.test(pick)) flags.planPick = 'ตรวจเวลารับ';   // "ขึ้นค้าง" = งานค้าง ไม่ใช่เวลาที่อ่านผิด
      if (!parseTime(del)) flags.planDel = 'ตรวจเวลาส่ง';
      const type = normType(get('type'));
      entries.push({ date: date || lastDate, from, to, planPick, planDel, type, total, job: get('job'), remark: [get('remark'), extra].filter(Boolean).join(' · '), flags });
      if (date) lastDate = date;
    }
    respaceEntries(entries);
    return { entries, hasHeader: head >= 0, bookingPlan: !!plan };
  }

  // Total N → N แถว (แต่ละแถวใส่ทะเบียนของตัวเอง รถคันเดียวใส่หลายแถว = หลายรอบ)
  function expand(entries, extra, makeId) {
    const rows = [];
    for (const e of entries) {
      const n = Math.max(1, Math.min(30, parseInt(e.total, 10) || 1));
      for (let i = 0; i < n; i++) {
        rows.push({
          id: makeId(), date: e.date, from: e.from, to: e.to, planPick: e.planPick || '', planDel: e.planDel || '',
          type: e.type || '', job: e.job || '', remark: e.remark || '', plate: e.plate || '', driverId: e.driverId || '', manual: {}, ...(extra || {})
        });
      }
    }
    return rows;
  }

  // ---------- ชื่อสถานที่ ↔ สถานี GPS ----------
  const normPlace = (s) => String(s || '').toLowerCase().replace(/[\s()\-_.,\/]/g, '');
  const namesOf = (st) => [st.name, ...(st.aliases || [])];
  function stationFor(stations, place) {
    const n = normPlace(place);
    return n ? stations.find((s) => namesOf(s).some((a) => normPlace(a) === n)) || null : null;
  }

  function distance(a, b) {
    const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      let diag = prev[0]; prev[0] = i;
      for (let j = 1; j <= b.length; j++) {
        const t = prev[j];
        prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
        diag = t;
      }
    }
    return prev[b.length];
  }

  // OCR ภาษาไทยอาจเพี้ยน 1-2 ตัว: ถ้าใกล้กับชื่อที่เคยรู้จักมาก ให้ใช้ชื่อเดิม
  // ต้องเหมือนกันทั้งตัวเลขและตัวอักษรอังกฤษ (กัน C1C2 ↔ C1C3 หรือ SGL LCB ↔ SGL LKB) — ต่างได้เฉพาะส่วนภาษาไทย
  function suggestName(known, place) {
    const n = normPlace(place);
    if (!n) return null;
    const latin = (s) => s.replace(/[^a-z0-9]/g, '');
    let best = null;
    for (const name of known) {
      const k = normPlace(name);
      if (!k) continue;
      if (k === n) return name;
      if (latin(k) !== latin(n)) continue;
      const score = 1 - distance(k, n) / Math.max(k.length, n.length);
      if (score >= 0.75 && (!best || score > best.score)) best = { name, score };
    }
    return best && best.name;
  }

  // ---------- เทียบชื่อในแผนกับสถานีที่สร้างไว้ในระบบ ----------
  // "AHT BRAKEอีสเทิร์น" ↔ สถานี "AHT Break" · "KIRIU อีสเทิร์น" ↔ "KIRIU อีสเทริน" · แต่ "SGL LCB" ≠ "SGL SRFZ", "C1C2" ≠ "C1C3"
  // กฎ: คำอังกฤษสั้น (≤4 ตัว เช่นรหัสพื้นที่) และตัวเลขต้องตรงกัน · คำยาวเพี้ยนได้ไม่เกิน 2 ตัว
  //     ฝั่งหนึ่งมีคำ/ชื่อพื้นที่ภาษาไทยเกินมาได้ ถ้าคำที่ตรงกันมีคำเฉพาะยาว ≥5 ตัว · มีภาษาไทยทั้งคู่ต้องใกล้เคียงกัน
  const latinWords = (s) => String(s || '').toLowerCase().match(/[a-z0-9]+/g) || [];
  // ตัดสระบน/ล่างและวรรณยุกต์ (จุดที่สะกดต่างและ OCR เพี้ยนบ่อย)
  const thaiCore = (s) => (String(s || '').match(/[\u0E00-\u0E7F]/g) || []).join('').replace(/[\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]/g, '');
  const similar = (a, b) => 1 - distance(a, b) / Math.max(a.length, b.length, 1);

  function wordScore(a, b) {
    if (a === b) return 1;
    if (Math.min(a.length, b.length) <= 4 || /\d/.test(a + b)) return 0;
    return distance(a, b) <= 2 && similar(a, b) >= 0.6 ? similar(a, b) : 0;
  }
  // คะแนนความเหมือน 0..1 (0 = คนละที่)
  function placeScore(a, b) {
    const na = normPlace(a), nb = normPlace(b);
    if (!na || !nb) return 0;
    if (na === nb) return 1;
    if ((na.match(/\d+/g) || []).join() !== (nb.match(/\d+/g) || []).join()) return 0;
    const la = latinWords(a), lb = latinWords(b), ta = thaiCore(a), tb = thaiCore(b);
    const thaiSim = ta && tb ? (ta === tb || (Math.min(ta.length, tb.length) >= 4 && (ta.includes(tb) || tb.includes(ta))) ? 1 : similar(ta, tb)) : null;
    if (!la.length || !lb.length) {   // ชื่อไทยล้วน
      return !la.length && !lb.length && ta && tb && similar(ta, tb) >= 0.8 ? 0.9 * similar(ta, tb) : 0;
    }
    if (thaiSim !== null && thaiSim < 0.7) return 0;
    let latin = 0;
    if (la.join('') === lb.join('')) latin = 1;
    else {
      const [short, long] = la.length <= lb.length ? [la, lb] : [lb, la];
      const scores = short.map((w, i) => wordScore(w, long[i]));
      if (scores.some((x) => !x)) return 0;
      if (short.length !== long.length && !short.some((w) => w.length >= 5)) return 0;
      latin = scores.reduce((s, x) => s + x, 0) / scores.length - (long.length - short.length) * 0.1;
    }
    // ชื่อพื้นที่มีฝั่งเดียว หักคะแนนเล็กน้อย เพื่อให้สถานีที่มีชื่อพื้นที่ตรงกันชนะ
    const area = thaiSim !== null ? thaiSim : (ta || tb ? 0.8 : 1);
    return Math.max(0, latin * 0.8 + area * 0.19);
  }
  // สถานีที่ใกล้เคียงที่สุด · คะแนนเท่ากันหลายสถานี (แยกไม่ออก) → ไม่เลือกให้
  function matchStation(stations, place) {
    const exact = stationFor(stations, place);
    if (exact) return exact;
    const scored = stations.map((st) => ({ st, score: Math.max(...namesOf(st).map((n) => placeScore(n, place))) }))
      .filter((x) => x.score > 0).sort((a, b) => b.score - a.score);
    if (!scored.length || (scored[1] && scored[0].score - scored[1].score < 0.03)) return null;
    return scored[0].st;
  }

  // ---------- แบบฟอร์มรายงาน ----------
  const formDate = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(2, 4)}` : '');
  // เวลาจริงจาก GPS (เวลาไทยของเครื่อง) · คนละวันกับแถว → ต่อท้าย (d/m)
  function clock(isoTime, rowDate) {
    if (!isoTime) return '';
    const d = new Date(isoTime);
    if (!(d.getTime() > 0)) return '';
    const day = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    const t = `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
    return day === rowDate ? t : `${t} (${+day.slice(8)}/${+day.slice(5, 7)})`;
  }
  const ACT = [['pickIn', 'pick_in'], ['pickOut', 'pick_out'], ['delIn', 'del_in'], ['delOut', 'del_out']];
  // งาน "ขึ้นค้าง" (ของวันก่อนหน้า) ผู้ใช้ลงเวลาเอง · แถวนี้ยังอยู่ในคิว GPS เพราะวันนี้รถยังวิ่งไปส่งจริง
  // ถ้าตัดออกจากคิว การวิ่งรอบนั้นจะไปลงเป็นเวลาของแถวถัดไป
  const isCarry = (row) => /ค้าง/.test((row && row.planPick) || '');
  // ค่าที่พิมพ์เอง (row.manual) ชนะค่า GPS · แถวขึ้นค้างแสดงเฉพาะค่าที่พิมพ์ · คืน { pickIn: { v, manual, gps }, ... }
  function actuals(row, trip) {
    const carry = isCarry(row);
    const out = {};
    for (const [k, type] of ACT) {
      const ev = trip && (trip.events || []).find((e) => e.type === type);
      const gps = clock(ev && ev.at, row.date);
      const typed = ((row.manual || {})[k] || '').trim();
      // แถวขึ้นค้างซ่อนเวลาจาก GPS (เป็นของรอบวันนี้) แต่ต้องแสดงเวลาที่ผู้ใช้บันทึกเองจากปุ่ม "แก้" (source 'manual')
      const shown = carry ? (ev && ev.source === 'manual' ? gps : '') : gps;
      out[k] = { v: typed || shown, manual: !!typed, gps };
    }
    return out;
  }
  // ---------- เวลาที่พิมพ์เอง → เลื่อนสถานะเที่ยว ให้ GPS บันทึกต่อจากจุดนั้น ----------
  // "8:41", "8.41" หรือ "16:23 (24/11)" → ISO (เวลาเครื่อง) · ข้อความอื่น เช่น "รอขึ้นงาน" → '' (ไม่มีผลกับคิว)
  function typedIso(text, rowDate) {
    const m = String(text || '').trim().match(/^(\d{1,2})[:.](\d{2})\s*(?:น\.?)?\s*(?:\((\d{1,2})\/(\d{1,2})\))?$/);
    if (!m || +m[1] > 23 || +m[2] > 59 || !/^\d{4}-\d{2}-\d{2}$/.test(rowDate || '')) return '';
    const [y, mo, d] = rowDate.split('-').map(Number);
    const t = new Date(y, (m[4] ? +m[4] : mo) - 1, m[3] ? +m[3] : d, +m[1], +m[2]);
    return t.getTime() > 0 ? t.toISOString() : '';
  }
  const RANK = { queued: 0, waiting_pickup: 0, at_pickup: 1, pending_pickup_entry: 2, waiting_delivery: 2, at_delivery: 3, pending_delivery_entry: 4, done: 5 };
  const STEP = [['pickIn', 'pick_in', 'at_pickup'], ['pickOut', 'pick_out', 'pending_pickup_entry'], ['delIn', 'del_in', 'at_delivery'], ['delOut', 'del_out', 'pending_delivery_entry']];
  const TYPED = 'manual-sgl';

  // แก้ trips ตรง ๆ · คืนรายการเที่ยวที่เปลี่ยน · สถานะเดินหน้าเท่านั้น (ย้อนกลับใช้ปุ่ม "แก้")
  // แถวขึ้นค้าง: เวลารับเป็นของวันก่อน จึงนับเฉพาะ "ออกจุดส่ง" ว่าจบรอบแล้ว
  function applyManual(rows, trips) {
    const byKey = new Map(trips.map((t) => [t.key, t]));
    const groups = new Map(), changed = new Set();
    for (const row of rows) {
      const trip = byKey.get(tripKey(row.id));
      if (!trip || !trip.sgl) continue;
      let target = 0, status = '';
      const events = (trip.events || []).slice();
      let touched = false;
      for (const [field, type, st] of STEP) {
        const iso = typedIso((row.manual || {})[field], row.date);
        const i = events.findIndex((e) => e.type === type);
        if (iso) {
          if (!isCarry(row) || field === 'delOut') { target = RANK[st]; status = st; }
          // เติมเวลาลงเที่ยวเฉพาะช่องที่ GPS ยังไม่มี (ใช้คิดเวลารอ/แสดงในหน้าเที่ยวงาน) · ไม่ทับเวลาจาก GPS
          const stationId = type.startsWith('pick') ? trip.pickupStationId : trip.deliveryStationId;
          if (i < 0) { events.push({ type, stationId, at: iso, source: TYPED }); touched = true; }
          else if (events[i].source === TYPED && events[i].at !== iso) { events[i] = { ...events[i], at: iso }; touched = true; }
        } else if (i >= 0 && events[i].source === TYPED) { events.splice(i, 1); touched = true; }
      }
      if (touched) { trip.events = events; changed.add(trip); }
      const g = plateKey(trip.plate) + '|' + trip.date;
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push({ trip, target, status });
    }
    const min = (t) => (t.sgl.min == null ? 1e6 : t.sgl.min);
    for (const list of groups.values()) {
      list.sort((a, b) => min(a.trip) - min(b.trip) || (a.trip.sgl.pos || 0) - (b.trip.sgl.pos || 0));
      let last = -1;
      list.forEach((x, i) => { if (x.target) last = i; });
      list.forEach((x, i) => {
        // รอบหลังมีเวลาแล้ว → รอบก่อนหน้าต้องจบไปแล้ว
        let want = x.status, rank = x.target;
        if (i < last && rank < 4) { want = 'pending_delivery_entry'; rank = 4; }
        if (rank > (RANK[x.trip.status] || 0)) {
          x.trip.status = want;
          delete x.trip.pending;
          changed.add(x.trip);
        }
      });
    }
    return [...changed];
  }

  function fmtPhone(s) {
    const d = String(s || '').replace(/\D/g, '');
    return d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}` : String(s || '');
  }
  const tripKey = (rowId) => 'sgl|' + rowId;

  // ---------- ฐานข้อมูลรถ/คนขับของ Tracking SGL ----------
  const plateKey = (s) => String(s || '').toLowerCase().replace(/[\s\-_.]/g, '');
  // วางหลายบรรทัดจาก Excel/แชต: "ชื่อ นามสกุล 081-234-5678" (คั่นด้วยเว้นวรรค แท็บ หรือจุลภาค) → { name, phone }
  function parseDriverLines(text) {
    const out = [];
    for (const line of String(text || '').split(/\r?\n/)) {
      let rest = line.replace(/[\t,;|]+/g, ' ').trim();
      if (!rest) continue;
      let phone = '';
      const m = rest.match(/(?:\+?\d[\d\- ]{7,}\d)\s*$/);
      if (m) {
        phone = m[0].replace(/\D/g, '');
        if (phone.length === 9 && /^[689]/.test(phone)) phone = '0' + phone;   // Excel ตัดศูนย์หน้าเบอร์ทิ้ง
        rest = rest.slice(0, m.index).trim();
      }
      rest = rest.replace(/^\d{1,3}[.)]\s*/, '').replace(/\s+/g, ' ').trim();   // ตัดเลขลำดับหน้าชื่อ
      if (rest) out.push({ name: rest, phone });
    }
    return out;
  }
  // เรียงแถวในวันเดียวกันตามลำดับที่นำเข้า/แทรก
  const sortRows = (rows) => [...rows].sort((a, b) => (a.pos || 0) - (b.pos || 0) || (a.id < b.id ? -1 : 1));

  const api = {
    findGrid, cellInk, wordSpans, respace, cleanText, parseDate, parseTime, planChoices, planMinutes, mapHeader, parseTable, expand, REPORT_COLS,
    normPlace, stationFor, placeScore, matchStation, suggestName, formDate, clock, isCarry, actuals, typedIso, applyManual, fmtPhone, tripKey, plateKey, parseDriverLines, sortRows
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Sgl = api;
})(this);
