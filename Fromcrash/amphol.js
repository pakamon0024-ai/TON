// ===== ประวัติการติดสติ๊กเกอร์ Amphol (แท็บในเมนูเบิกจ่าย Stock Safety) =====
// บันทึกแยกต่างหาก ไม่ตัดยอดสต็อก — เก็บ local ที่ 'finflow_amphol_stickers' และ sync ที่ Firebase /ampholStickers
// (ใช้ gsSplit / gsWriteMany / gsDeleteMany จาก gpscctv.js — มีป้ายลบ กันรายการที่ลบแล้วกลับมา)

let amRecords = JSON.parse(localStorage.getItem('finflow_amphol_stickers') || '[]');
let amEditingId = null;
let amRef = null;
let amReady = false;

const AM_FIELDS = ['date', 'plate', 'bu', 'yard', 'installer', 'note'];

function amSave() { safeLocalStorageSet('finflow_amphol_stickers', JSON.stringify(amRecords)); }

function amTodayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const amPlateKey = p => String(p || '').replace(/\s+/g, '').toLowerCase();

// ===== ฟอร์ม =====
function amClearForm() {
  amEditingId = null;
  document.getElementById('am-edit-banner').style.display = 'none';
  AM_FIELDS.forEach(f => { document.getElementById(`am-${f}`).value = ''; });
  document.getElementById('am-date').value = amTodayStr();
}

// ทะเบียนที่อยู่ในฐานข้อมูลหลัก → เติมหน่วยงาน/ลานจอดให้
function amLookupVehicle() {
  const plate = document.getElementById('am-plate').value.trim();
  const veh = (typeof mdVehicles !== 'undefined' ? mdVehicles : []).find(v => v.plate === plate);
  if (!veh) return;
  if (veh.businessUnit) document.getElementById('am-bu').value = veh.businessUnit;
  if (veh.yard) document.getElementById('am-yard').value = veh.yard;
}

function amSaveCase() {
  const data = {};
  AM_FIELDS.forEach(f => { data[f] = document.getElementById(`am-${f}`).value.trim(); });
  if (!data.date || !data.plate) { showToast('กรุณาระบุวันที่ติดและทะเบียนรถ', 'warning'); return; }

  // กันบันทึกซ้ำโดยไม่ตั้งใจ: ทะเบียนเดียวกัน วันเดียวกัน ต้องกดยืนยันก่อน
  const dup = amRecords.find(r => r.id !== amEditingId && r.date === data.date && amPlateKey(r.plate) === amPlateKey(data.plate));
  if (dup && !confirm(`ทะเบียน ${data.plate} มีบันทึกของวันที่ ${formatDate(data.date)} อยู่แล้ว ต้องการบันทึกเพิ่มอีกรายการหรือไม่?`)) return;

  let saved;
  if (amEditingId) {
    const idx = amRecords.findIndex(r => r.id === amEditingId);
    if (idx >= 0) {
      amRecords[idx] = { ...amRecords[idx], ...data, updatedAt: new Date().toISOString() };
      saved = amRecords[idx];
    }
    showToast('บันทึกการแก้ไขแล้ว', 'success');
  } else {
    saved = { id: 'AM_' + Date.now(), ...data, createdAt: new Date().toISOString() };
    amRecords.unshift(saved);
    showToast('บันทึกการติดสติ๊กเกอร์แล้ว', 'success');
  }
  amClearForm();
  amSave();
  if (saved) amPushOneIfReady(saved);
  amRenderList();
}

function amEditCase(id) {
  const rec = amRecords.find(r => r.id === id);
  if (!rec) return;
  amEditingId = id;
  document.getElementById('am-edit-banner').style.display = 'flex';
  AM_FIELDS.forEach(f => { document.getElementById(`am-${f}`).value = rec[f] || ''; });
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function amDeleteCase(id) {
  if (!confirmDeleteWithPin('ยืนยันการลบประวัติการติดสติ๊กเกอร์รายการนี้?')) return;
  amRecords = amRecords.filter(r => r.id !== id);
  if (amEditingId === id) amClearForm();
  amSave();
  amRemoveOneIfReady(id);
  amRenderList();
  showToast('ลบแล้ว', 'warning');
}

// ===== รายการ =====
function amFilteredList() {
  const yard = document.getElementById('am-f-yard')?.value || '';
  const month = document.getElementById('am-f-month')?.value || '';
  const search = (document.getElementById('am-f-search')?.value || '').toLowerCase().trim();
  return amRecords.filter(r => {
    if (yard && (r.yard || '') !== yard) return false;
    if (month && !String(r.date || '').startsWith(month)) return false;
    if (search && !`${r.plate} ${amPlateKey(r.plate)} ${r.bu} ${r.installer} ${r.note}`.toLowerCase().includes(search)) return false;
    return true;
  }).sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
}

function amFillYardFilter() {
  const el = document.getElementById('am-f-yard');
  if (!el) return;
  const selected = el.value;
  const yards = Array.from(new Set([...amRecords.map(r => r.yard), selected].map(y => String(y || '').trim()).filter(Boolean)))
    .sort((a, b) => a.localeCompare(b, 'th'));
  el.innerHTML = '';
  el.add(new Option('ทั้งหมด', ''));
  yards.forEach(y => el.add(new Option(y, y)));
  el.value = selected;
}

function amClearListFilters() {
  ['am-f-yard', 'am-f-month', 'am-f-search'].forEach(id => { document.getElementById(id).value = ''; });
  amRenderList();
}

function amRenderList() {
  const tbody = document.getElementById('am-list-body');
  if (!tbody) return;
  amFillYardFilter();
  const list = amFilteredList();
  const countEl = document.getElementById('am-list-count');
  const pagerEl = document.getElementById('am-list-pager');
  if (countEl) countEl.textContent = `ทั้งหมด ${list.length} รายการ · ${new Set(list.map(r => amPlateKey(r.plate))).size} คัน`;
  if (list.length === 0) {
    tbody.innerHTML = '<tr><td colspan="7" class="empty-state">ยังไม่มีข้อมูล</td></tr>';
    if (pagerEl) pagerEl.innerHTML = '';
    return;
  }
  const { pageItems, page, totalPages, total } = paginateSlice('am-list', list);
  if (pagerEl) pagerEl.innerHTML = paginatePagerHtml('am-list', page, totalPages, total, 'amRenderList');
  tbody.innerHTML = pageItems.map(r => `
    <tr>
      <td>${r.date ? formatDate(r.date) : '-'}</td>
      <td style="font-family:monospace">${escapeHtml(r.plate)}</td>
      <td>${escapeHtml(r.bu || '-')}</td>
      <td>${escapeHtml(r.yard || '-')}</td>
      <td>${escapeHtml(r.installer || '-')}</td>
      <td>${escapeHtml(r.note || '-')}</td>
      <td>
        <button class="action-btn action-view" onclick="amEditCase('${r.id}')">แก้ไข</button>
        <button class="action-btn action-delete" onclick="amDeleteCase('${r.id}')">ลบ</button>
      </td>
    </tr>`).join('');
}

function amExportExcel() {
  const list = amFilteredList();
  if (list.length === 0) { showToast('ไม่มีข้อมูลให้ Export', 'warning'); return; }
  const rows = [['วันที่ติด', 'ทะเบียนรถ', 'หน่วยงาน', 'ลานจอด', 'ผู้ติด', 'หมายเหตุ'],
    ...list.map(r => [formatDMY(r.date), r.plate || '', r.bu || '', r.yard || '', r.installer || '', r.note || ''])];
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [14, 14, 16, 14, 20, 32].map(w => ({ wch: w }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'สติ๊กเกอร์ Amphol');
  XLSX.writeFile(wb, 'ประวัติติดสติ๊กเกอร์_Amphol_' + amTodayStr() + '.xlsx');
  showToast('Export เรียบร้อย', 'success');
}

// เรียกตอนเปิดแท็บ — ช่องหน่วยงาน/ลานจอด/ทะเบียนใช้รายการแนะนำชุดเดียวกับฟอร์มเบิกจ่าย
function amOnTabShown() {
  if (typeof ssRefreshLookupDropdowns === 'function') ssRefreshLookupDropdowns();
  if (!document.getElementById('am-date').value) amClearForm();
  amRenderList();
}

// ===== Firebase Sync =====
function amRecTs(r) {
  const t = Date.parse(r.updatedAt || r.createdAt || '');
  return isNaN(t) ? 0 : t;
}
const AM_LASTSYNC_KEY = 'finflow_amphol_lastsync';
function amApplyServer(serverList, deleted) {
  deleted = deleted || new Set();
  // รายการในเครื่องที่ server ไม่มี: ถ้าสร้าง/แก้หลังซิงค์ล่าสุด = ยังไม่ได้ส่งขึ้น ให้เก็บ+ส่ง ; ถ้าเก่ากว่า = เครื่องอื่นลบไปแล้ว ให้ทิ้ง
  let last = 0;
  try { last = Number(localStorage.getItem(AM_LASTSYNC_KEY) || 0); } catch (e) {}
  const cutoff = last || (Date.now() - 10 * 60 * 1000);
  const serverIds = new Set(serverList.map(r => r.id));
  const localOnly = (amRecords || []).filter(t => t && t.id && !serverIds.has(t.id) && !deleted.has(t.id) && amRecTs(t) > cutoff);
  amRecords = serverList.concat(localOnly);
  if (localOnly.length === 0) { try { localStorage.setItem(AM_LASTSYNC_KEY, String(Date.now())); } catch (e) {} }
  amSave();
  amRenderList();
  if (localOnly.length > 0) gsWriteMany('/ampholStickers', localOnly);
}

async function amWriteOne(record) {
  if (!amRef || !record?.id) return;
  try {
    const { ref, set } = await import('https://www.gstatic.com/firebasejs/10.7.1/firebase-database.js');
    await set(ref(fbDb, `/ampholStickers/${record.id}`), record);
    notifySyncWriteSuccess();
  } catch (e) { console.warn('amWriteOne error', e); notifySyncWriteError(e.message); }
}
function amPushOneIfReady(record) { if (amReady) amWriteOne(record); }
function amRemoveOneIfReady(id) { if (amReady) gsDeleteMany('/ampholStickers', [id]); }

function amWaitForFirebase() {
  return new Promise(resolve => {
    const check = () => {
      if (typeof fbDb !== 'undefined' && fbDb && typeof fbReady !== 'undefined' && fbReady) resolve();
      else setTimeout(check, 300);
    };
    check();
  });
}

async function amInit() {
  await amWaitForFirebase();
  try {
    const { ref, onValue, get } = await import('https://www.gstatic.com/firebasejs/10.7.1/firebase-database.js');
    amRef = ref(fbDb, '/ampholStickers');
    const snap = await get(amRef);
    if (snap.exists()) { const p = gsSplit(snap.val()); amApplyServer(p.records, p.deleted); }
    amReady = true;
    if (!snap.exists() && amRecords.length > 0) await gsWriteMany('/ampholStickers', amRecords);
    onValue(amRef, s => { if (s.exists()) { const p = gsSplit(s.val()); amApplyServer(p.records, p.deleted); } else amApplyServer([], new Set()); });
  } catch (e) { console.warn('amInit error', e); notifySyncLoadError(e.message); }
}

document.addEventListener('DOMContentLoaded', () => {
  amClearForm();
  amRenderList();
  amInit();
});
