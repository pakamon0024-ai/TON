/* global L, XLSX, Geo, TruckParser, Store, CcSync, Booking, BookingExport, Ocr, SglView, Detect, Sgl */
(async function () {
  'use strict';

  // ป้ายสถานะที่แสดง: รถยังไม่ออกจากจุดรับ (ทั้งยังไม่ถึงและอยู่ในสถานี) = รอขึ้นงาน, ยังไม่ออกจากจุดส่ง = รอลงงาน
  const STATUS = {
    waiting_pickup: 'กำลังไปรับงาน',
    at_pickup: 'รอขึ้นงาน',
    pending_pickup_entry: 'รอกรอกขึ้นงาน',
    waiting_delivery: 'กำลังไปส่งงาน',
    at_delivery: 'รอลงงาน',
    pending_delivery_entry: 'รอบันทึกเว็บลูกค้า',
    done: 'บันทึกเว็บลูกค้าแล้ว',
    queued: 'รอคิวรอบก่อน',         // Tracking SGL: รอบที่ยังไม่ถึงคิว GPS ยังไม่ลงเวลา
    cancelled: 'ยกเลิกงาน'          // ผู้ใช้ตั้งเอง: GPS เลิกติดตาม ไม่เลื่อนสถานะต่อ
  };
  // ตัวเลือกในหน้าแก้ไข ต้องแยกให้ชัดเพราะป้ายซ้ำกันได้
  const EDIT_STATUS = {
    waiting_pickup: 'กำลังไปรับงาน (ยังไม่ถึงจุดรับ)',
    at_pickup: 'รอขึ้นงาน (อยู่ในจุดรับ)',
    pending_pickup_entry: STATUS.pending_pickup_entry,
    waiting_delivery: STATUS.waiting_delivery,
    at_delivery: 'รอลงงาน (อยู่ในจุดส่ง)',
    pending_delivery_entry: STATUS.pending_delivery_entry,
    done: STATUS.done,
    queued: STATUS.queued + ' (Tracking SGL)',
    cancelled: STATUS.cancelled + ' (GPS เลิกติดตาม)'
  };
  const statusLabel = (s) => STATUS[s] || s;
  // ตัวกรองสถานะในหน้าเที่ยวงาน แบ่งตามตำแหน่งของรถ (หลายสถานะรวมเป็นขั้นเดียวได้)
  const PHASE = {
    waiting_pickup: 'กำลังไปรับงาน',        // ยังไม่ถึงจุดรับ
    at_pickup: 'รอขึ้นงาน',                 // เข้าจุดรับแล้วแต่ยังไม่ออก
    pending_pickup_entry: 'กำลังไปส่งงาน',   // ออกจุดรับแล้ว ยังไม่ถึงจุดส่ง
    waiting_delivery: 'กำลังไปส่งงาน',
    at_delivery: 'รอลงงาน',                 // เข้าจุดส่งแล้วแต่ยังไม่ออก
    pending_delivery_entry: 'ลงงานแล้ว',     // ออกจากจุดส่งแล้ว
    done: 'ลงงานแล้ว'
  };
  const PHASE_ORDER = ['กำลังไปรับงาน', 'รอขึ้นงาน', 'กำลังไปส่งงาน', 'รอลงงาน', 'ลงงานแล้ว'];
  const phaseOf = (s) => PHASE[s] || statusLabel(s);   // รอคิว/ยกเลิก ใช้ป้ายของตัวเอง

  let db = await Store.load();
  let importState = null;

  // ---------- helpers ----------
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = (p) => p + '-' + Math.random().toString(36).slice(2, 9);
  const stationById = (id) => db.stations.find((s) => s.id === id);
  const routeById = (id) => db.routes.find((r) => r.id === id);
  const completeRoutes = () => db.routes.filter((r) => r.pattern && r.pickupStationId && r.deliveryStationId);
  const todayStr = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
  const thDate = (iso) => { if (!iso) return '-'; const [y, m, d] = iso.split('-'); return `${d}/${m}/${y}`; };

  function toast(msg, isErr) {
    const t = $('toast');
    t.textContent = msg;
    t.className = 'toast show' + (isErr ? ' err' : '');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => (t.className = 'toast'), 2600);
  }

  async function persist(keys) {
    // เที่ยวเปลี่ยน → จัดคิวรอบ Tracking SGL ใหม่ (เปิดรอบถัดไปเมื่อรอบก่อนจบ/ถูกลบ)
    // เวลาที่พิมพ์เองใน Tracking SGL เลื่อนสถานะเที่ยวก่อน แล้วจึงจัดคิว GPS จะบันทึกต่อจากจุดนั้น
    if (keys.includes('sglRows') && Sgl.applyManual(db.sglRows, db.trips).length && !keys.includes('trips')) keys = [...keys, 'trips'];
    if (keys.includes('trips')) Detect.advanceQueue(db.trips, Detect.thaiDate(Date.now()));
    const patch = {};
    for (const k of keys) patch[k] = db[k];
    await Store.save(patch);
    if (keys.some((k) => SYNCED.includes(k))) kickSync();
  }

  // แก้ข้อมูลที่แชร์ → ให้ background ซิงก์ (รวมการแก้ถี่ ๆ เป็นรอบเดียว)
  const SYNCED = ['trips', 'stations', 'routes', 'bkDrivers', 'bookings', 'sglRows', 'sglMaster'];
  let syncTimer = null;
  function kickSync() {
    if (!(db.settings.syncUrl && db.settings.syncKey) || typeof chrome === 'undefined' || !chrome.runtime) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => { chrome.runtime.sendMessage({ type: 'sync-now' }).catch(() => {}); }, 800);
  }

  // สถานีทุกแห่งเป็นได้ทั้งจุดรับและจุดส่ง (บทบาทกำหนดที่เส้นทาง/เที่ยว) · ค่า type ในข้อมูลเก่าไม่ถูกใช้แล้ว
  function stationOptions(selectedId) {
    const list = db.stations;
    return '<option value="">— เลือก —</option>' + list.map((s) =>
      `<option value="${esc(s.id)}"${s.id === selectedId ? ' selected' : ''}>${esc(s.name)}</option>`).join('');
  }

  // ---------- แท็บ ----------
  let mapReady = false;
  document.querySelectorAll('#tabs button').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));
  function showTab(name) {
    document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
    document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + name));
    if (name === 'trips') renderTrips();
    if (name === 'stations') { if (!mapReady) initMap(); setTimeout(() => map.invalidateSize(), 50); renderStations(); }
    if (name === 'cc') renderCc();
    if (name === 'routes') renderRoutes();
    if (name === 'settings') renderSettings();
    if (name === 'booking') renderBooking();
    if (name === 'sgl') sgl.render();
    try { localStorage.setItem('ap.lastTab', name); } catch (e) { /* ไม่สำคัญ */ }
  }

  // ---------- เที่ยวงาน ----------
  function defaultTripDate() {
    const dates = [...new Set(db.trips.map((t) => t.date))].sort();
    return dates.includes(todayStr()) ? todayStr() : (dates[dates.length - 1] || todayStr());
  }
  $('trips-date').value = defaultTripDate();
  $('trips-date').addEventListener('change', renderTrips);

  const hhmm = (iso) => (iso ? new Date(iso).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }) : '-');
  // เวลา + วันในวงเล็บ (d/m) เมื่อไม่ใช่วันเดียวกับเที่ยว เช่น 02:15 (29/10)
  function hhmmDay(iso, tripDate) {
    if (!iso) return '-';
    const d = new Date(iso);
    const day = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    return hhmm(iso) + (day !== tripDate ? ` (${+day.slice(8)}/${+day.slice(5, 7)})` : '');
  }
  // ตำแหน่งปัจจุบัน: พิกัด (กดเปิดแผนที่) · ความเร็ว · นอกสถานีให้บอกสถานีที่ใกล้ที่สุด · ไม่ส่งพิกัดไปที่ไหนจนกว่าผู้ใช้กดลิงก์
  function currentPlace(t, hit) {
    const p = t.lastPos;
    if (!p || !Number.isFinite(p.lat) || !Number.isFinite(p.lng)) return '';
    let near = '';
    if (!hit) {
      let best = null;
      for (const s of db.stations) {
        if (!s.polygon) continue;
        const m = Geo.distToStationM(s, p.lat, p.lng);
        if (m != null && (!best || m < best.m)) best = { s, m };
      }
      if (best) near = ` · ใกล้ ${esc(best.s.name)} ${best.m < 1000 ? Math.round(best.m) + ' ม.' : (best.m / 1000).toFixed(1) + ' กม.'}`;
    }
    const speed = Number(p.speed) > 0 ? ` · ${Math.round(p.speed)} กม./ชม.` : ' · จอด';
    const xy = `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`;
    return `<div>📍 <a href="https://www.google.com/maps?q=${xy}" target="_blank" rel="noopener" title="เปิดตำแหน่งล่าสุดใน Google Maps">${xy.replace(',', ', ')}</a><span class="muted">${near}${speed}</span></div>`;
  }

  function gpsTimes(t) {
    // รถยังอยู่ในสถานี = ยังไม่มีเวลาออก (เที่ยวที่วนกลับเข้ามาอาจมีเวลาออกเก่าค้างอยู่)
    const stillIn = { at_pickup: 'pick_out', at_delivery: 'del_out' }[t.status];
    const at = (type) => (type === stillIn ? '-' : hhmmDay(((t.events || []).find((e) => e.type === type) || {}).at, t.date));
    let where = '';
    if (t.lastPos) {
      const hit = db.stations.find((s) => Geo.inStation(s, t.lastPos.lat, t.lastPos.lng));
      where = `<div class="muted">ล่าสุด ${hhmmDay(t.lastPos.time, t.date)} · ${hit ? 'ใน ' + esc(hit.name) : 'นอกสถานี'}` +
        `${t.pending ? ` · รอยืนยัน ${t.pending.count}` : ''}</div>` + currentPlace(t, hit);
      const e = Detect.eta(t, db.stations, db.settings);
      if (e) {
        const [clat, clng] = e.center;
        where += `<div title="พิกัดกลางสถานี ${clat.toFixed(5)}, ${clng.toFixed(5)} · คำนวณจากระยะเส้นตรง×1.3 ÷ ${Math.round(e.speedKmh)} กม./ชม.${e.moving ? ' (ความเร็วจริง)' : ' (ค่าตั้งต้น)'}">` +
          `<b>ETA ${esc(e.station.name)} ${hhmmDay(e.eta, t.date)}</b> <span class="muted">· ${e.km.toFixed(1)} กม. · ~${Math.max(1, Math.round(e.minutes))} นาที${e.stale ? ' · พิกัดไม่สด' : ''}</span></div>`;
      }
    } else where = '<div class="muted">ยังไม่มีพิกัด</div>';
    // ข้ามจุดรับไปแล้ว (อยู่จุดส่ง/ออกจุดส่ง/เสร็จ) แต่ไม่มีเวลาเข้า-ออกจุดรับ = GPS พลาด ให้แสดง "ไม่ทราบ" แล้วแก้เวลาเองได้ที่ปุ่มแก้ไข
    const pastPickup = ['at_delivery', 'pending_delivery_entry', 'done'].includes(t.status);
    const tm = (type, cls) => {
      const v = at(type);
      if (v === '-' && pastPickup && (type === 'pick_in' || type === 'pick_out')) {
        return '<span class="tm unk" title="GPS ไม่ได้จับเวลาจุดรับ — กดแก้ไขเพื่อใส่เวลาเอง">ไม่ทราบเวลา</span>';
      }
      return `<span class="tm ${v === '-' ? 'none' : cls}">${v}</span>`;
    };
    return `<div class="tm-row"><b>รับ</b> เข้า ${tm('pick_in', 'in')} ออก ${tm('pick_out', 'out')}</div>` +
      `<div class="tm-row"><b>ส่ง</b> เข้า ${tm('del_in', 'in')} ออก ${tm('del_out', 'out')}</div>${where}`;
  }

  // กรอกเว็บลูกค้าเสร็จแล้ว → เลื่อนไปขั้นถัดไป
  const NEXT_AFTER_FILL = { pending_pickup_entry: 'waiting_delivery', pending_delivery_entry: 'done' };
  const EVENT_TYPES = ['pick_in', 'pick_out', 'del_in', 'del_out'];
  const toLocalInput = (iso) => { if (!iso) return ''; const d = new Date(iso); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
  let editingKey = null;
  const fromGps = (e) => e.source === 'gps' || e.source === 'gps-path';

  // ทะเบียน/คนขับที่เลือกได้ในหน้าต่างแก้ไข · เที่ยว Tracking SGL ใช้ฐานข้อมูลรถ/คนขับของเมนูนั้น
  const sglDriverList = () => db.sglMaster.filter((x) => x.type === 'driver' && x.name);
  function editPlates() {
    const seen = new Map();
    for (const p of [...bkPlateChoices(), ...db.sglMaster.filter((x) => x.type === 'truck').map((x) => x.plate)]) if (p && !seen.has(bkNorm(p))) seen.set(bkNorm(p), p);
    return [...seen.values()].sort((a, b) => a.localeCompare(b, 'th'));
  }
  function editDrivers(t) {
    const list = t.sgl ? sglDriverList().map((x) => x.name) : db.bkDrivers.map((x) => x.name);
    return [...new Set(list.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'th'));
  }
  const stName = (id) => (stationById(id) || {}).name || '?';
  // เส้นทางที่เลือกในหน้าต่างแก้ไข → สถานีใหม่ และฝั่งไหนเปลี่ยน ('' = ไม่เปลี่ยน)
  function editRouteChange(t) {
    const rt = $('edit-route').value ? routeById($('edit-route').value) : null;
    return { rt, pick: !!(rt && rt.pickupStationId !== t.pickupStationId), del: !!(rt && rt.deliveryStationId !== t.deliveryStationId) };
  }
  // ชนิดเวลาที่ใช้ไม่ได้แล้วหลังแก้: เปลี่ยนรถ = ทุกช่อง · เปลี่ยนสถานี = เฉพาะฝั่งที่เปลี่ยน
  function staleTypes(plateChanged, change) {
    return EVENT_TYPES.filter((k) => plateChanged || (k.startsWith('pick') ? change.pick : change.del));
  }
  // เปลี่ยนรถ/สถานี และเที่ยวมีเวลาจาก GPS ของเดิมอยู่ → ให้ผู้ใช้เลือกว่าจะล้างไหม
  function updateResetRow() {
    const t = db.trips.find((x) => x.key === editingKey);
    if (!t) return;
    const v = $('edit-plate').value.trim();
    const plateChanged = !!v && bkNorm(v) !== bkNorm(t.plate);
    const change = editRouteChange(t), stale = staleTypes(plateChanged, change);
    const show = (t.events || []).some((e) => fromGps(e) && stale.includes(e.type));
    $('edit-reset-row').hidden = !show;
    if (!show) { $('edit-reset').checked = false; return; }
    const side = change.pick && change.del ? 'สถานีเดิมทั้งสองจุด' : change.pick ? 'จุดรับเดิม' : 'จุดส่งเดิม';
    $('edit-reset-label').innerHTML = plateChanged ? '<b>ล้างเวลา GPS ของรถคันเดิม</b> แล้วเริ่มติดตามคันใหม่' : `<b>ล้างเวลา GPS ของ${side}</b>`;
    $('edit-reset-help').textContent = (plateChanged
      ? 'ติ๊กเมื่อใส่ทะเบียนผิดมาตั้งแต่แรก (เวลาที่ได้เป็นของรถคนอื่น) · ไม่ติ๊กเมื่อเปลี่ยนรถกลางทาง (เก็บเวลาเดิมไว้)'
      : 'ติ๊กเมื่อเวลานั้นเป็นของสถานีที่ใส่ผิด · ไม่ติ๊กเมื่อต้องการเก็บเวลาเดิมไว้') + ' · เวลาที่กรอกเองไม่ถูกล้าง · GPS ไม่ลงเวลาย้อนหลัง';
  }
  $('edit-route').addEventListener('change', updateResetRow);
  ['edit-plate', 'edit-driver'].forEach((id) => {
    // datalist แสดงเฉพาะตัวที่ตรงกับข้อความในช่อง จึงล้างชั่วคราวตอนคลิกให้เห็นรายการครบ · ไม่ได้เลือกอะไรก็คืนค่าเดิม
    $(id).addEventListener('focus', (e) => { e.target.dataset.prev = e.target.value; e.target.value = ''; });
    $(id).addEventListener('input', (e) => { e.target.dataset.typed = '1'; updateResetRow(); });
    $(id).addEventListener('blur', (e) => { const el = e.target; if (el.value === '' && !el.dataset.typed) el.value = el.dataset.prev || ''; delete el.dataset.typed; updateResetRow(); });
    $(id).addEventListener('change', updateResetRow);
  });

  function openEdit(key) {
    const t = db.trips.find((x) => x.key === key);
    if (!t) return;
    editingKey = key;
    $('edit-title').textContent = `แก้ไขเที่ยว ${t.plate}`;
    $('edit-plate').value = t.plate || '';
    $('edit-driver').value = t.driver || '';
    delete $('edit-plate').dataset.typed; delete $('edit-driver').dataset.typed;
    $('edit-plate-list').innerHTML = editPlates().map((p) => `<option value="${esc(p)}"></option>`).join('');
    $('edit-driver-list').innerHTML = editDrivers(t).map((p) => `<option value="${esc(p)}"></option>`).join('');
    $('edit-route').innerHTML = `<option value="">ไม่เปลี่ยน — ${esc(stName(t.pickupStationId))} → ${esc(stName(t.deliveryStationId))}</option>` +
      completeRoutes().filter((r) => r.pickupStationId !== t.pickupStationId || r.deliveryStationId !== t.deliveryStationId)
        .map((r) => `<option value="${esc(r.id)}">${esc(stName(r.pickupStationId))} → ${esc(stName(r.deliveryStationId))} (${esc(r.pattern)})</option>`).join('');
    $('edit-route').value = '';
    // GPS ติดตามเฉพาะเที่ยวย้อนหลังไม่กี่วัน (เกณฑ์เดียวกับ background.js / gps-poll)
    const old = t.date < new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);
    $('edit-old-note').hidden = !old;
    $('edit-old-note').textContent = old ? `เที่ยววันที่ ${thDate(t.date)} เก่าเกินช่วงที่ GPS ติดตาม (ย้อนหลัง 2 วัน) — แก้แล้วจะไม่มีเวลาใหม่เข้ามา ต้องกรอกเวลาเอง` : '';
    $('edit-reset').checked = false;
    $('edit-reset-row').hidden = true;
    $('edit-status').innerHTML = Object.entries(EDIT_STATUS).map(([k, v]) => `<option value="${k}"${k === t.status ? ' selected' : ''}>${esc(v)}</option>`).join('');
    for (const type of EVENT_TYPES) {
      const ev = (t.events || []).find((e) => e.type === type);
      const [d, clock] = toLocalInput(ev && ev.at).split('T');
      $('edit-' + type + '-d').value = d || '';
      $('edit-' + type + '-t').value = clock || '';
    }
    editHawbs = (t.hawbs || []).map((h) => ({ ...h }));   // ค่าตอนเปิดกล่อง ใช้เทียบว่าแก้อะไรไป
    $('edit-hawbs').innerHTML = '';
    editHawbs.forEach((h, i) => addHawbRow(h, i));
    $('edit-dlg').showModal();
  }
  let editHawbs = [];
  function addHawbRow(h, i) {
    const row = document.createElement('div');
    row.className = 'edit-hawb';
    if (i != null) row.dataset.i = i;
    row.innerHTML = `<input type="text" class="eh-hawb mono" placeholder="HAWB" value="${esc(h.hawb || '')}"><input type="text" class="eh-pack mono" placeholder="Packing No." value="${esc(h.packingNo || '')}"><input type="text" class="eh-total" placeholder="CTN" value="${esc(h.total == null ? '' : String(h.total))}"><button type="button" class="btn small" title="ลบ HAWB นี้">✕</button>`;
    row.querySelector('button').addEventListener('click', () => row.remove());
    $('edit-hawbs').appendChild(row);
    return row;
  }
  $('edit-hawb-add').addEventListener('click', () => addHawbRow({}).querySelector('input').focus());
  // อ่านช่อง HAWB ในกล่องแก้ไข → { items, renamed: [[เลขเดิม, เลขใหม่]], changed, error }
  function readHawbRows() {
    const items = [], renamed = [];
    let error = '';
    $('edit-hawbs').querySelectorAll('.edit-hawb').forEach((row) => {
      const val = (c) => row.querySelector(c).value.trim();
      const hawb = val('.eh-hawb').replace(/\s+/g, ''), packingNo = val('.eh-pack'), total = val('.eh-total');
      const old = row.dataset.i == null ? null : editHawbs[Number(row.dataset.i)];
      if (!hawb) { if (packingNo || total) error = 'ใส่เลข HAWB ให้ครบ (หรือกด ✕ เพื่อลบแถว)'; return; }
      items.push({ ...(old || {}), hawb, packingNo, total });
      if (old && old.hawb !== hawb) renamed.push([old.hawb, hawb]);
    });
    const sig = (list) => JSON.stringify(list.map((h) => [h.hawb, h.packingNo || '', String(h.total == null ? '' : h.total)]));
    const changed = sig(items) !== sig(editHawbs);
    // ห้ามเฉพาะการแก้ที่ทำให้ซ้ำ "เพิ่มขึ้น" — เที่ยวที่มีเลขซ้ำอยู่ก่อนแล้วต้องแก้ทีละตัวได้
    const count = (list, v) => list.filter((h) => h.hawb === v).length;
    if (!error && items.some((h) => count(items, h.hawb) > Math.max(1, count(editHawbs, h.hawb)))) error = 'มีเลข HAWB ซ้ำกันในเที่ยวนี้';
    return { items, renamed, changed, error };
  }
  $('edit-cancel').addEventListener('click', () => $('edit-dlg').close());
  // ช่องเวลาแบบพิมพ์: "1640" "16.40" "840" "8" → "16:40" "08:40" "08:00" · ว่าง → '' · ใช้ไม่ได้ → null
  function parseClock(text) {
    const s = String(text || '').trim();
    if (!s) return '';
    const m = s.match(/^(\d{1,2})[:.](\d{2})$/) || s.match(/^(\d{1,2})(\d{2})$/) || s.match(/^(\d{1,2})()$/);
    if (!m || +m[1] > 23 || +m[2] > 59) return null;
    return `${m[1].padStart(2, '0')}:${m[2] || '00'}`;
  }
  // วันที่ที่เติมให้ = วันของช่องก่อนหน้าที่กรอกไว้ ไม่มีก็วันของเที่ยว
  function editDate(type) {
    const own = $('edit-' + type + '-d').value;
    if (own) return own;
    const prev = EVENT_TYPES.slice(0, EVENT_TYPES.indexOf(type)).reverse().find((k) => $('edit-' + k + '-t').value && $('edit-' + k + '-d').value);
    return prev ? $('edit-' + prev + '-d').value : (db.trips.find((x) => x.key === editingKey) || {}).date || '';
  }
  // ค่าของช่อง → 'YYYY-MM-DDTHH:MM' · ว่าง → '' · เวลาผิดรูปแบบ → null
  function editTime(type) {
    const clock = parseClock($('edit-' + type + '-t').value);
    return clock ? `${editDate(type)}T${clock}` : clock;
  }
  function tidyTime(type) {
    const el = $('edit-' + type + '-t'), clock = parseClock(el.value);
    if (!clock) return;
    el.value = clock;
    $('edit-' + type + '-d').value = editDate(type);
  }
  EVENT_TYPES.forEach((type, i) => {
    const el = $('edit-' + type + '-t');
    el.addEventListener('blur', () => tidyTime(type));
    el.addEventListener('focus', () => el.select());
    el.addEventListener('input', () => {   // พิมพ์ครบ 4 ตัว → ไปช่องถัดไปเอง
      if (!/^\d{4}$/.test(el.value) || parseClock(el.value) == null) return;
      tidyTime(type);
      const next = EVENT_TYPES[i + 1];
      if (next) $('edit-' + next + '-t').focus();
    });
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); tidyTime(type); $('edit-save').click(); } });
  });
  $('edit-save').addEventListener('click', async () => {
    const t = db.trips.find((x) => x.key === editingKey);
    if (!t) return $('edit-dlg').close();
    const times = {}, local = {};
    for (const type of EVENT_TYPES) {
      const v = editTime(type);
      if (v === null || (v && !(Date.parse(v) > 0))) { $('edit-' + type + '-t').focus(); return toast('เวลาไม่ถูกต้อง — พิมพ์เช่น 1640 หรือ 08:30', true); }
      local[type] = v;
      times[type] = v ? new Date(v).toISOString() : '';
    }
    const hw = readHawbRows();
    if (hw.error) return toast(hw.error, true);
    if (hw.changed) {
      const before = new Set(editHawbs.map((h) => h.hawb));
      const elsewhere = hw.items.filter((h) => !before.has(h.hawb) && db.trips.some((x) => x !== t && x.hawbs.some((o) => o.hawb === h.hawb)));
      if (elsewhere.length && !confirm(`HAWB ${elsewhere.map((h) => h.hawb).join(', ')} มีอยู่ในเที่ยวอื่นแล้ว — บันทึกต่อไหม?`)) return;
    }
    // ทะเบียน/คนขับ
    let plate = $('edit-plate').value.trim();
    if (!plate) return toast('ใส่ทะเบียนรถ', true);
    const known = editPlates().find((p) => bkNorm(p) === bkNorm(plate));   // ตรงทั้งคำเท่านั้น → ใช้ตัวสะกดในระบบ
    const plateChanged = bkNorm(plate) !== bkNorm(t.plate);
    plate = plateChanged ? known || plate : t.plate;
    let driver = $('edit-driver').value.trim();
    const driverChanged = driver !== (t.driver || '');
    const sglRow = t.sgl ? db.sglRows.find((r) => r.id === t.sgl.rowId) : null;
    let sglDriverId = null;
    if (sglRow && driverChanged) {
      // แบบฟอร์ม SGL ดึงชื่อ+เบอร์จากฐานข้อมูลคนขับของเมนู จึงต้องเป็นชื่อที่มีในฐาน
      const hit = driver ? sglDriverList().find((x) => bkNorm(x.name) === bkNorm(driver)) : null;
      if (driver && !hit) return toast(`ไม่พบ "${driver}" ในฐานข้อมูลคนขับของ Tracking SGL — เพิ่มที่เมนูนั้นก่อน`, true);
      sglDriverId = hit ? hit.id : '';
      driver = hit ? hit.name : '';
    }
    if (plateChanged && !known && !confirm(`ทะเบียน "${plate}" ไม่อยู่ในรายการรถจาก GPS/ที่เพิ่มไว้\nถ้าพิมพ์ไม่ตรงกับในระบบ GPS จะไม่มีเวลาเข้าให้ — บันทึกต่อไหม?`)) return;
    const change = editRouteChange(t), routeChanged = change.pick || change.del;
    const reset = !$('edit-reset-row').hidden && $('edit-reset').checked;
    const stale = staleTypes(plateChanged, change);
    const newPickup = change.pick ? change.rt.pickupStationId : t.pickupStationId;
    const newDelivery = change.del ? change.rt.deliveryStationId : t.deliveryStationId;
    if (sglRow && routeChanged && (!stationById(newPickup) || !stationById(newDelivery))) return toast('ไม่พบสถานีของเส้นทางนี้', true);
    // เวลาต้องเรียงตามลำดับจริง: เข้ารับ ≤ ออกรับ ≤ เข้าส่ง ≤ ออกส่ง (เฉพาะที่กรอก)
    const filled = EVENT_TYPES.map((k) => times[k]).filter(Boolean);
    if (filled.some((v, i) => i && v < filled[i - 1])) return toast('เวลาเรียงไม่ถูกต้อง (เข้ารับ → ออกรับ → เข้าส่ง → ออกส่ง)', true);
    const stationOf = { pick_in: newPickup, pick_out: newPickup, del_in: newDelivery, del_out: newDelivery };
    const kept = (t.events || []).filter((e) => !EVENT_TYPES.includes(e.type));
    for (const type of EVENT_TYPES) {
      if (!times[type]) continue;
      const old = (t.events || []).find((e) => e.type === type);
      // ช่องแสดงแค่ระดับนาที: ไม่ได้แก้ = เก็บเหตุการณ์เดิมไว้ทั้งก้อน (ที่มา GPS และวินาทีไม่หาย)
      const same = old && toLocalInput(old.at) === local[type];
      if (same && reset && fromGps(old) && stale.includes(type)) continue;
      kept.push(same ? old : { type, stationId: stationOf[type], at: times[type], source: 'manual' });
    }
    t.events = kept;
    let status = $('edit-status').value;
    if (reset && status === t.status) {   // ล้างเวลาแล้วไม่ได้เลือกสถานะเอง → สถานะตามเวลาที่เหลือ
      const has = (type) => kept.some((e) => e.type === type);
      status = has('del_out') ? 'pending_delivery_entry' : has('del_in') ? 'at_delivery' : has('pick_out') ? 'pending_pickup_entry' : has('pick_in') ? 'at_pickup' : 'waiting_pickup';
    }
    // เปลี่ยนสถานีขณะสถานะ "อยู่ที่จุดนั้น": รถยังไม่ได้เข้าสถานีใหม่ ถ้าคงไว้ GPS จะลง "ออก" ทันที → ถอยไปรอเข้าสถานีใหม่
    if (status === t.status && change.del && status === 'at_delivery') status = 'pending_pickup_entry';
    if (status === t.status && change.pick && status === 'at_pickup') status = 'waiting_pickup';
    // กรอกเวลาเองแล้วแต่ไม่ได้เปลี่ยนสถานะ → เลื่อนสถานะตามเวลาล่าสุดที่กรอก (เดินหน้าอย่างเดียว) ไม่งั้นเที่ยวนี้ยังเป็น "รอขึ้นงาน"
    // ค้างหัวคิวของรถคันนั้น รอบถัดไปไม่เริ่มบันทึก และ GPS จะจับซ้ำทับเวลาที่กรอก · แถวขึ้นค้าง นับเฉพาะ "ออกจุดส่ง" (เวลารับเป็นของวันก่อน)
    if (status === t.status && !reset && !routeChanged && !plateChanged) {
      const has = (type) => kept.some((e) => e.type === type);
      const carry = !!(sglRow && Sgl.isCarry(sglRow));
      const derived = has('del_out') ? 'pending_delivery_entry' : carry ? '' : has('del_in') ? 'at_delivery' : has('pick_out') ? 'pending_pickup_entry' : has('pick_in') ? 'at_pickup' : '';
      const RANK = { queued: 0, waiting_pickup: 0, at_pickup: 1, pending_pickup_entry: 2, waiting_delivery: 2, at_delivery: 3, pending_delivery_entry: 4, done: 5 };
      if (derived && (RANK[derived] || 0) > (RANK[status] || 0)) status = derived;
    }
    t.status = status;
    if (routeChanged) {
      t.pickupStationId = newPickup; t.deliveryStationId = newDelivery;
      t.routeId = change.rt.id; t.routeText = change.rt.pattern; t.manualRoute = true;
    }
    delete t.pending; // ล้างผลรอยืนยันเดิม ให้ตรวจใหม่จากสถานะที่ตั้ง
    if (plateChanged) {
      t.plate = plate; t.manualPlate = true;
      delete t.lastPos; delete t.lastGpsAt;   // ตำแหน่งของรถคันเดิม ห้ามใช้ต่อกับคันใหม่
    }
    if ((plateChanged || routeChanged) && t.sgl && t.status === 'waiting_pickup') t.status = 'queued';   // ให้จัดคิวรอบใหม่
    if (driverChanged) { t.driver = driver; t.manualDriver = true; }
    const keys = ['trips'];
    if (hw.changed) {
      // แก้เลขในตารางจองของวันนั้นด้วย (คันเดียวกัน) ไม่งั้นกดส่ง Tracking อีกครั้ง เลขผิดเดิมจะถูกเติมกลับเข้าเที่ยว
      const rows = ((db.bookings || {})[t.date] || {}).rows || [];
      const done = new Set();
      hw.renamed.forEach(([from, to]) => {
        const r = rows.find((x) => !done.has(x) && x.hawb === from && bkNorm(x.plate) === bkNorm(t.plate));
        if (r) { r.hawb = to; r.flags = { ...(r.flags || {}), hawb: 'ok' }; done.add(r); }
      });
      if (done.size) keys.push('bookings');
      t.hawbs = hw.items;
    }
    if (sglRow && (plateChanged || routeChanged || sglDriverId !== null)) {   // แบบฟอร์ม Tracking SGL ต้องตรงกัน
      if (change.pick) sglRow.from = stName(newPickup);
      if (change.del) sglRow.to = stName(newDelivery);
      if (plateChanged) sglRow.plate = plate;
      if (sglDriverId !== null) sglRow.driverId = sglDriverId;
      keys.push('sglRows');
    }
    await persist(keys);
    $('edit-dlg').close();
    renderTrips();
    if ($('view-sgl').classList.contains('active')) sgl.render();
    toast('บันทึกแล้ว');
  });

  const fmtDur = (min) => `${Math.floor(min / 60)}:${String(Math.floor(min % 60)).padStart(2, '0')} ชม.`;
  const fmtHours = (h) => { const w = Math.floor(h), m = h - w ? 30 : 0; return m ? `${w}.30` : String(w); };

  // จุดรับ: เข้า→ออกจุดรับ · จุดส่ง: เข้า→ออกจุดส่ง (ตั้งค่ารอฟรี/อัตราแยกกันได้)
  function waitingCell(t, point) {
    const del = point === 'del';
    const s = db.settings;
    const w = Waiting.forTrip(t, Waiting.optsFor(s, point), undefined, point);
    if (!w) return '<span class="muted">-</span>';
    const pay = w.hours
      ? `<b>${fmtHours(w.hours)} ชม. · ${w.amount.toLocaleString('th-TH')} บาท</b>`
      : '<span class="muted">ไม่คิด (0 บาท)</span>';
    return `${del ? 'อยู่จุดส่ง' : 'อยู่จุดรับ'} ${fmtDur(w.stayMin)}${w.ongoing ? ' <span class="muted">(ยังอยู่)</span>' : ''}<br>${pay}`;
  }

  function renderGpsPill() {
    const sp = $('sync-pill'), ss = db.syncStatus;
    sp.hidden = !(db.settings.syncUrl && db.settings.syncKey);
    if (!sp.hidden) {
      sp.textContent = ss ? (ss.ok ? 'ซิงก์ · ' : 'ซิงก์ผิดพลาด · ') + hhmm(ss.at) : 'ซิงก์ · ยังไม่เริ่ม';
      sp.title = ss ? ss.message : '';
    }
    const g = db.gpsStatus, pill = $('gps-pill');
    if (!g) { pill.textContent = 'GPS · ยังไม่เริ่ม'; pill.title = ''; return; }
    pill.textContent = (g.ok ? 'GPS · ' : 'GPS ผิดพลาด · ') + hhmm(g.at);
    pill.title = g.message;
    pill.style.opacity = g.ok ? '' : '0.75';
  }

  // background เขียน trips / gpsStatus เอง ต้องซิงก์เข้ามา ไม่งั้นการบันทึกจากหน้านี้จะทับของใหม่
  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((ch, area) => {
      if (area !== 'local') return;
      if (ch.sglRows) db.sglRows = ch.sglRows.newValue || [];
      if (ch.sglMaster) db.sglMaster = ch.sglMaster.newValue || [];
      if (ch.trips) { db.trips = ch.trips.newValue || []; if ($('view-trips').classList.contains('active')) renderTrips(); }
      if (ch.gpsStatus) { db.gpsStatus = ch.gpsStatus.newValue; renderGpsPill(); }
      if (ch.syncStatus) { db.syncStatus = ch.syncStatus.newValue; renderGpsPill(); }
      if (ch.bkDrivers) {   // รายชื่อคนขับที่ซิงก์จากเครื่องอื่น → อัปเดตตารางจองรถ (ไม่วาดกล่องจัดการใหม่ถ้ากำลังพิมพ์อยู่)
        db.bkDrivers = ch.bkDrivers.newValue || [];
        if ($('view-booking').classList.contains('active')) renderBooking({ keepMgr: !!($('bk-mgr-body') && $('bk-mgr-body').contains(document.activeElement)) });
      }
      if (ch.bookings) {   // ตารางจองที่ซิงก์จากเครื่องอื่น: ถ้าต่างจากที่หน้านี้ถืออยู่ ให้ใช้ของใหม่แล้ววาดใหม่ (ค่าที่หน้านี้เขียนเองเท่ากับที่ถืออยู่ จึงไม่วาดซ้ำ ไม่แย่งโฟกัส)
        const incoming = ch.bookings.newValue || {};
        if (JSON.stringify(incoming) !== JSON.stringify(db.bookings)) {
          db.bookings = incoming;
          if ($('view-booking').classList.contains('active')) renderBooking({ keepMgr: !!($('bk-mgr-body') && $('bk-mgr-body').contains(document.activeElement)) });
        }
      }
      if (ch.syncMeta) db.syncMeta = ch.syncMeta.newValue;   // ตำแหน่งล่าสุดต่อทะเบียน (ใช้เป็นรายการทะเบียนในหน้า "จองรถ")
      if (ch.stations) {
        db.stations = ch.stations.newValue || [];
        if (mapReady && !drawing) drawStations(false);
        if ($('view-stations').classList.contains('active') && !drawing) renderStations();
        if ($('view-trips').classList.contains('active')) renderTrips();
      }
      if (ch.routes) { db.routes = ch.routes.newValue || []; if ($('view-routes').classList.contains('active')) renderRoutes(); }
      if (ch.sglRows || ch.sglMaster || ch.trips || ch.stations || ch.bkDrivers || ch.syncMeta) sgl.refresh();
    });
  }
  $('poll-now').addEventListener('click', async () => {
    $('poll-now').disabled = true;
    try {
      const s = await chrome.runtime.sendMessage({ type: 'poll-now' });
      toast(s ? s.message || 'เสร็จแล้ว' : 'ไม่มีการตอบกลับจาก background', !(s && s.ok));
    } catch (e) { toast('ดึงไม่ได้: ' + e.message, true); }
    $('poll-now').disabled = false;
  });

  let statusFilter = '';

  // ---------- วันที่มีข้อมูล + ส่งออก Excel ----------
  function renderDays() {
    const counts = {};
    db.trips.forEach((t) => (counts[t.date] = (counts[t.date] || 0) + 1));
    const dates = Object.keys(counts).sort().reverse();
    const cur = $('trips-date').value;
    $('trips-days').innerHTML = '<option value="">— เลือกวัน —</option>' + dates.map((d) =>
      `<option value="${esc(d)}"${d === cur ? ' selected' : ''}>${thDate(d)} (${counts[d]} เที่ยว)</option>`).join('');
  }
  $('trips-days').addEventListener('change', (e) => { if (e.target.value) { $('trips-date').value = e.target.value; renderTrips(); } });

  const tripsInRange = (from, to) => db.trips.filter((t) => (!from || t.date >= from) && (!to || t.date <= to))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (parseInt(a.no, 10) || 0) - (parseInt(b.no, 10) || 0)));

  function updateExportInfo() {
    const n = tripsInRange($('export-from').value, $('export-to').value);
    $('export-info').textContent = n.length ? `จะส่งออก ${n.length} เที่ยว · ${n.reduce((s, t) => s + t.hawbs.length, 0)} HAWB` : 'ไม่มีเที่ยวในช่วงวันที่นี้';
    $('export-go').disabled = !n.length;
  }
  $('export-open').addEventListener('click', () => {
    $('export-from').value = $('export-to').value = $('trips-date').value;
    updateExportInfo();
    $('export-dlg').showModal();
  });
  ['export-from', 'export-to'].forEach((id) => $(id).addEventListener('change', updateExportInfo));
  $('export-cancel').addEventListener('click', () => $('export-dlg').close());
  $('export-go').addEventListener('click', () => {
    const from = $('export-from').value, to = $('export-to').value;
    if (from && to && from > to) return toast('วันที่เริ่มต้องไม่เกินวันที่สิ้นสุด', true);
    const list = tripsInRange(from, to);
    if (!list.length) return;
    const out = Exporter.buildWorkbook(list, db.stations, db.settings, Date.now());
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    a.download = `trip-report-${(from || list[0].date).replace(/-/g, '')}${to && to !== from ? '-' + to.replace(/-/g, '') : ''}.xlsx`;
    a.click();
    URL.revokeObjectURL(a.href);
    $('export-dlg').close();
    toast(`ส่งออก ${list.length} เที่ยวแล้ว`);
  });

  // รายการ HAWB พร้อมจำนวนของแต่ละเลข (ช่อง Total) และผลรวมของเที่ยว · ไม่มีจำนวน = "-" (ไม่นับในผลรวม)
  function hawbTable(hawbs) {
    if (!hawbs.length) return '';
    const has = (v) => v !== '' && v != null;
    const sum = hawbs.reduce((s, h) => s + (has(h.total) && Number.isFinite(Number(h.total)) ? Number(h.total) : 0), 0);
    return `<table class="hawb-qty"><thead><tr><th>HAWB</th><th>Total</th></tr></thead><tbody>${hawbs.map((h) => `<tr><td class="mono">${esc(h.hawb)}</td><td>${has(h.total) ? esc(String(h.total)) : '-'}</td></tr>`).join('')}</tbody>${hawbs.length > 1 ? `<tfoot><tr><td>รวม</td><td>${sum}</td></tr></tfoot>` : ''}</table>`;
  }

  function renderTrips() {
    const date = $('trips-date').value;
    renderDays();
    const trips = db.trips.filter((t) => t.date === date);
    const hawbCount = trips.reduce((s, t) => s + t.hawbs.length, 0);
    const byStatus = {};
    // นับตามป้ายที่แสดง (รอขึ้นงานรวมทั้งยังไม่ถึงและอยู่ในจุดรับ)
    trips.forEach((t) => { const l = phaseOf(t.status); byStatus[l] = (byStatus[l] || 0) + 1; });
    if (statusFilter && !byStatus[statusFilter]) statusFilter = ''; // สถานะนี้ไม่มีเที่ยวเหลือแล้ว
    const shown = statusFilter ? trips.filter((t) => phaseOf(t.status) === statusFilter) : trips;
    // ชิปสถานะกดเลือกได้ (กดซ้ำ = ยกเลิก) เรียงตามลำดับขั้นงาน
    const labels = [...new Set([...PHASE_ORDER, ...Object.keys(STATUS).map(phaseOf)])];
    const ordered = labels.filter((l) => byStatus[l]).concat(Object.keys(byStatus).filter((l) => !labels.includes(l)));
    $('trips-summary').innerHTML =
      `<button class="chip chip-btn${statusFilter ? '' : ' on'}" data-status="">ทั้งหมด <b>${trips.length}</b></button><span class="chip">HAWB <b>${hawbCount}</b></span>` +
      ordered.map((s) => `<button class="chip chip-btn${s === statusFilter ? ' on' : ''}" data-status="${esc(s)}">${esc(s)} <b>${byStatus[s]}</b></button>`).join('');
    $('trips-summary').querySelectorAll('[data-status]').forEach((b) => b.addEventListener('click', () => {
      statusFilter = b.dataset.status === statusFilter ? '' : b.dataset.status;
      renderTrips();
    }));
    $('trips-clear-day').disabled = !trips.length;

    if (!trips.length) {
      $('trips-body').innerHTML = `<div class="empty">ยังไม่มีเที่ยวของวันที่ ${thDate(date)}<br><br><button class="btn primary" id="go-import">นำเข้าไฟล์ Truck Detail</button></div>`;
      $('go-import').onclick = () => showTab('import');
      return;
    }
    const rows = shown.map((t) => {
      const pk = stationById(t.pickupStationId), dl = stationById(t.deliveryStationId);
      const poly = (s) => (s && s.polygon ? '' : ' <span class="nopoly">(ยังไม่วาด)</span>');
      return `<tr>
        <td class="num">${trips.indexOf(t) + 1}</td>
        <td><b>${esc(t.plate)}</b><div class="muted">${esc(t.driver)}</div></td>
        <td class="station-pair"><span class="pk">${esc(pk ? pk.name : '?')}</span>${poly(pk)}<br>→ <span class="dl">${esc(dl ? dl.name : '?')}</span>${poly(dl)}<br><button class="linklike route-edit" data-route="${esc(t.key)}">✎ แก้เส้นทาง</button></td>
        <td>${t.hawbs.length ? `<b>${t.hawbs.length}</b> HAWB <button class="btn small" data-copy="${esc(t.key)}">คัดลอก</button>` : '<span class="muted">ยังไม่มี HAWB</span>'}
          ${hawbTable(t.hawbs)}<button class="linklike route-edit" data-hawb="${esc(t.key)}">✎ แก้ HAWB</button></td>
        <td><span class="status ${esc(t.status)}">${esc(statusLabel(t.status))}</span></td>
        <td class="manual">${gpsTimes(t)}</td>
        <td class="manual">${waitingCell(t, 'pick')}</td>
        <td class="manual">${waitingCell(t, 'del')}</td>
        <td class="row-actions">
          ${NEXT_AFTER_FILL[t.status] ? `<button class="btn small primary" data-fill="${esc(t.key)}">กรอกแล้ว</button>` : ''}
          <button class="btn small" data-edit="${esc(t.key)}">แก้ไข</button>
          <button class="btn small ghost danger" data-del="${esc(t.key)}">ลบ</button></td>
      </tr>`;
    }).join('');
    const plateLine = statusFilter
      ? `<div class="plate-line"><b>${esc(statusFilter)}</b> ${shown.length} คัน: ` +
        `${shown.map((t) => `<span class="plate">${esc(t.plate)}</span>`).join(' ')} ` +
        `<button class="btn small" id="copy-plates">คัดลอกทะเบียน</button></div>`
      : '';
    $('trips-body').innerHTML = plateLine + `<div class="table-wrap"><table>
      <thead><tr><th>#</th><th>ทะเบียน / คนขับ</th><th>สถานีรับ → ส่ง</th><th>HAWB</th><th>สถานะ</th><th title="เวลาที่ระบบจับได้จาก GPS">เวลา GPS (เข้า/ออก)</th><th title="นับจากรถเข้าจุดรับ ถึงออกจุดรับ รอฟรีตามตั้งค่า ส่วนเกินปัดตามกติกา">Waiting จุดรับ</th><th title="นับจากรถเข้าจุดส่ง ถึงออกจุดส่ง รอฟรีตามตั้งค่า ส่วนเกินปัดตามกติกา">Waiting จุดส่ง</th><th></th></tr></thead>
      <tbody>${rows}</tbody></table></div>`;
    const cp = $('copy-plates');
    if (cp) cp.addEventListener('click', async () => {
      await navigator.clipboard.writeText(shown.map((t) => t.plate).join('\n'));
      toast(`คัดลอก ${shown.length} ทะเบียนแล้ว`);
    });
    $('trips-body').querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', async () => {
      const t = db.trips.find((x) => x.key === b.dataset.copy);
      await navigator.clipboard.writeText(t.hawbs.map((h) => h.hawb).join('\n'));
      toast(`คัดลอก ${t.hawbs.length} HAWB แล้ว`);
    }));
    $('trips-body').querySelectorAll('[data-fill]').forEach((b) => b.addEventListener('click', async () => {
      const t = db.trips.find((x) => x.key === b.dataset.fill);
      if (!t || !NEXT_AFTER_FILL[t.status]) return;
      t.events = t.events || [];
      t.events.push({ type: t.status === 'pending_pickup_entry' ? 'pick_filled' : 'del_filled', at: new Date().toISOString(), source: 'manual' });
      t.status = NEXT_AFTER_FILL[t.status];
      await persist(['trips']);
      renderTrips();
    }));
    $('trips-body').querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => {
      openEdit(b.dataset.edit);
      // เปิดมาเพื่อลงเวลาเป็นหลัก → วางเคอร์เซอร์ที่ช่องเวลาว่างช่องแรก
      $('edit-' + (EVENT_TYPES.find((k) => !$('edit-' + k + '-t').value) || EVENT_TYPES[0]) + '-t').focus();
    }));
    $('trips-body').querySelectorAll('[data-hawb]').forEach((b) => b.addEventListener('click', () => {
      openEdit(b.dataset.hawb);
      const box = $('edit-hawbs').querySelector('input') || $('edit-hawb-add'); box.scrollIntoView({ block: 'center' }); box.focus();
    }));
    $('trips-body').querySelectorAll('[data-route]').forEach((b) => b.addEventListener('click', () => { openEdit(b.dataset.route); $('edit-route').focus(); }));
    $('trips-body').querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
      const t = db.trips.find((x) => x.key === b.dataset.del);
      if (!confirm(`ลบเที่ยว ${t.plate} (${t.hawbs.length} HAWB)?`)) return;
      db.trips = db.trips.filter((x) => x.key !== t.key);
      await persist(['trips']);
      renderTrips();
    }));
  }

  $('trips-clear-day').addEventListener('click', async () => {
    const date = $('trips-date').value;
    const n = db.trips.filter((t) => t.date === date).length;
    if (!n || !confirm(`ลบเที่ยวทั้งหมด ${n} เที่ยว ของวันที่ ${thDate(date)}?

การลบจะลบออกจากฐานข้อมูลกลางด้วย (ถ้าเปิดซิงก์) ควรกด "ส่งออก Excel" เก็บไว้ก่อน`)) return;
    db.trips = db.trips.filter((t) => t.date !== date);
    await persist(['trips']);
    renderTrips();
    toast('ลบแล้ว');
  });

  // ---------- นำเข้าไฟล์ ----------
  const dz = $('dropzone');
  $('file-pick').addEventListener('click', () => $('file-input').click());
  $('file-input').addEventListener('change', (e) => { if (e.target.files[0]) readFile(e.target.files[0]); e.target.value = ''; });
  dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('over'); });
  dz.addEventListener('dragleave', () => dz.classList.remove('over'));
  dz.addEventListener('drop', (e) => { e.preventDefault(); dz.classList.remove('over'); if (e.dataTransfer.files[0]) readFile(e.dataTransfer.files[0]); });

  async function readFile(file) {
    try {
      const name = file.name.toLowerCase();
      let wb;
      if (name.endsWith('.csv')) {
        const buf = await file.arrayBuffer();
        let text = new TextDecoder('utf-8').decode(buf);
        if (text.includes('�')) text = new TextDecoder('windows-874').decode(buf); // ไฟล์ CSV ภาษาไทยจาก Excel รุ่นเก่า
        wb = XLSX.read(text.replace(/^﻿/, ''), { type: 'string', raw: true });
      } else if (name.endsWith('.xlsx')) {
        wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      } else {
        toast('รองรับเฉพาะ .csv และ .xlsx', true);
        return;
      }
      const ws = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' });
      startImport(rows, file.name);
    } catch (err) {
      console.error(err);
      toast('อ่านไฟล์ไม่ได้: ' + err.message, true);
    }
  }

  function startImport(rows, fileName) {
    const first = TruckParser.parseTruckDetail(rows, { routes: completeRoutes() });
    importState = {
      rows, fileName,
      date: first.tripDate || todayStr(),
      dupChoice: {},       // hawb -> ลำดับบล็อกเที่ยวที่เลือกเก็บ
      routeDraft: {}       // routeText -> {pickup, delivery}
    };
    (first.duplicates || []).forEach((d) => (importState.dupChoice[d.hawb] = +d.tripKeys[0].split('|').pop()));
    reparse();
  }

  function reparse() {
    importState.result = TruckParser.parseTruckDetail(importState.rows, { routes: completeRoutes(), tripDate: importState.date });
    renderImport();
  }

  function existingHawbs() {
    const m = new Map();
    db.trips.forEach((t) => t.hawbs.forEach((h) => m.set(h.hawb, t)));
    return m;
  }

  function renderImport() {
    const st = importState, r = st.result, box = $('import-preview');
    if (r.errors.length) {
      box.innerHTML = `<div class="preview"><div class="notice err"><h3>นำเข้าไม่ได้</h3><ul>${r.errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul></div></div>`;
      return;
    }
    const exist = existingHawbs();
    const already = [];
    r.trips.forEach((t) => t.hawbs.forEach((h) => { if (exist.has(h.hawb)) already.push({ hawb: h.hawb, plate: t.plate, other: exist.get(h.hawb) }); }));
    const hawbTotal = r.trips.reduce((s, t) => s + t.hawbs.length, 0);
    const unmappedReady = r.unknownRoutes.every((txt) => {
      const d = st.routeDraft[txt]; return d && d.pickup && d.delivery;
    });

    let html = `<div class="preview">
      <div class="preview-head">
        <div><div class="muted">ไฟล์</div><b>${esc(st.fileName)}</b></div>
        <label>วันที่เที่ยว <input type="date" id="imp-date" value="${esc(st.date)}"></label>
        <span class="chip">เที่ยว <b>${r.trips.length}</b></span>
        <span class="chip">HAWB <b>${hawbTotal}</b></span>
        <span class="chip">ข้าม <b>${r.skipped.length}</b></span>
      </div>`;

    if (r.warnings.length) {
      html += `<div class="notice warn"><h3>คำเตือน</h3><ul>${r.warnings.map((w) => `<li>${esc(w.text)}</li>`).join('')}</ul></div>`;
    }
    if (r.unknownRoutes.length) {
      html += `<div class="notice warn"><h3>เส้นทางใหม่ ${r.unknownRoutes.length} รายการ — เลือกสถานีก่อนนำเข้า (บันทึกเป็นเส้นทางให้อัตโนมัติ)</h3>
        <div class="route-map muted"><span>ข้อความ Pick up</span><span>สถานีรับ</span><span>สถานีส่ง</span></div>
        ${r.unknownRoutes.map((txt, i) => {
          const d = st.routeDraft[txt] || {};
          return `<div class="route-map"><span>${esc(txt || '(ว่าง)')}</span>
            <select data-rt="${i}" data-k="pickup">${stationOptions(d.pickup)}</select>
            <select data-rt="${i}" data-k="delivery">${stationOptions(d.delivery)}</select></div>`;
        }).join('')}</div>`;
    }
    if (r.duplicates.length) {
      html += `<div class="notice warn"><h3>HAWB ซ้ำในไฟล์ ${r.duplicates.length} รายการ — เลือกว่าอยู่เที่ยวไหน</h3>
        ${r.duplicates.map((d) => `<div class="choice"><b class="mono">${esc(d.hawb)}</b>
          ${d.tripKeys.map((k) => {
            const t = r.trips.find((x) => x.key === k);
            return `<label><input type="radio" name="dup-${esc(d.hawb)}" value="${t.block}" data-dup="${esc(d.hawb)}"${st.dupChoice[d.hawb] === t.block ? ' checked' : ''}> เที่ยว ${esc(t.no)} · ${esc(t.plate)} · ${esc(t.driver)}</label>`;
          }).join('')}</div>`).join('')}</div>`;
    }
    if (already.length) {
      html += `<div class="notice info"><h3>HAWB ที่มีในระบบแล้ว ${already.length} รายการ — จะข้าม ไม่นำเข้าซ้ำ</h3>
        <div class="mono">${already.map((a) => esc(a.hawb)).join(' ')}</div></div>`;
    }

    html += `<div class="table-wrap"><table><thead><tr><th>No.</th><th>ทะเบียน</th><th>คนขับ</th><th>เส้นทาง</th><th>สถานีรับ → ส่ง</th><th>HAWB</th></tr></thead><tbody>
      ${r.trips.map((t) => {
        const rt = t.routeId ? routeById(t.routeId) : null;
        const draft = !rt ? st.routeDraft[t.routeText] : null;
        const pk = stationById(rt ? rt.pickupStationId : draft && draft.pickup);
        const dl = stationById(rt ? rt.deliveryStationId : draft && draft.delivery);
        return `<tr><td class="num">${esc(t.no)}</td><td><b>${esc(t.plate)}</b></td><td>${esc(t.driver)}</td>
          <td class="muted">${esc(t.routeText)}</td>
          <td class="station-pair"><span class="pk">${esc(pk ? pk.name : '?')}</span> → <span class="dl">${esc(dl ? dl.name : '?')}</span></td>
          <td>${t.hawbs.length ? `<b>${t.hawbs.length}</b>` : '<span class="muted">ยังไม่มี HAWB</span>'}<div class="hawb-list mono">${t.hawbs.map((h) => esc(h.hawb)).join(' ')}</div></td></tr>`;
      }).join('')}</tbody></table></div>`;

    if (r.skipped.length) {
      html += `<details class="skipped"><summary>แถวที่ข้าม ${r.skipped.length} เที่ยว</summary><div class="table-wrap" style="margin-top:8px"><table>
        <thead><tr><th>No.</th><th>ทะเบียน</th><th>เส้นทาง</th><th>เหตุผล</th></tr></thead><tbody>
        ${r.skipped.map((s) => `<tr><td>${esc(s.trip.no)}</td><td>${esc(s.trip.plate)}</td><td class="muted">${esc(s.trip.routeText)}</td><td>${esc(s.reason)}</td></tr>`).join('')}
        </tbody></table></div></details>`;
    }

    html += `<div class="confirm-bar">
        <button class="btn primary" id="imp-confirm"${!r.trips.length || !unmappedReady ? ' disabled' : ''}>นำเข้า ${r.trips.length} เที่ยว</button>
        <button class="btn ghost" id="imp-cancel">ยกเลิก</button>
        ${!unmappedReady ? '<span class="muted">เลือกสถานีของเส้นทางใหม่ให้ครบก่อน</span>' : ''}
      </div></div>`;
    box.innerHTML = html;

    $('imp-date').addEventListener('change', (e) => { st.date = e.target.value; reparse(); });
    box.querySelectorAll('select[data-rt]').forEach((s) => s.addEventListener('change', () => {
      const txt = r.unknownRoutes[+s.dataset.rt];
      st.routeDraft[txt] = st.routeDraft[txt] || {};
      st.routeDraft[txt][s.dataset.k] = s.value;
      renderImport();
    }));
    box.querySelectorAll('input[data-dup]').forEach((rb) => rb.addEventListener('change', () => { st.dupChoice[rb.dataset.dup] = +rb.value; }));
    $('imp-cancel').addEventListener('click', () => { importState = null; box.innerHTML = ''; });
    $('imp-confirm').addEventListener('click', commitImport);
  }

  async function commitImport() {
    const st = importState;
    // 1) บันทึกเส้นทางใหม่
    let newRoutes = 0;
    for (const txt of st.result.unknownRoutes) {
      const d = st.routeDraft[txt];
      db.routes.push({ id: uid('rt'), pattern: txt, match: 'exact', pickupStationId: d.pickup, deliveryStationId: d.delivery });
      newRoutes++;
    }
    if (newRoutes) await persist(['routes']);
    const r = TruckParser.parseTruckDetail(st.rows, { routes: completeRoutes(), tripDate: st.date });

    // 2) HAWB ซ้ำในไฟล์: เก็บไว้เฉพาะเที่ยวที่เลือก
    const dupSet = new Set((r.duplicates || []).map((d) => d.hawb));
    const exist = existingHawbs();
    let added = 0, addedHawb = 0, skippedHawb = 0;
    for (const t of r.trips) {
      const rt = routeById(t.routeId);
      const hawbs = t.hawbs.filter((h) => {
        if (dupSet.has(h.hawb) && st.dupChoice[h.hawb] !== t.block) return false;
        if (exist.has(h.hawb)) { skippedHawb++; return false; }
        return true;
      });
      if (!hawbs.length && !t.noHawb) continue;
      const prev = db.trips.find((x) => x.key === t.key);
      if (prev) {
        prev.hawbs.push(...hawbs);
      } else {
        db.trips.push({
          key: t.key, date: st.date, no: t.no, plate: t.plate, driver: t.driver,
          routeText: t.routeText, routeId: rt.id,
          pickupStationId: rt.pickupStationId, deliveryStationId: rt.deliveryStationId,
          hawbs: hawbs.map((h) => ({ hawb: h.hawb, packingNo: h.packingNo, total: h.total })),
          jobNo: t.jobNo || '', booker: t.booker || '',   // ใช้ในรายงานเที่ยววิ่ง (Job order no. / ชื่อผู้จอง)
          status: 'waiting_pickup',
          events: [],
          fileName: st.fileName,
          importedAt: new Date().toISOString()
        });
        added++;
      }
      hawbs.forEach((h) => exist.set(h.hawb, t));
      addedHawb += hawbs.length;
    }
    await persist(['trips']);
    importState = null;
    $('import-preview').innerHTML = '';
    $('trips-date').value = st.date;
    showTab('trips');
    toast(`นำเข้า ${added} เที่ยว ${addedHawb} HAWB` + (skippedHawb ? ` · ข้ามที่มีแล้ว ${skippedHawb}` : ''));
  }

  // ---------- สถานี + แผนที่ ----------
  let map, layerGroup, drawLayer, testMarker;
  let selectedStationId = null;
  let drawing = null; // { stationId, points: [[lat,lng]] }
  const STATION_COLOR = '#0f8a7e';

  function initMap() {
    map = L.map('map', { zoomControl: true }).setView([13.55, 100.95], 10);
    const streets = L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', {
      maxZoom: 20, subdomains: 'abcd', attribution: '&copy; OpenStreetMap contributors &copy; CARTO'
    });
    const sat = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
      maxZoom: 19, attribution: 'Imagery &copy; Esri'
    });
    sat.addTo(map);
    L.control.layers({ 'ภาพดาวเทียม': sat, 'แผนที่ถนน': streets }, null, { position: 'topright' }).addTo(map);
    L.control.scale({ imperial: false }).addTo(map);
    layerGroup = L.layerGroup().addTo(map);
    drawLayer = L.layerGroup().addTo(map);
    map.on('click', (e) => {
      if (!drawing) return;
      drawing.points.push([+e.latlng.lat.toFixed(6), +e.latlng.lng.toFixed(6)]);
      renderDrawing();
    });
    mapReady = true;
    drawStations(true);
  }

  function drawStations(fit) {
    if (!map) return;
    layerGroup.clearLayers();
    const bounds = [];
    for (const s of db.stations) {
      Geo.polygonsOf(s).forEach((pg, i) => {
        if (drawing && drawing.stationId === s.id && drawing.index === i) return;   // พื้นที่ที่กำลังวาด/แก้ แสดงในชั้นวาดแทน
        const poly = L.polygon(pg, {
          color: STATION_COLOR, weight: s.id === selectedStationId ? 4 : 2, fillOpacity: 0.18
        }).bindTooltip(s.name, { permanent: true, direction: 'center', className: '' });
        poly.on('click', () => { if (!drawing) selectStation(s.id); });
        layerGroup.addLayer(poly);
        pg.forEach((p) => bounds.push(p));
      });
    }
    if (fit && bounds.length) map.fitBounds(bounds, { padding: [40, 40], maxZoom: 16 });
  }

  function renderStations() {
    const list = $('station-list');
    list.innerHTML = db.stations.map((s) => {
      const has = s.polygon && s.polygon.length >= 3;
      const polys = Geo.polygonsOf(s);
      const area = has ? Math.round(polys.reduce((sum, p) => sum + Geo.areaSqm(p), 0)).toLocaleString('th-TH') + ' ตร.ม.' : '';
      const extra = (s.areas || []).map((a, k) => `<span class="area-chip">พื้นที่ ${k + 2} <button class="linklike" data-area-edit="${esc(s.id)}:${k + 1}" title="แก้พื้นที่นี้">✎</button><button class="linklike" data-area-del="${esc(s.id)}:${k + 1}" title="ลบพื้นที่นี้">✕</button></span>`).join('');
      return `<div class="station-item${s.id === selectedStationId ? ' sel' : ''}" data-id="${esc(s.id)}">
        <div class="row1"><span class="dot pickup"></span><span class="name">${esc(s.name)}</span>
          ${has ? '<span class="tag ok">วาดแล้ว</span>' : '<span class="tag miss">ยังไม่ได้วาด</span>'}</div>
        <div class="meta">${[s.fixed ? 'สถานีหลัก' : '', has ? (polys.length > 1 ? `${polys.length} พื้นที่` : `${s.polygon.length} มุม`) + ` · ${area}` : ''].filter(Boolean).join(' · ')}</div>
        <div class="actions">
          <button class="btn small" data-draw="${esc(s.id)}">${has ? 'แก้ polygon' : 'วาด polygon'}</button>
          ${has ? `<button class="btn small" data-add-area="${esc(s.id)}" title="เพิ่มพื้นที่อีกจุดของสถานีชื่อเดียวกัน (เช่น อีกประตู/อีกลาน)">＋ เพิ่มพื้นที่</button><button class="btn small" data-zoom="${esc(s.id)}">ดูบนแผนที่</button>` : ''}
          ${!s.fixed ? `<button class="btn small ghost danger" data-remove="${esc(s.id)}">ลบ</button>` : ''}
        </div>${extra ? `<div class="meta">${extra}</div>` : ''}</div>`;
    }).join('');
    list.querySelectorAll('[data-add-area]').forEach((b) => b.addEventListener('click', () => startDrawing(b.dataset.addArea, -1)));
    list.querySelectorAll('[data-area-edit]').forEach((b) => b.addEventListener('click', () => { const [id, k] = b.dataset.areaEdit.split(':'); startDrawing(id, Number(k)); }));
    list.querySelectorAll('[data-area-del]').forEach((b) => b.addEventListener('click', async () => {
      const [id, k] = b.dataset.areaDel.split(':'), s = stationById(id);
      if (!s || !confirm(`ลบพื้นที่ ${Number(k) + 1} ของ "${s.name}"?`)) return;
      s.areas.splice(Number(k) - 1, 1);
      if (!s.areas.length) delete s.areas;
      s.updatedAt = new Date().toISOString();
      await persist(['stations']);
      renderStations(); drawStations(false);
    }));
    list.querySelectorAll('.station-item').forEach((el) => el.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      selectStation(el.dataset.id);
    }));
    list.querySelectorAll('[data-draw]').forEach((b) => b.addEventListener('click', () => startDrawing(b.dataset.draw)));
    list.querySelectorAll('[data-zoom]').forEach((b) => b.addEventListener('click', () => selectStation(b.dataset.zoom)));
    list.querySelectorAll('[data-remove]').forEach((b) => b.addEventListener('click', () => removeStation(b.dataset.remove)));
  }

  function selectStation(id) {
    selectedStationId = id;
    const s = stationById(id);
    renderStations();
    drawStations(false);
    if (s && s.polygon) map.fitBounds(Geo.polygonsOf(s).flat(), { padding: [60, 60], maxZoom: 18 });
  }

  // index: 0 = พื้นที่หลัก · 1.. = พื้นที่เพิ่ม (areas[index-1]) · -1 = เพิ่มพื้นที่ใหม่
  function startDrawing(id, index = 0) {
    if (drawing && !confirm('ยกเลิก polygon ที่กำลังวาดอยู่?')) return;
    const s = stationById(id);
    const src = index === 0 ? s.polygon : index > 0 ? (s.areas || [])[index - 1] : null;
    drawing = { stationId: id, index, points: src ? src.map((p) => p.slice()) : [] };
    selectedStationId = id;
    $('draw-tools').classList.remove('hidden');
    $('draw-title').textContent = 'กำลังวาด: ' + s.name + (index === 0 ? '' : ` — พื้นที่ ${index < 0 ? Geo.polygonsOf(s).length + 1 : index + 1}`);
    $('map').classList.add('drawing');
    renderStations();
    drawStations(false);
    renderDrawing();
    if (src) map.fitBounds(src, { padding: [60, 60], maxZoom: 18 });
    else if (s.polygon) map.fitBounds(s.polygon, { padding: [60, 60], maxZoom: 18 });
  }

  function renderDrawing() {
    drawLayer.clearLayers();
    if (!drawing) return;
    const s = stationById(drawing.stationId);
    const pts = drawing.points;
    if (pts.length >= 2) {
      drawLayer.addLayer(L.polygon(pts, { color: STATION_COLOR, weight: 3, dashArray: '6 4', fillOpacity: 0.15, interactive: false }));
    }
    pts.forEach((p, i) => {
      const m = L.marker(p, {
        draggable: true,
        icon: L.divIcon({ className: '', html: `<div class="vertex-icon${i === 0 ? ' first' : ''}"></div>`, iconSize: [14, 14], iconAnchor: [7, 7] })
      });
      m.on('drag', (e) => { const ll = e.target.getLatLng(); pts[i] = [+ll.lat.toFixed(6), +ll.lng.toFixed(6)]; });
      m.on('dragend', renderDrawing);
      m.on('contextmenu', () => { pts.splice(i, 1); renderDrawing(); });
      drawLayer.addLayer(m);
    });
    const area = pts.length >= 3 ? ` · พื้นที่ประมาณ ${Math.round(Geo.areaSqm(pts)).toLocaleString('th-TH')} ตร.ม.` : '';
    $('draw-stat').textContent = `${pts.length} มุม${area}`;
    $('draw-save').disabled = pts.length < 3;
  }

  function stopDrawing() {
    drawing = null;
    drawLayer.clearLayers();
    $('draw-tools').classList.add('hidden');
    $('map').classList.remove('drawing');
    renderStations();
    drawStations(false);
  }

  $('draw-undo').addEventListener('click', () => { if (drawing) { drawing.points.pop(); renderDrawing(); } });
  $('draw-clear').addEventListener('click', () => { if (drawing && confirm('ล้างทุกจุด?')) { drawing.points = []; renderDrawing(); } });
  $('draw-cancel').addEventListener('click', stopDrawing);
  $('draw-save').addEventListener('click', async () => {
    if (!drawing || drawing.points.length < 3) return;
    const s = stationById(drawing.stationId);
    // เตือนถ้าทับกับสถานีอื่น
    const overlap = db.stations.find((o) => o.id !== s.id && drawing.points.some((p) => Geo.inStation(o, p[0], p[1])));
    if (overlap && !confirm(`polygon นี้ทับกับ "${overlap.name}" ยืนยันบันทึก?`)) return;
    const pts = drawing.points.map((p) => p.slice());
    if (drawing.index === 0) s.polygon = pts;
    else if (drawing.index > 0) (s.areas = s.areas || [])[drawing.index - 1] = pts;
    else s.areas = [...(s.areas || []), pts];
    s.updatedAt = new Date().toISOString();
    await persist(['stations']);
    toast('บันทึก polygon ' + s.name + ' แล้ว');
    stopDrawing();
  });

  $('new-station-add').addEventListener('click', async () => {
    const name = $('new-station-name').value.trim();
    if (!name) return toast('ใส่ชื่อสถานีก่อน', true);
    if (db.stations.some((s) => s.name === name)) return toast('มีชื่อสถานีนี้แล้ว', true);
    const st = { id: uid('st'), name, type: 'both', fixed: false, polygon: null };
    db.stations.push(st);
    await persist(['stations']);
    $('new-station-name').value = '';
    renderStations();
    startDrawing(st.id);
  });

  async function removeStation(id) {
    const s = stationById(id);
    const used = db.routes.filter((r) => r.pickupStationId === id || r.deliveryStationId === id);
    if (used.length) return toast(`ลบไม่ได้: ใช้อยู่ใน ${used.length} เส้นทาง`, true);
    if (!confirm(`ลบสถานี "${s.name}"?`)) return;
    db.stations = db.stations.filter((x) => x.id !== id);
    await persist(['stations']);
    renderStations();
    drawStations(false);
  }

  $('goto-btn').addEventListener('click', () => {
    const ll = Geo.parseLatLng($('goto-input').value);
    if (!ll) return toast('รูปแบบพิกัดไม่ถูกต้อง', true);
    map.setView(ll, 17);
  });
  $('test-btn').addEventListener('click', () => {
    const ll = Geo.parseLatLng($('test-input').value);
    if (!ll) return toast('รูปแบบพิกัดไม่ถูกต้อง', true);
    const hits = db.stations.filter((s) => Geo.inStation(s, ll[0], ll[1]));
    $('test-result').textContent = hits.length ? '✓ อยู่ใน: ' + hits.map((h) => h.name).join(', ') : '✗ ไม่อยู่ในสถานีใด';
    $('test-result').style.color = hits.length ? 'var(--ok)' : 'var(--err)';
    if (testMarker) testMarker.remove();
    testMarker = L.circleMarker(ll, { radius: 8, color: '#fff', weight: 2, fillColor: hits.length ? '#2e7d32' : '#c62828', fillOpacity: 1 }).addTo(map);
    map.setView(ll, Math.max(map.getZoom(), 16));
  });

  // ---------- เส้นทาง ----------
  function renderRoutes() {
    const body = $('routes-body');
    if (!db.routes.length) { body.innerHTML = '<div class="empty">ยังไม่มีเส้นทาง</div>'; return; }
    body.innerHTML = `<div class="table-wrap"><table><thead><tr><th style="width:40%">ข้อความ Pick up</th><th>วิธีจับคู่</th><th>สถานีรับ</th><th>สถานีส่ง</th><th></th></tr></thead><tbody>
      ${db.routes.map((r) => `<tr data-id="${esc(r.id)}">
        <td><input data-f="pattern" value="${esc(r.pattern)}"></td>
        <td><select data-f="match"><option value="prefix"${r.match !== 'exact' ? ' selected' : ''}>ขึ้นต้นด้วย</option><option value="exact"${r.match === 'exact' ? ' selected' : ''}>ตรงทั้งหมด</option></select></td>
        <td><select data-f="pickupStationId">${stationOptions(r.pickupStationId)}</select></td>
        <td><select data-f="deliveryStationId">${stationOptions(r.deliveryStationId)}</select></td>
        <td><button class="btn small ghost danger" data-del>ลบ</button></td></tr>`).join('')}
      </tbody></table></div>`;
    body.querySelectorAll('tr[data-id]').forEach((tr) => {
      const r = routeById(tr.dataset.id);
      tr.querySelectorAll('[data-f]').forEach((el) => el.addEventListener('change', async () => {
        r[el.dataset.f] = el.value.trim();
        await persist(['routes']);
        toast('บันทึกเส้นทางแล้ว · มีผลกับการนำเข้าครั้งต่อไป');
      }));
      tr.querySelector('[data-del]').addEventListener('click', async () => {
        if (!confirm('ลบเส้นทางนี้?')) return;
        db.routes = db.routes.filter((x) => x.id !== r.id);
        await persist(['routes']);
        renderRoutes();
      });
    });
  }
  $('route-add').addEventListener('click', async () => {
    db.routes.push({ id: uid('rt'), pattern: '', match: 'prefix', pickupStationId: '', deliveryStationId: '' });
    await persist(['routes']);
    renderRoutes();
    const inputs = $('routes-body').querySelectorAll('input[data-f="pattern"]');
    inputs[inputs.length - 1].focus();
  });

  // ---------- ตั้งค่า ----------
  async function renderSettings() {
    const s = db.settings;
    $('set-gps-url').value = s.gpsBaseUrl;
    $('set-gps-token').value = s.gpsToken;
    $('set-poll').value = s.pollSeconds;
    $('set-eta-speed').value = s.etaSpeedKmh;
    $('set-wait-free').value = s.waitFreeHours;
    $('set-wait-rate').value = s.waitRate;
    $('set-wait-free-del').value = s.waitFreeHoursDel;
    $('set-wait-rate-del').value = s.waitRateDel;
    $('set-wait-nocharge').value = s.waitNoChargeMin;
    $('set-wait-rounddown').value = s.waitRoundDownMin;
    $('set-wait-half').value = s.waitHalfMin;
    $('set-remind').value = s.remindMinutes;
    $('set-sync-url').value = s.syncUrl;
    $('set-sync-key').value = s.syncKey;
    $('set-poller').checked = s.isPoller;
    $('set-cloud').checked = s.cloudGps;
    const bytes = await Store.bytesInUse();
    const hawb = db.trips.reduce((n, t) => n + t.hawbs.length, 0);
    $('storage-info').textContent = `สถานี ${db.stations.length} · เส้นทาง ${db.routes.length} · เที่ยว ${db.trips.length} (${hawb} HAWB) · ใช้พื้นที่ ${(bytes / 1024).toFixed(1)} KB`;
  }
  $('set-save').addEventListener('click', async () => {
    const poll = Math.max(30, parseInt($('set-poll').value, 10) || 60);
    db.settings = readGpsForm({
      ...db.settings,
      pollSeconds: poll,
      waitFreeHours: Math.max(0, parseFloat($('set-wait-free').value) || 0),
      waitRate: Math.max(0, parseFloat($('set-wait-rate').value) || 0),
      waitFreeHoursDel: Math.max(0, parseFloat($('set-wait-free-del').value) || 0),
      waitRateDel: Math.max(0, parseFloat($('set-wait-rate-del').value) || 0),
      waitNoChargeMin: Math.max(0, parseInt($('set-wait-nocharge').value, 10) || 0),
      waitRoundDownMin: Math.max(0, Math.min(59, parseInt($('set-wait-rounddown').value, 10) || 0)),
      waitHalfMin: Math.max(0, Math.min(59, parseInt($('set-wait-half').value, 10) || 0)),
      etaSpeedKmh: Math.min(120, Math.max(10, parseInt($('set-eta-speed').value, 10) || 40)),
      syncUrl: cleanUrl($('set-sync-url').value),
      syncKey: $('set-sync-key').value.trim(),
      isPoller: $('set-poller').checked,
      cloudGps: $('set-cloud').checked,
      remindMinutes: Math.max(5, parseInt($('set-remind').value, 10) || 30)
    });
    // ขอสิทธิ์เข้าถึงโดเมน GPS ถ้ายังไม่มี (ต้องทำใน click handler นี้)
    let granted = true;
    try {
      // ขอสิทธิ์ GPS และฐานข้อมูลกลางในคำขอเดียว (ต้องอยู่ใน click เดียวกัน)
      const origins = [new URL(db.settings.gpsBaseUrl).origin + '/*'];
      if (db.settings.syncUrl) origins.push(new URL(db.settings.syncUrl).origin + '/*');
      granted = await chrome.permissions.request({ origins });
    } catch (e) { granted = false; }
    await persist(['settings']);
    renderSettings();
    renderGpsPill();
    kickSync();
    toast(granted ? 'บันทึกการตั้งค่าแล้ว' : 'บันทึกแล้ว แต่ยังไม่ได้สิทธิ์เข้าถึง URL นี้ (ตรวจ Base URL)', !granted);
  });

  // Project URL เก็บเฉพาะ https://xxxx.supabase.co (ตัดพาธ เช่น /rest/v1 ที่ติดมาตอนคัดลอก)
  const cleanUrl = (v) => { const t = String(v).trim(); try { return new URL(t).origin; } catch (e) { return t.replace(/\/+$/, ''); } };

  function readGpsForm(base) {
    return {
      ...base,
      gpsBaseUrl: $('set-gps-url').value.trim().replace(/\/+$/, ''),
      gpsToken: $('set-gps-token').value.trim()
    };
  }

  // ช่องซิงก์บันทึกทันทีเมื่อแก้ (ไม่ต้องกด "บันทึกการตั้งค่า" ก็ไม่หาย)
  ['set-sync-url', 'set-sync-key', 'set-cloud', 'set-poller'].forEach((id) => $(id).addEventListener('change', async () => {
    db.settings = {
      ...db.settings,
      syncUrl: cleanUrl($('set-sync-url').value),
      syncKey: $('set-sync-key').value.trim(),
      cloudGps: $('set-cloud').checked,
      isPoller: $('set-poller').checked
    };
    await persist(['settings']);
    renderGpsPill();
  }));

  async function bigSync(type, confirmText) {
    if (!confirm(confirmText)) return;
    downloadBackup('ap-backup-before-' + type); // สำรองข้อมูลเครื่องนี้เป็นไฟล์ก่อนเสมอ
    const out = $('sync-result');
    out.textContent = 'กำลังทำงาน...';
    try {
      if (db.settings.syncUrl) await chrome.permissions.request({ origins: [new URL(db.settings.syncUrl).origin + '/*'] });
      const s = await chrome.runtime.sendMessage({ type });
      out.textContent = (s && s.ok ? '✓ ' : '✗ ') + (s ? s.message : 'ไม่มีการตอบกลับจาก background');
      db = await Store.load();
      renderSettings(); renderGpsPill();
      if (mapReady) drawStations(true);
      renderDays();
    } catch (e) { out.textContent = '✗ ' + e.message; }
  }
  $('sync-master').addEventListener('click', () => bigSync('push-all',
    'ตั้งเครื่องนี้เป็นเครื่องแม่?\n\nข้อมูลในฐานข้อมูลกลางจะถูกเขียนทับให้เหมือนเครื่องนี้ทุกประการ (เที่ยว สถานี เส้นทาง) รายการที่เครื่องนี้ไม่มีจะถูกลบออกจากกลาง\n\nระบบจะดาวน์โหลดไฟล์สำรองของเครื่องนี้ให้ก่อน'));
  $('sync-adopt').addEventListener('click', () => bigSync('adopt-remote',
    'ใช้ข้อมูลของกลางแทนเครื่องนี้?\n\nเที่ยว สถานี และเส้นทางในเครื่องนี้จะถูกแทนที่ด้วยข้อมูลจากฐานข้อมูลกลาง (ข้อมูลที่ยังไม่เคยซิงก์ขึ้นกลางจะหาย)\n\nระบบจะดาวน์โหลดไฟล์สำรองของเครื่องนี้ให้ก่อน'));

  $('sync-now').addEventListener('click', async () => {
    const out = $('sync-result');
    out.textContent = 'กำลังซิงก์...';
    try {
      if (db.settings.syncUrl) await chrome.permissions.request({ origins: [new URL(db.settings.syncUrl).origin + '/*'] });
      const s = await chrome.runtime.sendMessage({ type: 'sync-now' });
      out.textContent = (s && s.ok ? '✓ ' : '✗ ') + (s ? s.message : 'ไม่มีการตอบกลับจาก background');
    } catch (e) { out.textContent = '✗ ' + e.message; }
  });

  $('gps-test').addEventListener('click', async () => {
    const out = $('gps-test-result'), raw = $('gps-test-raw');
    out.textContent = 'กำลังเชื่อมต่อ...';
    raw.classList.add('hidden');
    try {
      const plate = $('gps-test-plate').value.trim() || (db.trips.find((t) => t.status !== 'done' && t.status !== 'cancelled') || {}).plate;
      if (!plate) { await Gps.login(readGpsForm(db.settings)); out.textContent = '✓ ล็อกอินด้วย Token สำเร็จ (ใส่ทะเบียนทดสอบเพื่อลองดึงพิกัดต่อ)'; return; }
      const { records, raw: text, errors } = await Gps.fetchPositions(readGpsForm(db.settings), [plate]);
      const r = records[0];
      out.textContent = r
        ? `✓ ${plate}: ${r.lat.toFixed(5)}, ${r.lng.toFixed(5)} เวลา ${new Date(r.time).toLocaleString('th-TH')}`
        : '✗ ' + (errors[0] || 'ไม่พบพิกัด');
      raw.textContent = text.slice(0, 3000);
      raw.classList.toggle('hidden', !text);
    } catch (e) {
      out.textContent = '✗ ' + e.message;
    }
  });

  // ไฟล์สำรอง: สถานี + เส้นทาง + เที่ยว (รวมเวลาเข้า-ออกที่จับได้) ไม่รวม Token
  function downloadBackup(prefix) {
    const data = { app: 'ap-station-extension', version: 2, exportedAt: new Date().toISOString(), stations: db.stations, routes: db.routes, trips: db.trips };
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const t = new Date();
    a.download = `${prefix}-${todayStr()}-${String(t.getHours()).padStart(2, '0')}${String(t.getMinutes()).padStart(2, '0')}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }
  $('backup-export').addEventListener('click', () => downloadBackup('ap-backup'));
  $('backup-import-btn').addEventListener('click', () => $('backup-import').click());
  $('backup-import').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      if (data.app !== 'ap-station-extension' || !Array.isArray(data.stations) || !Array.isArray(data.routes)) throw new Error('ไม่ใช่ไฟล์สำรองของระบบนี้');
      if (!confirm(`แทนที่สถานี ${data.stations.length} และเส้นทาง ${data.routes.length} รายการ ด้วยข้อมูลจากไฟล์?`)) return;
      db.stations = data.stations;
      db.routes = data.routes;
      const keys = ['stations', 'routes'];
      if (Array.isArray(data.trips) && data.trips.length && confirm(`ไฟล์นี้มีเที่ยว ${data.trips.length} เที่ยว (รวมเวลาเข้า-ออก) กู้คืนด้วยไหม?
เที่ยวในเครื่องที่ key ตรงกันจะถูกแทนที่ เที่ยวอื่นยังอยู่`)) {
        const byKey = new Map(db.trips.map((t) => [t.key, t]));
        data.trips.forEach((t) => byKey.set(t.key, t));
        db.trips = [...byKey.values()];
        keys.push('trips');
      }
      await persist(keys);
      db = await Store.load(); // เติมสถานีหลักถ้าไฟล์ไม่มี
      renderSettings();
      if (mapReady) drawStations(true);
      toast('นำเข้าไฟล์สำรองแล้ว');
    } catch (err) {
      toast('นำเข้าไม่ได้: ' + err.message, true);
    }
  });

  // เปิดหน้าอยู่ → ซิงก์ทุก 15 วินาที เห็นการเปลี่ยนแปลงของทีม/คลาวด์เกือบทันที (ปิดหน้า background ยังซิงก์ตามรอบปกติ)
  setInterval(() => {
    if (document.visibilityState === 'visible' && db.settings.syncUrl && db.settings.syncKey) {
      chrome.runtime.sendMessage({ type: 'sync-now' }).catch(() => {});
    }
  }, 15000);

  // ---------- ส่งเวลาเข้าเว็บลูกค้า (Carrier Connect) ----------
  const CC_STATE = { ready: '✅ พร้อมส่ง', dup: '⚠ ซ้ำ', notfound: '❌ ไม่พบ', sent: '⏭ ส่งแล้ว', nogps: '⛔ ไม่มี GPS', blocked: '🚫 ติดเงื่อนไข' };
  let ccWos = [], ccRows = [], ccSelected = new Set(), ccLog = [], ccLastFailed = [];
  const ccKey = (r) => `${r.tripKey}|${r.hawb}|${r.code}`;
  const ccStore = {
    async get(k) {
      try { if (chrome.storage && chrome.storage.local) return (await chrome.storage.local.get(k))[k]; } catch (e) { /* ใช้ localStorage */ }
      try { return JSON.parse(localStorage.getItem('ap.' + k)); } catch (e) { return undefined; }
    },
    async set(k, v) {
      try { if (chrome.storage && chrome.storage.local) return await chrome.storage.local.set({ [k]: v }); } catch (e) { /* ใช้ localStorage */ }
      localStorage.setItem('ap.' + k, JSON.stringify(v));
    }
  };
  $('cc-from').value = $('cc-to').value = todayStr();
  ['cc-from', 'cc-to', 'cc-filter', 'cc-arrived'].forEach((id) => $(id).addEventListener('change', () => { ccSelected.clear(); renderCc(); }));

  async function renderCc() {
    ccLog = (await ccStore.get('ccLog')) || [];
    if (!ccWos.length) {
      ccWos = (await ccStore.get('ccWos')) || [];
      if (ccWos.length && !$('cc-wo-text').value) $('cc-wo-text').value = ccWos.map((w) => [w.workOrderNumber, w.houseBill, w.status, ...(w.eventCodes || [])].join(' ')).join('\n');
    }
    $('cc-wo-count').textContent = ccWos.length ? `· ${ccWos.length} WO` : '· ยังไม่มี';
    const from = $('cc-from').value, to = $('cc-to').value;
    const trips = db.trips.filter((t) => (!from || t.date >= from) && (!to || t.date <= to));
    const sent = new Set(ccLog.filter((l) => l.ok).map((l) => l.wo + '|' + l.code));
    ccRows = CcSync.buildPlan(trips, { workOrders: ccWos, sent, includeArrived: $('cc-arrived').checked });
    const f = $('cc-filter').value;
    const shown = ccRows.filter((r) => !f || r.state === f);
    if (!shown.length) { $('cc-table').innerHTML = '<div class="empty">ไม่มีรายการ — ตรวจช่วงวันที่ และวางรายการ WO ก่อน</div>'; return; }
    $('cc-table').innerHTML = '<div class="table-wrap"><table><thead><tr><th></th><th>เที่ยว/ทะเบียน</th><th>HAWB</th><th>WO</th><th>สถานะปัจจุบัน</th><th>Event ที่จะส่ง</th><th>เวลา (ไทย)</th><th>ผลจับคู่</th></tr></thead><tbody>' +
      shown.map((r) => {
        const k = ccKey(r);
        const th = r.at ? new Date(r.at).toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short' }) : '-';
        return `<tr><td>${r.state === 'ready' ? `<input type="checkbox" data-k="${esc(k)}"${ccSelected.has(k) ? ' checked' : ''}>` : ''}</td>` +
          `<td>${esc(thDate(r.date))} · ${esc(r.plate || '')}</td><td class="mono">${esc(r.hawb)}</td><td class="mono">${esc(r.wo || '-')}</td><td>${esc(r.woStatus || '-')}</td>` +
          `<td>${esc(r.label ? r.label + ' · ' + r.code : '-')}</td><td>${th}${r.estimated ? ' <span class="tm unk" title="คำนวณจากเส้นทางระหว่างรอบ GPS">ประมาณ</span>' : ''}</td><td>${CC_STATE[r.state]}${r.reason ? `<div class="muted">${esc(r.reason)}</div>` : ''}</td></tr>`;
      }).join('') + '</tbody></table></div>';
    $('cc-table').querySelectorAll('input[data-k]').forEach((c) => c.addEventListener('change', () => { if (c.checked) ccSelected.add(c.dataset.k); else ccSelected.delete(c.dataset.k); }));
  }

  $('cc-wo-apply').addEventListener('click', async () => {
    ccWos = CcSync.parseWoText($('cc-wo-text').value);
    await ccStore.set('ccWos', ccWos);
    ccSelected.clear();
    toast(`ใช้รายการ ${ccWos.length} WO`);
    renderCc();
  });
  $('cc-select-ready').addEventListener('click', () => {
    ccRows.filter((r) => r.state === 'ready' && !r.estimated).forEach((r) => ccSelected.add(ccKey(r))); // เวลาประมาณต้องติ๊กเอง
    renderCc();
  });
  async function ccCheckSession() {
    const s = await CcSync.readSession().catch((e) => ({ error: e.message }));
    $('cc-session').title = s.diag || '';
    $('cc-session').textContent = s.error ? '⚠ ' + s.error : '✅ ล็อกอินอยู่' + (s.expiresAt ? ' · หมดอายุ ' + new Date(s.expiresAt).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }) : '');
    return s;
  }
  $('cc-check').addEventListener('click', ccCheckSession);

  // ดึงรายการ WO จากเว็บลูกค้าเอง (อ่านอย่างเดียว) แล้วจับคู่ด้วย HAWB = House Bill
  ccStore.get('ccUser').then((v) => { if (v) { $('cc-user').value = v.user || ''; $('cc-role').value = v.role || $('cc-role').value; } });
  $('cc-fetch').addEventListener('click', async () => {
    const user = $('cc-user').value.trim(), role = $('cc-role').value.trim();
    if (!user || !role) return toast('ใส่ชื่อผู้ใช้และ Role ของ Carrier Connect ก่อน', true);
    const s = await ccCheckSession();
    if (s.error) return toast(s.error, true);
    await ccStore.set('ccUser', { user, role });
    $('cc-fetch').disabled = true;
    try {
      const r = await CcSync.fetchWorkOrders(s.transport, { user, role });
      if (r.workOrders.length) {
        ccWos = r.workOrders;
        await ccStore.set('ccWos', ccWos);
        $('cc-wo-text').value = ccWos.map((w) => [w.workOrderNumber, w.houseBill, w.status, ...(w.eventCodes || [])].join(' ')).join('\n');
        ccSelected.clear();
      }
      const by = {};
      r.workOrders.forEach((w) => (by[w.status] = (by[w.status] || 0) + 1));
      toast(`ดึงได้ ${r.workOrders.length} WO (${Object.entries(by).map(([k, v]) => k + ' ' + v).join(', ') || '-'})` + (r.errors.length ? ' · ผิดพลาด: ' + r.errors.join('; ') + (r.auth && s.diag ? ' [' + s.diag + ']' : '') : ''), !!r.errors.length && !r.workOrders.length);
      renderCc();
    } catch (e) { toast('ดึงรายการไม่สำเร็จ: ' + e.message, true); }
    finally { $('cc-fetch').disabled = false; }
  });

  // ---------- ส่งอัตโนมัติ (ตัวทำงานอยู่ใน background.js: runCcAuto) ----------
  const AUTO_DEFAULT = { enabled: false, mode: 'dry', delayMin: 10, maxPerDay: 30 };
  let ccAuto = { ...AUTO_DEFAULT };
  const fmtDt = (iso) => (iso ? new Date(iso).toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short' }) : '-');

  function renderAutoStatus(st) {
    $('cca-status').textContent = st ? `${fmtDt(st.at)} · ${st.dry ? '[ทดลอง] ' : ''}${st.message}` : 'ยังไม่เคยรัน';
    if (!st) { $('cca-detail').innerHTML = ''; return; }
    const table = (arr, label) => (arr && arr.length
      ? `<div class="muted" style="margin-top:8px"><b>${label}</b> (${arr.length})</div><div class="table-wrap"><table><tbody>` +
        arr.map((x) => `<tr><td>${esc(x.plate || '')}</td><td class="mono">${esc(x.hawb)}</td><td class="mono">${esc(x.wo)}</td><td>${esc(x.code)}</td><td>${fmtDt(x.at)}</td><td>${esc(x.reason || '')}</td></tr>`).join('') +
        '</tbody></table></div>'
      : '');
    $('cca-detail').innerHTML = table(st.wouldSend, st.dry ? 'จะส่ง (ยังไม่ส่งจริง)' : 'ส่งในรอบล่าสุด') + table(st.held, 'พักไว้ ให้ตรวจเอง');
  }
  function renderAutoState() {
    $('cca-on').checked = !!ccAuto.enabled;
    $('cca-mode').value = ccAuto.mode || 'dry';
    $('cca-delay').value = ccAuto.delayMin;
    $('cca-max').value = ccAuto.maxPerDay;
    $('cca-state').textContent = ccAuto.enabled ? (ccAuto.mode === 'live' ? '· เปิด (ส่งจริง)' : '· เปิด (ทดลอง)') : '· ปิด';
  }
  async function saveAuto(patch) {
    ccAuto = { ...ccAuto, ...patch };
    await ccStore.set('ccAuto', ccAuto);
    const user = $('cc-user').value.trim(), role = $('cc-role').value.trim();
    if (user && role) await ccStore.set('ccUser', { user, role }); // background ต้องใช้ชื่อผู้ใช้/Role
    renderAutoState();
  }
  // เปิดโหมดส่งจริงได้ต่อเมื่อเคยรันทดลองสำเร็จ และผู้ใช้ยืนยันแล้ว
  function allowLive() {
    if (!ccAuto.dryVerifiedAt) { toast('ต้องกด "รันทดลองตอนนี้" ให้สำเร็จก่อน จึงเปิดส่งจริงได้', true); return false; }
    return confirm('เปิดส่งอัตโนมัติแบบ "ส่งจริง"?\n\n• ส่งเข้าระบบ Carrier Connect ด้วยบัญชีของคุณ แก้/ลบย้อนหลังจากที่นี่ไม่ได้\n• ต้องเปิด Chrome และแท็บ Carrier Connect ที่ล็อกอินค้างไว้\n• ใช้เครื่องนี้เครื่องเดียว\n• ช่องทางนี้ไม่ใช่ API ทางการ');
  }
  $('cca-on').addEventListener('change', async () => {
    const on = $('cca-on').checked;
    if (on && ccAuto.mode === 'live' && !allowLive()) { $('cca-on').checked = false; return; }
    await saveAuto({ enabled: on });
  });
  $('cca-mode').addEventListener('change', async () => {
    const mode = $('cca-mode').value;
    if (mode === 'live' && ccAuto.enabled && !allowLive()) { $('cca-mode').value = ccAuto.mode; return; }
    await saveAuto({ mode });
  });
  $('cca-delay').addEventListener('change', () => saveAuto({ delayMin: Math.max(0, Math.min(180, parseInt($('cca-delay').value, 10) || 0)) }));
  $('cca-max').addEventListener('change', () => saveAuto({ maxPerDay: Math.max(0, Math.min(500, parseInt($('cca-max').value, 10) || 0)) }));
  $('cca-now').addEventListener('click', async () => {
    const user = $('cc-user').value.trim(), role = $('cc-role').value.trim();
    if (!user || !role) return toast('ใส่ชื่อผู้ใช้และ Role ของ Carrier Connect ก่อน', true);
    await ccStore.set('ccUser', { user, role });
    $('cca-now').disabled = true;
    try {
      const st = await chrome.runtime.sendMessage({ type: 'cc-auto-now' });
      renderAutoStatus(st);
      if (st && st.ok && st.dry) { await saveAuto({ dryVerifiedAt: st.at }); toast('รันทดลองสำเร็จ (ยังไม่ได้ส่งจริง)'); }
      else toast((st && st.message) || 'ไม่มีผลตอบกลับ', true);
    } catch (e) { toast('รันไม่ได้: ' + e.message, true); }
    $('cca-now').disabled = false;
  });
  (async () => {
    ccAuto = { ...AUTO_DEFAULT, ...((await ccStore.get('ccAuto')) || {}) };
    renderAutoState();
    renderAutoStatus(await ccStore.get('ccAutoStatus'));
  })();
  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((ch, area) => {
      if (area !== 'local') return;
      if (ch.ccAuto) { ccAuto = { ...AUTO_DEFAULT, ...(ch.ccAuto.newValue || {}) }; renderAutoState(); }
      if (ch.ccAutoStatus) renderAutoStatus(ch.ccAutoStatus.newValue);
      if (ch.ccLog && $('view-cc').classList.contains('active')) renderCc();
    });
  }

  // ส่ง DELIVERED สำเร็จครบทุก HAWB ของเที่ยว → เที่ยวเป็น "บันทึกเว็บลูกค้าแล้ว" (เฉพาะเที่ยวที่รอบันทึกอยู่)
  async function ccMarkDone() {
    const okDel = new Set(ccLog.filter((l) => l.ok && l.code === 'DELIVERED').map((l) => CcSync.hawbKey(l.hawb)));
    let n = 0;
    for (const t of db.trips) {
      if (t.status !== 'pending_delivery_entry' || !t.hawbs.length) continue;
      if (!t.hawbs.every((h) => okDel.has(CcSync.hawbKey(h.hawb)))) continue;
      t.events = (t.events || []).filter((e) => e.type !== 'del_filled').concat({ type: 'del_filled', at: new Date().toISOString(), source: 'carrier-connect' });
      t.status = 'done';
      n++;
    }
    if (n) { await persist(['trips']); toast(`เปลี่ยนสถานะ ${n} เที่ยวเป็น บันทึกเว็บลูกค้าแล้ว`); }
  }

  async function ccDoSend(rows) {
    if (!rows.length) return toast('ยังไม่ได้เลือกรายการ', true);
    if (ccAuto.enabled && ccAuto.mode === 'live') return toast('ปิดส่งอัตโนมัติก่อน แล้วค่อยส่งด้วยมือ (กันส่งซ้ำพร้อมกัน)', true);
    const s = await ccCheckSession();
    if (s.error) return toast(s.error, true);
    const est = rows.filter((r) => r.estimated).length;
    if (!confirm(`ยืนยันบันทึก ${rows.length} รายการลงเว็บลูกค้า?\nบันทึกแล้วแก้ไข/ลบจากที่นี่ไม่ได้` + (est ? `\n\n⚠ ${est} รายการเป็นเวลา "ประมาณ" จากเส้นทาง (ไม่ใช่เวลาที่ GPS เห็นจริง) ตรวจแล้วใช่ไหม?` : ''))) return;
    $('cc-send').disabled = true;
    try {
      const results = await CcSync.send(rows, s.transport, { remarks: (r) => (r.job ? 'TMS JOB ' + r.job : '') });
      const now = new Date().toISOString();
      for (const x of results) ccLog.push({ sentAt: now, user: '', job: x.row.job, hawb: x.row.hawb, wo: x.row.wo, code: x.row.code, eventDateTime: x.row.utc, ok: x.ok, message: x.message });
      ccLog = ccLog.slice(-5000);
      await ccStore.set('ccLog', ccLog);
      ccLastFailed = results.filter((x) => !x.ok).map((x) => x.row);
      const ok = results.length - ccLastFailed.length;
      $('cc-result').innerHTML = `<div class="notice ${ccLastFailed.length ? 'warn' : 'info'}"><h3>สำเร็จ ${ok} · ล้มเหลว ${ccLastFailed.length}</h3>` +
        (ok ? '<div class="muted">หน้าเว็บ Carrier Connect แคชรายการไว้ — กด <b>รีเฟรชหน้าเว็บลูกค้า</b> เพื่อเห็นงานย้ายไปแท็บใหม่ (หลังรีเฟรช ตัวดักหาย ต้องสลับแท็บสถานะ 1 ครั้งแล้วกด ตรวจ session ใหม่ ก่อนส่งชุดต่อไป)</div>' : '') +
        results.filter((x) => !x.ok).map((x) => `<div>❌ <span class="mono">${esc(x.row.hawb)}</span> ${esc(x.row.code)} — ${esc(x.message)}</div>`).join('') + '</div>';
      $('cc-retry').hidden = !ccLastFailed.length;
      ccSelected.clear();
      await ccMarkDone();
    } finally { $('cc-send').disabled = false; }
    renderCc();
  }
  $('cc-send').addEventListener('click', () => ccDoSend(ccRows.filter((r) => r.state === 'ready' && ccSelected.has(ccKey(r)))));
  $('cc-retry').addEventListener('click', () => ccDoSend(ccLastFailed.filter((r) => ccRows.some((x) => ccKey(x) === ccKey(r) && x.state === 'ready'))));
  $('cc-csv').addEventListener('click', async () => {
    const log = (await ccStore.get('ccLog')) || [];
    if (!log.length) return toast('ยังไม่มี log', true);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([CcSync.logToCsv(log)], { type: 'text/csv;charset=utf-8' }));
    a.download = 'carrier-connect-log_' + todayStr() + '.csv';
    a.click();
  });

  // ---------- จองรถ (นำเข้าภาพตารางจองของลูกค้า → จัดคันละ 12 CTN → ทะเบียน/คนขับ → Excel) ----------
  // db.bookings (ตารางจองราย วันที่ × งานคุณ) และ db.bkDrivers (ฐานข้อมูลคนขับ มีเบอร์โทรและเลขบัตรประชาชน) ซิงก์ขึ้นฐานข้อมูลกลางให้ทั้งทีมใช้ร่วมกัน (lib/sync.js kind 'booking' / 'driver') · db.bkConfig เก็บเฉพาะในเครื่องนี้
  let bkDate = todayStr();
  let bkOwnerFilter = '';   // ตัวกรองงานคุณในตาราง ('' = ทั้งหมด)
  const BK_MOVE_PIN = '1234';   // รหัสก่อนย้ายวันที่
  let bkImageUrl = null;   // ภาพต้นฉบับ (อยู่ในหน้าจอเท่านั้น ไม่บันทึก) ไว้เทียบเลขกับตาราง
  const bkIdFmt = (v) => BookingExport.fmtId(v);
  const bkIdOk = (v) => {   // เลขบัตรประชาชนไทย 13 หลัก + ตัวเลขตรวจสอบ
    const d = String(v || '').replace(/\D/g, '');
    if (d.length !== 13) return false;
    let s = 0;
    for (let i = 0; i < 12; i++) s += +d[i] * (13 - i);
    return (11 - (s % 11)) % 10 === +d[12];
  };
  const bkDraft = () => {
    if (!db.bookings[bkDate]) db.bookings[bkDate] = { title: db.bkConfig.title || '', owner: '', rows: [] };
    return db.bookings[bkDate];
  };
  // ทะเบียนที่ระบบ GPS รู้จัก = ทะเบียนที่มีตำแหน่งล่าสุดจาก GPS (syncMeta.pos) + ทะเบียนที่ GPS ติดตามอยู่ในเที่ยวงาน (db.trips)
  // (Eup API ที่ใช้อยู่ ดึงตำแหน่งได้ทีละทะเบียน ไม่มี API ขอรายชื่อรถทั้งหมด จึงได้เฉพาะทะเบียนที่ระบบเคยเห็น)
  function bkGpsPlates() {
    const pos = (db.syncMeta && db.syncMeta.pos) || {}, m = new Map();
    Object.entries(pos).forEach(([p, v]) => m.set(p, v && v.time ? v.time : ''));
    db.trips.forEach((t) => {
      if (!t.plate) return;
      const at = t.lastPos && t.lastPos.time ? t.lastPos.time : '';
      if (!m.has(t.plate) || (at && at > (m.get(t.plate) || ''))) m.set(t.plate, at || m.get(t.plate) || '');
    });
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], 'th')).map(([plate, time]) => ({ plate, time }));
  }
  const BK_CLEAR = '— ไม่ระบุ —';   // ตัวเลือกล้างค่าในช่องค้นหา
  const bkNorm = (s) => String(s || '').replace(/[^0-9A-Za-zก-๙]/g, '').toLowerCase();
  // รายการทะเบียนที่เลือกได้ = จาก GPS + ที่เพิ่มเอง (ไม่ซ้ำ)
  function bkPlateChoices() {
    const gps = bkGpsPlates().map((x) => x.plate);
    return [...new Set([...gps, ...(db.bkConfig.plates || [])])];
  }
  // รายการคนขับ: คนเดียวกันที่บันทึกซ้ำ (ชื่อ+เบอร์+เลขบัตรตรงกัน) นับเป็นรายการเดียว · ชื่อซ้ำแต่คนละคน เติมเบอร์โทร/ลำดับต่อท้ายให้แยกออก
  // label ใช้ในรายการให้เลือกเท่านั้น ช่องในตารางแสดงแค่ชื่อ (เบอร์มีคอลัมน์ของตัวเอง)
  function bkDriverChoices() {
    const digits = (s) => String(s || '').replace(/\D/g, ''), seen = new Set();
    const list = db.bkDrivers.filter((x) => {
      if (!x.name) return false;
      const k = [bkNorm(x.name), digits(x.phone), digits(x.idCard)].join('|');
      return !seen.has(k) && !!seen.add(k);
    });
    const cnt = {};
    list.forEach((x) => { const k = bkNorm(x.name); cnt[k] = (cnt[k] || 0) + 1; });
    return list.map((x, i) => ({ id: x.id, label: cnt[bkNorm(x.name)] > 1 ? `${x.name} · ${x.phone || '#' + (i + 1)}` : x.name }));
  }
  // ข้อความที่พิมพ์ → ค่าในรายการ: ตรงทั้งคำ (ไม่สนช่องว่าง/ขีด/ตัวพิมพ์) หรือมีรายการเดียวที่มีข้อความนั้นอยู่ · ไม่พบ = undefined
  function bkResolve(text, items, labelOf) {
    const n = bkNorm(text);
    if (!n) return undefined;   // พิมพ์แต่เครื่องหมาย (เช่น "-") ถือว่าไม่พบ ไม่ใช่การล้างค่า
    const exact = items.find((x) => bkNorm(labelOf(x)) === n);
    if (exact) return exact;
    const part = items.filter((x) => bkNorm(labelOf(x)).includes(n));
    return part.length === 1 ? part[0] : undefined;
  }
  const bkSave = () => persist(['bookings']);
  const bkSaveCfg = () => persist(['bkConfig', 'bkDrivers']);

  // คันเดียวกันใช้ทะเบียน/คนขับร่วมกัน: เก็บไว้ที่ทุกแถวของคัน เมื่อจัดกลุ่มใหม่ (แก้ CTN/ลบแถว) ให้ถือค่าของแถวแรกที่มีค่าในคันนั้น
  // แถวแต่ละแถวมี owner (งานคุณที่เลือกตอนนำเข้า) · จัดคันแยกตามงานคุณ (ไม่ปนกัน) เรียงตามงานคุณที่ปรากฏก่อน · t.gi = ลำดับคันในรายการทั้งหมด (ใช้อ้างอิงใน data-attribute แม้กรองอยู่)
  const bkOwners = (d) => [...new Set(d.rows.map((r) => r.owner))];
  function bkTrucks(d) {
    d.rows.forEach((r) => { if (r.owner == null) r.owner = d.owner || ''; });   // ตารางเก่าที่ยังไม่มี owner รายแถว
    const trucks = [];
    bkOwners(d).forEach((o) => {
      const idxs = d.rows.map((r, i) => i).filter((i) => d.rows[i].owner === o);
      // รถแผน (แถวเปล่า plan=true ยังไม่มี HAWB) = 1 แถวต่อ 1 คันเสมอ (ต่อท้าย)
      // แถวข้อมูล: คันที่ใส่ทะเบียน/คนขับ/เส้นทางแล้ว "ล็อก" ไว้ตามเดิม (row.grp) กันทะเบียนสลับคันเมื่อจัดใหม่
      //            แถวที่ยังไม่ล็อก จัดให้รวม CTN ได้ 12 พอดีมากคันที่สุด (สลับลำดับได้ ไม่แบ่ง HAWB) คันเศษอยู่ท้าย
      const data = idxs.filter((i) => !d.rows[i].plan);
      const assigned = (r) => !!(r.plate || r.driverId || (r.route && !r.routeAuto));
      // ตารางที่ใส่ทะเบียนไว้ก่อนมีการล็อก: คงกลุ่มตามวิธีจัดเดิม (เรียงตามลำดับ) ของคันที่ใส่ไว้แล้ว
      const old = data.filter((i) => !d.rows[i].grp);
      if (old.some((i) => assigned(d.rows[i]))) {
        Booking.groupSequential(old.map((i) => d.rows[i])).forEach((t) => {
          const ids = t.idx.map((k) => old[k]);
          if (ids.some((i) => assigned(d.rows[i]))) { const g = `m:${o}:${d.rows[ids[0]].hawb || ids[0]}`; ids.forEach((i) => { d.rows[i].grp = g; }); }
        });
      }
      const locked = new Map();
      data.filter((i) => d.rows[i].grp).forEach((i) => { const g = d.rows[i].grp; if (!locked.has(g)) locked.set(g, []); locked.get(g).push(i); });
      const kept = [...locked.values()].map((ids) => {
        const total = ids.reduce((s, i) => s + (Number(d.rows[i].ctn) || 0), 0);
        return { idx: ids, total, status: total === Booking.CAP ? 'full' : total > Booking.CAP ? 'over' : 'partial' };
      });
      const free = data.filter((i) => !d.rows[i].grp);
      // จัดคันแยกตามเส้นทาง (หลายภาพคนละเส้นทางห้ามปนคันเดียวกัน) · แถวที่ยังไม่มีเส้นทางรวมกับกลุ่มแรก
      const first = (free.map((i) => d.rows[i]).find((r) => r.route) || {}).route || '';
      const byRoute = new Map();
      free.forEach((i) => { const k = d.rows[i].route || first; if (!byRoute.has(k)) byRoute.set(k, []); byRoute.get(k).push(i); });
      const auto = [...byRoute.values()].flatMap((ids) => Booking.groupTrucks(ids.map((i) => d.rows[i])).map((t) => ({ ...t, idx: t.idx.map((k) => ids[k]) })));
      [...[...kept, ...auto.filter((t) => !t.rest)].sort((a, b) => a.idx[0] - b.idx[0]), ...auto.filter((t) => t.rest)]
        .forEach((t) => { t.owner = o; trucks.push(t); });
      idxs.filter((i) => d.rows[i].plan).forEach((i) => trucks.push({ idx: [i], total: 0, status: 'plan', owner: o }));
    });
    trucks.forEach((t, gi) => {
      t.gi = gi;
      const pick = (k) => { const r = t.idx.map((i) => d.rows[i]).find((x) => x[k]); return r ? r[k] : ''; };
      const plate = pick('plate'), driverId = pick('driverId'), seal = pick('seal'), route = pick('route'), tid = pick('tid');
      const auto = !!(t.idx.map((i) => d.rows[i]).find((x) => x.route) || {}).routeAuto;
      t.idx.forEach((i) => { const r = d.rows[i]; r.plate = plate; r.driverId = driverId; r.seal = seal; r.route = route; r.tid = tid; if (auto) r.routeAuto = true; else delete r.routeAuto; });
      t.plate = plate; t.driverId = driverId; t.seal = seal; t.route = route; t.tid = tid;
    });
    return trucks;
  }

  // เรียกหลังผู้ใช้ใส่/ล้างทะเบียน คนขับ หรือเส้นทางของคัน: มีค่าอย่างใดอย่างหนึ่ง = ล็อกกลุ่มแถวของคันนี้ · ล้างหมด = ปลดล็อกให้จัดใหม่ได้
  function bkLock(d, truck) {
    const rows = truck.idx.map((i) => d.rows[i]);
    if (rows.some((r) => r.plan)) return;
    const on = rows.some((r) => r.plate || r.driverId || (r.route && !r.routeAuto) || r.imgGrp);
    const g = on ? ((rows.find((r) => r.grp) || {}).grp || uid('g')) : '';
    rows.forEach((r) => { r.grp = g; });
  }

  // ข้อความรถ/คนขับจากภาพที่ไม่พบในฐานข้อมูล (แสดงเฉพาะตอนช่องยังว่าง ไม่ออกในไฟล์ส่งออก)
  function bkImgHint(d, truck, field, value) {
    if (value) return '';
    const text = truck.idx.map((i) => d.rows[i][field]).find(Boolean);
    return text ? `<div class="bk-imghint" title="อ่านจากภาพ แต่ไม่พบในฐานข้อมูล — เลือกเอง หรือเพิ่มในกล่องฐานข้อมูลก่อน (ข้อความจากภาพอาจอ่านเพี้ยน ตรวจกับภาพ)">ในภาพ: ${esc(text)}</div>` : '';
  }

  const FLAG_TIP = {
    low: 'OCR ไม่มั่นใจช่องนี้ — ตรวจกับภาพต้นฉบับ',
    bad: 'อ่านไม่ได้หรือรูปแบบผิด — แก้ให้ถูกต้อง',
    fixed: 'แก้อัตโนมัติ (จากเลขลำดับที่ต่อเนื่อง หรือจากรูปแบบเลขของแถวอื่น) — ตรวจกับภาพ'
  };
  function bkCell(r, i, f) {
    const flag = (r.flags && r.flags[f]) || 'ok';
    const tip = flag === 'ok' ? '' : FLAG_TIP[flag] + (r.orig && r.orig[f] != null && r.orig[f] !== '' ? ` · อ่านได้เดิม: ${r.orig[f]}` : '');
    return `<input class="bk-in bk-${flag}${f === 'ctn' ? ' bk-num' : ''}" data-bk="${f}" data-i="${i}" value="${esc(r[f] == null ? '' : r[f])}"${tip ? ` title="${esc(tip)}"` : ''}${f === 'ctn' ? ' inputmode="numeric" size="3"' : ' inputmode="numeric" size="13"'}>`;
  }

  // keepMgr: ไม่วาดกล่องฐานข้อมูลคนขับใหม่ (กันเคอร์เซอร์หลุดตอนพิมพ์ข้อมูลคนขับข้ามช่อง)
  function renderBooking(opts) {
    fillImportOwner();
    fillImportRoute();
    const d = bkDraft(), box = $('bk-body');
    const mgr = () => { if (!(opts && opts.keepMgr)) renderBkManager(); };
    if (!d.rows.length) {
      box.innerHTML = `<div class="bk-bar"><label>วันที่ <input type="date" id="bk-date" value="${esc(bkDate)}"></label><span class="muted">ยังไม่มีตารางของวันที่ ${thDate(bkDate)} — นำเข้าภาพด้านบน หรือวางแผนรถก่อนได้</span><div class="spacer"></div><button class="btn primary" id="bk-plan-open" title="เพิ่มรถเปล่า (ยังไม่มี HAWB) เพื่อใส่ทะเบียน + คนขับ + เส้นทางล่วงหน้า">+ เพิ่มรถ (แผน)</button></div>`;
      mgr();
      return;
    }
    const all = bkTrucks(d), owners = bkOwners(d);
    if (bkOwnerFilter && !owners.includes(bkOwnerFilter)) bkOwnerFilter = '';   // งานคุณที่กรองไว้ไม่มีรายการแล้ว
    const trucks = bkOwnerFilter ? all.filter((t) => t.owner === bkOwnerFilter) : all;
    const shownRows = trucks.flatMap((t) => t.idx.map((i) => d.rows[i]));
    const drv = (id) => db.bkDrivers.find((x) => x.id === id);
    // ช่องทะเบียน/คนขับเป็นช่องพิมพ์ค้นหา + เลือกจากรายการ (input + datalist) · รายการอยู่ใน <datalist> ด้านล่าง
    const plateList = `<datalist id="bk-plate-list"><option value="${BK_CLEAR}"></option>${bkPlateChoices().map((p) => `<option value="${esc(p)}"></option>`).join('')}</datalist>`;
    const driverList = `<datalist id="bk-driver-list"><option value="${BK_CLEAR}"></option>${bkDriverChoices().map((x) => `<option value="${esc(x.label)}"></option>`).join('')}</datalist>`;
    const driverLabelOf = (id) => (db.bkDrivers.find((x) => x.id === id) || {}).name || '';
    const flagged = shownRows.reduce((n, r) => n + Object.values(r.flags || {}).filter((f) => f && f !== 'ok').length, 0);
    const partial = trucks.filter((t) => t.status !== 'full' && t.status !== 'plan').length;
    const planCount = trucks.filter((t) => t.status === 'plan').length;
    const noAssign = trucks.filter((t) => !t.plate || !t.driverId).length;
    const hawbCount = shownRows.filter((r) => !r.plan).length;
    const routes = completeRoutes();
    const routeText = (r) => `${r.pattern}`;
    // ช่องเส้นทาง: <select> ตัดข้อความที่ยาวไม่ได้ จึงแสดงข้อความเต็ม (ขึ้นบรรทัดใหม่ได้) เป็นป้าย แล้วเอา <select> โปร่งใสวางทับให้คลิกเลือกได้ตามปกติ
    const routeSelect = (t) => {
      const cur = routes.find((r) => r.id === t.route);
      const label = cur ? routeText(cur) : (t.route ? '(เส้นทางถูกลบ)' : '— เลือกเส้นทาง —');
      return `<div class="bk-route-w${cur ? '' : ' empty'}" title="เส้นทางของคันนี้ — ใช้ตอนส่งไป Tracking เพื่อให้ GPS รู้สถานีรับ-ส่ง (คลิกเพื่อเปลี่ยน)"><span class="bk-route-t">${esc(label)}</span>` +
        `<select class="bk-route" data-bk-route="${t.gi}"><option value="">— เลือกเส้นทาง —</option>${routes.map((r) => `<option value="${esc(r.id)}"${r.id === t.route ? ' selected' : ''}>${esc(routeText(r))}</option>`).join('')}${t.route && !cur ? `<option value="${esc(t.route)}" selected>(เส้นทางถูกลบ)</option>` : ''}</select></div>`;
    };
    const total = shownRows.reduce((n, r) => n + (Number(r.ctn) || 0), 0);
    const ownerLabel = (o) => o || '(ไม่ระบุงานคุณ)';
    const ownerOpts = (cur) => [...new Set([...(db.bkConfig.owners || []), ...owners.filter(Boolean)])].map((o) => `<option${o === cur ? ' selected' : ''}>${esc(o)}</option>`).join('');

    // คอลัมน์ "งานคุณ" ท้ายตาราง: ผสานแนวตั้งตามช่วงของแต่ละงานคุณ (เหมือนในไฟล์ Excel)
    const ownerSpan = new Map();   // gi ของคันแรกในช่วง → จำนวนแถวทั้งช่วง
    let blockStart = null;
    trucks.forEach((t, n) => {
      if (n > 0 && trucks[n - 1].owner === t.owner) ownerSpan.set(blockStart, ownerSpan.get(blockStart) + t.idx.length);
      else { blockStart = t.gi; ownerSpan.set(blockStart, t.idx.length); }
    });
    const inTracking = existingHawbs();   // HAWB ที่อยู่ในเที่ยวงาน (Tracking) แล้ว
    let body = '';
    trucks.forEach((t, n) => {
      const dv = drv(t.driverId) || null;
      t.idx.forEach((ri, k) => {
        const r = d.rows[ri], span = t.idx.length;
        body += `<tr class="bk-r${k === 0 ? ' bk-first' : ''}">`;
        if (k === 0) body += `<td class="bk-c bk-no" rowspan="${span}">${n + 1}</td>`;
        body += `<td class="bk-c">${esc(thDate(bkDate))}</td><td class="bk-c">${bkCell(r, ri, 'packing')}</td><td class="bk-c">${bkCell(r, ri, 'hawb')}</td><td class="bk-c">${bkCell(r, ri, 'ctn')}</td>`;
        if (k === 0) {
          const cls = t.status === 'full' ? 'ok' : t.status === 'over' ? 'bad' : t.status === 'plan' ? 'plan' : 'part';
          const sumTxt = `รวม ${t.total} CTN`;
          body += `<td class="bk-c" rowspan="${span}"><input class="bk-combo" list="bk-plate-list" data-bk-plate="${t.gi}" value="${esc(t.plate)}" placeholder="ทะเบียน…" autocomplete="off" title="พิมพ์ค้นหาหรือเลือกจากรายการ">${bkImgHint(d, t, 'imgPlate', t.plate)}` +
            `<div class="bk-prov">${esc(db.bkConfig.province)}</div>${t.status === 'plan' ? '' : `<div class="bk-sum ${cls}" title="${t.status === 'full' ? 'ครบ 12 CTN' : t.status === 'over' ? 'เกิน 12 CTN (แถวเดียวเกินความจุ)' : 'ยังไม่ครบ 12 CTN'}">${sumTxt}</div>`}</td>` +
            `<td class="bk-c" rowspan="${span}"><input class="bk-combo" list="bk-driver-list" data-bk-driver="${t.gi}" value="${esc(driverLabelOf(t.driverId))}" placeholder="คนขับ…" autocomplete="off" title="พิมพ์ค้นหาหรือเลือกจากรายการ">${bkImgHint(d, t, 'imgDriver', t.driverId)}</td>` +
            `<td class="bk-c mono" rowspan="${span}">${dv ? esc(dv.phone || '') : ''}</td><td class="bk-c mono" rowspan="${span}">${dv ? esc(bkIdFmt(dv.idCard)) : ''}</td>` +
            `<td class="bk-c" rowspan="${span}">${routeSelect(t)}</td>`;
        }
        if (k === 0 && ownerSpan.has(t.gi)) body += `<td class="bk-c bk-own" rowspan="${ownerSpan.get(t.gi)}">${esc(ownerLabel(t.owner))}</td>`;
        body += `<td class="bk-c bk-x"><button class="bk-ins" data-bk-ins="${ri}" title="แทรกแถวใต้แถวนี้ เพื่อเพิ่มเลข HAWB ในคันนี้">＋</button><button class="bk-del" data-bk-del="${ri}" title="ลบแถวนี้">✕</button></td></tr>`;
      });
    });

    box.innerHTML = `
      <div class="bk-bar">
        <label title="เปิดดูตารางของวันที่อื่น">วันที่ <input type="date" id="bk-date" value="${esc(bkDate)}"></label>
        <label title="${bkOwnerFilter ? 'ย้ายรายการของ ' + esc(bkOwnerFilter) + ' ไปวันที่อื่น' : 'ย้ายรายการทั้งหมดของวันนี้ไปวันที่อื่น'} (กรณีนำเข้าผิดวัน) — วันที่ในไฟล์ Excel ใช้วันที่ของตาราง">ย้ายไปวันที่ <input type="date" id="bk-redate"></label>
        <label>หัวเรื่อง <input type="text" id="bk-title" value="${esc(d.title)}" size="22"></label>
        <label title="ตัวกรองตามงานคุณที่นำเข้าไว้ในวันนี้">กรองงานคุณ <select id="bk-filter"><option value="">ทั้งหมด (${owners.length} งานคุณ · ${all.length} คัน)</option>${owners.map((o) => `<option value="${esc(o)}"${o === bkOwnerFilter ? ' selected' : ''}>${esc(ownerLabel(o))} (${all.filter((t) => t.owner === o).length} คัน · ${d.rows.filter((r) => r.owner === o && !r.plan).length} HAWB)</option>`).join('')}</select></label>
        ${bkOwnerFilter ? `<label title="ย้ายรายการทั้งหมดของงานคุณนี้ไปเป็นงานคุณอื่น (กรณีเลือกผิดตอนนำเข้า)">ย้ายเป็น <select id="bk-move"><option value="">— เลือก —</option>${ownerOpts(bkOwnerFilter)}</select></label>` : ''}
        <div class="chips">
          <span class="chip"><b>${hawbCount}</b> HAWB</span><span class="chip"><b>${trucks.length}</b> คัน</span><span class="chip"><b>${total}</b> CTN</span>
          ${partial ? `<span class="chip bk-chip-warn" title="คันที่ CTN รวมไม่ครบ 12"><b>${partial}</b> คันไม่ครบ 12</span>` : ''}
          ${flagged ? `<span class="chip bk-chip-bad" title="ช่องที่ OCR ไม่มั่นใจ/แก้อัตโนมัติ — ตรวจกับภาพ"><b>${flagged}</b> ช่องต้องตรวจ</span>` : ''}
          ${noAssign ? `<span class="chip" title="ยังไม่เลือกทะเบียนหรือคนขับ"><b>${noAssign}</b> คันยังไม่ระบุรถ/คนขับ</span>` : ''}
        </div>
        <div class="spacer"></div>
        <button class="btn" id="bk-plan-open" title="เพิ่มรถเปล่า (ยังไม่มี HAWB) เพื่อใส่ทะเบียน + คนขับ + เส้นทางล่วงหน้า">+ เพิ่มรถ (แผน)</button>
        <button class="btn" id="bk-add">+ เพิ่มแถว</button>
        <button class="btn primary" id="bk-send" title="สร้างเที่ยวงานจากตารางนี้ให้ GPS ติดตาม (เหมือนนำเข้าไฟล์ Truck Detail) — ดูตัวอย่างก่อนยืนยัน">ส่งไป Tracking</button>
        <button class="btn" id="bk-png" title="บันทึกตารางเป็นภาพ PNG สำหรับส่งลูกค้า (รูปแบบเดียวกับ Excel แบบย่อ: No. · PACKING NO. · HAWB · Total · Truck · Driver · Tel. · ID card number)">บันทึกภาพ (ส่งลูกค้า)</button>
        <button class="btn" id="bk-export">ส่งออก Excel</button>
        <button class="btn" id="bk-export2" title="ไม่มีหัวเรื่อง ไม่มีคอลัมน์วันที่และงานคุณ: No. · PACKING NO. · HAWB · Total · Truck · Driver · Tel. · ID card number">ส่งออก Excel (แบบย่อ)</button>
        <button class="btn" id="bk-export3" title="ตารางแยกต่อคัน: Driver Name · Role · Contact no. · Company · Last 4 digit ID · Truck Type · Plate + เลขซิล (Date To = Date From, ประเภทรถ 6W)">ส่งออกใบแจ้งรถเข้า</button>
        <button class="btn ghost danger" id="bk-clear">ล้างตารางวันนี้</button>
      </div>
      ${bkImageUrl ? `<details class="bk-img"><summary>ภาพต้นฉบับ (เทียบกับตารางด้านล่าง)</summary><img src="${bkImageUrl}" alt="ภาพตารางจอง"></details>` : ''}
      ${plateList}${driverList}
      <div class="table-wrap bk-wrap"><table class="bk-tbl">
        <thead><tr><th>No.</th><th>วันที่</th><th>PACKING NO.</th><th>HAWB</th><th>Total</th><th>Truck</th><th>Driver</th><th>Tel.</th><th>ID card number</th><th>เส้นทาง</th><th>งานคุณ</th><th></th></tr></thead>
        <tbody>${body}</tbody></table></div>
      <p class="muted" style="margin-top:6px">จัดคัน: รวม CTN ให้ได้ <b>12 พอดีทุกคัน</b> โดยไม่แบ่ง HAWB (ลำดับเลขอาจสลับ) เศษที่เหลืออยู่คันท้าย · คันที่ใส่ทะเบียน/คนขับ/เส้นทางแล้วจะ <b>ล็อก</b> ไม่ถูกจัดใหม่ (ล้างทั้งสามช่องเพื่อปลดล็อก) · กด <b>＋</b> ท้ายแถวเพื่อแทรกช่องเพิ่มเลข HAWB ในคันนั้น · แก้ HAWB/PACKING/CTN ในช่องได้</p>`;
    mgr();
    if (bkSendOpen) renderBkSend();   // ตัวอย่างการส่ง Tracking ที่เปิดอยู่ ต้องคำนวณใหม่ตามตารางล่าสุด
  }
  // (ส่วนวางแผนรถอยู่ด้านล่าง: renderBkPlan)

  // ----- ฐานข้อมูลคนขับ / ทะเบียนรถ -----
  function renderBkManager() {
    const cfg = db.bkConfig, box = $('bk-mgr-body');
    $('bk-mgr-sum').textContent = `· คนขับ ${db.bkDrivers.length} คน · ทะเบียนจาก GPS ${bkGpsPlates().length} คัน · ${db.settings.syncUrl && db.settings.syncKey ? 'รายชื่อคนขับใช้ร่วมกันทั้งทีม' : 'ยังไม่ได้เปิดซิงก์ข้อมูลทีม — รายชื่อคนขับอยู่เครื่องนี้เท่านั้น'}`;
    box.innerHTML = `
      <div class="bk-mgr-grid">
        <div>
          <h3 class="bk-h">ทะเบียนรถ <span class="muted">(ตัวเลือกในช่อง Truck)</span></h3>
          <p class="muted" style="margin:0 0 8px">ดึงจาก <b>GPS</b> อัตโนมัติ: <b>${bkGpsPlates().length}</b> คัน (ทะเบียนที่มีตำแหน่งล่าสุด + ทะเบียนในเที่ยวงาน) · ถ้าไม่เห็นรถที่ต้องการ ให้เพิ่มเองด้านล่าง</p>
          <label>จังหวัด (ตายตัวทุกคัน) <input type="text" id="bk-prov" value="${esc(cfg.province)}"></label>
          <div class="muted" style="margin-bottom:4px">ทะเบียนเพิ่มเอง (สำรอง)</div>
          <div class="bk-plates">${cfg.plates.map((p, i) => `<span class="chip">${esc(p)} <button class="bk-del" data-bk-plate-del="${i}" title="ลบ">✕</button></span>`).join('') || '<span class="muted">ไม่มี</span>'}</div>
          <div class="bk-add-row"><input type="text" id="bk-plate-new" placeholder="เช่น 70-1234" size="12"><button class="btn" id="bk-plate-add">เพิ่มทะเบียน</button></div>
        </div>
        <div>
          <h3 class="bk-h">คนขับ <span class="muted">(ชื่อ · เบอร์โทร · เลขบัตรประชาชน 13 หลัก)</span></h3>
          <div class="table-wrap"><table class="bk-dtbl"><thead><tr><th>ชื่อ-สกุล</th><th>เบอร์โทร</th><th>เลขบัตรประชาชน</th><th></th></tr></thead><tbody>
            ${db.bkDrivers.map((x) => `<tr><td><input data-bk-d="name" data-id="${esc(x.id)}" value="${esc(x.name)}" size="20"></td>
              <td><input data-bk-d="phone" data-id="${esc(x.id)}" value="${esc(x.phone)}" size="13"></td>
              <td><input data-bk-d="idCard" data-id="${esc(x.id)}" value="${esc(bkIdFmt(x.idCard))}" size="20" class="${x.idCard && !bkIdOk(x.idCard) ? 'bk-bad' : ''}" title="${x.idCard && !bkIdOk(x.idCard) ? 'เลขบัตรไม่ถูกต้อง (ไม่ครบ 13 หลักหรือตัวเลขตรวจสอบผิด)' : ''}"></td>
              <td><button class="bk-del" data-bk-d-del="${esc(x.id)}" title="ลบคนขับ">✕</button></td></tr>`).join('') || '<tr><td colspan="4" class="muted">ยังไม่มีคนขับ — กด "เพิ่มคนขับ"</td></tr>'}
          </tbody></table></div>
          <div class="btn-row"><button class="btn" id="bk-d-add">+ เพิ่มคนขับ</button></div>
          <p class="muted" style="margin-top:6px">รายชื่อคนขับ (รวมเบอร์โทร/เลขบัตร) <b>ซิงก์ขึ้นฐานข้อมูลกลางให้ทุกเครื่องในทีมใช้ร่วมกัน</b> เมื่อเปิดซิงก์ข้อมูลทีมแล้ว · แก้/ลบที่เครื่องไหน เครื่องอื่นเห็นตาม · ใครมี anon key เปิดอ่านได้ทั้งหมด จึงควรแจก key เฉพาะคนที่จำเป็น · ข้อมูลปรากฏในไฟล์ Excel/ภาพที่ส่งออก</p>
        </div>
      </div>`;
  }

  // ----- เหตุการณ์ (ผูกครั้งเดียวที่ตัวห่อ) -----
  const bkBody = $('bk-body'), bkMgr = $('bk-mgr-body');
  bkBody.addEventListener('change', (e) => {
    const t = e.target, d = bkDraft();
    if (t.id === 'bk-date') { if (t.value) { bkDate = t.value; renderBooking(); } return; }
    if (t.id === 'bk-title') { d.title = t.value; bkSave(); return; }
    if (t.id === 'bk-redate') {   // ย้ายรายการ (ของงานคุณที่กรองอยู่ หรือทั้งหมดถ้าไม่ได้กรอง) ไปวันที่อื่น
      const to = t.value;
      if (!to || to === bkDate) return;
      const moving = d.rows.filter((r) => !bkOwnerFilter || r.owner === bkOwnerFilter);
      if (!moving.length) return;
      // ต้องใส่รหัสก่อนย้ายวันที่ (กันกดพลาด — เป็นแค่ด่านเตือนในหน้านี้ ไม่ใช่ระบบรักษาความปลอดภัยจริง)
      const pin = prompt('ย้ายวันที่เป็นการแก้ข้อมูลสำคัญ — ใส่รหัสเพื่อดำเนินการต่อ');
      if (pin !== BK_MOVE_PIN) { t.value = ''; if (pin !== null) toast('รหัสไม่ถูกต้อง', true); return; }
      const target = db.bookings[to];
      if (!confirm(`ย้าย ${moving.length} แถว${bkOwnerFilter ? ` ของ ${bkOwnerFilter}` : ''} จากวันที่ ${thDate(bkDate)} ไปวันที่ ${thDate(to)}?` + (target && target.rows.length ? `\n(วันที่ ${thDate(to)} มีรายการอยู่แล้ว ${target.rows.length} แถว จะนำไปต่อท้าย)` : ''))) { t.value = ''; return; }
      if (!target) db.bookings[to] = { title: d.title, owner: '', rows: [] };
      db.bookings[to].rows.push(...moving);
      d.rows = d.rows.filter((r) => !moving.includes(r));
      if (!d.rows.length) delete db.bookings[bkDate];
      bkDate = to;
      bkSave(); renderBooking(); toast(`ย้ายไปวันที่ ${thDate(to)} แล้ว`);
      return;
    }
    if (t.id === 'bk-filter') { bkOwnerFilter = t.value; renderBooking(); return; }
    if (t.id === 'bk-move') {   // ย้ายรายการทั้งหมดของงานคุณที่กรองอยู่ไปเป็นงานคุณอื่น (รวมเข้ากับของเดิมถ้ามี)
      const to = t.value, from = bkOwnerFilter;
      if (!to || to === from) return;
      if (!confirm(`ย้ายรายการของ ${from || '(ไม่ระบุ)'} ทั้งหมดไปเป็น ${to}?`)) { t.value = ''; return; }
      d.rows.forEach((r) => { if (r.owner === from) r.owner = to; });
      bkOwnerFilter = to; bkSave(); renderBooking();
      return;
    }
    if (t.dataset.bk) {   // แก้ช่อง HAWB / PACKING / CTN → ล้างธงเตือนของช่องนั้นแล้วจัดคันใหม่
      const r = d.rows[+t.dataset.i], f = t.dataset.bk;
      if (!r) return;
      const v = t.value.trim();
      r[f] = f === 'ctn' ? (v === '' ? null : Number(v.replace(/\D/g, '')) || null) : v.replace(/\D/g, '');
      r.flags = { ...(r.flags || {}), [f]: 'ok' };
      if (r.plan && v) r.plan = false;   // พิมพ์ข้อมูลลงแถวของรถแผน = กลายเป็นแถวข้อมูลปกติ (รหัสรถแผน tid ยังอยู่ ส่ง Tracking ต่อเที่ยวเดิมได้)
      bkSave(); renderBooking();
      return;
    }
    if (t.dataset.bkSeal != null) {   // เลขซิลต่อคัน (เก็บที่ทุกแถวของคัน)
      const truck = bkTrucks(d)[+t.dataset.bkSeal];
      if (!truck) return;
      truck.idx.forEach((i) => { d.rows[i].seal = t.value.trim(); });
      bkSave();
      return;
    }
    if (t.dataset.bkRoute != null) {   // เส้นทางต่อคัน (อ้างอิงฐานข้อมูลเส้นทาง) — ใช้ตอนส่ง Tracking
      const truck = bkTrucks(d)[+t.dataset.bkRoute];
      if (!truck) return;
      truck.idx.forEach((i) => { d.rows[i].route = t.value; delete d.rows[i].routeAuto; });   // เลือกเองรายคัน = ล็อกกลุ่ม
      bkLock(d, truck);
      if (t.value) db.bkConfig.lastRouteId = t.value;
      bkSave(); bkSaveCfg(); renderBooking();
      return;
    }
    if (t.dataset.bkPlate != null || t.dataset.bkDriver != null) {
      const isPlate = t.dataset.bkPlate != null, n = +(isPlate ? t.dataset.bkPlate : t.dataset.bkDriver);
      const truck = bkTrucks(d)[n];   // n = ลำดับคันในรายการทั้งหมด (ไม่ใช่ลำดับที่แสดงตอนกรอง)
      if (!truck) return;
      // ช่องพิมพ์ค้นหา: แปลงข้อความที่พิมพ์/เลือกเป็นค่าในรายการ · ล้างช่อง/เลือก "— ไม่ระบุ —" = ล้างค่า · ไม่พบ = แจ้งเตือนแล้วคืนค่าเดิม
      const text = t.value.trim();
      let val = '';
      if (text && text !== BK_CLEAR) {
        const hit = isPlate ? bkResolve(text, bkPlateChoices(), (p) => p) : bkResolve(text, bkDriverChoices(), (x) => x.label);
        if (hit === undefined) {
          if (isPlate && bkNorm(text) === bkNorm(truck.plate)) return renderBooking();   // ค่าเดิมที่ไม่อยู่ในรายการแล้ว คงไว้
          const many = isPlate ? 0 : bkDriverChoices().filter((x) => bkNorm(x.label).includes(bkNorm(text))).length;
          if (many > 1) { toast(`"${text}" ตรงกับคนขับ ${many} รายการ — พิมพ์ให้ยาวขึ้น หรือเลือกจากรายการที่แสดง`, true); return renderBooking(); }
          toast(`ไม่พบ${isPlate ? 'ทะเบียน' : 'คนขับ'} "${text}" ในรายการ — เลือกจากรายการที่แสดง${isPlate ? ' หรือเพิ่มทะเบียนในกล่องฐานข้อมูล' : ' หรือเพิ่มคนขับในกล่องฐานข้อมูล'}`, true);
          return renderBooking();
        }
        val = isPlate ? hit : hit.id;
      }
      truck.idx.forEach((i) => { d.rows[i][isPlate ? 'plate' : 'driverId'] = val; });
      bkLock(d, truck);
      bkSave(); renderBooking();
    }
  });
  // ช่องค้นหา: คลิกแล้วล้างข้อความชั่วคราวเพื่อให้เห็นรายการทั้งหมด (datalist กรองตามข้อความที่มีอยู่) · ออกจากช่องโดยไม่เลือก = คืนค่าเดิม
  bkBody.addEventListener('focusin', (e) => { const t = e.target; if (t.classList && t.classList.contains('bk-combo')) { t.dataset.prev = t.value; t.value = ''; } });
  bkBody.addEventListener('focusout', (e) => { const t = e.target; if (t.classList && t.classList.contains('bk-combo') && t.value === '' && t.dataset.prev != null) t.value = t.dataset.prev; });
  bkBody.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const d = bkDraft();
    if (b.dataset.bkIns != null) {   // แทรกแถวว่างใต้แถวที่กด ให้อยู่ "คันเดียวกัน" — ต้องล็อกกลุ่มของคันนี้ ไม่งั้นการจัดคันอัตโนมัติจะย้ายแถวใหม่ไปคันอื่น
      const i = +b.dataset.bkIns, truck = bkTrucks(d).find((t) => t.idx.includes(i));
      if (!truck) return;
      const rows = truck.idx.map((k) => d.rows[k]), src = d.rows[i];
      const grp = (rows.find((r) => r.grp) || {}).grp || uid('g');
      rows.forEach((r) => { r.grp = grp; r.plan = false; });   // รถแผนที่ถูกแทรกแถว กลายเป็นคันที่มีหลายแถว (รหัส tid เดิมยังอยู่)
      d.rows.splice(i + 1, 0, { hawb: '', packing: '', ctn: null, owner: src.owner, plate: src.plate, driverId: src.driverId, seal: src.seal, route: src.route, tid: src.tid, grp, flags: {}, orig: {} });
      bkSave(); renderBooking();
      const box = $('bk-body').querySelector(`input[data-bk="hawb"][data-i="${i + 1}"]`);
      if (box) box.focus();
      return;
    }
    if (b.dataset.bkDel != null) {
      const gone = d.rows.splice(+b.dataset.bkDel, 1)[0];
      // คันที่ล็อกไว้เพราะการแทรกแถวเท่านั้น (ยังไม่ใส่ทะเบียน/คนขับ/เส้นทาง): ลบแถวแล้วไม่เหลือแถวว่างที่เติมเอง → ปลดล็อกให้กลับไปจัดอัตโนมัติ
      if (gone && gone.grp) {
        const mates = d.rows.filter((r) => r.grp === gone.grp);
        if (mates.every((r) => !r.plate && !r.driverId && (!r.route || r.routeAuto) && !r.imgGrp && r.hawb)) mates.forEach((r) => { r.grp = ''; });
      }
      bkSave(); renderBooking(); return;
    }
    if (b.id === 'bk-add') {
      const owner = bkOwnerFilter || (d.rows.length ? d.rows[d.rows.length - 1].owner : '') || db.bkConfig.lastOwner || '';
      d.rows.push({ hawb: '', packing: '', ctn: null, owner, plate: '', driverId: '', flags: {}, orig: {} }); bkSave(); renderBooking(); return;
    }
    if (b.id === 'bk-clear') {
      const only = bkOwnerFilter && bkOwners(d).includes(bkOwnerFilter);
      const n = only ? d.rows.filter((r) => r.owner === bkOwnerFilter).length : d.rows.length;
      if (!confirm(only ? `ล้างรายการของ ${bkOwnerFilter || '(ไม่ระบุ)'} วันที่ ${thDate(bkDate)} (${n} แถว)? งานคุณอื่นไม่ถูกแตะ` : `ล้างตารางจองทั้งหมดของวันที่ ${thDate(bkDate)} (${n} แถว)?`)) return;
      if (only) { d.rows = d.rows.filter((r) => r.owner !== bkOwnerFilter); bkOwnerFilter = ''; } else { delete db.bookings[bkDate]; bkImageUrl = null; }
      bkSave(); renderBooking(); return;
    }
    if (b.id === 'bk-export') bkExport();
    if (b.id === 'bk-export2') bkExport('compact');
    if (b.id === 'bk-export3') bkExport('access');
    if (b.id === 'bk-png') bkSaveImage();
    if (b.id === 'bk-plan-open') { bkPlanOpen = true; renderBkPlan(); $('bk-plan-box').scrollIntoView({ block: 'nearest' }); }
    if (b.id === 'bk-send') { bkSendOpen = true; renderBkSend(); $('bk-send-box').scrollIntoView({ block: 'nearest' }); }
  });

  // kind: ไม่ระบุ = แบบเต็ม · 'compact' = แบบย่อ · 'access' = ใบแจ้งรถเข้า
  function bkExport(kind) {
    const d = bkDraft();
    if (!d.rows.length) return toast('ยังไม่มีข้อมูล', true);
    // ส่งออกตามตัวกรองที่เลือก: กรองงานคุณอยู่ = เฉพาะงานคุณนั้น (เลขคันเริ่ม 1) · ทั้งหมด = ทุกงานคุณในชีตเดียว ช่อง "งานคุณ" ผสานแยกเป็นช่วง ๆ
    const trucks = bkTrucks(d).filter((t) => !bkOwnerFilter || t.owner === bkOwnerFilter)
      .map((t) => ({ ...t, plate: t.plate, driver: db.bkDrivers.find((x) => x.id === t.driverId) || null }));
    if (!trucks.length) return toast('ไม่มีรายการตามตัวกรองนี้', true);
    const data = { date: bkDate, title: d.title, province: db.bkConfig.province, rows: d.rows, trucks };
    const bytes = kind === 'compact' ? BookingExport.buildCompact(data)
      : kind === 'access' ? BookingExport.buildAccess({ ...data, truckType: db.bkConfig.truckType, company: db.bkConfig.company, role: db.bkConfig.role })
        : BookingExport.build(data);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    a.download = `${kind === 'access' ? 'access' : 'booking' + (kind === 'compact' ? '-compact' : '')}-${bkDate.replace(/-/g, '')}${bkOwnerFilter ? '-' + bkOwnerFilter : ''}.xlsx`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast('ส่งออกแล้ว');
  }

  // บันทึกตารางเป็นภาพ PNG สำหรับส่งลูกค้า — ตามตัวกรองงานคุณที่เลือก (รูปแบบเดียวกับ Excel แบบย่อ)
  async function bkSaveImage() {
    const d = bkDraft();
    if (!d.rows.length) return toast('ยังไม่มีข้อมูล', true);
    const trucks = bkTrucks(d).filter((t) => !bkOwnerFilter || t.owner === bkOwnerFilter)
      .map((t) => ({ ...t, driver: db.bkDrivers.find((x) => x.id === t.driverId) || null }));
    if (!trucks.length) return toast('ไม่มีรายการตามตัวกรองนี้', true);
    try {
      // หัวภาพ: วันที่ · งานคุณ · เส้นทาง ของคันที่อยู่ในภาพ
      const owners = [...new Set(trucks.map((t) => t.owner).filter(Boolean))];
      const routeNames = [...new Set(trucks.map((t) => (routeById(t.route) || {}).pattern).filter(Boolean))];
      const blob = await BookingImage.toBlob({ date: bkDate, owners, routes: routeNames, province: db.bkConfig.province, rows: d.rows, trucks });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `booking-${bkDate.replace(/-/g, '')}${bkOwnerFilter ? '-' + bkOwnerFilter : ''}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      toast('บันทึกภาพแล้ว');
    } catch (err) { toast('บันทึกภาพไม่สำเร็จ: ' + (err && err.message ? err.message : err), true); }
  }

  bkMgr.addEventListener('change', (e) => {
    const t = e.target;
    if (t.id === 'bk-prov') { db.bkConfig.province = t.value.trim() || db.bkConfig.province; bkSaveCfg(); renderBooking(); return; }
    if (t.dataset.bkD) {
      const x = db.bkDrivers.find((y) => y.id === t.dataset.id);
      if (!x) return;
      const f = t.dataset.bkD;
      x[f] = f === 'idCard' ? t.value.replace(/\D/g, '').slice(0, 13) : t.value.trim();
      if (f === 'idCard') {   // จัดรูปแบบและขึ้นเตือนที่ช่องเดิม ไม่วาดทั้งกล่องใหม่
        t.value = bkIdFmt(x.idCard);
        const bad = x.idCard && !bkIdOk(x.idCard);
        t.classList.toggle('bk-bad', !!bad);
        t.title = bad ? 'เลขบัตรไม่ถูกต้อง (ไม่ครบ 13 หลักหรือตัวเลขตรวจสอบผิด)' : '';
      }
      bkSaveCfg(); renderBooking({ keepMgr: true });
    }
  });
  bkMgr.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.id === 'bk-plate-add') {
      const v = $('bk-plate-new').value.trim();
      if (!v) return;
      if (!db.bkConfig.plates.includes(v)) db.bkConfig.plates.push(v);
      bkSaveCfg(); renderBooking(); return;
    }
    if (b.dataset.bkPlateDel != null) { db.bkConfig.plates.splice(+b.dataset.bkPlateDel, 1); bkSaveCfg(); renderBooking(); return; }
    if (b.id === 'bk-d-add') { db.bkDrivers.push({ id: uid('drv'), name: '', phone: '', idCard: '' }); bkSaveCfg(); renderBooking(); return; }
    if (b.dataset.bkDDel != null) {
      const x = db.bkDrivers.find((y) => y.id === b.dataset.bkDDel);
      if (!x || !confirm(`ลบคนขับ "${x.name || '(ไม่มีชื่อ)'}"?`)) return;
      db.bkDrivers = db.bkDrivers.filter((y) => y.id !== x.id);
      Object.values(db.bookings).forEach((bk) => bk.rows.forEach((r) => { if (r.driverId === x.id) r.driverId = ''; }));
      bkSaveCfg(); bkSave(); renderBooking();
    }
  });

  // ----- วางแผนรถ: เพิ่มรถเปล่า (ยังไม่มี HAWB) ใส่ทะเบียน + คนขับ + เลขซิล ล่วงหน้า (ใช้ออกใบแจ้งรถเข้า/ตารางแบบย่อ/ส่ง Tracking ก่อนลูกค้าส่งตารางจอง) -----
  // ต้องเลือก "เส้นทาง" จากฐานข้อมูลเส้นทางก่อนเพิ่ม เพื่อให้ GPS รู้ว่ารถคันนี้รับ-ส่งที่สถานีไหน
  // ภายหลังนำเข้าภาพตารางจองของงานคุณเดียวกัน HAWB จะเข้ามาเติมในรถแผนตามลำดับ (ทะเบียน/คนขับ/เส้นทาง/เลขซิลคงเดิม)
  let bkPlanOpen = false;
  function renderBkPlan() {
    const box = $('bk-plan-box');
    if (!bkPlanOpen) { box.innerHTML = ''; return; }
    const routes = completeRoutes(), cfg = db.bkConfig;
    const stName = (id) => (stationById(id) || {}).name || '?';
    const prevRoute = $('bk-plan-route') ? $('bk-plan-route').value : (routes.some((r) => r.id === cfg.lastRouteId) ? cfg.lastRouteId : '');
    const prevOwner = $('bk-plan-owner') ? $('bk-plan-owner').value : (bkOwnerFilter || cfg.lastOwner || '');
    const prevN = $('bk-plan-n') ? $('bk-plan-n').value : '1';
    box.innerHTML = `<div class="notice info bk-send">
      <h3>เพิ่มรถ (แผน) — วันที่ ${esc(thDate(bkDate))}</h3>
      ${routes.length ? `<div class="bk-plan-row">
        <label>เส้นทาง (เลือกก่อนเพิ่ม) <select id="bk-plan-route"><option value="">— เลือกเส้นทาง —</option>${routes.map((r) => `<option value="${esc(r.id)}"${r.id === prevRoute ? ' selected' : ''}>${esc(r.pattern)} · ${esc(stName(r.pickupStationId))} → ${esc(stName(r.deliveryStationId))}</option>`).join('')}</select></label>
        <label>งานคุณ <select id="bk-plan-owner"><option value="">— เลือก —</option>${(cfg.owners || []).map((o) => `<option${o === prevOwner ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select></label>
        <label>จำนวนคัน <input type="number" id="bk-plan-n" min="1" max="30" value="${esc(prevN)}" style="width:80px"></label>
        <button class="btn primary" id="bk-plan-add">เพิ่มรถ</button>
        <button class="btn ghost" id="bk-plan-cancel">ปิด</button>
      </div>
      <div class="muted" style="margin-top:6px">เพิ่มแล้วใส่ทะเบียน/คนขับ/เลขซิลในตารางได้เลย · เส้นทางเปลี่ยนได้ต่อคันในคอลัมน์ "เส้นทาง" · HAWB ว่างไว้ก่อน (เติมเมื่อนำเข้าภาพตารางจอง)</div>`
        : '<div class="notice warn">ยังไม่มีเส้นทางที่ตั้งสถานีครบ — ไปเพิ่มที่แท็บ "เส้นทาง" ก่อน</div><div class="btn-row"><button class="btn ghost" id="bk-plan-cancel">ปิด</button></div>'}
    </div>`;
    $('bk-plan-cancel').addEventListener('click', () => { bkPlanOpen = false; renderBkPlan(); });
    const add = $('bk-plan-add');
    if (add) add.addEventListener('click', () => {
      const route = $('bk-plan-route').value, owner = $('bk-plan-owner').value, n = Math.max(1, Math.min(30, parseInt($('bk-plan-n').value, 10) || 1));
      if (!route) { $('bk-plan-route').classList.add('need'); return toast('เลือกเส้นทางก่อนเพิ่มรถ', true); }
      if (!owner) { $('bk-plan-owner').classList.add('need'); return toast('เลือกงานคุณก่อนเพิ่มรถ', true); }
      const d = bkDraft();
      d.rows.forEach((r) => { if (r.owner == null) r.owner = d.owner || ''; });
      for (let i = 0; i < n; i++) d.rows.push({ hawb: '', packing: '', ctn: null, owner, plan: true, tid: uid('pt'), route, plate: '', driverId: '', seal: '', flags: {}, orig: {} });
      db.bkConfig.lastRouteId = route; db.bkConfig.lastOwner = owner;
      bkOwnerFilter = owner;
      bkPlanOpen = false;
      persist(['bookings', 'bkConfig']);
      renderBkPlan(); renderBooking();
      toast(`เพิ่มรถ ${n} คัน (${owner})`);
    });
  }

  // ----- ส่งแผนไป Tracking (เหมือนนำเข้าไฟล์ Truck Detail: ดูตัวอย่าง → ยืนยัน → สร้างเที่ยวงานให้ GPS ติดตาม) -----
  // ส่งเฉพาะ ทะเบียน · ชื่อคนขับ · HAWB/Packing/CTN · งานคุณ — ไม่ส่งเบอร์โทร/เลขบัตรประชาชน (เที่ยวงานซิงก์ขึ้นคลาวด์ร่วมกับทีม)
  let bkSendOpen = false;
  const bkAgain = new Set();   // คันที่ผู้ใช้สั่งให้ส่งของวันนี้อีกครั้ง แม้ HAWB มีในเที่ยวของวันอื่นแล้ว (เช่นของค้างวิ่งต่อ)
  // defRoute = เส้นทางเริ่มต้นจากกล่องส่ง (ใช้กับคันที่ยังไม่ได้ตั้งเส้นทางในตาราง) · ไม่เดาเส้นทางให้: คันที่ไม่มีเส้นทางจะถูกข้าม
  function bkSendPlan(defRoute) {
    const d = bkDraft(), exist = existingHawbs();
    return bkTrucks(d).filter((t) => !bkOwnerFilter || t.owner === bkOwnerFilter).map((t) => {
      const rows = t.idx.map((i) => d.rows[i]).filter((r) => r.hawb);
      const fresh = rows.filter((r) => !exist.has(r.hawb));
      const drv = db.bkDrivers.find((x) => x.id === t.driverId);
      const rt = routeById(t.route) || routeById(defRoute) || null;
      const planTrip = t.tid ? db.trips.find((x) => x.planTid === t.tid) : null;
      let status;
      if (!t.plate) status = 'noplate';
      else if (!rt) status = 'noroute';
      else if (!rows.length) status = planTrip ? 'done' : 'okplan';   // ไม่มี HAWB ก็ส่งได้ (GPS ต้องการแค่ทะเบียน + เส้นทาง)
      else status = fresh.length ? 'ok' : 'done';
      // ข้ามเพราะมีอยู่แล้ว → บอกว่าเที่ยวเดิมอยู่วันไหน (หน้าเที่ยวงานแสดงทีละวัน จึงหาไม่เจอถ้าไม่บอก)
      const mine = new Set(rows.map((r) => r.hawb));
      const found = status !== 'done' ? [] : rows.length ? db.trips.filter((x) => x.hawbs.some((h) => mine.has(h.hawb))) : [planTrip].filter(Boolean);
      // ส่งซ้ำได้เฉพาะเมื่อเที่ยวเดิมเป็นของวันอื่นทั้งหมด (วันเดียวกันมีแล้ว = ซ้ำจริง)
      const againKey = `${bkDate}|${t.plate}|${[...mine].sort().join(',')}`;
      const canAgain = status === 'done' && rows.length > 0 && found.every((x) => x.date !== bkDate);
      if (canAgain && bkAgain.has(againKey)) status = 'again';
      return { gi: t.gi, idx: t.idx, tid: t.tid, owner: t.owner, plate: t.plate, driver: drv ? drv.name : '', rt, rows, fresh, planTrip, status, found, againKey, canAgain };
    });
  }
  const SEND_LABEL = {
    ok: 'พร้อมส่ง', okplan: 'พร้อมส่ง — GPS เริ่มจับเวลาเข้า-ออกสถานีได้เลย', noplate: 'ยังไม่เลือกทะเบียน — ข้าม',
    noroute: 'ยังไม่เลือกเส้นทาง — ข้าม', done: 'อยู่ใน Tracking แล้ว — ข้าม', again: 'พร้อมส่ง (HAWB ซ้ำกับวันอื่น)'
  };
  const SEND_READY = (p) => p.status === 'ok' || p.status === 'okplan' || p.status === 'again';

  function renderBkSend() {
    const box = $('bk-send-box');
    if (!bkSendOpen) { box.innerHTML = ''; return; }
    const routes = completeRoutes();
    const cur = routes.some((r) => r.id === db.bkConfig.lastRouteId) ? db.bkConfig.lastRouteId : '';
    const prevSel = $('bk-send-route');
    const defRoute = prevSel ? prevSel.value : cur;   // คงค่าที่เลือกไว้ตอนวาดใหม่
    const plan = bkSendPlan(defRoute), ready = plan.filter(SEND_READY);
    const stName = (id) => (stationById(id) || {}).name || '?';
    const rtLabel = (r) => `${r.pattern} · ${stName(r.pickupStationId)} → ${stName(r.deliveryStationId)}`;
    box.innerHTML = `<div class="notice info bk-send">
      <h3>ส่งแผนไป Tracking — วันที่ ${esc(thDate(bkDate))}${bkOwnerFilter ? ` · ${esc(bkOwnerFilter)}` : ' · ทุกงานคุณ'}</h3>
      ${routes.length
        ? `<label>เส้นทางเริ่มต้น (ใช้กับคันที่ยังไม่ได้เลือกเส้นทางในตาราง) <select id="bk-send-route"><option value="">— ไม่ระบุ (ข้ามคันที่ไม่มีเส้นทาง) —</option>${routes.map((r) => `<option value="${esc(r.id)}"${r.id === defRoute ? ' selected' : ''}>${esc(rtLabel(r))}</option>`).join('')}</select></label>`
        : '<div class="notice warn">ยังไม่มีเส้นทางที่ตั้งสถานีครบ — ไปเพิ่มที่แท็บ "เส้นทาง" ก่อน</div>'}
      <div class="table-wrap" style="margin-top:8px"><table><thead><tr><th>คัน</th><th>ทะเบียน</th><th>คนขับ</th><th>งานคุณ</th><th>เส้นทาง (รับ → ส่ง)</th><th>HAWB (ใหม่/ทั้งหมด)</th><th>สถานะ</th></tr></thead><tbody>
        ${plan.map((p, n) => `<tr><td class="num">${n + 1}</td><td><b>${esc(p.plate || '-')}</b></td><td>${esc(p.driver || '-')}</td><td>${esc(p.owner || '-')}</td><td class="${p.rt ? '' : 'muted'}">${p.rt ? esc(stName(p.rt.pickupStationId) + ' → ' + stName(p.rt.deliveryStationId)) : '-'}</td><td>${p.fresh.length}/${p.rows.length}</td><td class="${SEND_READY(p) ? '' : 'muted'}">${SEND_READY(p) ? '✅ ' : '⏭ '}${SEND_LABEL[p.status]}${p.found.map((x) => `<div>เที่ยววันที่ <b>${esc(thDate(x.date))}</b> · ${esc(x.plate)} · ${esc(statusLabel(x.status))} <button class="btn small" data-goto="${esc(x.date)}">ดูเที่ยว</button></div>`).join('')}${p.canAgain ? `<button class="btn small" data-again="${n}">${p.status === 'again' ? 'ไม่ส่งซ้ำ' : `ส่งเป็นเที่ยววันที่ ${esc(thDate(bkDate))} ด้วย`}</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">ไม่มีรายการ</td></tr>'}
      </tbody></table></div>
      <div class="confirm-bar" style="margin-top:8px">
        <button class="btn primary" id="bk-send-go"${ready.length ? '' : ' disabled'}>ส่ง ${ready.length} เที่ยวไป Tracking</button>
        <button class="btn ghost" id="bk-send-cancel">ยกเลิก</button>
        <span class="muted">เส้นทางบอก GPS ว่ารถคันนี้รับ-ส่งที่สถานีไหน เพื่อบันทึกเวลาเข้า-ออกสถานีให้ถูก · HAWB ที่มีใน Tracking แล้วจะไม่ส่งซ้ำ · ไม่ส่งเบอร์โทร/เลขบัตร</span>
      </div></div>`;
    const sel = $('bk-send-route');
    if (sel) sel.addEventListener('change', () => { db.bkConfig.lastRouteId = sel.value || db.bkConfig.lastRouteId; bkSaveCfg(); renderBkSend(); });
    $('bk-send-cancel').addEventListener('click', () => { bkSendOpen = false; renderBkSend(); });
    box.querySelectorAll('[data-again]').forEach((b) => b.addEventListener('click', () => {
      const k = plan[Number(b.dataset.again)].againKey;
      if (!bkAgain.delete(k)) bkAgain.add(k);
      renderBkSend();
    }));
    box.querySelectorAll('[data-goto]').forEach((b) => b.addEventListener('click', () => {
      $('trips-date').value = b.dataset.goto; statusFilter = '';
      showTab('trips');
    }));
    $('bk-send-go').addEventListener('click', bkSendCommit);
  }

  async function bkSendCommit() {
    const sel = $('bk-send-route');
    const ready = bkSendPlan(sel ? sel.value : '').filter(SEND_READY);
    if (!ready.length) return toast('ไม่มีเที่ยวที่พร้อมส่ง', true);
    const exist = existingHawbs();
    let added = 0, addedHawb = 0, waiting = 0;
    for (const p of ready) {
      const rt = p.rt;
      const hawbs = p.status === 'again' ? p.rows : p.fresh.filter((r) => !exist.has(r.hawb));   // กันกรณี HAWB ซ้ำข้ามคันในการส่งครั้งเดียวกัน
      if (!hawbs.length && p.status !== 'okplan') continue;
      // คันที่ยังไม่มี HAWB ให้รหัสคงที่ (tid) เก็บไว้ที่แถวของคัน เพื่อให้ส่งซ้ำไม่สร้างเที่ยวซ้ำ และเติม HAWB ทีหลังเข้าเที่ยวเดิมได้
      if (!p.rows.length && !p.tid) {
        p.tid = uid('pt');
        const d = bkDraft();
        p.idx.forEach((i) => { d.rows[i].tid = p.tid; });
      }
      // รถที่มีรหัส tid คงที่ → ส่งซ้ำ/ส่ง HAWB เพิ่มทีหลังแล้วต่อเข้าเที่ยวเดิม ไม่สร้างเที่ยวใหม่
      const key = p.tid ? `${bkDate}|${p.plate}|p${p.tid}` : `${bkDate}|${p.plate}|b${p.gi + 1}`;
      const items = hawbs.map((r) => ({ hawb: r.hawb, packingNo: r.packing || '', total: r.ctn == null ? '' : String(r.ctn) }));
      const prev = (p.tid && db.trips.find((x) => x.planTid === p.tid && x.date === bkDate)) || db.trips.find((x) => x.key === key);
      if (prev) {
        prev.hawbs.push(...items);
        if (!(prev.events || []).length) {   // ยังไม่มีเวลาจาก GPS: แก้ทะเบียน/คนขับ/เส้นทางตามแผนล่าสุดได้
          Object.assign(prev, prev.manualRoute ? {} : { routeText: rt.pattern, routeId: rt.id, pickupStationId: rt.pickupStationId, deliveryStationId: rt.deliveryStationId },
            prev.manualPlate ? {} : { plate: p.plate }, prev.manualDriver ? {} : { driver: p.driver });   // ค่าที่แก้ในเที่ยวงานชนะแผน
        }
      } else {
        db.trips.push({
          key, date: bkDate, no: String(p.gi + 1), plate: p.plate, driver: p.driver,
          routeText: rt.pattern, routeId: rt.id, pickupStationId: rt.pickupStationId, deliveryStationId: rt.deliveryStationId,
          hawbs: items, booker: p.owner || '', ...(p.tid ? { planTid: p.tid } : {}),
          status: 'waiting_pickup', events: [], fileName: 'จองรถ ' + bkDate, importedAt: new Date().toISOString()
        });
        added++;
        if (!items.length) waiting++;
      }
      hawbs.forEach((r) => exist.set(r.hawb, p));
      addedHawb += hawbs.length;
    }
    await persist(['trips', 'bookings', 'bkConfig']);
    bkAgain.clear();
    bkSendOpen = false;
    renderBkSend(); renderBooking();
    $('trips-date').value = bkDate;
    showTab('trips');   // เหมือนนำเข้าไฟล์: ไปดูเที่ยวงานของวันนั้นเลย
    toast(`ส่งไป Tracking ${added} เที่ยว ${addedHawb} HAWB`);
  }

  // ----- นำเข้าภาพ -----
  // ดรอปดาวน์ "งานคุณ" ก่อนนำเข้า: ต้องเลือกก่อนทุกครั้ง แถวที่อ่านได้จะผูกกับงานคุณนี้ (นำเข้าหลายภาพ/หลายงานคุณในวันเดียวกันได้)
  function fillImportOwner() {
    const sel = $('bk-imp-owner'), cur = db.bkConfig.lastOwner || '';
    sel.innerHTML = '<option value="">— เลือกงานคุณก่อนนำเข้า —</option>' + (db.bkConfig.owners || []).map((o) => `<option${o === cur ? ' selected' : ''}>${esc(o)}</option>`).join('');
  }
  $('bk-imp-owner').addEventListener('change', (e) => { db.bkConfig.lastOwner = e.target.value; bkSaveCfg(); e.target.classList.remove('need'); });
  // เส้นทางวิ่งของภาพ: ต้องเลือกก่อนทุกครั้ง (ไม่จำค่าครั้งก่อน กันภาพถัดไปได้เส้นทางเดิมโดยไม่ตั้งใจ) · วาดใหม่ระหว่างเลือกค่ายังอยู่
  function fillImportRoute() {
    const sel = $('bk-imp-route'), cur = sel.value, routes = completeRoutes();
    sel.innerHTML = `<option value="">${routes.length ? '— เลือกเส้นทางก่อนนำเข้า —' : '— ยังไม่มีเส้นทาง สร้างที่แท็บเส้นทาง —'}</option>` +
      routes.map((r) => `<option value="${esc(r.id)}"${r.id === cur ? ' selected' : ''}>${esc(r.pattern)}</option>`).join('');
  }
  $('bk-imp-route').addEventListener('change', (e) => e.target.classList.remove('need'));

  // ภาพแผนที่จัดคันแล้ว: ล็อกแถวให้อยู่คันเดียวกับในภาพ แล้วใส่ทะเบียน/คนขับเฉพาะที่พบในฐานข้อมูล
  // ที่ไม่พบปล่อยว่าง และจำข้อความจากภาพไว้แสดงใต้ช่อง (imgPlate/imgDriver) ให้ใส่เองได้ถูกคน
  function bkApplyImageTrucks(res, newRows, planRows, used, route) {
    const groups = new Map();
    res.rows.forEach((r, i) => {
      const k = r.truck != null ? r.truck : 'x' + i;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(newRows[i]);
    });
    const count = { trucks: groups.size, plates: 0, drivers: 0 };
    const plates = bkPlateChoices();
    for (const [k, rows] of groups) {
      const seen = res.trucks[k] || { plate: '', name: '' };
      const plate = Booking.matchPlate(seen.plate, plates);
      const drv = Booking.matchDriver(seen.name, db.bkDrivers);
      if (plate) count.plates++;
      if (drv) count.drivers++;
      // รถแผนที่รอ HAWB: ใช้คันที่ทะเบียนตรงกันก่อน ไม่มีจึงใช้คันที่ยังไม่ใส่ทะเบียน · ค่าที่ใส่ไว้ในรถแผนคงเดิม
      const ph = (plate && planRows.find((p) => !used.has(p) && p.plate === plate)) || planRows.find((p) => !used.has(p) && !p.plate) || null;
      if (ph) used.add(ph);
      const set = { plate: (ph && ph.plate) || plate, driverId: (ph && ph.driverId) || (drv ? drv.id : ''), seal: (ph && ph.seal) || '', route, tid: (ph && ph.tid) || '', grp: uid('g'), imgGrp: true };   // imgGrp = กลุ่มคันตามภาพ ไม่ให้ระบบจัดใหม่
      const hintPlate = set.plate ? '' : String(seen.plate || '').trim();
      const hintDriver = set.driverId ? '' : String(seen.name || '').trim();
      rows.forEach((r) => Object.assign(r, set, { imgPlate: hintPlate, imgDriver: hintDriver }));
    }
    return count;
  }

  // คันในภาพที่ยังไม่มี PACKING NO./HAWB → "รถแผน" (แถวเปล่ารอเลข) พร้อมทะเบียน/คนขับที่พบในฐานข้อมูล
  // มีรถแผนของคันนั้นอยู่แล้ว (เช่นนำเข้าภาพเดิมซ้ำ) → ใช้คันเดิม ไม่เพิ่มซ้ำ
  function bkImageIdleTrucks(extra, planRows, used, owner, route) {
    const plates = bkPlateChoices();
    return extra.map((seen) => {
      const plate = Booking.matchPlate(seen.plate, plates);
      const drv = Booking.matchDriver(seen.name, db.bkDrivers);
      const ph = (plate && planRows.find((p) => !used.has(p) && p.plate === plate)) || planRows.find((p) => !used.has(p) && !p.plate) || null;
      if (ph) used.add(ph);
      const row = { hawb: '', packing: '', ctn: null, owner, plan: true, tid: (ph && ph.tid) || uid('pt'), route, plate: (ph && ph.plate) || plate, driverId: (ph && ph.driverId) || (drv ? drv.id : ''), seal: (ph && ph.seal) || '', flags: {}, orig: {} };
      row.imgPlate = row.plate ? '' : String(seen.plate || '').trim();
      row.imgDriver = row.driverId ? '' : String(seen.name || '').trim();
      return row;
    });
  }

  async function bkImport(file) {
    if (!file || !/^image\//.test(file.type)) return toast('เลือกไฟล์ภาพ (PNG / JPG)', true);
    const prog = $('bk-progress'), drop = $('bk-drop'), owner = $('bk-imp-owner').value;
    if (!owner) {   // ต้องเลือกงานคุณก่อน ไม่งั้นไม่รู้ว่าตารางนี้เป็นของใคร
      $('bk-imp-owner').classList.add('need'); $('bk-imp-owner').focus();
      prog.textContent = 'เลือก "งานคุณ" ก่อนนำเข้าภาพ';
      return toast('เลือกงานคุณก่อนนำเข้าภาพ', true);
    }
    const route = $('bk-imp-route').value;
    if (!route) {
      $('bk-imp-route').classList.add('need'); $('bk-imp-route').focus();
      prog.textContent = 'เลือก "เส้นทางวิ่ง" ก่อนนำเข้าภาพ';
      return toast('เลือกเส้นทางวิ่งก่อนนำเข้าภาพ', true);
    }
    drop.classList.add('busy');
    try {
      const res = await Ocr.recognizeFile(file, (m) => { prog.textContent = m; });
      const extra = (res.trucks && res.trucks.extra) || [];   // คันในภาพที่ยังไม่มี HAWB
      if (!res.rows.length && !extra.length) { prog.textContent = 'ไม่พบแถวข้อมูล HAWB ในภาพ — ตรวจว่าภาพเห็นหัวตารางและตัวเลขชัดเจน'; return toast('อ่านภาพไม่พบแถวข้อมูล', true); }
      const d = bkDraft();
      d.rows.forEach((r) => { if (r.owner == null) r.owner = d.owner || ''; });
      const planRows = d.rows.filter((r) => r.owner === owner && r.plan);   // รถแผนของงานคุณนี้ที่ยังรอ HAWB
      // ลูกค้าส่งหลายตารางต่อวัน: ภาพใหม่ "ต่อท้าย" ของเดิม · แทนที่เฉพาะแถวที่ HAWB หรือ PACKING NO. ซ้ำกับภาพนี้ (นำเข้าภาพเดิมซ้ำ)
      const seenHawb = new Set(res.rows.map((r) => r.hawb).filter(Boolean)), seenPack = new Set(res.rows.map((r) => r.packing).filter(Boolean));
      const dup = new Set(d.rows.filter((r) => r.owner === owner && !r.plan && (seenHawb.has(r.hawb) || seenPack.has(r.packing) || seenPack.has(r.hawb) || seenHawb.has(r.packing))));
      if (dup.size && !confirm(`${owner} วันที่ ${thDate(bkDate)} มี HAWB/Packing ซ้ำกับภาพนี้ ${dup.size} แถว (${[...dup].slice(0, 3).map((r) => r.hawb || r.packing).join(', ')}${dup.size > 3 ? ' …' : ''})\n\nตกลง = แทนที่แถวที่ซ้ำด้วยข้อมูลจากภาพนี้ (แถวอื่นยังอยู่)\nยกเลิก = ไม่นำเข้าภาพนี้`)) { prog.textContent = 'ยกเลิกการนำเข้า'; return; }
      const newRows = res.rows.map((r) => ({ hawb: r.hawb, packing: r.packing, ctn: r.ctn, owner, plate: '', driverId: '', seal: '', route, routeAuto: true, tid: '', flags: r.flags, orig: r.orig }));
      const used = new Set();
      const fit = planRows.filter((ph) => !ph.route || ph.route === route);   // รถแผนของเส้นทางอื่นยังรอ HAWB ของเส้นทางนั้น
      const found = res.trucks ? bkApplyImageTrucks(res, newRows, fit, used, route) : null;
      // HAWB เข้ามาเติมในรถแผนตามลำดับ: คันที่ k ของตารางจอง ← รถแผนลำดับที่ k (ทะเบียน/คนขับ/เลขซิล/เส้นทางคงเดิม) · รถแผนที่เหลือยังคงรอ HAWB
      if (!found) Booking.groupTrucks(newRows).forEach((g, k) => {
        const ph = fit[k];
        if (!ph) return;
        const grp = ph.plate || ph.driverId || ph.route ? (ph.tid || uid('g')) : '';   // รถแผนที่ใส่ข้อมูลไว้แล้ว → ล็อกกลุ่มแถวนี้กับรถคันนั้น
        g.idx.forEach((i) => Object.assign(newRows[i], { plate: ph.plate || '', driverId: ph.driverId || '', seal: ph.seal || '', route: ph.route || route, tid: ph.tid || '', grp }));
        used.add(ph);
      });
      const matched = used.size;
      const idle = bkImageIdleTrucks(extra, fit, used, owner, route);
      d.rows = d.rows.filter((r) => !dup.has(r) && !(r.owner === owner && r.plan)).concat(newRows, idle, planRows.filter((ph) => !used.has(ph)));
      bkOwnerFilter = owner;   // แสดงงานคุณที่เพิ่งนำเข้าให้ตรวจ (เปลี่ยนเป็น "ทั้งหมด" ได้ที่ตัวกรอง)
      if (bkImageUrl) URL.revokeObjectURL(bkImageUrl);
      bkImageUrl = URL.createObjectURL(file);
      await bkSave();
      const bad = res.rows.reduce((n, r) => n + Object.values(r.flags).filter((f) => f !== 'ok').length, 0);
      const info = found ? ` · จัดคันตามภาพ ${found.trucks} คัน · พบในฐานข้อมูล: ทะเบียน ${found.plates}/${found.trucks} คนขับ ${found.drivers}/${found.trucks} (ช่องว่าง = ไม่พบ ใส่เอง)`
        : res.truckError ? ` · อ่านทะเบียน/คนขับจากภาพไม่ได้ (${res.truckError}) ใส่เอง` : '';
      const noHeader = res.hasHeader ? '' : ' · ⚠ ไม่พบหัวตาราง จึงเดาคอลัมน์ — ตรวจว่า HAWB กับ PACKING NO. ไม่สลับกัน';
      prog.textContent = `${owner}: อ่านได้ ${res.rows.length} แถว${idle.length ? ` + ${idle.length} คันที่ยังไม่มี HAWB (เพิ่มเป็นรถแผน)` : ''}${info}${noHeader}${matched ? ` · เติมเข้ารถแผน ${matched} คัน` : ''}${bad ? ` · มี ${bad} ช่องที่ต้องตรวจกับภาพ (ไฮไลต์สี)` : ' · ไม่พบช่องน่าสงสัย แต่ยังควรตรวจกับภาพต้นฉบับ'}`;
      $('bk-imp-route').value = '';   // ภาพถัดไปต้องเลือกเส้นทางใหม่
      renderBooking();
      toast(`นำเข้า ${res.rows.length} แถว (${owner})`);
    } catch (err) {
      prog.textContent = 'อ่านภาพไม่สำเร็จ: ' + (err && err.message ? err.message : err);
      toast('อ่านภาพไม่สำเร็จ', true);
    } finally { drop.classList.remove('busy'); }
  }
  $('bk-pick').addEventListener('click', () => $('bk-file').click());
  $('bk-file').addEventListener('change', (e) => { if (e.target.files[0]) bkImport(e.target.files[0]); e.target.value = ''; });
  const bkDrop = $('bk-drop');
  ['dragenter', 'dragover'].forEach((ev) => bkDrop.addEventListener(ev, (e) => { e.preventDefault(); bkDrop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => bkDrop.addEventListener(ev, (e) => { e.preventDefault(); bkDrop.classList.remove('over'); }));
  bkDrop.addEventListener('drop', (e) => { const f = e.dataTransfer.files[0]; if (f) bkImport(f); });
  document.addEventListener('paste', (e) => {   // Ctrl+V วางภาพ (เฉพาะตอนเปิดแท็บจองรถ)
    if (!$('view-booking').classList.contains('active')) return;
    const item = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith('image/'));
    if (item) { e.preventDefault(); bkImport(item.getAsFile()); }
  });

  // ---------- Tracking SGL (หน้าจออยู่ใน lib/sglview.js) ----------
  const sgl = SglView.init({
    db: () => db, persist, toast, uid, esc, thDate, todayStr, showTab, openEdit, statusLabel,
    CLEAR: BK_CLEAR, gpsPlates: bkGpsPlates, resolve: bkResolve
  });

  // เวลาที่พิมพ์ไว้ก่อนหน้า (หรือซิงก์มาจากเครื่องอื่น) ต้องมีผลกับคิวด้วย
  if (Sgl.applyManual(db.sglRows, db.trips).length) await persist(['trips']);

  // ---------- เริ่ม ----------
  try {
    const sub = document.querySelector('.brand-sub');
    if (sub && chrome.runtime.getManifest) sub.textContent += ' · v' + chrome.runtime.getManifest().version;
  } catch (e) { /* ไม่สำคัญ */ }
  renderGpsPill();
  let start = 'trips';
  try { start = localStorage.getItem('ap.lastTab') || 'trips'; } catch (e) { /* ไม่สำคัญ */ }
  const noPolygon = db.stations.filter((s) => s.fixed && !s.polygon).length;
  if (noPolygon === db.stations.filter((s) => s.fixed).length && !db.trips.length) start = 'stations';
  showTab(start);
})();
