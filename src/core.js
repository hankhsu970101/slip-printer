/* 單據套印工具：與畫面無關的共用邏輯（格式化、計算、組版） */
'use strict';
(function (root) {
  const MM = 96 / 25.4;
  const UPPER = '零壹貳參肆伍陸柒捌玖';
  const uid = () => Date.now().toString(36).slice(-4) + Math.random().toString(36).slice(2, 8);
  const r1 = v => Math.round(v * 10) / 10;
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  const FONTS = {
    kai: ['標楷體', "'DFKai-SB','BiauKai','標楷體','Kaiti TC','TW-Kai','Noto Serif CJK TC',serif"],
    ming: ['細明體', "'MingLiU','PMingLiU','細明體','新細明體','LiSong Pro','Noto Serif CJK TC',serif"],
    sans: ['微軟正黑體', "'Microsoft JhengHei','微軟正黑體','PingFang TC','Noto Sans CJK TC',sans-serif"]
  };
  const fontStack = k => (FONTS[k] || FONTS.kai)[1];

  const TF = {
    text: '文字', number: '數字（千分位）', upper: '金額中文大寫（整串）',
    digitsUpper: '金額逐格大寫', digits: '金額逐格數字', chars: '逐字分格（帳號、統編）',
    rocY: '民國年', adY: '西元年', m: '月', d: '日',
    rocDate: '民國日期（115年11月7日）', rocSlash: '民國日期（115/11/07）',
    match: '勾選（值相符時）', check: '勾選（有填值時）'
  };
  const CELL_TF = ['digits', 'digitsUpper', 'chars'];

  const PARTY_FIELDS = [
    ['code', '代號'], ['name', '名稱／戶名'], ['bankCode', '銀行代號'], ['bank', '銀行'], ['branch', '分行'],
    ['account', '帳號'], ['taxId', '統一編號'], ['phone', '電話'], ['address', '地址'], ['contact', '聯絡人'], ['note', '備註']
  ];

  /* ---------- 數字、日期、大寫 ---------- */
  function parseNum(s) {
    if (s == null) return NaN;
    s = String(s).replace(/[,\s$＄元，]/g, '').replace(/^NT/i, '');
    if (s === '') return NaN;
    return Number(s);
  }
  function fmtNum(s) { const n = parseNum(s); return isNaN(n) ? String(s ?? '') : n.toLocaleString('en-US', { maximumFractionDigits: 2 }); }
  function cnUpper(num) {
    num = Math.floor(Math.abs(num));
    if (!isFinite(num)) return '';
    if (num === 0) return '零元整';
    const units = ['', '拾', '佰', '仟'], secs = ['', '萬', '億', '兆'];
    const secToCn = sec => {
      let r = '', zero = false;
      for (let i = 3; i >= 0; i--) {
        const dg = Math.floor(sec / 10 ** i) % 10;
        if (dg === 0) { if (r) zero = true; } else { if (zero) { r += '零'; zero = false; } r += UPPER[dg] + units[i]; }
      }
      return r;
    };
    const parts = []; let x = num;
    while (x > 0) { parts.push(x % 10000); x = Math.floor(x / 10000); }
    let res = '', pend = false;
    for (let i = parts.length - 1; i >= 0; i--) {
      const sec = parts[i];
      if (sec === 0) { if (res) pend = true; continue; }
      if (res && (pend || sec < 1000)) res += '零';
      pend = false; res += secToCn(sec) + secs[i];
    }
    return res + '元整';
  }
  function parseDate(s) {
    s = String(s ?? '').trim(); let y, mo, d;
    const m = s.match(/^(\d{2,4})\D+(\d{1,2})\D+(\d{1,2})/);
    if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; }
    else if (/^\d{8}$/.test(s)) { y = +s.slice(0, 4); mo = +s.slice(4, 6); d = +s.slice(6); }
    else if (/^\d{7}$/.test(s)) { y = +s.slice(0, 3); mo = +s.slice(3, 5); d = +s.slice(5); }
    else return null;
    if (y < 1000) y += 1911;
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    return { y, m: mo, d };
  }
  const pad2 = x => String(x).padStart(2, '0');
  function today() { const d = new Date(); return `${d.getFullYear()}/${pad2(d.getMonth() + 1)}/${pad2(d.getDate())}`; }
  function evalFormula(expr, vals) {
    let any = false;
    let e = String(expr).replace(/\{([^}]+)\}/g, (_, k) => {
      const n = parseNum(vals[k.trim()]);
      if (!isNaN(n)) { any = true; return '(' + n + ')'; }
      return '0';
    });
    if (!any) return '';
    const tk = e.match(/\d+(?:\.\d+)?(?:e[+-]?\d+)?|ROUND|FLOOR|[-+*/()]|\S/gi) || [];
    let i = 0;
    const peek = () => tk[i], next = () => tk[i++];
    const sum = () => { let v = prod(); while (peek() === '+' || peek() === '-') { const op = next(), r = prod(); v = op === '+' ? v + r : v - r; } return v; };
    const prod = () => { let v = unit(); while (peek() === '*' || peek() === '/') { const op = next(), r = unit(); v = op === '*' ? v * r : v / r; } return v; };
    const unit = () => {
      const t = next();
      if (t === '-') return -unit();
      if (t === '+') return unit();
      if (t === '(') { const v = sum(); if (next() !== ')') throw 0; return v; }
      if (/^(ROUND|FLOOR)$/i.test(t || '')) { if (next() !== '(') throw 0; const v = sum(); if (next() !== ')') throw 0; return /round/i.test(t) ? Math.round(v) : Math.floor(v); }
      if (t != null && /^\d/.test(t)) return parseFloat(t);
      throw 0;
    };
    try { const r = sum(); if (i !== tk.length) throw 0; return isFinite(r) ? String(Math.round(r * 100) / 100) : ''; }
    catch (err) { return '#公式錯誤'; }
  }

  /* ---------- 欄位 ---------- */
  function normColumns(t) {
    t.columns = (t.columns || []).map(c => ({
      name: c.name, kind: c.kind || (c.formula ? 'formula' : 'input'),
      formula: c.formula || '', def: c.def || '', party: c.party || ''
    }));
    return t;
  }
  function defaultValue(c) { return c.def === '今天' ? today() : (c.def || ''); }
  function blankRow(t) { const o = {}; t.columns.forEach(c => { if (c.kind === 'input' && c.def) o[c.name] = defaultValue(c); }); return o; }
  function rowVals(t, row) {
    const v = {}; row = row || {};
    t.columns.forEach(c => { if (c.kind !== 'formula') v[c.name] = row[c.name] ?? ''; });
    t.columns.forEach(c => { if (c.kind === 'formula') v[c.name] = evalFormula(c.formula, v); });
    return v;
  }
  function fmt(f, raw) {
    const s = String(raw ?? '').trim(); if (!s) return '';
    switch (f.tf) {
      case 'number': return fmtNum(s);
      case 'upper': { const n = parseNum(s); return isNaN(n) ? s : cnUpper(n); }
      case 'rocY': case 'adY': case 'm': case 'd': case 'rocDate': case 'rocSlash': {
        const d = parseDate(s); if (!d) return s;
        const r = d.y - 1911;
        return String({ rocY: r, adY: d.y, m: d.m, d: d.d, rocDate: `${r}年${d.m}月${d.d}日`, rocSlash: `${r}/${pad2(d.m)}/${pad2(d.d)}` }[f.tf]);
      }
      case 'match': return (!f.matchVal || s === f.matchVal) ? (f.checkChar || 'V') : '';
      case 'check': return /^(0|否|n|no|false)$/i.test(s) ? '' : (f.checkChar || 'V');
      default: return s;
    }
  }
  function cellValues(f, raw) {
    const n = Math.max(0, f.cells | 0), arr = Array(n).fill(''); let over = false;
    const s = String(raw ?? '').trim();
    if (!s) return { arr, over };
    if (f.tf === 'chars') {
      const ch = [...s.replace(/\s/g, '')]; over = ch.length > n;
      ch.slice(0, n).forEach((c, i) => arr[i] = c);
    } else {
      const num = parseNum(s); if (isNaN(num)) return { arr, over: true };
      let dg = [...String(Math.round(Math.abs(num)))];
      if (f.tf === 'digitsUpper') dg = dg.map(c => UPPER[+c]);
      over = dg.length > n;
      const off = Math.max(0, n - dg.length);
      dg.slice(-n).forEach((c, i) => arr[off + i] = c);
      if (f.head && dg.length < n) arr[off - 1] = f.head;
    }
    return { arr, over };
  }
  function overflowFields(t, vals) {
    return t.fields.filter(f => CELL_TF.includes(f.tf) && cellValues(f, vals[f.src]).over).map(f => f.src);
  }

  /* ---------- 組版 ---------- */
  function fieldEl(doc, f, vals, design) {
    const raw = vals[f.src];
    const el = doc.createElement('div');
    el.className = 'fld';
    el.style.left = f.x + 'mm'; el.style.top = f.y + 'mm'; el.style.fontSize = f.fs + 'pt';
    if (f.bold) el.style.fontWeight = '700';
    if (CELL_TF.includes(f.tf)) {
      const { arr, over } = cellValues(f, raw);
      el.classList.add('cells');
      arr.forEach(c => { const s = doc.createElement('span'); s.style.width = f.cellW + 'mm'; s.textContent = c; el.appendChild(s); });
      if (over && design !== 'print') el.classList.add('over');
      if (design === true && arr.every(c => !c)) { el.classList.add('ph'); el.dataset.label = f.src; el.style.height = '1em'; }
    } else {
      let t = fmt(f, raw);
      if (t && f.tf !== 'match' && f.tf !== 'check') t = (f.prefix || '') + t + (f.suffix || '');
      if (!t && design === true) { t = f.tf === 'match' || f.tf === 'check' ? (f.checkChar || 'V') : '〔' + f.src + '〕'; el.classList.add('ph'); }
      el.textContent = t;
      if (f.w > 0) {
        el.style.width = f.w + 'mm'; el.style.textAlign = f.align;
        if (f.shrink) { el.dataset.shrink = '1'; el.dataset.fs = f.fs; }
      } else if (f.align === 'right') el.style.transform = 'translateX(-100%)';
      else if (f.align === 'center') el.style.transform = 'translateX(-50%)';
    }
    return el;
  }
  function fitAll(rootEl) {
    rootEl.querySelectorAll('.fld[data-shrink]').forEach(el => {
      el.style.fontSize = el.dataset.fs + 'pt';
      const cw = el.clientWidth, sw = el.scrollWidth;
      if (cw > 0 && sw > cw + 0.5) el.style.fontSize = Math.max(+el.dataset.fs * 0.45, +el.dataset.fs * cw / sw * 0.97) + 'pt';
    });
  }
  /* rotate：單據放入印表機時旋轉的角度（順時針）。o.cal 的位移與比例以單據本身的座標計算。 */
  function pageDims(t, rotate) { return (rotate || 0) % 180 ? { w: t.h, h: t.w } : { w: t.w, h: t.h }; }
  function buildPage(doc, t, vals, o = {}) {
    const rot = o.rotate || 0, W = t.w, H = t.h, P = pageDims(t, rot);
    const pg = doc.createElement('div'); pg.className = 'pg';
    pg.style.width = P.w + 'mm'; pg.style.height = (o.print ? P.h - 0.3 : P.h) + 'mm';
    const rd = doc.createElement('div'); rd.className = 'rot';
    rd.style.width = W + 'mm'; rd.style.height = H + 'mm';
    rd.style.transform = { 0: 'none', 90: `translate(${H}mm,0) rotate(90deg)`, 180: `translate(${W}mm,${H}mm) rotate(180deg)`, 270: `translate(0,${W}mm) rotate(-90deg)` }[rot] || 'none';
    const c = o.cal || {};
    const inner = doc.createElement('div'); inner.className = 'pgc' + (o.bold ? ' heavy' : '');
    inner.style.transform = `translate(${c.dx || 0}mm,${c.dy || 0}mm) scale(${(c.sx || 100) / 100},${(c.sy || 100) / 100})`;
    inner.style.fontFamily = fontStack(t.font);
    if (o.bg && t.bg) { const im = doc.createElement('img'); im.src = t.bg; im.className = 'bgp'; im.style.opacity = o.bgOp ?? 1; inner.appendChild(im); }
    if (o.extra) inner.insertAdjacentHTML('beforeend', o.extra);
    (t.fields || []).forEach(f => inner.appendChild(fieldEl(doc, f, vals, o.print ? 'print' : false)));
    rd.appendChild(inner); pg.appendChild(rd);
    return pg;
  }
  const PAGE_CSS = `
.pg{position:relative;overflow:hidden;background:#fff;color:#000}
.rot{position:absolute;left:0;top:0;transform-origin:0 0}
.pgc{position:absolute;left:0;top:0;width:100%;height:100%;transform-origin:0 0}
.pgc img.bgp{position:absolute;left:0;top:0;width:100%;height:100%}
.fld{position:absolute;white-space:nowrap;line-height:1;color:#000}
.cells{display:flex}
.cells span{display:block;flex:none;text-align:center}
.heavy .fld{font-weight:700;-webkit-text-stroke:.25px #000}`;
  function printDocument(pagesHtml, pw, ph) {
    return `<!doctype html><html><head><meta charset="utf-8"><style>${PAGE_CSS}
html,body{margin:0;padding:0;background:#fff}
.pg{break-after:page;page-break-after:always;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.pg:last-child{break-after:auto;page-break-after:auto}
@page{size:${pw}mm ${ph}mm;margin:0}</style></head><body>${pagesHtml}</body></html>`;
  }
  function calibrationSvg(t) {
    const W = t.w, H = t.h;
    let g = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}mm" height="${H}mm" viewBox="0 0 ${W} ${H}" style="position:absolute;left:0;top:0;overflow:visible" font-family="Microsoft JhengHei, PingFang TC, Noto Sans CJK TC, sans-serif">`;
    g += `<rect x="0.2" y="0.2" width="${W - 0.4}" height="${H - 0.4}" fill="none" stroke="#000" stroke-width="0.4"/>`;
    for (let x = 10; x < W; x += 10) g += `<line x1="${x}" y1="0" x2="${x}" y2="${H}" stroke="#000" stroke-width="0.12" stroke-dasharray="0.6 1.4"/>`;
    for (let y = 10; y < H; y += 10) g += `<line x1="0" y1="${y}" x2="${W}" y2="${y}" stroke="#000" stroke-width="0.12" stroke-dasharray="0.6 1.4"/>`;
    for (let x = 0; x <= W; x++) g += `<line x1="${x}" y1="0" x2="${x}" y2="${x % 10 ? 1.5 : (x % 50 ? 3 : 4.5)}" stroke="#000" stroke-width="0.2"/>`;
    for (let y = 0; y <= H; y++) g += `<line x1="0" y1="${y}" x2="${y % 10 ? 1.5 : (y % 50 ? 3 : 4.5)}" y2="${y}" stroke="#000" stroke-width="0.2"/>`;
    for (let x = 10; x < W; x += 10) g += `<text x="${x}" y="7.5" font-size="2.6" text-anchor="middle">${x}</text>`;
    for (let y = 10; y < H; y += 10) g += `<text x="5.5" y="${y + 0.9}" font-size="2.6">${y}</text>`;
    const cross = (x, y, lbl, dir) => `<line x1="${x - 8}" y1="${y}" x2="${x + 8}" y2="${y}" stroke="#000" stroke-width="0.35"/><line x1="${x}" y1="${y - 8}" x2="${x}" y2="${y + 8}" stroke="#000" stroke-width="0.35"/><circle cx="${x}" cy="${y}" r="2.5" fill="none" stroke="#000" stroke-width="0.3"/><text x="${x + dir * 4}" y="${y - 3}" font-size="3" text-anchor="${dir > 0 ? 'start' : 'end'}">${lbl}</text>`;
    g += cross(20, 20, '左上 (20, 20)', 1) + cross(W - 20, H - 20, `右下 (${W - 20}, ${H - 20})`, -1);
    g += `<text x="${W / 2}" y="${H / 2}" font-size="4" text-anchor="middle">校正頁　${esc(t.name)}　${W} × ${H} mm</text>`;
    g += `<text x="${W / 2}" y="${H / 2 + 6}" font-size="3" text-anchor="middle">外框若有缺邊，表示該側超出印表機可列印範圍</text></svg>`;
    return g;
  }

  /* ---------- 單據號碼 ---------- */
  function parseSerialStart(s) {
    const m = String(s || '').trim().match(/^(.*?)(\d+)$/);
    if (!m) return null;
    return { prefix: m[1], start: +m[2], width: m[2].length };
  }
  const serialStr = (b, i) => b.prefix + String(b.start + i).padStart(b.width, '0');

  /* ---------- 內建範本（座標為示意，請用掃描圖對位） ---------- */
  function F(src, tf, x, y, o = {}) {
    return Object.assign({ id: uid(), src, tf, x, y, fs: 12, w: 0, align: 'left', cells: 0, cellW: 6,
      head: '', prefix: '', suffix: '', matchVal: '', checkChar: 'V', bold: false, shrink: true }, o);
  }
  const C = (name, o = {}) => Object.assign({ name, kind: 'input', formula: '', def: '', party: '' }, o);
  const dateF = (x, y) => [F('日期', 'rocY', x, y), F('日期', 'm', x + 16, y), F('日期', 'd', x + 28, y)];
  function itemCols(n) { const c = []; for (let i = 1; i <= n; i++) c.push(C('品名' + i), C('數量' + i), C('單價' + i), C('金額' + i, { kind: 'formula', formula: `{數量${i}}*{單價${i}}` })); return c; }
  function itemFields(n, y0, step) {
    const f = []; for (let i = 1; i <= n; i++) {
      const y = y0 + (i - 1) * step;
      f.push(F('品名' + i, 'text', 12, y, { w: 68, fs: 11 }), F('數量' + i, 'number', 84, y, { w: 18, align: 'right', fs: 11 }),
        F('單價' + i, 'number', 104, y, { w: 24, align: 'right', fs: 11 }), F('金額' + i, 'number', 132, y, { w: 30, align: 'right', fs: 11 }));
    } return f;
  }
  const sumF = n => Array.from({ length: n }, (_, i) => `{金額${i + 1}}`).join('+');
  /* 銀行單據：華南、聯邦帳號皆為 12 碼。欄位位置為示意，需以空白單據掃描圖對位。 */
  function legacyBankSlips(code, bank) {   // 1.1 版的示意版型，只用來判斷舊版型是否未經修改
    const acct = { cells: 12, cellW: 7 };
    return [
      { id: code + '-deposit', name: bank + ' 存款憑條', bank, w: 190, h: 95, font: 'kai', bg: null, bgOp: .5,
        columns: [C('日期', { def: '今天' }), C('代號', { party: 'code' }), C('帳號', { party: 'account' }), C('戶名', { party: 'name' }), C('金額'), C('存款人'), C('電話'), C('備註')],
        fields: [...dateF(128, 10), F('帳號', 'chars', 38, 22, acct), F('戶名', 'text', 38, 33, { w: 110, fs: 14 }),
          F('金額', 'digitsUpper', 38, 46, { cells: 9, cellW: 12, fs: 14 }), F('金額', 'upper', 38, 58, { w: 100, prefix: '新臺幣' }),
          F('金額', 'number', 140, 58, { w: 40, align: 'right', prefix: '$', fs: 13 }),
          F('存款人', 'text', 38, 70, { w: 60 }), F('電話', 'text', 120, 70, { w: 50 }), F('備註', 'text', 38, 81, { w: 120, fs: 10 })],
        sample: { 日期: '2026/11/26', 帳號: '123456789012', 戶名: '國立○○大學', 金額: '125800', 存款人: '王小明', 電話: '02-2345-6789' } },
      { id: code + '-withdraw', name: bank + ' 取款憑條', bank, w: 190, h: 95, font: 'kai', bg: null, bgOp: .5,
        columns: [C('日期', { def: '今天' }), C('代號', { party: 'code' }), C('帳號', { party: 'account' }), C('戶名', { party: 'name' }), C('金額'), C('備註')],
        fields: [...dateF(128, 10), F('帳號', 'chars', 38, 22, acct), F('戶名', 'text', 38, 33, { w: 110, fs: 14 }),
          F('金額', 'digitsUpper', 38, 46, { cells: 9, cellW: 12, fs: 14 }), F('金額', 'upper', 38, 58, { w: 100, prefix: '新臺幣' }),
          F('金額', 'number', 140, 58, { w: 40, align: 'right', prefix: '$', fs: 13 }), F('備註', 'text', 38, 78, { w: 120, fs: 10 })],
        sample: { 日期: '2026/11/26', 帳號: '123456789012', 戶名: '國立○○大學', 金額: '20000' } },
      { id: code + '-remit', name: bank + ' 匯款申請書', bank, w: 210, h: 110, font: 'kai', bg: null, bgOp: .5,
        columns: [C('日期', { def: '今天' }), C('受款人代號', { party: 'code' }), C('收款銀行', { party: 'bank' }), C('收款分行', { party: 'branch' }),
          C('收款行代號', { party: 'bankCode' }), C('收款帳號', { party: 'account' }), C('收款人戶名', { party: 'name' }), C('金額'),
          C('匯款人'), C('匯款人帳號'), C('匯款人電話'), C('匯款人地址'), C('附言')],
        fields: [...dateF(150, 10), F('收款銀行', 'text', 35, 20, { w: 60 }), F('收款分行', 'text', 100, 20, { w: 45 }),
          F('收款行代號', 'chars', 155, 20, { cells: 7, cellW: 6 }), F('收款帳號', 'chars', 35, 30, { cells: 16, cellW: 6 }),
          F('收款人戶名', 'text', 35, 40, { w: 140, fs: 14 }),
          F('金額', 'digitsUpper', 35, 52, { cells: 10, cellW: 11, fs: 14 }), F('金額', 'upper', 35, 64, { w: 110, prefix: '新臺幣' }),
          F('金額', 'number', 155, 64, { w: 45, align: 'right', prefix: '$' }), F('匯款人', 'text', 35, 75, { w: 70 }),
          F('匯款人帳號', 'chars', 115, 75, { cells: 12, cellW: 6 }), F('匯款人電話', 'text', 35, 85, { w: 60 }),
          F('匯款人地址', 'text', 100, 85, { w: 100, fs: 10 }), F('附言', 'text', 35, 96, { w: 165, fs: 10 })],
        sample: { 日期: '2026/11/26', 收款銀行: '臺灣銀行', 收款分行: '公館分行', 收款行代號: '0040093', 收款帳號: '009001234567',
          收款人戶名: '○○股份有限公司', 金額: '36500', 匯款人: '國立○○大學', 匯款人帳號: '123456789012', 匯款人電話: '02-1234-5678', 附言: '發票 AB12345678' } }
    ];
  }
  const BANK_LAYOUT = 'scan-2026-11-26';
  function bankList() {
    if (typeof root.bankTemplates === 'function') return root.bankTemplates();
    if (typeof require === 'function') { try { return require('./banks.js')(); } catch (e) {} }
    return [];
  }
  const layoutSig = t => (t.fields || []).map(f => `${f.src}@${f.x},${f.y}`).join('|');
  function presets() {
    return [
      ...bankList(),
      { id: 'inv3', name: '三聯式統一發票（手開）', w: 190, h: 127, font: 'kai', bg: null, bgOp: .5,
        columns: [C('發票號碼', { kind: 'serial' }), C('日期', { def: '今天' }), C('買受人代號', { party: 'code' }), C('買受人', { party: 'name' }),
          C('統一編號', { party: 'taxId' }), C('地址', { party: 'address' }), ...itemCols(5),
          C('銷售額合計', { kind: 'formula', formula: sumF(5) }), C('營業稅', { kind: 'formula', formula: 'ROUND({銷售額合計}*0.05)' }),
          C('總計', { kind: 'formula', formula: '{銷售額合計}+{營業稅}' }), C('課稅別', { def: '應稅' })],
        fields: [...dateF(100, 12), F('買受人', 'text', 30, 22, { w: 90 }), F('統一編號', 'chars', 135, 21, { cells: 8, cellW: 6 }),
          F('地址', 'text', 30, 30, { w: 150, fs: 10 }), ...itemFields(5, 45, 7),
          F('銷售額合計', 'number', 132, 82, { w: 30, align: 'right' }), F('營業稅', 'number', 132, 89, { w: 30, align: 'right' }),
          F('課稅別', 'match', 60, 89, { matchVal: '應稅' }), F('課稅別', 'match', 75, 89, { matchVal: '零稅率' }), F('課稅別', 'match', 90, 89, { matchVal: '免稅' }),
          F('總計', 'number', 132, 96, { w: 30, align: 'right' }), F('總計', 'digitsUpper', 40, 108, { cells: 8, cellW: 11, fs: 13 })],
        sample: { 日期: '115/11/07', 買受人: '○○科技股份有限公司', 統一編號: '12345678', 地址: '臺北市○○區○○路1號',
          品名1: '研習講義印製', 數量1: '120', 單價1: '85', 品名2: '場地清潔費', 數量2: '1', 單價2: '3000', 課稅別: '應稅' } },
      { id: 'inv2', name: '二聯式統一發票（手開）', w: 190, h: 127, font: 'kai', bg: null, bgOp: .5,
        columns: [C('發票號碼', { kind: 'serial' }), C('日期', { def: '今天' }), C('買受人代號', { party: 'code' }), C('買受人', { party: 'name' }),
          ...itemCols(5), C('總計', { kind: 'formula', formula: sumF(5) })],
        fields: [...dateF(100, 12), F('買受人', 'text', 30, 22, { w: 100 }), ...itemFields(5, 40, 7),
          F('總計', 'number', 132, 82, { w: 30, align: 'right' }), F('總計', 'digitsUpper', 40, 100, { cells: 8, cellW: 11, fs: 13 })],
        sample: { 日期: '2026/11/07', 買受人: '王小明', 品名1: '文具一批', 數量1: '1', 單價1: '1250' } }
    ];
  }

  const Core = { MM, UPPER, uid, r1, esc, FONTS, fontStack, TF, CELL_TF, PARTY_FIELDS, parseNum, fmtNum, cnUpper, parseDate, today, pad2,
    evalFormula, normColumns, defaultValue, blankRow, rowVals, fmt, cellValues, overflowFields, fieldEl, fitAll, pageDims, buildPage,
    PAGE_CSS, printDocument, calibrationSvg, parseSerialStart, serialStr, F, presets, legacyBankSlips, layoutSig, BANK_LAYOUT };
  if (typeof module !== 'undefined' && module.exports) module.exports = Core; else root.Core = Core;
})(typeof window !== 'undefined' ? window : globalThis);
