// เขียนไฟล์ .xlsx แบบมีสไตล์ (สีพื้น ขอบ ตัวหนา ผสานเซลล์ รูปแบบวันที่/เวลา) โดยไม่พึ่งไลบรารีภายนอก
// (SheetJS รุ่นฟรีที่แนบมาเขียนสไตล์ไม่ได้) — สร้าง XML ตามมาตรฐาน OOXML แล้วบีบรวมเป็น zip แบบ stored
// ใช้: const wb = XlsxWriter.create(); const s = wb.style({ bold: true, fill: 'FFC000', border: true });
//      const ws = wb.sheet('ชื่อชีต'); ws.set(0, 0, 'ข้อความ', s); ws.merge(0, 0, 0, 3); const bytes = wb.toBytes();
(function (root) {
  const enc = new TextEncoder();

  const colName = (c) => { let s = ''; for (let n = c + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };
  const addr = (r, c) => colName(c) + (r + 1);
  // ตัดอักขระควบคุมที่ XML ไม่รับ แล้วหนี &, <, >, "
  const esc = (v) => String(v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  // ---------- zip (stored) ----------
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(buf) { let c = 0xFFFFFFFF; for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }

  function zip(files) {
    const d = new Date();
    const dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    const dosDate = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    const locals = [], centrals = [];
    let offset = 0;
    for (const f of files) {
      const name = enc.encode(f.name), data = f.data, crc = crc32(data);
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true);
      lh.setUint16(10, dosTime, true); lh.setUint16(12, dosDate, true); lh.setUint32(14, crc, true);
      lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true); lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
      locals.push(new Uint8Array(lh.buffer), name, data);
      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true);
      ch.setUint16(12, dosTime, true); ch.setUint16(14, dosDate, true); ch.setUint32(16, crc, true);
      ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true); ch.setUint16(28, name.length, true);
      ch.setUint16(30, 0, true); ch.setUint16(32, 0, true); ch.setUint16(34, 0, true); ch.setUint16(36, 0, true); ch.setUint32(38, 0, true); ch.setUint32(42, offset, true);
      centrals.push(new Uint8Array(ch.buffer), name);
      offset += 30 + name.length + data.length;
    }
    const centralSize = centrals.reduce((n, p) => n + p.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
    end.setUint32(12, centralSize, true); end.setUint32(16, offset, true);
    const parts = [...locals, ...centrals, new Uint8Array(end.buffer)];
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let pos = 0;
    for (const p of parts) { out.set(p, pos); pos += p.length; }
    return out;
  }

  // ---------- workbook ----------
  function create() {
    const fonts = [], fills = [], borders = [], numFmts = [], xfs = [];
    const idx = (arr, key) => { let i = arr.indexOf(key); if (i < 0) { arr.push(key); i = arr.length - 1; } return i; };
    const FONT_NAME = 'Tahoma';
    const fontXml = (o) => `<font>${o.bold ? '<b/>' : ''}${o.italic ? '<i/>' : ''}<sz val="${o.sz || 10}"/><color rgb="FF${o.color || '000000'}"/><name val="${FONT_NAME}"/><family val="2"/></font>`;
    idx(fonts, fontXml({}));
    idx(fills, '<fill><patternFill patternType="none"/></fill>');
    idx(fills, '<fill><patternFill patternType="gray125"/></fill>');
    idx(borders, '<border><left/><right/><top/><bottom/><diagonal/></border>');
    const BUILTIN = { '0': 0, '0.00': 2, '#,##0': 3, '#,##0.00': 4 };
    xfs.push({ numFmtId: 0, fontId: 0, fillId: 0, borderId: 0, align: null });

    const styleCache = new Map();
    // spec: { bold, italic, sz, color, fill:'RRGGBB', border:true, h:'left|center|right', v:'top|center|bottom', wrap, numFmt }
    function style(spec) {
      const key = JSON.stringify(spec || {});
      if (styleCache.has(key)) return styleCache.get(key);
      const sp = spec || {};
      const fontId = idx(fonts, fontXml(sp));
      const fillId = sp.fill ? idx(fills, `<fill><patternFill patternType="solid"><fgColor rgb="FF${sp.fill}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
      // border: true = เส้นบางครบ 4 ด้าน · หรือ { left, right, top, bottom } แต่ละด้านเป็น 'thin' | 'hair' | 'dotted' | 'medium' (ไม่ใส่ = ไม่มีเส้น) · borderColor = สีเส้น (ค่าตั้งต้นเทา)
      const bs = sp.border && typeof sp.border === 'object' ? sp.border : null;
      const side = (n) => { const st = bs ? bs[n] : 'thin'; return st ? `<${n} style="${st}"><color rgb="FF${sp.borderColor || '808080'}"/></${n}>` : `<${n}/>`; };
      const borderId = sp.border ? idx(borders, `<border>${side('left')}${side('right')}${side('top')}${side('bottom')}<diagonal/></border>`) : 0;
      let numFmtId = 0;
      if (sp.numFmt) numFmtId = sp.numFmt in BUILTIN ? BUILTIN[sp.numFmt] : 164 + idx(numFmts, sp.numFmt);
      const align = (sp.h || sp.v || sp.wrap) ? { h: sp.h, v: sp.v || 'center', wrap: sp.wrap } : null;
      xfs.push({ numFmtId, fontId, fillId, borderId, align });
      const id = xfs.length - 1;
      styleCache.set(key, id);
      return id;
    }

    const sheets = [];
    function sheet(name) {
      const cells = new Map(); // "r,c" → { v, s }
      const merges = [], colW = [], rowH = new Map();
      let freeze = null, maxR = 0, maxC = 0;
      const ws = {
        name,
        set(r, c, v, s) { cells.set(r + ',' + c, { v, s: s || 0 }); maxR = Math.max(maxR, r); maxC = Math.max(maxC, c); return ws; },
        // ผสานเซลล์ + ใส่สไตล์ให้ทุกช่องในช่วง (เพื่อให้ขอบ/สีครบ)
        merge(r1, c1, r2, c2, s) {
          if (r1 === r2 && c1 === c2) return ws;
          merges.push(`${addr(r1, c1)}:${addr(r2, c2)}`);
          if (s != null) for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) if (!cells.has(r + ',' + c)) ws.set(r, c, null, s);
          return ws;
        },
        cols(widths) { widths.forEach((w, i) => (colW[i] = w)); return ws; },
        rowHeight(r, h) { rowH.set(r, h); return ws; },
        freeze(row, col) { freeze = { row, col }; return ws; },
        xml() {
          const rows = new Map();
          for (const [k, cell] of cells) { const [r, c] = k.split(',').map(Number); if (!rows.has(r)) rows.set(r, []); rows.get(r).push([c, cell]); }
          for (const r of rowH.keys()) if (!rows.has(r)) rows.set(r, []);
          let sd = '';
          for (const r of [...rows.keys()].sort((a, b) => a - b)) {
            const ht = rowH.has(r) ? ` ht="${rowH.get(r)}" customHeight="1"` : '';
            sd += `<row r="${r + 1}"${ht}>`;
            for (const [c, cell] of rows.get(r).sort((a, b) => a[0] - b[0])) {
              const a = addr(r, c), s = cell.s ? ` s="${cell.s}"` : '', v = cell.v;
              if (v == null || v === '') sd += `<c r="${a}"${s}/>`;
              else if (typeof v === 'number' && Number.isFinite(v)) sd += `<c r="${a}"${s}><v>${v}</v></c>`;
              else sd += `<c r="${a}"${s} t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
            }
            sd += '</row>';
          }
          const view = freeze
            ? `<sheetViews><sheetView workbookViewId="0"><pane${freeze.col ? ` xSplit="${freeze.col}"` : ''}${freeze.row ? ` ySplit="${freeze.row}"` : ''} topLeftCell="${addr(freeze.row, freeze.col)}" activePane="${freeze.row && freeze.col ? 'bottomRight' : freeze.row ? 'bottomLeft' : 'topRight'}" state="frozen"/></sheetView></sheetViews>`
            : '<sheetViews><sheetView workbookViewId="0"/></sheetViews>';
          const cx = colW.length ? '<cols>' + colW.map((w, i) => (w ? `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>` : '')).join('') + '</cols>' : '';
          return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
            '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
            '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>' +
            `<dimension ref="A1:${addr(maxR, maxC)}"/>` + view + '<sheetFormatPr defaultRowHeight="15"/>' + cx +
            `<sheetData>${sd}</sheetData>` +
            (merges.length ? `<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : '') +
            '<pageMargins left="0.3" right="0.3" top="0.4" bottom="0.4" header="0.2" footer="0.2"/>' +
            '<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>';
        }
      };
      sheets.push(ws);
      return ws;
    }

    function stylesXml() {
      return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
        (numFmts.length ? `<numFmts count="${numFmts.length}">${numFmts.map((f, i) => `<numFmt numFmtId="${164 + i}" formatCode="${esc(f)}"/>`).join('')}</numFmts>` : '') +
        `<fonts count="${fonts.length}">${fonts.join('')}</fonts>` +
        `<fills count="${fills.length}">${fills.join('')}</fills>` +
        `<borders count="${borders.length}">${borders.join('')}</borders>` +
        '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
        `<cellXfs count="${xfs.length}">` + xfs.map((x) =>
          `<xf numFmtId="${x.numFmtId}" fontId="${x.fontId}" fillId="${x.fillId}" borderId="${x.borderId}" xfId="0"` +
          `${x.numFmtId ? ' applyNumberFormat="1"' : ''}${x.fontId ? ' applyFont="1"' : ''}${x.fillId ? ' applyFill="1"' : ''}${x.borderId ? ' applyBorder="1"' : ''}` +
          (x.align ? ` applyAlignment="1"><alignment${x.align.h ? ` horizontal="${x.align.h}"` : ''} vertical="${x.align.v}"${x.align.wrap ? ' wrapText="1"' : ''}/></xf>` : '/>')
        ).join('') + '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
    }

    // ชื่อชีต: ≤31 ตัวอักษร ห้าม []:*?/\ และห้ามซ้ำ
    function safeNames() {
      const used = new Set();
      return sheets.map((s) => {
        let n = String(s.name || 'Sheet').replace(/[\[\]:*?\/\\]/g, '-').slice(0, 31) || 'Sheet';
        let k = 2, base = n;
        while (used.has(n.toLowerCase())) { const suf = ' (' + k++ + ')'; n = base.slice(0, 31 - suf.length) + suf; }
        used.add(n.toLowerCase());
        return n;
      });
    }

    function toBytes() {
      if (!sheets.length) sheet('Sheet1');
      const names = safeNames();
      const X = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
      const files = [
        { name: '[Content_Types].xml', text: X + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' + sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>' },
        { name: '_rels/.rels', text: X + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
        { name: 'xl/workbook.xml', text: X + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' + names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') + '</sheets></workbook>' },
        { name: 'xl/_rels/workbook.xml.rels', text: X + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') + `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
        { name: 'xl/styles.xml', text: stylesXml() },
        ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, text: s.xml() }))
      ].map((f) => ({ name: f.name, data: enc.encode(f.text) }));
      return zip(files);
    }

    return { style, sheet, toBytes };
  }

  const api = { create, colName, addr };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.XlsxWriter = api;
})(this);
