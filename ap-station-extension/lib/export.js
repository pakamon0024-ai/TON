// สร้างไฟล์ Excel "รายงานเที่ยววิ่ง" ตามฟอร์แมตใบรายงานของบริษัท (ตัวอย่าง: ตัวอย่างไฟล์รายงานเที่ยววิ่ง.pdf)
// 1 ชีตต่อ 1 วัน: ซ้าย = ข้อมูลเที่ยว/คนขับ/HAWB · กลาง = สถานที่รับ + สถานที่ส่ง (เข้า-ออก ชั่วโมงรวม Free time Charge) · ขวา = Total + เกณฑ์ Charge
// ไม่แตะ DOM เพื่อทดสอบด้วย node ได้
(function (root) {
  const Waiting = root.Waiting || (typeof require !== 'undefined' ? require('./waiting.js') : null);
  const XlsxWriter = root.XlsxWriter || (typeof require !== 'undefined' ? require('./xlsxwriter.js') : null);

  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const pad = (n) => String(n).padStart(2, '0');
  const sheetDate = (iso) => { const [y, m, d] = iso.split('-'); return `${+d}-${MON[+m - 1]}-${y.slice(2)}`; };
  const thDate = (iso) => (iso ? iso.split('-').reverse().join('/') : '');

  // เวลาเป็นเลขวันของ Excel (ใช้เวลาท้องถิ่นของเครื่อง ตัดวินาที) / เศษส่วนของวัน
  const serialDT = (iso) => { const d = new Date(iso); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes()) / 86400000 + 25569; };
  const serialDate = (ymd) => { const [y, m, d] = ymd.split('-').map(Number); return Date.UTC(y, m - 1, d) / 86400000 + 25569; };
  const clock = (iso) => { const d = new Date(iso); return (d.getHours() * 60 + d.getMinutes()) / 1440; };
  const dur = (min) => min / 1440;

  const MANUAL_KEY = { pick_in: 'pickIn', pick_out: 'pickOut', del_in: 'delIn', del_out: 'delOut' };
  const TYPES = ['pick_in', 'pick_out', 'del_in', 'del_out'];

  // เวลาแต่ละจุดของเที่ยว: เวลาที่ระบบจับ/แก้เอง ก่อน ถ้าไม่มีใช้เวลาที่ผู้ใช้ลงในไฟล์ Truck Detail (manualAt)
  function effective(t) {
    const events = [], fromFile = [];
    for (const type of TYPES) {
      const e = (t.events || []).find((x) => x.type === type && Date.parse(x.at) > 0);
      if (e) { events.push(e); continue; }
      const m = t.manualAt && t.manualAt[MANUAL_KEY[type]];
      if (m && Date.parse(m) > 0) { events.push({ type, at: m, source: 'file' }); fromFile.push(type); }
    }
    return { trip: { ...t, events }, events, fromFile };
  }

  function remarkOf(t, eff, now) {
    const out = [...(t.remarks || [])];
    if (t.status === 'cancelled') out.unshift('ยกเลิกงาน');
    const has = (type) => eff.events.some((e) => e.type === type);
    const past = ['at_delivery', 'pending_delivery_entry', 'done'].includes(t.status);
    if (past && !has('pick_in') && !has('pick_out')) out.push('ไม่ทราบเวลาจุดรับ');
    if (eff.events.some((e) => e.source === 'gps-path')) out.push('เวลาประมาณจากเส้นทาง GPS');
    if (has('pick_in') && !has('pick_out') && !past) out.push('ยังอยู่จุดรับ');
    if (has('del_in') && !has('del_out')) out.push('ยังอยู่จุดส่ง');
    if (eff.fromFile.length) out.push('เวลาจากไฟล์ Truck Detail');
    return out.join(' · ');
  }

  function buildWorkbook(trips, stations, settings, now) {
    const S = settings || {};
    const wb = XlsxWriter.create();
    const rateP = (Waiting.optsFor(S, 'pick').ratePerHour != null ? Waiting.optsFor(S, 'pick').ratePerHour : Waiting.DEFAULTS.ratePerHour);
    const rateD = (Waiting.optsFor(S, 'del').ratePerHour != null ? Waiting.optsFor(S, 'del').ratePerHour : Waiting.DEFAULTS.ratePerHour);
    const crit = {
      none: S.waitNoChargeMin == null ? Waiting.DEFAULTS.graceMin : S.waitNoChargeMin,
      down: S.waitRoundDownMin == null ? Waiting.DEFAULTS.roundDownMin : S.waitRoundDownMin,
      half: S.waitHalfMin == null ? Waiting.DEFAULTS.halfMin : S.waitHalfMin
    };
    const freeP = S.waitFreeHours == null ? Waiting.DEFAULTS.freeHours : S.waitFreeHours;
    const freeD = S.waitFreeHoursDel == null ? freeP : S.waitFreeHoursDel;

    // ---------- สไตล์ ----------
    const C = { orange: 'FFC000', yellow: 'FFFF00', blue: '9DC3E6', green: 'C6E0B4', pink: 'EAB8E4', red: 'F4B183', lblue: 'BDD7EE', gData: 'E2F0D9', pData: 'F9E3F6', rData: 'FBE4D5' };
    const hdr = (fill, extra) => wb.style({ bold: true, fill, border: true, h: 'center', v: 'center', wrap: true, sz: 9, ...(extra || {}) });
    const H = {
      orange: hdr(C.orange), redTxt: hdr(C.yellow, { color: 'FF0000' }), blue: hdr(C.blue), green: hdr(C.green, { sz: 10 }), pink: hdr(C.pink),
      total: hdr(C.red), crit: hdr(C.lblue)
    };
    const cell = (extra) => wb.style({ border: true, v: 'center', sz: 9, ...(extra || {}) });
    const D = {
      text: cell({ h: 'left' }), ctr: cell({ h: 'center' }), wrap: cell({ h: 'left', wrap: true }),
      time: cell({ h: 'center', numFmt: 'h:mm' }),
      dt: cell({ h: 'center', numFmt: 'dd/mm/yyyy h:mm', fill: C.gData }), dur: cell({ h: 'center', numFmt: '[h]:mm', fill: C.gData }), money: cell({ h: 'center', numFmt: '#,##0.00', fill: C.gData }),
      tDur: cell({ h: 'center', numFmt: '[h]:mm', fill: C.rData, bold: true }), tMoney: cell({ h: 'center', numFmt: '#,##0.00', fill: C.rData, bold: true }),
      hawbs: cell({ h: 'left', wrap: true, fill: C.pData }), num: cell({ h: 'center', numFmt: '0' }),
      title: wb.style({ bold: true, sz: 11 }), titleDate: wb.style({ bold: true, sz: 11, numFmt: 'd-mmm-yy', h: 'left' }),
      rate: wb.style({ bold: true, sz: 10, h: 'center', numFmt: '0' }), critTxt: cell({ h: 'left', wrap: true }), critNum: cell({ h: 'center', numFmt: '0', bold: true })
    };

    const WIDTHS = [4.5, 12, 12, 6, 6.5, 6.5, 26, 6.5, 6.5, 10, 19, 13, 17, 24, 13, 11, 36, 16.5, 16.5, 8.5, 7.5, 10, 9, 10, 16.5, 16.5, 8.5, 7.5, 10, 9, 10, 9.5, 11, 52, 7];

    // ---------- ชีตรายวัน ----------
    const byDate = new Map();
    for (const t of trips) { if (!byDate.has(t.date)) byDate.set(t.date, []); byDate.get(t.date).push(t); }
    const days = [];

    for (const date of [...byDate.keys()].sort()) {
      const ws = wb.sheet(sheetDate(date));
      ws.cols(WIDTHS);
      // แถวหัวบน: วันที่ + หัวกลุ่ม + อัตรา
      ws.set(0, 0, 'Truck Detail Pick up date :', D.title).merge(0, 0, 0, 3);
      ws.set(0, 4, serialDate(date), D.titleDate).merge(0, 4, 0, 6);
      ws.set(0, 17, 'สถานที่รับ', H.green).merge(0, 17, 0, 22, H.green);
      ws.set(0, 23, rateP, D.rate);
      ws.set(0, 24, 'สถานที่ส่ง', H.green).merge(0, 24, 0, 29, H.green);
      ws.set(0, 30, rateD, D.rate);
      // แถวหัวคอลัมน์
      const grp = (rate) => ['In (วันที่+เวลา)', 'Out (วันที่+เวลา)', 'ชั่วโมงรวม', 'Free time', 'ชั่วโมงหลังหัก Free time', 'time (Charge)', `คิดค่าชาร์จ (${rate} บาท)`];
      const head = [
        ['No.', H.orange], ['PACKING NO.', H.orange], ['HAWB', H.orange], ['Total', H.orange], ['In', H.blue], ['Out', H.blue], ['Pick up', H.orange], ['In', H.blue], ['Out', H.blue],
        ['Truck', H.orange], ['Driver', H.orange], ['Tel.', H.orange], ['ID card number', H.orange], ['REMARK', H.redTxt], ['Job order no.', H.redTxt], ['ชื่อผู้จอง', H.orange],
        ['HAWB (รวมต่อ Item)', H.pink],
        ...grp(rateP).map((x) => [x, H.blue]), ...grp(rateD).map((x) => [x, H.blue]),
        ['Total Hour charge', H.total], ['Total Charge amount', H.total], ['เกณฑ์ Charge (นาที)', H.crit], ['นาที', H.crit]
      ];
      head.forEach(([label, st], c) => ws.set(1, c, label, st));
      ws.rowHeight(0, 20).rowHeight(1, 52).freeze(2, 3);
      // ตารางเกณฑ์ Charge (ขวาสุด)
      [['รวมไม่เกิน → ไม่คิด', crit.none], ['เศษนาทีไม่เกิน → ปัดลงชั่วโมงเต็ม', crit.down], ['เศษนาทีไม่เกิน → คิดครึ่งชั่วโมง (เกินปัดขึ้นเต็มชั่วโมง)', crit.half]]
        .forEach(([txt, n], i) => { ws.set(2 + i, 33, txt, D.critTxt); ws.set(2 + i, 34, n, D.critNum); });

      const list = byDate.get(date);
      let r = 2;
      const day = { trips: list.length, hawb: 0, done: 0, pH: 0, pA: 0, dH: 0, dA: 0 };

      for (const t of list) {
        const eff = effective(t);
        const rows = Math.max(1, (t.hawbs || []).length);
        const last = r + rows - 1;
        const wp = Waiting.forTrip(eff.trip, Waiting.optsFor(S, 'pick'), now);
        const wd = Waiting.forTrip(eff.trip, Waiting.optsFor(S, 'del'), now, 'del');
        const at = (type) => (eff.events.find((e) => e.type === type) || {}).at;

        // ต่อ HAWB
        for (let i = 0; i < rows; i++) {
          const h = (t.hawbs || [])[i];
          const total = h && h.total !== '' && h.total != null && Number.isFinite(Number(h.total)) ? Number(h.total) : (h ? h.total : '');
          ws.set(r + i, 1, h ? h.packingNo || '' : '', D.ctr);
          ws.set(r + i, 2, h ? h.hawb : '', D.ctr);
          ws.set(r + i, 3, total, D.ctr);
          ws.set(r + i, 6, t.routeText || '', D.text);
        }
        // ต่อเที่ยว (ผสานเซลล์ในแนวตั้งตามจำนวน HAWB)
        const put = (c, v, st) => { ws.set(r, c, v, st); ws.merge(r, c, last, c, st); };
        const noNum = /^\d+$/.test(String(t.no || '')) ? Number(t.no) : (t.no || '');
        put(0, noNum, D.ctr);
        put(4, at('pick_in') ? clock(at('pick_in')) : '', D.time); put(5, at('pick_out') ? clock(at('pick_out')) : '', D.time);
        put(7, at('del_in') ? clock(at('del_in')) : '', D.time); put(8, at('del_out') ? clock(at('del_out')) : '', D.time);
        put(9, t.plate || '', D.ctr);
        put(10, t.driver || '', D.wrap);
        put(11, '', D.ctr); put(12, '', D.ctr); // เบอร์โทร/เลขบัตร: ระบบไม่อ่านจากไฟล์ (PDPA) เว้นว่างไว้
        put(13, remarkOf(t, eff, now), D.wrap);
        put(14, t.jobNo || '', D.ctr); put(15, t.booker || '', D.ctr);
        put(16, (t.hawbs || []).map((h) => h.hawb).join(', '), D.hawbs);

        const group = (c0, w, freeH) => {
          if (!w) { for (let k = 0; k < 7; k++) put(c0 + k, '', k < 2 ? D.dt : k === 6 ? D.money : D.dur); return; }
          const inIso = at(c0 === 17 ? 'pick_in' : 'del_in'), outIso = at(c0 === 17 ? 'pick_out' : 'del_out');
          const excess = Math.max(0, w.stayMin - freeH * 60);
          put(c0, inIso ? serialDT(inIso) : '', D.dt);
          put(c0 + 1, outIso ? serialDT(outIso) : '', D.dt);
          put(c0 + 2, dur(w.stayMin), D.dur);
          put(c0 + 3, dur(freeH * 60), D.dur);
          put(c0 + 4, dur(excess), D.dur);
          put(c0 + 5, dur(w.hours * 60), D.dur);
          put(c0 + 6, w.amount, D.money);
        };
        group(17, wp, freeP);
        group(24, wd, freeD);
        const th = (wp ? wp.hours : 0) + (wd ? wd.hours : 0), ta = (wp ? wp.amount : 0) + (wd ? wd.amount : 0);
        put(31, wp || wd ? dur(th * 60) : '', D.tDur);
        put(32, wp || wd ? ta : '', D.tMoney);

        // ความสูงแถว: เที่ยวที่มี HAWB แถวเดียวแต่หมายเหตุยาว ให้ข้อความไม่ถูกตัด
        const remarkLen = remarkOf(t, eff, now).length;
        for (let i = 0; i < rows; i++) ws.rowHeight(r + i, rows === 1 && remarkLen > 26 ? 15 * Math.min(4, Math.ceil(remarkLen / 26)) : 16);

        day.hawb += (t.hawbs || []).length;
        if (t.status === 'done') day.done++;
        if (wp) { day.pH += wp.hours; day.pA += wp.amount; }
        if (wd) { day.dH += wd.hours; day.dA += wd.amount; }
        r += rows;
      }
      days.push({ date, ...day });
    }

    // ---------- สรุปรายวัน (เมื่อส่งออกหลายวัน) ----------
    if (days.length > 1) {
      const ws = wb.sheet('สรุปรายวัน');
      ws.cols([12, 11, 11, 13, 17, 17, 17, 17, 14, 14]).rowHeight(0, 34).freeze(1, 1);
      ['วันที่', 'จำนวนเที่ยว', 'จำนวน HAWB', 'เที่ยวเสร็จสิ้น', 'Waiting จุดรับ (ชม.)', 'Waiting จุดรับ (บาท)', 'Waiting จุดส่ง (ชม.)', 'Waiting จุดส่ง (บาท)', 'รวม (ชม.)', 'รวม (บาท)']
        .forEach((l, c) => ws.set(0, c, l, H.orange));
      const tot = { trips: 0, hawb: 0, done: 0, pH: 0, pA: 0, dH: 0, dA: 0 };
      const put = (r, d, bold) => {
        const sd = bold ? { bold: true } : {};
        const txt = wb.style({ border: true, h: 'center', sz: 9, ...sd }), n0 = wb.style({ border: true, h: 'center', sz: 9, numFmt: '0', ...sd });
        const du = wb.style({ border: true, h: 'center', sz: 9, numFmt: '[h]:mm', ...sd }), mo = wb.style({ border: true, h: 'center', sz: 9, numFmt: '#,##0.00', ...sd });
        [d.label, d.trips, d.hawb, d.done, dur(d.pH * 60), d.pA, dur(d.dH * 60), d.dA, dur((d.pH + d.dH) * 60), d.pA + d.dA].forEach((v, c) => {
          ws.set(r, c, v, c === 0 ? txt : c < 4 ? n0 : [4, 6, 8].includes(c) ? du : mo);
        });
      };
      days.forEach((d, i) => { put(1 + i, { ...d, label: thDate(d.date) }); for (const k of Object.keys(tot)) tot[k] += d[k]; });
      put(1 + days.length, { ...tot, label: 'รวม' }, true);
    }
    if (!days.length) wb.sheet('รายงานเที่ยววิ่ง');
    return wb.toBytes();
  }

  const api = { buildWorkbook, effective };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Exporter = api;
})(this);
