// ===== หนังสือมอบอำนาจ =====
// บันทึกรวมใน "ประวัติรายการ" (records ของ app.js, type 'poa') แบบเดียวกับใบรับรองแทนใบเสร็จ: ข้อมูลฟอร์มอยู่ใน record.data

let editingPoaId = null;

const POA_PERSON_FIELDS = ['name', 'age', 'race', 'nationality', 'house', 'moo', 'subdistrict', 'district', 'province'];
const POA_TEXT_FIELDS = ['docno', 'place', 'place2', 'date', 'matter', 'witness1', 'witness2'];
const POA_TH_MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];

function poaVal(id) { return (document.getElementById(id)?.value || '').trim(); }
function poaSet(id, v) { const el = document.getElementById(id); if (el) el.value = v || ''; }

function getPoaData() {
  const data = {};
  POA_TEXT_FIELDS.forEach(f => { data[f] = poaVal(`poa-${f}`); });
  ['grantor', 'grantee'].forEach(who => {
    data[who] = {};
    POA_PERSON_FIELDS.forEach(f => { data[who][f] = poaVal(`poa-${who}-${f}`); });
  });
  return data;
}

function poaFillForm(data) {
  POA_TEXT_FIELDS.forEach(f => poaSet(`poa-${f}`, data[f]));
  ['grantor', 'grantee'].forEach(who => {
    POA_PERSON_FIELDS.forEach(f => poaSet(`poa-${who}-${f}`, (data[who] || {})[f]));
  });
}

function poaNextDocNo() {
  const now = new Date();
  const prefix = `POA-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}-`;
  const nums = records.filter(r => r.type === 'poa' && String(r.docno || '').startsWith(prefix))
    .map(r => parseInt(String(r.docno).slice(prefix.length), 10) || 0);
  return prefix + String(Math.max(0, ...nums) + 1).padStart(3, '0');
}

function poaResetForm() {
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  poaFillForm({
    docno: poaNextDocNo(), date: today,
    grantor: { race: 'ไทย', nationality: 'ไทย' }, grantee: { race: 'ไทย', nationality: 'ไทย' },
  });
}

function poaOnPageShown() {
  // เลขที่เอกสารอาจเปลี่ยนหลังซิงค์ประวัติจากเครื่องอื่น — อัปเดตเฉพาะตอนที่ยังไม่ได้เริ่มกรอก
  if (!editingPoaId && !poaVal('poa-grantor-name') && !poaVal('poa-matter')) poaSet('poa-docno', poaNextDocNo());
  poaRefreshMemory();
}

function savePoa() {
  const data = getPoaData();
  if (!data.docno || !data.grantor.name || !data.grantee.name || !data.matter) {
    showToast('กรุณากรอก เลขที่เอกสาร, ชื่อผู้มอบอำนาจ, ชื่อผู้รับมอบอำนาจ และเรื่องที่มอบอำนาจ', 'error'); return;
  }
  const summary = { docno: data.docno, date: data.date, requester: data.grantor.name, total: 0, data };
  let savedRecord;
  if (editingPoaId) {
    const idx = records.findIndex(r => r.id === editingPoaId);
    if (idx >= 0) { records[idx] = { ...records[idx], ...summary }; savedRecord = records[idx]; }
    showToast('✅ แก้ไขหนังสือมอบอำนาจแล้ว!', 'success');
    cancelEditPoa();
  } else {
    savedRecord = { id: Date.now(), type: 'poa', ...summary, status: 'pending', savedAt: new Date().toISOString() };
    records.unshift(savedRecord);
    showToast('✅ บันทึกหนังสือมอบอำนาจแล้ว!', 'success');
    poaSet('poa-docno', poaNextDocNo());
    if (typeof sendTelegramNotification === 'function') {
      sendTelegramNotification(
        `📜 <b>บันทึกหนังสือมอบอำนาจใหม่</b>\nเลขที่: ${escapeHtml(savedRecord.docno)}\nผู้มอบอำนาจ: ${escapeHtml(data.grantor.name)}\nผู้รับมอบอำนาจ: ${escapeHtml(data.grantee.name)}`
      );
    }
  }
  saveRecords();
  poaRefreshMemory(); // จำข้อมูลที่เพิ่งบันทึกทันที
  if (savedRecord && typeof rcsPushOneIfReady === 'function') rcsPushOneIfReady(savedRecord);
  renderDashboard();
  renderHistory();
}

function clearPoa() {
  poaResetForm();
  showToast('ล้างข้อมูลแล้ว', 'warning');
}

function loadPoaForEdit(rec) {
  editingPoaId = rec.id;
  poaFillForm(rec.data || {});
  document.getElementById('poa-edit-docno').textContent = rec.docno || '';
  document.getElementById('poa-edit-banner').style.display = 'flex';
  showToast('โหลดข้อมูลเพื่อแก้ไขแล้ว', 'success');
}

function cancelEditPoa() {
  editingPoaId = null;
  document.getElementById('poa-edit-banner').style.display = 'none';
  poaResetForm();
}

// ===== จดจำข้อมูลที่เคยพิมพ์ =====
// ดึงจากรายการหนังสือมอบอำนาจที่บันทึกแล้วใน records (ซิงก์ข้ามเครื่องอยู่แล้ว ไม่ต้องเก็บแยก; ลบรายการแล้วคำแนะนำก็หายตาม)
function poaSavedForms() {
  return records.filter(r => r.type === 'poa' && r.data)
    .slice().sort((a, b) => String(b.savedAt || '').localeCompare(String(a.savedAt || ''))) // ล่าสุดก่อน
    .map(r => r.data);
}

function poaUnique(values) {
  return [...new Set(values.map(v => String(v || '').trim()).filter(Boolean))];
}

// ผูกรายการคำแนะนำ (datalist) ให้ช่องกรอก — สร้างครั้งแรกตอนใช้
function poaSetSuggestions(inputId, values) {
  const input = document.getElementById(inputId);
  if (!input) return;
  const listId = `${inputId}-list`;
  let list = document.getElementById(listId);
  if (!list) {
    list = document.createElement('datalist');
    list.id = listId;
    input.after(list);
    input.setAttribute('list', listId);
  }
  const html = values.map(v => `<option value="${escapeHtml(v).replace(/"/g, '&quot;')}"></option>`).join('');
  if (list.innerHTML !== html) list.innerHTML = html;
}

// ช่อง "เรื่องที่มอบอำนาจ" เป็น textarea ใช้ datalist ไม่ได้ จึงมีดรอปดาวน์ให้เลือกเรื่องที่เคยพิมพ์
function poaRefreshMatterPicker(matters) {
  const area = document.getElementById('poa-matter');
  if (!area) return;
  let sel = document.getElementById('poa-matter-history');
  if (!sel) {
    sel = document.createElement('select');
    sel.id = 'poa-matter-history';
    sel.style.marginBottom = '6px';
    sel.addEventListener('change', () => {
      if (sel.value !== '') area.value = sel.poaMatters[Number(sel.value)];
      sel.value = '';
    });
    area.before(sel);
  }
  sel.poaMatters = matters;
  sel.style.display = matters.length ? '' : 'none';
  sel.innerHTML = '<option value="">-- เลือกเรื่องที่เคยพิมพ์ --</option>' + matters.map((m, i) => {
    const short = m.replace(/\s+/g, ' ');
    return `<option value="${i}">${escapeHtml(short.length > 90 ? short.slice(0, 90) + '…' : short)}</option>`;
  }).join('');
}

function poaRefreshMemory() {
  const forms = poaSavedForms();
  const people = forms.flatMap(d => [d.grantor || {}, d.grantee || {}]);
  POA_PERSON_FIELDS.forEach(f => {
    const values = poaUnique(people.map(p => p[f]));
    ['grantor', 'grantee'].forEach(who => poaSetSuggestions(`poa-${who}-${f}`, values));
  });
  poaSetSuggestions('poa-place', poaUnique(forms.map(d => d.place)));
  poaSetSuggestions('poa-place2', poaUnique(forms.map(d => d.place2)));
  const witnesses = poaUnique(forms.flatMap(d => [d.witness1, d.witness2]));
  poaSetSuggestions('poa-witness1', witnesses);
  poaSetSuggestions('poa-witness2', witnesses);
  poaRefreshMatterPicker(poaUnique(forms.map(d => d.matter)));
}

// เลือก/พิมพ์ชื่อที่เคยบันทึกไว้ → เติมข้อมูลบุคคลนั้นจากรายการล่าสุด (ชื่อใหม่ไม่ถูกแตะ)
function poaFillPerson(who) {
  const name = poaVal(`poa-${who}-name`);
  if (!name) return;
  const found = poaSavedForms().flatMap(d => [d.grantor, d.grantee]).find(p => p && p.name === name);
  if (!found) return;
  POA_PERSON_FIELDS.forEach(f => poaSet(`poa-${who}-${f}`, found[f]));
  showToast('เติมข้อมูลจากที่เคยบันทึกไว้แล้ว (ตรวจอายุและที่อยู่อีกครั้ง)', 'success');
}

function poaInitMemory() {
  ['grantor', 'grantee'].forEach(who => {
    document.getElementById(`poa-${who}-name`)?.addEventListener('change', () => poaFillPerson(who));
  });
  poaRefreshMemory();
}

// ===== เอกสารสำหรับพิมพ์ / Export PDF — จัดวางตามแบบฟอร์มต้นฉบับ (ช่องว่างเป็นเส้นประไว้เขียนมือ) =====
// ช่องเติมคำ: ป้ายชื่อกว้างพอดีข้อความ ส่วนช่องค่ายืดตามสัดส่วน w
function poaRow(parts, cls) {
  return `<div class="poa-row ${cls || ''}">` + parts.map(p => typeof p === 'string'
    ? `<span class="poa-lbl">${p}</span>`
    : `<span class="poa-fill" style="flex:${p.w || 1} 1 0">${escapeHtml(p.v || '')}</span>`).join('') + '</div>';
}

// ตัดข้อความเรื่องที่มอบอำนาจเป็นบรรทัดตามความกว้างจริง เพื่อให้ทุกบรรทัดมีเส้นประรองรับ
function poaWrapText(text, firstWidth, restWidth) {
  const ctx = document.createElement('canvas').getContext('2d');
  ctx.font = "15px 'Sarabun', sans-serif";
  const split = s => (typeof Intl !== 'undefined' && Intl.Segmenter)
    ? Array.from(new Intl.Segmenter('th', { granularity: 'word' }).segment(s), x => x.segment)
    : s.split(/(\s+)/);
  const lines = [];
  String(text || '').split(/\r?\n/).forEach(paragraph => {
    let line = '';
    split(paragraph).forEach(word => {
      const max = lines.length === 0 ? firstWidth : restWidth;
      if (line && ctx.measureText(line + word).width > max) { lines.push(line.trim()); line = word; }
      else line += word;
    });
    if (line.trim()) lines.push(line.trim());
  });
  while (lines.length < 2) lines.push('');
  return lines;
}

function poaPersonRows(p) {
  return poaRow(['เชื้อชาติ', { v: p.race, w: 1.2 }, 'สัญชาติ', { v: p.nationality, w: 1.2 }, 'อยู่บ้านเลขที่', { v: p.house, w: 1.4 }, 'หมู่', { v: p.moo, w: 0.8 }])
    + poaRow(['แขวง/ตำบล', { v: p.subdistrict }, 'เขต/อำเภอ', { v: p.district, w: 1.2 }, 'จังหวัด', { v: p.province, w: 1.1 }]);
}

function poaSignBlock(role, name) {
  return `<div class="poa-sign">
    ${poaRow(['ลงชื่อ', { v: '' }, role])}
    ${poaRow(['(', { v: name }, ') ตัวบรรจง'], 'poa-sign-name')}
  </div>`;
}

function buildPoaDoc(data) {
  const g = data.grantor || {}, r = data.grantee || {};
  const [y, m, d] = String(data.date || '').split('-');
  const day = d ? String(Number(d)) : '', month = m ? POA_TH_MONTHS[Number(m) - 1] : '', year = y ? String(Number(y) + 543) : '';
  const matter = poaWrapText(data.matter, 500, 660);
  return `
    <div class="print-doc poa-doc">
      <div class="poa-title">หนังสือมอบอำนาจ</div>
      <div class="poa-head">
        ${poaRow(['เขียนที่', { v: data.place }])}
        ${poaRow([{ v: data.place2 }])}
        ${poaRow(['วันที่', { v: day, w: 1 }, 'เดือน', { v: month, w: 2.6 }, 'พ.ศ.', { v: year, w: 1.2 }])}
      </div>
      ${poaRow(['โดยหนังสือฉบับนี้ ข้าพเจ้า', { v: g.name, w: 3 }, 'อายุ', { v: g.age, w: 0.7 }, 'ปี'], 'poa-indent poa-gap poa-left')}
      ${poaPersonRows(g)}
      ${poaRow(['ได้มอบอำนาจให้', { v: r.name, w: 3 }, 'อายุ', { v: r.age, w: 0.7 }, 'ปี'], 'poa-indent poa-left')}
      ${poaPersonRows(r)}
      ${poaRow(['เป็นผู้มีอำนาจจัดการ', { v: matter[0] }], 'poa-indent poa-gap poa-left')}
      ${matter.slice(1).map(line => poaRow([{ v: line }], 'poa-left')).join('')}
      <div class="poa-para">แทนข้าพเจ้าจนเสร็จการ และข้าพเจ้ายอมรับผิดชอบในการที่ผู้รับมอบอำนาจได้ทำไปตามที่มอบอำนาจนี้ เสมือนหนึ่งข้าพเจ้าได้ทำการด้วยตนเอง เพื่อเป็นหลักฐานข้าพเจ้าได้ลงลายมือชื่อหรือพิมพ์ลายนิ้วมือไว้เป็นสำคัญต่อหน้าพยานแล้ว</div>
      ${poaSignBlock('ผู้มอบอำนาจ', g.name)}
      ${poaSignBlock('ผู้รับมอบอำนาจ', r.name)}
      ${poaSignBlock('พยาน', data.witness1)}
      ${poaSignBlock('พยาน', data.witness2)}
    </div>
  `;
}

function showPoaPrint(data) {
  document.getElementById('modalTitle').textContent = `หนังสือมอบอำนาจ - ${data.docno || ''}`;
  document.getElementById('modalBody').innerHTML = buildPoaDoc(data);
  document.getElementById('printModal').classList.add('show');
  currentPrintFn = () => {
    savePdfOnePage(document.getElementById('modalBody'), `หนังสือมอบอำนาจ_${data.docno || ''}.pdf`);
  };
}

// รอฟอนต์ Sarabun โหลดก่อน เพื่อให้การวัดความกว้างตอนตัดบรรทัดตรงกับที่แสดงจริง
async function printPoa() {
  const data = getPoaData();
  try { await document.fonts.load("15px 'Sarabun'", 'กขค'); } catch (e) {}
  showPoaPrint(data);
}

document.addEventListener('DOMContentLoaded', () => { poaResetForm(); poaInitMemory(); });
