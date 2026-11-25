// หน้าจอ "Tracking SGL": นำเข้าภาพแผน → ตรวจ → แตกเป็นแถวตาม Total → ใส่ทะเบียน/คนขับ → ส่งไป Tracking → เวลาจริงจาก GPS ลงแบบฟอร์ม → Excel/ภาพ
// app.js เรียก SglView.init(ctx) ครั้งเดียว แล้วเรียก render() / refresh() เมื่อเปิดแท็บหรือข้อมูลเปลี่ยน
/* global Sgl, SglExport, Detect, Ocr */
(function (root) {
  function init(ctx) {
    const { toast, persist, uid, esc, thDate, todayStr, showTab, openEdit, statusLabel } = ctx;
    const $ = (id) => document.getElementById(id);
    const db = () => ctx.db();
    const CLEAR = ctx.CLEAR;
    let date = todayStr();
    let draft = null;        // ตัวอย่างหลังอ่านภาพ (ยังไม่บันทึก) { entries, raw, imageUrl, route, replace }
    let sendOpen = false;
    let lastHtml = '', stale = false;

    const rowsOf = (d) => Sgl.sortRows(db().sglRows.filter((r) => r.date === d));
    const tripOf = (row) => db().trips.find((t) => t.key === Sgl.tripKey(row.id)) || null;
    const station = (place) => Sgl.stationFor(db().stations, place);
    const driverOf = (id) => db().bkDrivers.find((x) => x.id === id) || null;
    const hasEvents = (t) => !!(t && (t.events || []).length);
    // ชื่อที่ผู้ใช้เคยยืนยันในแผน (ไม่ใช้ชื่อสถานี เพราะตัวสะกดในรายงานต้องตามแผนของลูกค้า)
    const knownPlaces = () => [...new Set(db().sglRows.flatMap((r) => [r.from, r.to]).filter(Boolean))];

    const timeList = document.createElement('datalist');
    timeList.id = 'sgl-time-list';
    timeList.innerHTML = [CLEAR, ...Sgl.planChoices()].map((v) => `<option value="${esc(v)}"></option>`).join('');
    $('view-sgl').appendChild(timeList);
    // ช่องที่มีรายการให้เลือก: datalist แสดงเฉพาะตัวที่ตรงกับข้อความในช่อง จึงล้างชั่วคราวตอนคลิกให้เห็นครบ ไม่ได้เลือกอะไรก็คืนค่าเดิม
    const isPick = (t) => !!(t.getAttribute && (t.getAttribute('list') || '').startsWith('sgl-'));
    for (const id of ['sgl-body', 'sgl-preview']) {
      $(id).addEventListener('focusin', (e) => { if (isPick(e.target)) { e.target.dataset.prev = e.target.value; e.target.value = ''; } });
      $(id).addEventListener('focusout', (e) => { const t = e.target; if (isPick(t) && t.value === '' && t.dataset.prev != null) t.value = t.dataset.prev; });
    }
    const planValue = (v) => (v === CLEAR ? '' : Sgl.parseTime(v) || v);

    // ---------- เที่ยวใน Tracking ของแต่ละแถว ----------
    function tripFields(row) {
      const a = station(row.from), b = station(row.to), drv = driverOf(row.driverId);
      return {
        date: row.date, plate: row.plate, driver: drv ? drv.name : '', routeText: `${row.from} - ${row.to}`,
        pickupStationId: a ? a.id : '', deliveryStationId: b ? b.id : '',
        sgl: { rowId: row.id, min: Sgl.planMinutes(row.planPick), pos: row.pos || 0 }
      };
    }
    const sendable = (row) => {
      const a = station(row.from), b = station(row.to);
      if (!row.plate) return 'noplate';
      if (!a || !b) return 'nomap';
      if (a.id === b.id) return 'same';
      return 'ok';
    };
    // แก้แถวที่ส่งแล้ว: ยังไม่มีเวลาจาก GPS → แก้เที่ยวตามแถว · มีเวลาแล้ว → แก้ได้เฉพาะคนขับ (กันเวลาไปอยู่ผิดรถ/ผิดสถานี)
    function updateTrip(row) {
      const t = tripOf(row);
      if (!t) return false;
      const f = tripFields(row);
      if (hasEvents(t)) {
        t.driver = f.driver;
        if (t.plate !== f.plate || (f.pickupStationId && t.pickupStationId !== f.pickupStationId) || (f.deliveryStationId && t.deliveryStationId !== f.deliveryStationId)) {
          toast('เที่ยวนี้มีเวลาจาก GPS แล้ว จึงไม่เปลี่ยนรถ/สถานีใน Tracking — ถ้าต้องการติดตามใหม่ ให้ลบแถวแล้วเพิ่มใหม่', true);
        }
        return true;
      }
      if (sendable(row) !== 'ok') {   // ลบทะเบียน/สถานที่ออก → เลิกติดตามแถวนี้
        db().trips = db().trips.filter((x) => x !== t);
        return true;
      }
      const moved = t.plate !== f.plate || t.pickupStationId !== f.pickupStationId || t.deliveryStationId !== f.deliveryStationId;
      Object.assign(t, f);
      if (moved) { t.status = 'queued'; delete t.pending; delete t.lastPos; delete t.lastGpsAt; }
      return true;
    }
    async function saveRows(touched) {
      let trips = false;
      for (const r of touched || []) trips = updateTrip(r) || trips;
      await persist(trips ? ['sglRows', 'trips'] : ['sglRows']);
    }

    // ---------- สถานะของแถว ----------
    function rowState(row, trip) {
      if (!trip) {
        const s = sendable(row);
        return { cls: 'none', text: s === 'ok' ? 'ยังไม่ส่ง Tracking' : s === 'noplate' ? 'ยังไม่ใส่ทะเบียน' : s === 'nomap' ? 'ยังไม่จับคู่สถานี' : 'สถานีรับ-ส่งซ้ำกัน' };
      }
      const warn = trip.plate !== row.plate ? ` · ติดตามรถ ${trip.plate}` : '';
      if (trip.status === 'queued') {
        const today = todayStr();
        return { cls: 'queued', text: (row.date > today ? 'รอถึงวันงาน' : row.date < today ? 'เลยวันแล้ว ไม่ได้ติดตาม' : 'รอคิว (รถยังวิ่งรอบก่อน)') + warn };
      }
      const label = { waiting_pickup: 'กำลังติดตาม: รอเข้าจุดรับ', at_pickup: 'อยู่จุดรับ', pending_pickup_entry: 'ออกจากจุดรับแล้ว', waiting_delivery: 'กำลังไปส่ง', at_delivery: 'อยู่จุดส่ง', pending_delivery_entry: 'จบรอบ', done: 'จบรอบ' }[trip.status] || statusLabel(trip.status);
      return { cls: trip.status === 'pending_delivery_entry' || trip.status === 'done' ? 'done' : 'live', text: label + warn };
    }

    // ---------- แบบฟอร์ม ----------
    function formModel(rows) {
      return {
        title: db().bkConfig.sglTitle || '',
        lines: rows.map((r) => {
          const a = Sgl.actuals(r, tripOf(r)), drv = driverOf(r.driverId);
          return {
            date: Sgl.formDate(r.date), from: r.from, planPick: r.planPick, pickIn: a.pickIn.v, pickOut: a.pickOut.v,
            to: r.to, planDel: r.planDel, delIn: a.delIn.v, delOut: a.delOut.v, type: r.type, plate: r.plate,
            driver: drv ? drv.name : '', tel: drv ? Sgl.fmtPhone(drv.phone) : ''
          };
        })
      };
    }
    function download(blob, name) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    }

    // ---------- วาดตาราง ----------
    function placesPanel(rows) {
      const places = [...new Set(rows.flatMap((r) => [r.from, r.to]).filter(Boolean))];
      if (!places.length) return '';
      const items = places.map((p) => ({ p, st: station(p) }));
      const bad = items.filter((x) => !x.st || !x.st.polygon);
      const opts = (sel) => '<option value="">— เลือกสถานี —</option>' + db().stations.map((s) => `<option value="${esc(s.id)}"${sel && sel.id === s.id ? ' selected' : ''}>${esc(s.name)}${s.polygon ? '' : ' (ยังไม่วาด)'}</option>`).join('');
      const line = ({ p, st }) => `<tr><td><b>${esc(p)}</b></td><td><select data-sgl-map="${esc(p)}">${opts(st)}</select></td>` +
        `<td>${!st ? `<button class="btn small" data-sgl-newst="${esc(p)}">+ สร้างสถานีชื่อนี้</button>` : st.polygon ? '<span class="sgl-ok">✓ พร้อมให้ GPS จับ</span>' : '<span class="sgl-warn">ยังไม่วาดพื้นที่ — GPS จับเวลาไม่ได้</span> <button class="btn small" data-sgl-draw="1">ไปวาดที่แท็บสถานี</button>'}</td></tr>`;
      return `<details class="sgl-places"${bad.length ? ' open' : ''}><summary><b>จับคู่ชื่อสถานที่กับสถานี GPS</b> <span class="muted">· ${places.length} แห่ง${bad.length ? ` · ยังไม่พร้อม ${bad.length}` : ' · พร้อมทั้งหมด'}</span></summary>
        <p class="muted" style="margin:6px 0">จับคู่ครั้งเดียว ครั้งหน้าชื่อเดียวกันจับคู่ให้เอง และใช้ร่วมกันทั้งทีม</p>
        <div class="table-wrap"><table><tbody>${[...bad, ...items.filter((x) => !bad.includes(x))].map(line).join('')}</tbody></table></div></details>`;
    }

    function cloudNotice() {
      const s = db().settings, st = db().syncMeta && db().syncMeta.status;
      if (!(s.syncUrl && s.syncKey && s.cloudGps && st && !st.queue)) return '';
      return '<div class="notice warn" style="margin:0 0 10px"><b>ตัวดึง GPS บนคลาวด์ยังเป็นรุ่นเก่า</b> — ตอนนี้การเปิดรอบถัดไปทำโดยเครื่องที่เปิด Chrome อยู่ และรถที่วนอยู่หน้าจุดส่งอาจถูกนับเป็นรอบใหม่ ควรให้ผู้ดูแลอัปเดตฟังก์ชัน gps-poll</div>';
    }

    function html() {
      const rows = rowsOf(date);
      const counts = {};
      db().sglRows.forEach((r) => (counts[r.date] = (counts[r.date] || 0) + 1));
      const days = '<option value="">— เลือกวัน —</option>' + Object.keys(counts).sort().reverse().map((d) => `<option value="${esc(d)}"${d === date ? ' selected' : ''}>${esc(thDate(d))} (${counts[d]} แถว)</option>`).join('');
      const bar = `<div class="bk-bar">
        <label>วันที่ <input type="date" id="sgl-date" value="${esc(date)}"></label>
        <label>วันที่มีข้อมูล <select id="sgl-days">${days}</select></label>
        <label>หัวรายงาน <input type="text" id="sgl-title" value="${esc(db().bkConfig.sglTitle)}" size="34"></label>
        <div class="spacer"></div>
        <button class="btn" id="sgl-add">+ เพิ่มแถว</button>
        ${rows.length ? `<button class="btn primary" id="sgl-send">ส่งไป Tracking</button>
        <button class="btn" id="sgl-png">บันทึกภาพ (ส่งลูกค้า)</button>
        <button class="btn" id="sgl-xlsx">ส่งออก Excel</button>
        <button class="btn ghost danger" id="sgl-clear">ล้างตารางวันนี้</button>` : ''}
      </div>`;
      if (!rows.length) return bar + `<div class="empty">ยังไม่มีแผน SGL ของวันที่ ${esc(thDate(date))} — นำเข้าภาพแผนด้านบน หรือกด "+ เพิ่มแถว"</div>`;

      const plates = `<datalist id="sgl-plate-list"><option value="${CLEAR}"></option>${ctx.plateChoices().map((p) => `<option value="${esc(p)}"></option>`).join('')}</datalist>`;
      const choices = ctx.driverChoices();
      const drivers = `<datalist id="sgl-driver-list"><option value="${CLEAR}"></option>${choices.map((x) => `<option value="${esc(x.label)}"></option>`).join('')}</datalist>`;
      const inp = (r, f, cls, tip) => `<input class="sgl-in ${cls}" data-sgl="${f}" data-id="${esc(r.id)}" value="${esc(r[f] || '')}"${tip ? ` title="${esc(tip)}"` : ''}>`;
      const plan = (r, f) => `<input class="sgl-in sgl-plan" list="sgl-time-list" autocomplete="off" data-sgl="${f}" data-id="${esc(r.id)}" value="${esc(r[f] || '')}" placeholder="เลือก…" title="คลิกเพื่อเลือกเวลา หรือพิมพ์เอง เช่น 8:15 หรือ 9:00-11:00">`;
      const act = (r, a, k) => {
        const x = a[k];
        return `<input class="sgl-in sgl-time${x.manual ? ' sgl-manual' : x.v ? ' sgl-gps' : ''}" data-sgl-act="${k}" data-id="${esc(r.id)}" value="${esc(x.v)}" title="${x.manual ? `พิมพ์เอง${x.gps ? ' · GPS: ' + esc(x.gps) : ''} (ลบข้อความเพื่อกลับไปใช้ GPS)` : x.v ? 'เวลาจาก GPS' : 'ยังไม่มีเวลา — พิมพ์เองได้ เช่น รอขึ้นงาน'}">`;
      };
      const body = rows.map((r, i) => {
        const t = tripOf(r), a = Sgl.actuals(r, t), st = rowState(r, t), drv = driverOf(r.driverId);
        const place = (f) => {
          const s = station(r[f]);
          return `<td class="sgl-place">${inp(r, f, 'sgl-wide' + (s && s.polygon ? '' : ' sgl-unmapped'), s ? (s.polygon ? 'สถานี GPS: ' + s.name : 'สถานี ' + s.name + ' ยังไม่วาดพื้นที่') : 'ยังไม่จับคู่กับสถานี GPS')}</td>`;
        };
        const note = r.job ? 'งาน: ' + r.job : '';
        return `<tr>
          <td class="num">${i + 1}${note ? `<span class="sgl-note" title="${esc(note)}">📝</span>` : ''}</td>
          ${place('from')}<td>${plan(r, 'planPick')}</td><td>${act(r, a, 'pickIn')}</td><td>${act(r, a, 'pickOut')}</td>
          ${place('to')}<td>${plan(r, 'planDel')}</td><td>${act(r, a, 'delIn')}</td><td>${act(r, a, 'delOut')}</td>
          <td>${inp(r, 'type', 'sgl-type')}</td>
          <td><input class="bk-combo sgl-plate" list="sgl-plate-list" data-sgl-plate="${esc(r.id)}" value="${esc(r.plate)}" placeholder="ทะเบียน…" autocomplete="off"></td>
          <td><input class="bk-combo sgl-driver" list="sgl-driver-list" data-sgl-driver="${esc(r.id)}" value="${esc((choices.find((x) => x.id === r.driverId) || {}).label || '')}" placeholder="คนขับ…" autocomplete="off"></td>
          <td class="mono">${drv ? esc(Sgl.fmtPhone(drv.phone)) : ''}</td>
          <td><textarea class="sgl-in sgl-remark" rows="2" data-sgl="remark" data-id="${esc(r.id)}" title="${esc(r.remark || '')}">${esc(r.remark || '')}</textarea></td>
          <td><span class="sgl-state ${st.cls}">${esc(st.text)}</span>${t ? ` <button class="linklike" data-sgl-edit="${esc(t.key)}" title="แก้สถานะ/เวลาของเที่ยวนี้ (ใช้เมื่อ GPS พลาด ทำให้รอบถัดไปค้างคิว)">แก้</button>` : ''}</td>
          <td class="sgl-x"><button class="bk-ins" data-sgl-ins="${esc(r.id)}" title="เพิ่มรอบ: คัดลอกแถวนี้ลงแถวใต้ (ทะเบียน/คนขับเดิม แก้เวลาแผนได้)">＋</button><button class="bk-del" data-sgl-del="${esc(r.id)}" title="ลบแถวนี้">✕</button></td></tr>`;
      }).join('');
      const sent = rows.filter(tripOf).length;
      const jobs = [...new Map(rows.filter((r) => r.job).map((r) => [`${r.from}|${r.to}|${r.job}`, r])).values()];
      return bar + cloudNotice() + placesPanel(rows) +
        `<div class="chips" style="margin:8px 0"><span class="chip"><b>${rows.length}</b> แถว (รอบ)</span><span class="chip"><b>${new Set(rows.map((r) => r.plate).filter(Boolean)).size}</b> ทะเบียน</span><span class="chip"><b>${sent}</b> อยู่ใน Tracking</span>${rows.length - sent ? `<span class="chip bk-chip-warn"><b>${rows.length - sent}</b> ยังไม่ส่ง</span>` : ''}</div>
        ${plates}${drivers}
        <div class="table-wrap"><table class="sgl-tbl"><thead>
          <tr><th rowspan="2">#</th><th rowspan="2">สถานที่รับ</th><th colspan="3">เวลารับ</th><th rowspan="2">สถานที่ส่ง</th><th colspan="3">เวลาส่ง</th><th rowspan="2">Truck type</th><th rowspan="2">Truck No.</th><th rowspan="2">Driver Name</th><th rowspan="2">Tel.</th><th rowspan="2">Remark</th><th rowspan="2">สถานะ GPS</th><th rowspan="2"></th></tr>
          <tr><th>แพลน</th><th>เข้าจริง</th><th>ออกจริง</th><th>แพลน</th><th>เข้าจริง</th><th>ออกจริง</th></tr></thead><tbody>${body}</tbody></table></div>
        <p class="muted" style="margin-top:6px">1 แถว = รถ 1 คัน 1 รอบ · รถคันเดียวใส่หลายแถวได้ GPS จะลงเวลา<b>ทีละรอบ</b> เรียงตามเวลาแผนรับ ("ขึ้นค้าง" มาก่อน) จบรอบเมื่อรถออกจากจุดส่ง · เวลา<span class="sgl-gps-key">สีเขียว</span> = GPS · <span class="sgl-manual-key">สีฟ้า</span> = พิมพ์เอง</p>` +
        (jobs.length ? `<details class="sgl-jobs"><summary>ชื่องานจากแผน (Remark และชื่องานไม่แสดงในแบบฟอร์มที่ส่งออก)</summary><ul>${jobs.map((r) => `<li><b>${esc(r.from)} → ${esc(r.to)}</b>${' · ' + esc(r.job)}</li>`).join('')}</ul></details>` : '');
    }

    function render() {
      const next = html();
      if (next !== lastHtml) { $('sgl-body').innerHTML = next; lastHtml = next; }
      stale = false;
      if (sendOpen) renderSend();
    }
    // ข้อมูลเปลี่ยนจากเบื้องหลัง (GPS/ซิงก์): ถ้ากำลังพิมพ์อยู่ รอให้ออกจากช่องก่อน กันเคอร์เซอร์หลุด
    function refresh() {
      if (!$('view-sgl').classList.contains('active')) return;
      const a = document.activeElement;
      if (a && $('sgl-body').contains(a) && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName)) { stale = true; return; }
      render();
    }
    // วาดใหม่หลังผู้ใช้แก้ช่อง: ช่องถูกแก้ค่าใน DOM ไปแล้ว จึงต้องบังคับวาดใหม่แม้ HTML เท่าเดิม
    const redraw = () => { lastHtml = ''; render(); };

    // ---------- ส่งไป Tracking ----------
    const SEND_LABEL = { ok: 'พร้อมส่ง', noplate: 'ยังไม่ใส่ทะเบียน — ข้าม', nomap: 'ยังไม่จับคู่สถานี — ข้าม', same: 'สถานีรับและส่งเป็นที่เดียวกัน — ข้าม', done: 'อยู่ใน Tracking แล้ว — ข้าม' };
    const sendPlan = () => rowsOf(date).map((r, i) => ({ r, n: i + 1, status: tripOf(r) ? 'done' : sendable(r) }));
    function renderSend() {
      const box = $('sgl-send-box');
      if (!sendOpen) { box.innerHTML = ''; return; }
      const plan = sendPlan(), ready = plan.filter((p) => p.status === 'ok');
      const nopoly = ready.filter((p) => !station(p.r.from).polygon || !station(p.r.to).polygon).length;
      box.innerHTML = `<div class="notice info bk-send"><h3>ส่งแผน SGL ไป Tracking — วันที่ ${esc(thDate(date))}</h3>
        <div class="table-wrap"><table><thead><tr><th>แถว</th><th>ทะเบียน</th><th>รับ → ส่ง</th><th>เวลาแผน</th><th>สถานะ</th></tr></thead><tbody>
        ${plan.map((p) => `<tr><td class="num">${p.n}</td><td><b>${esc(p.r.plate || '-')}</b></td><td>${esc(p.r.from)} → ${esc(p.r.to)}</td><td>${esc(p.r.planPick)} / ${esc(p.r.planDel)}</td><td class="${p.status === 'ok' ? '' : 'muted'}">${p.status === 'ok' ? '✅ ' : '⏭ '}${SEND_LABEL[p.status]}</td></tr>`).join('')}
        </tbody></table></div>
        ${nopoly ? `<div class="notice warn" style="margin-top:8px">${nopoly} แถวใช้สถานีที่ยังไม่วาดพื้นที่ — ส่งได้ แต่ GPS จะยังไม่จับเวลาที่สถานีนั้นจนกว่าจะวาด และรอบถัดไปของรถคันนั้นจะค้างคิว</div>` : ''}
        ${date < todayStr() ? '<div class="notice warn" style="margin-top:8px">วันที่นี้ผ่านมาแล้ว — GPS จะไม่ลงเวลาย้อนหลังให้</div>' : ''}
        <div class="confirm-bar" style="margin-top:8px"><button class="btn primary" id="sgl-send-go"${ready.length ? '' : ' disabled'}>ส่ง ${ready.length} รอบไป Tracking</button><button class="btn ghost" id="sgl-send-cancel">ยกเลิก</button>
        <span class="muted">ไม่ส่งเบอร์โทร/เลขบัตรไปกับเที่ยวงาน · เที่ยวจาก SGL ไม่มี HAWB จึงไม่ถูกส่งไปเว็บ Carrier Connect</span></div></div>`;
      $('sgl-send-cancel').addEventListener('click', () => { sendOpen = false; renderSend(); });
      $('sgl-send-go').addEventListener('click', async () => {
        const list = sendPlan().filter((p) => p.status === 'ok');
        if (!list.length) return toast('ไม่มีแถวที่พร้อมส่ง', true);
        const now = new Date().toISOString();
        for (const p of list) {
          db().trips.push({ key: Sgl.tripKey(p.r.id), no: String(p.n), routeId: '', ...tripFields(p.r), hawbs: [], booker: 'SGL', status: 'queued', events: [], fileName: 'Tracking SGL ' + date, importedAt: now });
        }
        await persist(['trips']);   // persist() เปิดคิวรอบแรกของแต่ละคันให้
        sendOpen = false;
        renderSend(); redraw();
        toast(`ส่งไป Tracking ${list.length} รอบ`);
      });
    }

    // ---------- แก้ในตาราง ----------
    const rowById = (id) => db().sglRows.find((r) => r.id === id);
    const body = $('sgl-body');
    body.addEventListener('focusout', () => setTimeout(() => { if (stale) refresh(); }, 0));
    body.addEventListener('change', async (e) => {
      const el = e.target;
      if (el.id === 'sgl-date' || el.id === 'sgl-days') { if (el.value) { date = el.value; sendOpen = false; renderSend(); redraw(); } return; }
      if (el.id === 'sgl-title') { db().bkConfig.sglTitle = el.value.trim(); await persist(['bkConfig']); return; }
      if (el.dataset.sgl) {
        const r = rowById(el.dataset.id), f = el.dataset.sgl;
        if (!r) return;
        let v = el.value.trim();
        if (f === 'planPick' || f === 'planDel') v = planValue(v);
        r[f] = v;
        await saveRows([r]); redraw();
        return;
      }
      if (el.dataset.sglAct) {
        const r = rowById(el.dataset.id), k = el.dataset.sglAct;
        if (!r) return;
        const gps = Sgl.actuals(r, tripOf(r))[k].gps, v = el.value.trim();
        r.manual = { ...(r.manual || {}) };
        if (!v || v === gps) delete r.manual[k]; else r.manual[k] = v;
        await saveRows([]); redraw();
        return;
      }
      if (el.dataset.sglMap != null) { await mapPlace(el.dataset.sglMap, el.value); return; }
      const isPlate = el.dataset.sglPlate != null;
      if (!isPlate && el.dataset.sglDriver == null) return;
      const r = rowById(isPlate ? el.dataset.sglPlate : el.dataset.sglDriver);
      if (!r) return;
      const text = el.value.trim();
      const items = isPlate ? ctx.plateChoices().map((p) => ({ id: p, label: p })) : ctx.driverChoices();
      let value = '';
      if (text && text !== CLEAR) {
        const hit = ctx.resolve(text, items, (x) => x.label);
        if (!hit) { toast(isPlate ? `ไม่พบทะเบียน "${text}" — เพิ่มได้ที่แท็บจองรถ (ฐานข้อมูลคนขับ / ทะเบียนรถ)` : `ไม่พบคนขับ "${text}" — เพิ่มได้ที่แท็บจองรถ (ฐานข้อมูลคนขับ / ทะเบียนรถ)`, true); redraw(); return; }
        value = hit.id;
      }
      if (isPlate) r.plate = value; else r.driverId = value;
      await saveRows([r]); redraw();
    });

    // จับคู่ชื่อสถานที่ → สถานี (เก็บเป็นชื่อเรียกอื่นของสถานี ซิงก์ไปทุกเครื่องพร้อมข้อมูลสถานี)
    async function mapPlace(place, stationId) {
      const n = Sgl.normPlace(place);
      const old = station(place);
      if (old && old.id === stationId) return;
      if (old && Sgl.normPlace(old.name) === n) { toast(`"${place}" เป็นชื่อสถานีอยู่แล้ว เปลี่ยนชื่อสถานีที่แท็บสถานีก่อน`, true); return redraw(); }
      for (const s of db().stations) if (s.aliases) s.aliases = s.aliases.filter((a) => Sgl.normPlace(a) !== n);
      const s = db().stations.find((x) => x.id === stationId);
      if (s && Sgl.normPlace(s.name) !== n) s.aliases = [...(s.aliases || []), place];
      await persist(['stations']);
      await saveRows(db().sglRows.filter((r) => Sgl.normPlace(r.from) === n || Sgl.normPlace(r.to) === n));
      redraw();
    }

    const blankRow = (extra) => ({ id: uid('sgl'), date, from: '', to: '', planPick: '', planDel: '', type: '6W', job: '', remark: '', plate: '', driverId: '', manual: {}, ...extra });
    const nextPos = (d) => rowsOf(d).reduce((m, r) => Math.max(m, r.pos || 0), 0) + 1;

    body.addEventListener('click', async (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.id === 'sgl-add') { db().sglRows.push(blankRow({ pos: nextPos(date) })); await saveRows([]); redraw(); return; }
      if (b.id === 'sgl-send') { sendOpen = true; renderSend(); $('sgl-send-box').scrollIntoView({ block: 'nearest' }); return; }
      if (b.id === 'sgl-xlsx') {
        download(new Blob([SglExport.buildXlsx(formModel(rowsOf(date)))], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `tracking-sgl-${date.replace(/-/g, '')}.xlsx`);
        toast('ส่งออกแล้ว');
        return;
      }
      if (b.id === 'sgl-png') {
        try { download(await SglExport.toBlob(formModel(rowsOf(date))), `tracking-sgl-${date.replace(/-/g, '')}.png`); toast('บันทึกภาพแล้ว'); }
        catch (err) { toast('บันทึกภาพไม่สำเร็จ: ' + err.message, true); }
        return;
      }
      if (b.id === 'sgl-clear') {
        const rows = rowsOf(date), timed = rows.filter((r) => hasEvents(tripOf(r))).length;
        if (!rows.length || !confirm(`ล้างแผน SGL ${rows.length} แถว ของวันที่ ${thDate(date)}?\nเที่ยวใน Tracking ของแถวเหล่านี้จะถูกลบด้วย${timed ? ` (มีเวลาจาก GPS แล้ว ${timed} รอบ)` : ''} และลบจากฐานข้อมูลกลางด้วย — ควรส่งออก Excel เก็บไว้ก่อน`)) return;
        removeRows(rows);
        await persist(['sglRows', 'trips']); redraw();
        return;
      }
      if (b.dataset.sglNewst != null) {
        const name = b.dataset.sglNewst;
        db().stations.push({ id: uid('st'), name, type: 'both', polygon: null });
        await persist(['stations']); redraw();
        toast(`สร้างสถานี "${name}" แล้ว — ไปวาดพื้นที่ที่แท็บสถานี`);
        return;
      }
      if (b.dataset.sglDraw) { showTab('stations'); return; }
      if (b.dataset.sglEdit) { openEdit(b.dataset.sglEdit); return; }
      if (b.dataset.sglIns) {
        const rows = rowsOf(date), i = rows.findIndex((r) => r.id === b.dataset.sglIns);
        if (i < 0) return;
        const cur = rows[i], after = rows[i + 1];
        const copy = { ...cur, id: uid('sgl'), manual: {}, pos: after ? ((cur.pos || 0) + (after.pos || 0)) / 2 : (cur.pos || 0) + 1 };
        db().sglRows.push(copy);
        await saveRows([]); redraw();
        const el = body.querySelector(`[data-sgl="planPick"][data-id="${copy.id}"]`);
        if (el) { el.focus(); el.select(); }
        return;
      }
      if (b.dataset.sglDel) {
        const r = rowById(b.dataset.sglDel);
        if (!r) return;
        const t = tripOf(r);
        if (!confirm(`ลบแถว ${r.from} → ${r.to}${r.plate ? ' · ' + r.plate : ''}?${t ? `\nเที่ยวใน Tracking ของแถวนี้จะถูกลบด้วย${hasEvents(t) ? ' (มีเวลาจาก GPS แล้ว)' : ''}` : ''}`)) return;
        removeRows([r]);
        await persist(['sglRows', 'trips']); redraw();
      }
    });
    function removeRows(rows) {
      const ids = new Set(rows.map((r) => r.id)), keys = new Set(rows.map((r) => Sgl.tripKey(r.id)));
      db().sglRows = db().sglRows.filter((r) => !ids.has(r.id));
      db().trips = db().trips.filter((t) => !keys.has(t.key));
    }

    // ---------- นำเข้าภาพ → ตัวอย่างให้ตรวจ → ยืนยัน ----------
    const PREVIEW = [['date', 'วันที่', 10], ['from', 'สถานที่รับ', 24], ['planPick', 'แพลนรับ', 7], ['to', 'สถานที่ส่ง', 24], ['planDel', 'แพลนส่ง', 7], ['type', 'Type', 4], ['total', 'Total', 3], ['job', 'ชื่องาน', 12], ['remark', 'Remark', 30]];
    function renderPreview() {
      const box = $('sgl-preview');
      if (!draft) { box.innerHTML = ''; return; }
      const total = draft.entries.reduce((s, e) => s + (parseInt(e.total, 10) || 0), 0);
      const dates = [...new Set(draft.entries.map((e) => e.date).filter(Boolean))];
      const existing = db().sglRows.filter((r) => dates.includes(r.date)).length;
      box.innerHTML = `<div class="notice info bk-send"><h3>ตรวจข้อมูลที่อ่านได้ก่อนเพิ่มลงตาราง — ${draft.entries.length} รายการ → ${total} แถว (แตกตาม Total)</h3>
        <p style="margin:4px 0 8px"><b>เทียบกับภาพทุกช่อง</b> โดยเฉพาะช่องสีส้ม (OCR ไม่มั่นใจ) · <span class="sgl-matched-key">ช่องสีเขียว</span> = ใช้ชื่อสถานีในระบบที่คล้ายกัน ตรวจว่าเป็นที่เดียวกัน (ชื่อเดิมอยู่ใต้ช่อง) · ชื่อที่แก้ตรงนี้ ระบบจะจำไว้แก้ให้ครั้งหน้า</p>
        <details class="bk-img" open><summary>ภาพต้นฉบับ</summary><img src="${draft.imageUrl}" alt="ภาพแผน SGL"></details>
        <div class="table-wrap"><table class="sgl-tbl"><thead><tr>${PREVIEW.map((c) => `<th>${c[1]}</th>`).join('')}<th></th></tr></thead><tbody>
        ${draft.entries.map((en, i) => `<tr>${PREVIEW.map(([k, , size]) => `<td><input class="sgl-in${en.flags[k] ? ' sgl-flag' : ''}${en.matched && en.matched[k] ? ' sgl-matched' : ''}" data-sgl-pv="${k}" data-i="${i}" ${k === 'date' ? 'type="date"' : `size="${size}"`}${k === 'planPick' || k === 'planDel' ? ' list="sgl-time-list" autocomplete="off"' : ''} value="${esc(en[k])}"${en.flags[k] ? ` title="${esc(en.flags[k])}"` : k === 'remark' ? ` title="${esc(en[k])}"` : ''}>${en.matched && en.matched[k] ? `<div class="sgl-from">ในภาพ: ${esc(en.matched[k])}</div>` : ''}</td>`).join('')}<td><button class="bk-del" data-sgl-pvdel="${i}" title="ไม่นำเข้ารายการนี้">✕</button></td></tr>`).join('')}
        </tbody></table></div>
        <div class="bk-plan-row" style="margin-top:8px">
          ${existing ? `<label>วันที่นี้มีอยู่แล้ว ${existing} แถว <select id="sgl-pv-mode"><option value="">— เลือก —</option><option value="append"${draft.mode === 'append' ? ' selected' : ''}>เพิ่มต่อท้าย (แผนเพิ่มเติม)</option><option value="replace"${draft.mode === 'replace' ? ' selected' : ''}>แทนที่แถวที่ยังไม่ส่ง Tracking</option></select></label>` : ''}
          <button class="btn primary" id="sgl-pv-ok">เพิ่ม ${total} แถวลงตาราง</button><button class="btn ghost" id="sgl-pv-cancel">ยกเลิก</button>
        </div></div>`;
    }
    const closePreview = () => { if (draft && draft.imageUrl) URL.revokeObjectURL(draft.imageUrl); draft = null; renderPreview(); };
    const preview = $('sgl-preview');
    preview.addEventListener('change', (e) => {
      const el = e.target;
      if (!draft) return;
      if (el.id === 'sgl-pv-mode') { draft.mode = el.value; el.classList.remove('need'); return; }
      if (el.dataset.sglPv) {
        const en = draft.entries[+el.dataset.i], k = el.dataset.sglPv;
        en[k] = k === 'total' ? el.value.replace(/\D/g, '') : k === 'planPick' || k === 'planDel' ? planValue(el.value.trim()) : el.value.trim();
        delete en.flags[k];
        if (en.edited) en.edited[k] = true;
        if (en.matched) delete en.matched[k];
        renderPreview();
      }
    });
    preview.addEventListener('click', async (e) => {
      const b = e.target.closest('button');
      if (!b || !draft) return;
      if (b.id === 'sgl-pv-cancel') { closePreview(); return; }
      if (b.dataset.sglPvdel != null) { draft.entries.splice(+b.dataset.sglPvdel, 1); if (!draft.entries.length) closePreview(); else renderPreview(); return; }
      if (b.id !== 'sgl-pv-ok') return;
      if (draft.entries.some((en) => !en.date)) return toast('ใส่วันที่ให้ครบทุกรายการ', true);
      if (draft.entries.some((en) => !en.from || !en.to)) return toast('ใส่สถานที่รับ-ส่งให้ครบทุกรายการ', true);
      if (draft.entries.some((en) => !(+en.total >= 1 && +en.total <= 30))) return toast('Total ต้องเป็น 1-30', true);
      const dates = [...new Set(draft.entries.map((en) => en.date))];
      const modeSel = $('sgl-pv-mode');
      if (modeSel && !draft.mode) { modeSel.classList.add('need'); return toast('วันที่นี้มีข้อมูลอยู่แล้ว — เลือกว่าจะเพิ่มต่อท้ายหรือแทนที่', true); }
      if (draft.mode === 'replace') removeRows(db().sglRows.filter((r) => dates.includes(r.date) && !tripOf(r)));
      // จำคำที่ผู้ใช้แก้ (ผลอ่านดิบ → คำที่ถูก)
      const fix = { ...(db().bkConfig.sglFix || {}) };
      draft.entries.forEach((en) => ['from', 'to'].forEach((k) => {
        const raw = en.raw && en.raw[k];
        if (raw && en.edited[k] && Sgl.normPlace(raw) !== Sgl.normPlace(en[k])) fix[Sgl.normPlace(raw)] = en[k];
      }));
      db().bkConfig.sglFix = fix;
      let added = 0;
      for (const d of dates) {
        let pos = nextPos(d);
        const rows = Sgl.expand(draft.entries.filter((en) => en.date === d), {}, () => uid('sgl'));
        rows.forEach((r) => { r.pos = pos++; });
        db().sglRows.push(...rows);
        added += rows.length;
      }
      date = dates[0];
      await persist(['sglRows', 'trips', 'bkConfig']);
      closePreview(); redraw();
      toast(`เพิ่ม ${added} แถวลงตาราง`);
    });

    async function importImage(file) {
      if (!file || !/^image\//.test(file.type)) return toast('เลือกไฟล์ภาพ (PNG / JPG)', true);
      const prog = $('sgl-progress'), drop = $('sgl-drop');
      drop.classList.add('busy');
      try {
        const res = await Ocr.recognizeGrid(file, (m) => { prog.textContent = m; });
        const parsed = Sgl.parseTable(res.table, res.confs);
        if (!parsed.entries.length) { prog.textContent = 'ไม่พบตารางแผน (ต้องเห็นหัวตาราง From place / To Place และเส้นตารางครบ)'; return toast('อ่านภาพไม่พบรายการ', true); }
        const known = knownPlaces(), fix = db().bkConfig.sglFix || {};
        for (const en of parsed.entries) {
          en.raw = { from: en.from, to: en.to };
          en.matched = {};   // ช่องที่เปลี่ยนเป็นชื่อสถานี → ข้อความเดิมที่อ่านจากภาพ
          en.edited = {};    // ช่องที่ผู้ใช้แก้เอง (จำไว้เฉพาะที่แก้เอง)
          for (const k of ['from', 'to']) {
            const better = fix[Sgl.normPlace(en[k])] || Sgl.suggestName(known, en[k]);
            if (better) { en[k] = better; delete en.flags[k]; }   // ตรงกับชื่อที่รู้จักแล้ว ไม่ต้องเตือน
            // คล้ายกับสถานีที่สร้างไว้ในระบบ → แสดงเป็นชื่อสถานีนั้น (ตัวอย่างก่อนนำเข้าบอกชื่อเดิมในภาพให้ตรวจ)
            const st = Sgl.matchStation(db().stations, en[k]);
            if (st) {
              if (Sgl.normPlace(st.name) !== Sgl.normPlace(en[k])) en.matched[k] = en[k];
              en[k] = st.name;
              delete en.flags[k];
            }
          }
        }
        if (draft && draft.imageUrl) URL.revokeObjectURL(draft.imageUrl);
        draft = { entries: parsed.entries, imageUrl: URL.createObjectURL(file), mode: '' };
        prog.textContent = `อ่านได้ ${parsed.entries.length} รายการ — ตรวจด้านล่างแล้วกดเพิ่มลงตาราง`;
        renderPreview();
      } catch (err) {
        prog.textContent = 'อ่านภาพไม่สำเร็จ: ' + (err && err.message ? err.message : err);
        toast('อ่านภาพไม่สำเร็จ', true);
      } finally { drop.classList.remove('busy'); }
    }
    $('sgl-pick').addEventListener('click', () => $('sgl-file').click());
    $('sgl-file').addEventListener('change', (e) => { if (e.target.files[0]) importImage(e.target.files[0]); e.target.value = ''; });
    const drop = $('sgl-drop');
    ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
    ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
    drop.addEventListener('drop', (e) => { const f = e.dataTransfer.files[0]; if (f) importImage(f); });
    document.addEventListener('paste', (e) => {
      if (!$('view-sgl').classList.contains('active')) return;
      const item = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith('image/'));
      if (item) { e.preventDefault(); importImage(item.getAsFile()); }
    });

    return { render: redraw, refresh };
  }

  root.SglView = { init };
})(this);
