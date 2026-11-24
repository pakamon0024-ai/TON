// Waiting Time ที่จุดรับ/จุดส่ง: รอฟรีช่วงแรก ส่วนที่เกินปัดเป็นชั่วโมงที่คิดเงินได้ตาม "เกณฑ์ Charge (นาที)" ในใบรายงานเที่ยววิ่ง
//   ส่วนเกินรวมไม่เกิน 40 นาที            → ไม่คิด
//   เศษนาที (หลังตัดชั่วโมงเต็ม) ไม่เกิน 10 → ปัดลงเป็นชั่วโมงเต็ม
//   เศษนาที ไม่เกิน 39                     → คิดครึ่งชั่วโมง (เช่น 1:30)
//   เศษนาทีเกินนั้น                        → ปัดขึ้นเป็นชั่วโมงเต็มถัดไป
// ทั้ง 3 ค่าปรับได้ในตั้งค่า (waitNoChargeMin / waitRoundDownMin / waitHalfMin)
(function (root) {
  const DEFAULTS = { freeHours: 3, ratePerHour: 30, graceMin: 40, roundDownMin: 10, halfMin: 39 };

  // excessMin = นาทีที่เกินช่วงฟรี → ชั่วโมงที่คิดเงิน
  function billableHours(excessMin, graceMin, roundDownMin, halfMin) {
    const g = graceMin == null ? DEFAULTS.graceMin : graceMin;
    const rd = roundDownMin == null ? DEFAULTS.roundDownMin : roundDownMin;
    const hf = halfMin == null ? DEFAULTS.halfMin : halfMin;
    if (!(excessMin > g)) return 0;
    const n = Math.floor(excessMin / 60);
    const r = excessMin - n * 60;
    if (r <= rd) return n;
    if (r <= hf) return n + 0.5;
    return n + 1;
  }

  // ตัวเลือกจากตั้งค่า: point = 'del' ใช้ค่าจุดส่ง ไม่ระบุ = จุดรับ (ตัดค่า undefined ออกเพื่อให้ใช้ค่าตั้งต้นแทน)
  function optsFor(settings, point) {
    const s = settings || {};
    const del = point === 'del';
    const o = {
      freeHours: del ? s.waitFreeHoursDel : s.waitFreeHours,
      ratePerHour: del ? s.waitRateDel : s.waitRate,
      graceMin: s.waitNoChargeMin, roundDownMin: s.waitRoundDownMin, halfMin: s.waitHalfMin
    };
    for (const k of Object.keys(o)) if (o[k] == null || Number.isNaN(o[k])) delete o[k];
    return o;
  }

  // stayMin = เวลาที่อยู่จุดนั้นทั้งหมด (นาที)
  function calc(stayMin, opts) {
    const o = { ...DEFAULTS, ...(opts || {}) };
    const excess = Math.max(0, stayMin - o.freeHours * 60);
    const hours = billableHours(excess, o.graceMin, o.roundDownMin, o.halfMin);
    return { stayMin, excessMin: excess, freeMin: o.freeHours * 60, hours, amount: hours * o.ratePerHour, rate: o.ratePerHour };
  }

  // เที่ยวหนึ่ง: เริ่มนับตอนเข้าจุด จบตอนออกจุด (ถ้ายังอยู่ ใช้เวลาปัจจุบัน) คืน null ถ้ายังไม่เข้าจุดนั้น
  // point = 'del' นับที่จุดส่ง (เข้า-ออกจุดส่ง) ไม่ระบุ = จุดรับ · นับเป็นนาทีเต็ม (ตัดวินาที) ให้ตรงกับเวลา h:mm ที่แสดง
  function forTrip(trip, opts, now, point) {
    const ev = (type) => (trip.events || []).find((e) => e.type === type);
    const types = point === 'del' ? ['del_in', 'del_out'] : ['pick_in', 'pick_out'];
    const inE = ev(types[0]), outE = ev(types[1]);
    if (!inE) return null;
    const start = Date.parse(inE.at);
    const end = outE ? Date.parse(outE.at) : (now || Date.now());
    if (!(start > 0) || !(end >= start)) return null;
    const minutes = Math.floor(end / 60000) - Math.floor(start / 60000);
    return { ...calc(minutes, opts), ongoing: !outE };
  }

  const api = { billableHours, calc, forTrip, optsFor, DEFAULTS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Waiting = api;
})(this);
