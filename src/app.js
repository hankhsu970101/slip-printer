'use strict';
/* 單據套印工具：畫面 */
const { MM, uid, r1, esc, FONTS, fontStack, TF, CELL_TF, PARTY_FIELDS, parseNum, fmtNum, cnUpper, pad2,
  normColumns, defaultValue, blankRow, rowVals, overflowFields, fieldEl, fitAll, pageDims, buildPage, PAGE_CSS,
  printDocument, calibrationSvg, parseSerialStart, serialStr, F, presets } = Core;
const $ = s => document.querySelector(s);
const view = $('#view');
const KIND_LABEL = { input: '輸入', formula: '自動計算', serial: '單據號碼' };

const ST = {
  info: null, local: {}, templates: [], parties: [], printers: null, tab: 'single',
  drafts: {}, forms: {}, count: {}, dirty: new Map(), partyDirty: new Map(), syncedAt: null, syncErr: '',
  recMonth: '', recTpl: '', recQ: '', openRec: '', partyQ: '', partySel: new Set(), showPv: false
};

/* ---------- 小工具 ---------- */
let toastT;
function toast(msg, ms = 3600) { const el = $('#toast'); el.textContent = msg; el.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove('on'), ms); }
function fail(e) { console.error(e); toast('發生錯誤：' + (e && e.message || e), 7000); }
const timers = new Map();
function later(key, fn, ms) { clearTimeout(timers.get(key)); timers.set(key, setTimeout(() => { timers.delete(key); fn(); }, ms)); }
const b64ToBytes = b64 => Uint8Array.from(atob(b64), c => c.charCodeAt(0));
const monthOf = d => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
function fmtTime(iso) { const d = new Date(iso); return `${d.getFullYear()}/${pad2(d.getMonth() + 1)}/${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`; }
const userName = () => ST.local.userName || ST.info.osUser;
function ask(title, value = '', desc = '') {
  return new Promise(res => {
    const d = $('#dlgAsk'), inp = d.querySelector('[data-inp]');
    d.querySelector('h3').textContent = title; d.querySelector('[data-desc]').textContent = desc;
    inp.value = value; d.showModal(); inp.select();
    const done = v => { d.close(); res(v); };
    d.querySelector('[data-ok]').onclick = () => done(inp.value.trim() || null);
    d.querySelector('[data-cancel]').onclick = () => done(null);
    inp.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); done(inp.value.trim() || null); } };
    d.oncancel = () => res(null);
  });
}

/* ---------- 本機設定 ---------- */
function saveLocal() { later('local', () => api.setLocal(ST.local).catch(fail), 300); }
const tpl = () => ST.templates.find(t => t.id === ST.local.active) || ST.templates[0];
function pset(t) {
  const all = ST.local.pset || (ST.local.pset = {});
  return all[t.id] || (all[t.id] = { printer: '', paper: 'custom', rotate: 0, copies: 1, dialog: false, bold: true });
}
function cal(t) {
  const all = ST.local.calib || (ST.local.calib = {}), k = t.id + '|' + (pset(t).printer || '');
  return all[k] || (all[k] = { dx: 0, dy: 0, sx: 100, sy: 100 });
}
const printerLabel = name => name || (ST.info && ST.info.web ? '列印對話框選擇的印表機' : '系統預設印表機');
async function loadPrinters() { try { ST.printers = await api.printers(); } catch (e) { ST.printers = []; } }

/* ---------- 版型、草稿、往來對象 ---------- */
function sortT() { ST.templates.sort((a, b) => (a.order || 0) - (b.order || 0) || a.name.localeCompare(b.name, 'zh-Hant')); }
function saveTpl(t, ms = 500) {
  ST.dirty.set(t.id, Date.now() + 60000);
  later('tpl:' + t.id, async () => {
    try { const r = await api.put('templates', t); t.updatedAt = r.updatedAt; t.updatedBy = r.updatedBy; } catch (e) { fail(e); }
    ST.dirty.set(t.id, Date.now() + 4000);
  }, ms);
}
async function loadDraft(id) { if (!ST.drafts[id]) ST.drafts[id] = (await api.draftGet(id).catch(() => null)) || []; return ST.drafts[id]; }
const rows = () => ST.drafts[tpl().id] || (ST.drafts[tpl().id] = []);
function saveDraft(t) { later('draft:' + t.id, () => api.draftPut(t.id, ST.drafts[t.id] || []).catch(fail), 300); }

function renderDatalists() {
  $('#dlCode').innerHTML = ST.parties.filter(p => p.code).map(p => `<option value="${esc(p.code)}">${esc(p.name || '')}</option>`).join('');
  $('#dlName').innerHTML = ST.parties.filter(p => p.name).map(p => `<option value="${esc(p.name)}">${esc([p.code, p.bank, p.account].filter(Boolean).join(' '))}</option>`).join('');
}
function findParty(q) {
  q = String(q || '').trim(); if (!q) return null;
  const hit = ST.parties.find(p => p.code === q) || ST.parties.find(p => p.name === q);
  if (hit) return hit;
  const m = ST.parties.filter(p => ((p.code || '') + ' ' + (p.name || '')).includes(q));
  return m.length === 1 ? m[0] : null;
}
function applyParty(t, row, p) { t.columns.forEach(c => { if (c.kind === 'input' && c.party) row[c.name] = p[c.party] || ''; }); }
function savePartySoon(p) {
  ST.partyDirty.set(p.id, Date.now() + 60000);
  later('party:' + p.id, async () => {
    try { const r = await api.put('parties', p); p.updatedAt = r.updatedAt; p.updatedBy = r.updatedBy; } catch (e) { fail(e); }
    ST.partyDirty.set(p.id, Date.now() + 4000);
  }, 600);
}
async function upsertParties(t, valsList) {
  const codeCol = t.columns.find(c => c.party === 'code'), nameCol = t.columns.find(c => c.party === 'name');
  if (!nameCol) return;
  for (const v of valsList) {
    const name = String(v[nameCol.name] || '').trim(); if (!name) continue;
    const code = codeCol ? String(v[codeCol.name] || '').trim() : '';
    let p = code ? ST.parties.find(x => x.code === code) : (ST.parties.find(x => x.name === name && !x.code) || ST.parties.find(x => x.name === name));
    const patch = {};
    t.columns.forEach(c => { const val = String(v[c.name] ?? '').trim(); if (c.party && val) patch[c.party] = val; });
    if (!p) { p = { id: uid() }; PARTY_FIELDS.forEach(([k]) => p[k] = ''); Object.assign(p, patch); ST.parties.push(p); }
    else if (Object.entries(patch).every(([k, val]) => p[k] === val)) continue;
    else Object.assign(p, patch);
    try { const r = await api.put('parties', p); p.updatedAt = r.updatedAt; } catch (e) { fail(e); }
  }
  renderDatalists();
}

/* ---------- 與共用資料夾同步 ---------- */
let dragging = false;
function quiet() {
  const a = document.activeElement;
  return !(a && view.contains(a) && /INPUT|TEXTAREA|SELECT/.test(a.tagName)) && !dragging && !document.querySelector('dialog[open]');
}
async function refresh(noRender) {
  if (!ST.local.dataDir) return;
  try {
    const [ts, ps, ss] = await Promise.all([api.list('templates'), api.list('parties'), api.list('sets')]);
    const now = Date.now();
    const keepT = new Map(ST.templates.filter(t => (ST.dirty.get(t.id) || 0) > now).map(t => [t.id, t]));
    const nextT = ts.map(t => keepT.get(t.id) || normColumns(t));
    keepT.forEach((t, id) => { if (!nextT.some(x => x.id === id)) nextT.push(t); });
    const keepP = new Map(ST.parties.filter(p => (ST.partyDirty.get(p.id) || 0) > now).map(p => [p.id, p]));
    const nextP = ps.map(p => keepP.get(p.id) || p);
    keepP.forEach((p, id) => { if (!nextP.some(x => x.id === id)) nextP.push(p); });
    const sig = arr => arr.map(x => x.id + ':' + (x.updatedAt || '')).sort().join('|');
    const changedT = sig(nextT) !== sig(ST.templates), changedP = sig(nextP) !== sig(ST.parties);
    const changedS = sig(ss) !== sig(ST.sets || []);
    ST.templates = nextT; sortT(); ST.parties = nextP; ST.sets = ss;
    ST.syncedAt = new Date(); ST.syncErr = '';
    if (changedP) renderDatalists();
    renderHeader();
    if (!noRender && (changedT || (changedP && ST.tab === 'parties') || (changedS && ST.tab === 'monthly')) && quiet() && ST.booted) await RENDER[ST.tab]();
  } catch (e) { ST.syncErr = e.message; renderHeader(); }
}
/* 1.2：以掃描檔量測的銀行版型取代 1.1 的示意版型（只取代沒被修改過的） */
async function upgradeBankTemplates() {
  const legacy = new Map([...Core.legacyBankSlips('hn', '華南銀行'), ...Core.legacyBankSlips('ub', '聯邦銀行')].map(t => [t.id, Core.layoutSig(t)]));
  const pristine = t => !t.layout && !t.bg && legacy.get(t.id) === Core.layoutSig(t);
  const banks = presets().filter(t => t.layout === Core.BANK_LAYOUT);
  let added = 0, kept = [];
  for (const p of banks) {
    const e = ST.templates.find(t => t.id === p.id);
    if (!e || (e.layout !== p.layout && pristine(e))) { await api.put('templates', p); added++; }
    else if (e.layout !== p.layout) kept.push(e.name);
  }
  for (const id of ['ub-deposit', 'ub-withdraw']) { const e = ST.templates.find(t => t.id === id); if (e && pristine(e)) await api.del('templates', id); }
  await refresh(true);
  if (!ST.templates.some(t => t.id === ST.local.active)) ST.local.active = ST.templates[0] && ST.templates[0].id;
  ST.local.seedLayout = Core.BANK_LAYOUT; saveLocal();
  if (added) toast(`已加入依掃描檔對位的銀行版型 ${added} 個` + (kept.length ? `；${kept.join('、')}已被調整過，予以保留` : ''), 7000);
}
async function seedPresets() {
  const list = presets();
  for (let i = 0; i < list.length; i++) { list[i].order = i + 1; await api.put('templates', list[i]); }
}

/* ---------- 頁首與分頁 ---------- */
function renderHeader() {
  const t = tpl();
  const groups = [];
  ST.templates.forEach(x => { const g = x.bank || '其他單據'; let e = groups.find(y => y[0] === g); if (!e) groups.push(e = [g, []]); e[1].push(x); });
  $('#tplSel').innerHTML = groups.map(([g, list]) => `<optgroup label="${esc(g)}">${list.map(x => `<option value="${x.id}" ${t && x.id === t.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</optgroup>`).join('');
  $('#chipPrinter').textContent = t ? '印表機：' + printerLabel(pset(t).printer) : '';
  $('#chipUser').textContent = userName();
  const chip = $('#chipData'), d = ST.syncedAt;
  chip.textContent = ST.syncErr ? '資料夾無法讀取'
    : (ST.local.dataMode === 'shared' ? '共用資料夾' : '本機資料夾') + (d ? `｜${pad2(d.getHours())}:${pad2(d.getMinutes())} 已更新` : '');
  chip.classList.toggle('bad', !!ST.syncErr);
  chip.title = (ST.local.dataDir || '') + (ST.syncErr ? '\n' + ST.syncErr : '');
}
const RENDER = { single: renderSingle, batch: renderBatch, records: renderRecords, parties: renderParties, design: renderDesign, printer: renderPrinter, settings: renderSettings };
async function go(tab) {
  ST.tab = tab; ST.local.tab = tab; saveLocal();
  document.querySelectorAll('#tabs button').forEach(b => b.setAttribute('aria-selected', b.dataset.tab === tab));
  try { await refresh(true); if (tpl()) await loadDraft(tpl().id); await RENDER[tab](); } catch (e) { fail(e); }
}
function noTemplate() {
  view.innerHTML = `<div class="card" style="max-width:560px"><h2>還沒有任何版型</h2><p>可以先補回內建的存款單、提款單、匯款單和手開發票範本，再依自己的單據調整。</p><button class="btn pri" data-a="restore">補回內建範本</button></div>`;
}

/* ---------- 列印 ---------- */
let busy = false;
function scaledPage(t, vals, maxW, o = {}, maxH = 1e9) {
  const P = pageDims(t, o.rotate || 0), s = Math.min(1.6, maxW / (P.w * MM), maxH / (P.h * MM));
  const sc = document.createElement('div'); sc.className = 'pvscale';
  sc.style.width = P.w * MM * s + 'px'; sc.style.height = P.h * MM * s + 'px';
  const pg = buildPage(document, t, vals, o); pg.style.transform = `scale(${s})`;
  sc.appendChild(pg);
  return { sc, pg };
}
function pagesHtml(t, pages, o = {}) {
  const ps = pset(t), c = cal(t), root = $('#printRoot');
  root.innerHTML = '';
  pages.forEach(p => root.appendChild(buildPage(document, p.t || t, p.vals || {}, { cal: c, bold: ps.bold, rotate: ps.rotate, bg: o.bg, bgOp: 1, print: true, extra: p.extra })));
  fitAll(root);
  const P = pageDims(t, ps.rotate), html = printDocument(root.innerHTML, P.w, P.h);
  root.innerHTML = '';
  return html;
}
async function sendToPrinter(t, html) {
  const ps = pset(t), P = pageDims(t, ps.rotate);
  let printer = ps.printer;
  if (printer) {
    if (!ST.printers) await loadPrinters();
    if (ST.printers.length && !ST.printers.some(p => p.name === printer)) {
      if (!confirm(`這台電腦找不到印表機「${printer}」。\n要改用系統預設印表機列印嗎？`)) return { printed: false, reason: 'cancelled' };
      printer = '';
    }
  }
  try { return await api.print({ html, w: P.w, h: P.h, printer, paper: ps.paper, copies: ps.copies, dialog: ps.dialog }); }
  catch (e) { return { printed: false, reason: e.message }; }
}
async function serialState(t) {
  const [books, used] = await Promise.all([api.list(`serials/${t.id}/books`), api.list(`serials/${t.id}/used`)]);
  books.sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
  return { books, used };
}
function freeSerials(books, usedSet, n) {
  const out = [];
  for (const b of books) for (let i = 0; i < b.count && out.length < n; i++) { const s = serialStr(b, i); if (!usedSet.has(s)) out.push(s); }
  return out;
}
async function claimSerials(t, n) {
  const sc = t.columns.find(c => c.kind === 'serial');
  const { books, used } = await serialState(t), usedSet = new Set(used.map(u => u.id));
  if (!books.length) {
    return confirm(`「${sc.name}」還沒有登錄號碼。\n按「確定」不帶號碼直接列印，按「取消」先到「套印記錄」登錄號碼。`) ? Array(n).fill('') : null;
  }
  const out = [];
  for (const b of books) {
    for (let i = 0; i < b.count && out.length < n; i++) {
      const s = serialStr(b, i); if (usedSet.has(s)) continue;
      usedSet.add(s);
      if (await api.create(`serials/${t.id}/used`, { id: s, status: 'reserved', by: userName() })) out.push(s);
    }
    if (out.length >= n) break;
  }
  if (out.length < n) {
    await releaseSerials(t, out);
    alert(`號碼不夠用：這次要印 ${n} 張，但只剩 ${out.length} 個號碼。\n請先到「套印記錄」登錄新的號碼。`);
    return null;
  }
  return out;
}
async function releaseSerials(t, list) { for (const s of list) if (s) await api.del(`serials/${t.id}/used`, s).catch(() => {}); }
async function saveRecords(t, valsList, serials, printer, meta) {
  const d = new Date(), m = monthOf(d), batch = valsList.length > 1 ? uid() : '';
  for (let i = 0; i < valsList.length; i++) {
    const rec = { id: `${d.getTime().toString(36)}-${uid()}`, at: d.toISOString(), seq: i + 1, by: userName(), machine: ST.info.machine,
      tid: t.id, tname: t.name, values: valsList[i], serial: serials[i] || '', printer: printer || '', status: 'printed', batch };
    if (meta) Object.assign(rec, { setId: meta.setId, setName: meta.setName, setItem: (meta.itemIds || [])[i] || '' });
    await api.put('records/' + m, rec);
    if (rec.serial) await api.put(`serials/${t.id}/used`, { id: rec.serial, status: 'used', recordId: rec.id, month: m, by: userName() });
  }
  if (ST.local.autoParty !== false) await upsertParties(t, valsList);
}
async function printJob(t, rowList, o = {}) {
  if (busy) return { ok: false };
  busy = true;
  try {
    const ps = pset(t), valsList = rowList.map(r => rowVals(t, r));
    if (!o.test) {
      const warn = [];
      valsList.forEach((v, i) => { const of = overflowFields(t, v); if (of.length) warn.push(`${rowList.length > 1 ? `第 ${i + 1} 張` : '這一張'}：${[...new Set(of)].join('、')}`); });
      if (warn.length && !confirm('以下欄位的位數超過格數，超出的部分不會印出：\n' + warn.slice(0, 12).join('\n') + (warn.length > 12 ? '\n⋯⋯' : '') + '\n\n仍要列印嗎？')) return { ok: false };
    }
    const sc = t.columns.find(c => c.kind === 'serial');
    let serials = [];
    if (sc && !o.test && !o.pdf) {
      serials = await claimSerials(t, valsList.length);
      if (!serials) return { ok: false };
      valsList.forEach((v, i) => { if (serials[i]) v[sc.name] = serials[i]; });
    }
    const P = pageDims(t, ps.rotate), html = pagesHtml(t, valsList.map(v => ({ vals: v })), { bg: o.bg });
    if (o.pdf) {
      const f = await api.pdf({ html, w: P.w, h: P.h, name: `${t.name}.pdf` });
      if (f) toast('已另存 PDF：' + f);
      return { ok: !!f };
    }
    const res = await sendToPrinter(t, html);
    if (!res.printed) {
      await releaseSerials(t, serials);
      toast(/cancel/i.test(res.reason) ? '已取消列印' : '沒有印出：' + (res.reason || '請確認印表機已開啟並連線'), 7000);
      return { ok: false };
    }
    if (!o.test) await saveRecords(t, valsList, serials, ps.printer, o.meta);
    toast(`已送出 ${valsList.length} 張到「${printerLabel(ps.printer)}」` + (serials.filter(Boolean).length ? `，號碼 ${serials[0]}${serials.length > 1 ? '～' + serials[serials.length - 1] : ''}` : ''));
    return { ok: true, serials, valsList };
  } catch (e) { fail(e); return { ok: false }; }
  finally { busy = false; }
}

/* ================= 逐筆套印 ================= */
const upperCols = t => new Set(t.fields.filter(f => f.tf === 'upper' || f.tf === 'digitsUpper').map(f => f.src));
function amountHint(col, val, U) { if (!U.has(col) || String(val ?? '').trim() === '') return ''; const n = parseNum(val); return isNaN(n) ? '' : cnUpper(n); }
function hasInput(t, row) { return t.columns.some(c => c.kind === 'input' && String(row[c.name] ?? '').trim() && String(row[c.name]).trim() !== defaultValue(c)); }
function renderSingle() {
  const t = tpl(); if (!t) return noTemplate();
  const form = ST.forms[t.id] || (ST.forms[t.id] = blankRow(t));
  const v = rowVals(t, form), U = upperCols(t);
  const fields = t.columns.map((c, i) => {
    const nm = esc(c.name);
    if (c.kind === 'formula') return `<label>${nm}</label><div><output data-calc="${nm}">${esc(fmtNum(v[c.name]))}</output><div class="hint" data-hint="${nm}">${esc(amountHint(c.name, v[c.name], U))}</div></div>`;
    if (c.kind === 'serial') return `<label>${nm}</label><div><output class="serial">列印時依登錄的號碼自動帶入</output></div>`;
    const list = c.party === 'code' ? 'dlCode' : c.party === 'name' ? 'dlName' : '';
    return `<label for="sf${i}">${nm}</label><div><input id="sf${i}" data-col="${nm}" ${list ? `list="${list}"` : ''} value="${esc(form[c.name] ?? '')}" autocomplete="off"><div class="hint" data-hint="${nm}">${esc(amountHint(c.name, form[c.name], U))}</div></div>`;
  }).join('');
  view.innerHTML = `<div class="single">
    <section class="card entry">
      <h2>${esc(t.name)}</h2>
      <div class="fields">${fields}</div>
      <div class="actions">
        <button class="btn pri big" id="btnPrint" data-a="printSingle">列印</button>
        <button class="btn" data-a="toBatch">加入批次</button>
        <button class="btn" data-a="clearForm">清除</button>
        <label><input type="checkbox" id="keepForm" ${ST.local.keep ? 'checked' : ''}> 列印後保留輸入資料</label>
      </div>
      <p class="count">${ST.count[t.id] ? `這次已列印 ${ST.count[t.id]} 張` : ''}</p>
      <p class="note">按 Enter 跳到下一欄；最後一欄按 Enter 會移到「列印」，再按一次就印出，也可以隨時按 Ctrl+Enter。輸入代號或名稱會自動帶入往來對象的資料。</p>
    </section>
    <section class="pvwrap"><div class="pvcap"><b>預覽</b><span class="note">印表機：${esc(printerLabel(pset(t).printer))}　淡色底圖不會印出</span></div><div id="singlePv"></div></section>
  </div>`;
  drawSinglePv();
  const first = view.querySelector('.entry input[data-col]');
  if (first) first.focus();
}
function drawSinglePv() {
  const box = $('#singlePv'); if (!box) return;
  const t = tpl(); box.innerHTML = '';
  const { sc, pg } = scaledPage(t, rowVals(t, ST.forms[t.id] || {}), box.clientWidth || 640, { bg: true, bgOp: .35 });
  box.appendChild(sc); fitAll(pg);
}
function updateSingleCalcs(t) {
  const v = rowVals(t, ST.forms[t.id]), U = upperCols(t);
  view.querySelectorAll('.entry output[data-calc]').forEach(o => o.textContent = fmtNum(v[o.dataset.calc]));
  view.querySelectorAll('.entry [data-hint]').forEach(h => h.textContent = amountHint(h.dataset.hint, v[h.dataset.hint], U));
  later('pv', drawSinglePv, 120);
}
function lookupSingle(inp) {
  const t = tpl(), c = t.columns.find(x => x.name === inp.dataset.col);
  if (!c || !['code', 'name'].includes(c.party)) return;
  const p = findParty(inp.value); if (!p) return;
  applyParty(t, ST.forms[t.id], p);
  view.querySelectorAll('.entry input[data-col]').forEach(i => { i.value = ST.forms[t.id][i.dataset.col] ?? ''; });
  updateSingleCalcs(t);
}
async function printSingle() {
  const t = tpl(), form = ST.forms[t.id];
  if (!hasInput(t, form)) { toast('還沒有輸入資料'); return; }
  const r = await printJob(t, [form]);
  if (!r.ok) return;
  ST.count[t.id] = (ST.count[t.id] || 0) + 1;
  if (!ST.local.keep) ST.forms[t.id] = blankRow(t);
  renderSingle();
}

/* ================= 批次套印 ================= */
function batchCell(t, c, r, v) {
  const nm = esc(c.name);
  if (c.kind === 'formula') return `<td class="calc" data-c="${nm}">${esc(fmtNum(v[c.name]))}</td>`;
  if (c.kind === 'serial') return `<td class="calc">${esc(r._serial || '自動')}</td>`;
  const list = c.party === 'code' ? 'dlCode' : c.party === 'name' ? 'dlName' : '';
  return `<td><input data-c="${nm}" ${list ? `list="${list}"` : ''} value="${esc(r[c.name] ?? '')}" autocomplete="off"></td>`;
}
function renderBatch() {
  const t = tpl(); if (!t) return noTemplate();
  const R = rows(), C = t.columns, nSel = R.filter(r => r._sel).length, nDone = R.filter(r => r._printed).length;
  let h = `<div class="toolbar">
    <button class="btn" data-a="addRow">新增一列</button>
    <button class="btn" data-a="paste">從 Excel 貼上</button>
    <button class="btn" data-a="importRows">匯入 Excel 或 CSV</button>
    <button class="btn" data-a="rowTemplate">下載匯入範本</button>
    <button class="btn" data-a="exportRows">匯出 Excel</button>
    <button class="btn" data-a="toSet">存成每月固定</button>
    <button class="btn warn" data-a="delSel">刪除勾選的列</button>
    ${nDone ? `<button class="btn" data-a="clearDone">移除已列印的 ${nDone} 列</button>` : ''}
    <span class="spacer"></span>
    <label class="chk" style="margin:0"><input type="checkbox" id="showPv" ${ST.showPv ? 'checked' : ''}> 顯示預覽</label>
    <button class="btn pri" data-a="printBatch" ${nSel ? '' : 'disabled'}>列印勾選的 ${nSel} 張</button></div>
  <div class="tablewrap"><table class="grid"><thead><tr>
    <th><input type="checkbox" id="selAll" aria-label="全選" ${R.length && nSel === R.length ? 'checked' : ''}></th><th>#</th><th>狀態</th>
    ${C.map(c => `<th>${esc(c.name)}${c.kind !== 'input' ? `<span class="note">（${KIND_LABEL[c.kind]}）</span>` : ''}</th>`).join('')}</tr></thead><tbody>`;
  R.forEach((r, i) => {
    const v = rowVals(t, r);
    h += `<tr data-i="${i}" class="${r._printed ? 'done' : ''}"><td class="c"><input type="checkbox" class="rsel" aria-label="勾選第${i + 1}列" ${r._sel ? 'checked' : ''}></td>
      <td class="c note">${i + 1}</td><td class="c">${r._printed ? `<span class="badge" title="${esc(fmtTime(r._printed))}">已印</span>` : ''}</td>
      ${C.map(c => batchCell(t, c, r, v)).join('')}</tr>`;
  });
  if (!R.length) h += `<tr><td colspan="${C.length + 3}" class="empty">還沒有資料。按「新增一列」逐筆輸入，或在 Excel 複製整批資料後按「從 Excel 貼上」，也可以直接匯入 Excel 檔。</td></tr>`;
  h += `</tbody></table></div>
  <p class="note">日期可輸入 2026/11/07、115/11/07 或 1151107。帳號在 Excel 裡請設成「文字」格式，開頭的 0 才不會不見。印過的列會標示「已印」並取消勾選，避免重複列印。</p>
  <div class="preview" id="batchPv"></div>`;
  view.innerHTML = h;
  drawBatchPv();
}
function drawBatchPv() {
  const box = $('#batchPv'); if (!box) return;
  box.innerHTML = ''; if (!ST.showPv) return;
  const t = tpl(), list = rows().map((r, i) => [r, i]).filter(x => x[0]._sel).slice(0, 8);
  list.forEach(([r, i]) => {
    const w = document.createElement('div'); w.className = 'pvbox'; w.innerHTML = `<div class="cap">第 ${i + 1} 列</div>`;
    const { sc, pg } = scaledPage(t, rowVals(t, r), 330, { bg: true, bgOp: .3 });
    w.appendChild(sc); box.appendChild(w); fitAll(pg);
  });
  if (!list.length) box.innerHTML = '<p class="note">勾選資料後會顯示預覽。</p>';
}
function updateBatchRow(tr) {
  const t = tpl(), r = rows()[+tr.dataset.i], v = rowVals(t, r);
  tr.querySelectorAll('td.calc[data-c]').forEach(td => td.textContent = fmtNum(v[td.dataset.c]));
  tr.querySelectorAll('input[data-c]').forEach(i => { if (document.activeElement !== i) i.value = r[i.dataset.c] ?? ''; });
}
async function printBatch() {
  const t = tpl(), list = rows().filter(r => r._sel);
  if (!list.length) { toast('請先勾選要列印的資料'); return; }
  if (list.some(r => r._printed) && !confirm('勾選的資料裡有已經印過的列，確定要再印一次嗎？')) return;
  const r = await printJob(t, list);
  if (!r.ok) return;
  const now = new Date().toISOString();
  list.forEach((row, i) => { row._sel = false; row._printed = now; row._serial = r.serials[i] || ''; });
  saveDraft(t); renderBatch();
}

/* ---------- 匯入、匯出 ---------- */
function parseDelimited(text) {
  text = text.replace(/^﻿/, '');
  const delim = text.includes('\t') ? '\t' : ',', out = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"' && cur === '') q = true;
    else if (c === delim) { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); out.push(row); row = []; cur = ''; }
    else cur += c;
  }
  if (cur !== '' || row.length) { row.push(cur); out.push(row); }
  return out;
}
function cellText(cell) {
  if (!cell || cell.v == null) return '';
  if (cell.t === 'n' && cell.z && XLSX.SSF.is_date(cell.z)) { const d = XLSX.SSF.parse_date_code(cell.v); return `${d.y}/${pad2(d.m)}/${pad2(d.d)}`; }
  if (cell.t === 'd') { const d = new Date(cell.v); return `${d.getFullYear()}/${pad2(d.getMonth() + 1)}/${pad2(d.getDate())}`; }
  if (cell.t === 'n') return String(cell.v);
  return String(cell.v);
}
async function readTableFile() {
  const f = await api.openFile([{ name: 'Excel 或 CSV', extensions: ['xlsx', 'xls', 'csv', 'txt'] }]);
  if (!f) return null;
  if (/\.xlsx?$/i.test(f.name)) {
    const wb = XLSX.read(f.base64, { type: 'base64', cellNF: true });
    const ws = wb.Sheets[wb.SheetNames[0]]; if (!ws || !ws['!ref']) return [];
    const R = XLSX.utils.decode_range(ws['!ref']), out = [];
    for (let r = R.s.r; r <= R.e.r; r++) { const row = []; for (let c = R.s.c; c <= R.e.c; c++) row.push(cellText(ws[XLSX.utils.encode_cell({ r, c })])); out.push(row); }
    return out;
  }
  const bytes = b64ToBytes(f.base64);
  let text; try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch (e) { text = new TextDecoder('big5').decode(bytes); }
  return parseDelimited(text);
}
function importGrid(grid, mode) {
  const t = tpl();
  grid = (grid || []).filter(r => r.some(c => String(c).trim() !== ''));
  if (!grid.length) { toast('沒有讀到資料'); return; }
  const inputCols = t.columns.filter(c => c.kind === 'input').map(c => c.name);
  const head = grid[0].map(s => String(s).trim()), filled = head.filter(Boolean).length;
  const hits = head.filter(x => t.columns.some(c => c.name === x)).length;
  let map, body;
  if (hits >= Math.max(1, Math.ceil(filled / 2))) { map = head.map(x => inputCols.includes(x) ? x : null); body = grid.slice(1); }
  else { map = inputCols; body = grid; }
  const add = body.map(r => { const o = Object.assign(blankRow(t), { _sel: true }); map.forEach((k, i) => { if (k && r[i] != null && String(r[i]).trim() !== '') o[k] = String(r[i]).trim(); }); return o; });
  ST.drafts[t.id] = mode === 'replace' ? add : rows().concat(add);
  saveDraft(t); renderBatch(); toast(`已匯入 ${add.length} 筆`);
}
async function saveXlsx(name, aoa, sheet = '資料') {
  const ws = XLSX.utils.aoa_to_sheet(aoa), wb = XLSX.utils.book_new();
  ws['!cols'] = (aoa[0] || []).map(h => ({ wch: Math.max(10, String(h).length * 2 + 2) }));
  XLSX.utils.book_append_sheet(wb, ws, sheet);
  const base64 = XLSX.write(wb, { type: 'base64', bookType: 'xlsx' });
  const p = await api.saveFile({ name, base64, filters: [{ name: 'Excel', extensions: ['xlsx'] }] });
  if (p) toast('已儲存：' + p);
}
async function recentRecords(t, n) {
  const months = await api.months(), out = [];
  for (const m of months.slice(0, 3)) { (await api.list('records/' + m)).forEach(r => { if (r.tid === t.id) out.push(r); }); if (out.length >= n) break; }
  return out.sort((a, b) => b.at.localeCompare(a.at)).slice(0, n);
}

/* ================= 套印記錄 ================= */
function recSummary(r) {
  const t = ST.templates.find(x => x.id === r.tid), v = r.values || {};
  const keys = t ? t.columns.filter(c => c.kind !== 'serial').map(c => c.name) : Object.keys(v);
  const parts = [], nameCol = t && t.columns.find(c => c.party === 'name');
  if (nameCol && v[nameCol.name]) parts.push(v[nameCol.name]);
  const amt = keys.find(k => k === '總計' && v[k]) || keys.find(k => /金額$/.test(k) && v[k]);
  if (amt) parts.push('$' + fmtNum(v[amt]));
  keys.forEach(k => { if (parts.length < 3 && v[k] && !/日期|代號/.test(k) && !parts.includes(v[k]) && k !== amt) parts.push(v[k]); });
  return parts.join('｜');
}
async function renderRecords() {
  const months = await api.months(), cur = monthOf(new Date());
  if (!months.includes(cur)) months.unshift(cur);
  if (!months.includes(ST.recMonth)) ST.recMonth = months[0];
  const all = (await api.list('records/' + ST.recMonth)).sort((a, b) => b.at.localeCompare(a.at) || (b.seq || 0) - (a.seq || 0));
  ST.recs = all;
  const t = tpl();
  view.innerHTML = `<div class="split rev"><div>
    <div class="toolbar">
      <label>月份 <select id="recMonth">${months.map(m => `<option ${m === ST.recMonth ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
      <label>版型 <select id="recTpl"><option value="">全部</option>${ST.templates.map(x => `<option value="${x.id}" ${x.id === ST.recTpl ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
      <input id="recQ" placeholder="搜尋名稱、金額、號碼、使用者" value="${esc(ST.recQ)}" style="width:230px">
      <span class="spacer"></span><button class="btn" data-a="exportRecs">匯出 Excel</button>
    </div>
    <div class="tablewrap"><table class="grid fit"><thead><tr><th>時間</th><th>使用者</th><th>版型</th><th>號碼</th><th>內容</th><th>狀態</th><th></th></tr></thead><tbody id="recBody"></tbody></table></div>
    <p class="note">每次列印都會自動記錄。點一下任一列可以看完整內容；「重印」會把資料帶回逐筆套印，確認後再列印。</p>
  </div><div id="serialBox"></div></div>`;
  drawRecRows();
  if (t) drawSerialBox(t);
}
function filteredRecs() {
  const q = ST.recQ.trim();
  return (ST.recs || []).filter(r => (!ST.recTpl || r.tid === ST.recTpl) &&
    (!q || [r.by, r.tname, r.serial, r.machine, ...Object.values(r.values || {})].some(x => String(x || '').includes(q))));
}
function drawRecRows() {
  const body = $('#recBody'); if (!body) return;
  const list = filteredRecs();
  body.innerHTML = list.map(r => {
    const open = ST.openRec === r.id, v = r.values || {};
    return `<tr data-rid="${r.id}" class="${r.status === 'void' ? 'void' : ''}" style="cursor:pointer">
      <td class="t">${fmtTime(r.at)}</td><td class="t">${esc(r.by || '')}</td><td class="t wrap">${esc(r.tname || '')}</td><td class="t">${esc(r.serial || '')}</td>
      <td class="t wrap">${esc(recSummary(r))}</td><td class="c">${r.status === 'void' ? '<span class="badge void">作廢</span>' : ''}</td>
      <td class="c"><button class="btn sm" data-ra="reprint">重印</button> <button class="btn sm" data-ra="toBatch">加入批次</button> <button class="btn sm" data-ra="toSet">加入每月固定</button> <button class="btn sm ${r.status === 'void' ? '' : 'warn'}" data-ra="void">${r.status === 'void' ? '取消作廢' : '作廢'}</button></td></tr>
      ${open ? `<tr class="detail"><td colspan="7"><div class="kv">${Object.entries(v).filter(([, x]) => x !== '').map(([k, x]) => `<div><span>${esc(k)}：</span>${esc(x)}</div>`).join('')}</div>
        <p class="note" style="margin:6px 0 0">電腦：${esc(r.machine || '')}　印表機：${esc(printerLabel(r.printer))}${r.status === 'void' ? `　由 ${esc(r.updatedBy || '')} 作廢` : ''}</p></td></tr>` : ''}`;
  }).join('') || `<tr><td colspan="7" class="empty">這個月份還沒有符合條件的套印記錄。</td></tr>`;
}
async function recAction(act, rid) {
  const r = (ST.recs || []).find(x => x.id === rid); if (!r) return;
  const t = ST.templates.find(x => x.id === r.tid);
  if (act === 'void') {
    if (r.status !== 'void' && !confirm(`把這筆記錄標示為作廢？${r.serial ? `\n號碼 ${r.serial} 會一起標示作廢，不會再被使用。` : ''}`)) return;
    r.status = r.status === 'void' ? 'printed' : 'void';
    await api.put('records/' + monthOf(new Date(r.at)), r);
    if (r.serial) await api.put(`serials/${r.tid}/used`, { id: r.serial, status: r.status === 'void' ? 'void' : 'used', recordId: r.id, month: monthOf(new Date(r.at)), by: userName() });
    drawRecRows(); if (t && t.id === tpl().id) drawSerialBox(t);
    return;
  }
  if (!t) { toast('這筆記錄的版型已經被刪除'); return; }
  const row = {};
  t.columns.forEach(c => { if (c.kind === 'input' && r.values[c.name] != null) row[c.name] = r.values[c.name]; });
  if (act === 'toSet') { await addToSet(t, [row]); return; }
  ST.local.active = t.id; saveLocal(); await loadDraft(t.id);
  if (act === 'reprint') { ST.forms[t.id] = row; renderHeader(); await go('single'); toast('已帶入逐筆套印，確認內容後再列印'); }
  if (act === 'toBatch') { ST.drafts[t.id].push(Object.assign(row, { _sel: true })); saveDraft(t); renderHeader(); toast(`已加入「${t.name}」的批次資料`); }
}
async function drawSerialBox(t) {
  const box = $('#serialBox'); if (!box) return;
  const sc = t.columns.find(c => c.kind === 'serial');
  if (!sc) {
    box.innerHTML = `<div class="card"><h2 class="sec">號碼領用登錄</h2><p class="note">「${esc(t.name)}」沒有單據號碼欄位。發票、支票這類有預印號碼的單據，可以在「版型設計」的資料欄位加入「單據號碼」類型的欄位，列印時就會依登錄的號碼依序帶入並記錄。</p></div>`;
    return;
  }
  const { books, used } = await serialState(t), usedSet = new Set(used.map(u => u.id));
  const next = freeSerials(books, usedSet, 1)[0];
  let left = 0;
  const bk = books.map(b => {
    let u = 0; for (let i = 0; i < b.count; i++) if (usedSet.has(serialStr(b, i))) u++;
    left += b.count - u;
    return `<tr title="${esc((b.updatedBy || '') + ' 登錄')}"><td class="t">${esc(serialStr(b, 0))}～${esc(serialStr(b, b.count - 1))}</td><td class="c">${b.count - u}／${b.count}</td>
      <td class="c">${u ? '' : `<button class="btn sm warn" data-book-del="${b.id}">刪除</button>`}</td></tr>`;
  }).join('');
  box.innerHTML = `<div class="card"><h2 class="sec">號碼領用登錄：${esc(t.name)}</h2>
    <p>${next ? `下一個號碼：<b>${esc(next)}</b>，尚可使用 ${left} 個` : '<span class="err">沒有可用的號碼，請登錄新領的號碼。</span>'}</p>
    <div class="tablewrap" style="max-height:220px"><table class="grid"><thead><tr><th>號碼範圍</th><th>剩餘／張數</th><th></th></tr></thead>
      <tbody>${bk || '<tr><td colspan="3" class="empty">還沒有登錄號碼</td></tr>'}</tbody></table></div>
    <h3 style="font-size:14px;margin:16px 0 6px">登錄新領的號碼</h3>
    <div class="row2"><label>第一張號碼</label><input id="bkStart" placeholder="例如 AB12345678"><label>張數</label><input id="bkCount" type="number" min="1" value="50"></div>
    <div class="toolbar" style="margin:8px 0 0"><button class="btn pri" data-a="addBook">登錄</button></div>
    <h3 style="font-size:14px;margin:16px 0 6px">登記作廢的號碼</h3>
    <p class="note">單據寫壞、印壞或遺失，沒有對應的套印記錄時使用。</p>
    <div class="toolbar"><input id="voidNo" placeholder="號碼"><button class="btn warn" data-a="voidNo">作廢這個號碼</button></div>
    <p class="note">多人同時列印時，每個號碼只會被一個人取用。</p></div>`;
}

/* ================= 往來對象 ================= */
const PARTY_ALIASES = {
  code: ['代號', '客戶代號', '對象代號', '受款人代號', '廠商代號', '買受人代號'], name: ['名稱', '名稱／戶名', '戶名', '客戶名稱', '受款人', '收款人戶名', '廠商名稱', '買受人'],
  bankCode: ['銀行代號', '銀行代碼', '總行代號'], bank: ['銀行', '銀行名稱', '收款銀行'], branch: ['分行', '分行名稱', '收款分行'],
  account: ['帳號', '收款帳號', '銀行帳號'], taxId: ['統一編號', '統編', '編號證號'], phone: ['電話', '室內電話', '電話號碼', '行動電話'],
  address: ['地址', '住址'], contact: ['聯絡人'], note: ['備註']
};
function renderParties() {
  view.innerHTML = `<div class="toolbar">
    <input id="partyQ" placeholder="搜尋代號、名稱、帳號" value="${esc(ST.partyQ)}" style="width:220px">
    <button class="btn pri" data-a="addParty">新增</button>
    <button class="btn" data-a="importParties">匯入 Excel 或 CSV</button>
    <button class="btn" data-a="exportParties">匯出 Excel</button>
    <button class="btn warn" data-a="delParties">刪除勾選的資料</button>
    <span class="note" id="partyCount"></span></div>
    <div class="tablewrap"><table class="grid"><thead><tr><th></th>${PARTY_FIELDS.map(([, l]) => `<th>${l}</th>`).join('')}<th>最後修改</th></tr></thead><tbody id="partyBody"></tbody></table></div>
    <p class="note">往來對象是所有版型共用的資料，例如受款廠商、往來銀行帳戶、發票買受人。在版型的資料欄位設定「從往來對象帶入」後，輸入代號或名稱就會自動填好。列印時也會自動新增或更新這裡的資料（可在「設定與說明」關閉）。匯入時以代號比對，已存在的會更新。</p>`;
  drawPartyRows();
}
function drawPartyRows() {
  const body = $('#partyBody'); if (!body) return;
  const q = ST.partyQ.trim();
  const list = ST.parties.filter(p => !q || PARTY_FIELDS.some(([k]) => String(p[k] || '').includes(q)))
    .sort((a, b) => (a.code || '').localeCompare(b.code || '', 'zh-Hant', { numeric: true }) || (a.name || '').localeCompare(b.name || '', 'zh-Hant'));
  body.innerHTML = list.slice(0, 800).map(p => `<tr data-pid="${p.id}"><td class="c"><input type="checkbox" class="psel" ${ST.partySel.has(p.id) ? 'checked' : ''} aria-label="勾選"></td>
    ${PARTY_FIELDS.map(([k]) => `<td><input data-p="${k}" value="${esc(p[k] || '')}" autocomplete="off"></td>`).join('')}
    <td class="t note">${esc(p.updatedBy || '')} ${p.updatedAt ? esc(fmtTime(p.updatedAt)) : ''}</td></tr>`).join('')
    || `<tr><td colspan="${PARTY_FIELDS.length + 2}" class="empty">${q ? '找不到符合的資料。' : '還沒有往來對象。按「新增」逐筆建立，或匯入 Excel（第一列放「代號、名稱、帳號」等標題）。'}</td></tr>`;
  $('#partyCount').textContent = `共 ${ST.parties.length} 筆${q ? `，符合 ${list.length} 筆` : ''}${list.length > 800 ? '，只顯示前 800 筆' : ''}`;
}

/* ================= 版型設計 ================= */
let selF = null, zoom = 'fit';
const curField = () => tpl().fields.find(f => f.id === selF);
function curZoom(t) {
  if (zoom !== 'fit') return zoom;
  const cw = $('#cw'), w = (cw && cw.clientWidth || 900) - 40;
  return Math.max(0.8, Math.min(4, w / (t.w * MM)));
}
function sampleRow(t) {
  const r = rows().find(x => x._sel), form = ST.forms[t.id];
  return r || (form && hasInput(t, form) ? form : t.sample || {});
}
const designVals = t => rowVals(t, sampleRow(t));
function renderDesign() {
  const t = tpl(); if (!t) return noTemplate();
  if (!t.fields.find(f => f.id === selF)) selF = t.fields[0]?.id || null;
  view.innerHTML = `<div class="toolbar">
    <button class="btn" data-a="addField">新增欄位</button>
    <button class="btn" data-a="dupField">複製選取欄位</button>
    <button class="btn warn" data-a="delField">刪除選取欄位</button>
    <label>縮放 <select id="zoom"><option value="fit" ${zoom === 'fit' ? 'selected' : ''}>符合寬度</option>${[1, 1.5, 2, 2.5, 3, 4].map(z => `<option value="${z}" ${z === zoom ? 'selected' : ''}>${z * 100}%</option>`).join('')}</select></label>
    <span class="note">拖曳欄位調整位置；選取後可用方向鍵微調 0.5 mm，按住 Shift 為 0.1 mm。版型是共用的，修改後所有同仁都會看到。</span></div>
    <div class="designer"><div class="canvasWrap" id="cw"></div><div class="panel" id="panel"></div></div>`;
  $('#cw').addEventListener('pointerdown', onDragStart);
  drawCanvas(); drawPanel();
}
function drawCanvas() {
  const t = tpl(), cw = $('#cw'); if (!cw) return;
  const z = curZoom(t), k = MM * z, v = designVals(t);
  cw.innerHTML = `<div class="dz" style="width:${t.w * k}px;height:${t.h * k}px"><div class="dpage" id="dpage" style="width:${t.w}mm;height:${t.h}mm;transform:scale(${z});font-family:${fontStack(t.font)}"></div></div>`;
  const pg = $('#dpage');
  if (t.bg) { const im = new Image(); im.src = t.bg; im.className = 'bgimg'; im.style.opacity = t.bgOp ?? .5; pg.appendChild(im); }
  t.fields.forEach(f => { const el = fieldEl(document, f, v, true); el.dataset.id = f.id; if (f.id === selF) el.classList.add('sel'); pg.appendChild(el); });
  fitAll(pg);
}
function onDragStart(e) {
  const el = e.target.closest('.fld'); if (!el) return;
  const t = tpl(), f = t.fields.find(x => x.id === el.dataset.id); if (!f) return;
  selF = f.id; dragging = true;
  document.querySelectorAll('#dpage .fld.sel').forEach(x => x.classList.remove('sel')); el.classList.add('sel');
  const sx = e.clientX, sy = e.clientY, ox = f.x, oy = f.y, k = MM * curZoom(t);
  el.setPointerCapture(e.pointerId); e.preventDefault();
  const mv = ev => {
    const step = ev.shiftKey ? 10 : 2;
    f.x = Math.round((ox + (ev.clientX - sx) / k) * step) / step;
    f.y = Math.round((oy + (ev.clientY - sy) / k) * step) / step;
    el.style.left = f.x + 'mm'; el.style.top = f.y + 'mm';
    const ix = $('#panel [data-f="x"]'), iy = $('#panel [data-f="y"]'); if (ix) ix.value = f.x; if (iy) iy.value = f.y;
  };
  const up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); dragging = false; if (f.x !== ox || f.y !== oy) saveTpl(t); drawPanel(); };
  el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up);
}
function drawPanel() {
  const t = tpl(), f = curField(), p = $('#panel'); if (!p) return;
  const num = (k, v, st) => `<input type="number" step="${st}" data-f="${k}" value="${v}">`;
  const txt = (k, v, ph = '') => `<input data-f="${k}" value="${esc(v)}" placeholder="${esc(ph)}">`;
  const chk = (k, v) => `<input type="checkbox" data-f="${k}" ${v ? 'checked' : ''}>`;
  let h = `<h3>版型</h3><div class="row2">
    <label>名稱</label><input data-t="name" value="${esc(t.name)}">
    <label>紙張寬 (mm)</label><input type="number" step="0.5" data-t="w" value="${t.w}">
    <label>紙張高 (mm)</label><input type="number" step="0.5" data-t="h" value="${t.h}">
    <label>字型</label><select data-t="font">${Object.entries(FONTS).map(([k, v]) => `<option value="${k}" ${k === t.font ? 'selected' : ''}>${v[0]}</option>`).join('')}</select>
    <label>空白單據掃描圖</label><span><button class="btn sm" data-a="bgPick">選擇圖片</button> ${t.bg ? '<button class="btn sm warn" data-a="bgDel">移除</button>' : ''}</span>
    ${t.bg ? `<label>底圖淡度</label><input type="range" min="0.1" max="1" step="0.05" data-t="bgOp" value="${t.bgOp ?? .5}">` : ''}
  </div><p class="note">把空白單據掃描或正面拍照，裁到紙張邊緣後上傳。底圖只用來對位，正式列印不會印出。${t.updatedBy ? `<br>最後修改：${esc(t.updatedBy)} ${esc(fmtTime(t.updatedAt))}` : ''}</p>`;
  h += `<h3>資料欄位（${t.columns.length}）</h3><p class="note" style="margin:0 0 8px">${t.columns.map(c => esc(c.name) + (c.kind !== 'input' ? `<span class="note">（${KIND_LABEL[c.kind]}）</span>` : '')).join('、')}</p>
    <button class="btn sm" data-a="editCols">編輯資料欄位</button>`;
  h += `<h3>印在單據上的欄位（${t.fields.length}）</h3><div class="fieldlist">${t.fields.map(x => `<div data-fid="${x.id}" class="${x.id === selF ? 'sel' : ''}">${esc(x.src)}　<span class="note">${TF[x.tf]}${x.tf === 'match' ? '：' + esc(x.matchVal) : ''}</span></div>`).join('') || '<div class="note">尚無欄位</div>'}</div>`;
  if (f) {
    const isCell = CELL_TF.includes(f.tf), isDig = f.tf.startsWith('digits'), isChk = f.tf === 'match' || f.tf === 'check';
    const srcOpts = (t.columns.some(c => c.name === f.src) ? '' : `<option selected>${esc(f.src)}（找不到此欄）</option>`) +
      t.columns.map(c => `<option ${c.name === f.src ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
    const P = [
      ['資料欄位', `<select data-f="src">${srcOpts}</select>`],
      ['格式', `<select data-f="tf">${Object.entries(TF).map(([k, v]) => `<option value="${k}" ${k === f.tf ? 'selected' : ''}>${v}</option>`).join('')}</select>`],
      ['X (mm)', num('x', f.x, 0.1)], ['Y (mm)', num('y', f.y, 0.1)], ['字級 (pt)', num('fs', f.fs, 0.5)]
    ];
    if (isCell) P.push(['格數', num('cells', f.cells, 1)], ['每格寬 (mm)', num('cellW', f.cellW, 0.1)]);
    if (isDig) P.push(['最高位前符號', txt('head', f.head, '例如 $，不需要就留空')]);
    if (!isCell) P.push(['寬度 (mm)', num('w', f.w, 0.5)],
      ['對齊', `<select data-f="align">${[['left', '靠左'], ['center', '置中'], ['right', '靠右']].map(([k, v]) => `<option value="${k}" ${k === f.align ? 'selected' : ''}>${v}</option>`).join('')}</select>`]);
    if (!isCell && !isChk) P.push(['前綴', txt('prefix', f.prefix)], ['後綴', txt('suffix', f.suffix)]);
    if (f.tf === 'match') P.push(['資料等於', txt('matchVal', f.matchVal, '例如 應稅')]);
    if (isChk) P.push(['勾選符號', txt('checkChar', f.checkChar)]);
    P.push(['粗體', chk('bold', f.bold)]);
    if (!isCell) P.push(['太長時自動縮小', chk('shrink', f.shrink)]);
    h += `<h3>選取欄位的設定</h3><div class="row2">${P.map(r => `<label>${r[0]}</label>${r[1]}`).join('')}</div>
      <p class="note">X、Y 是欄位左上角到紙張左上角的距離。寬度為 0 時，X 會依對齊方式當作文字的起點、中心或終點。逐格欄位的位數超過格數時會標成紅底。</p>`;
  }
  h += `<h3>版型管理</h3><div class="toolbar">
    <button class="btn sm" data-a="newTpl">新增空白版型</button><button class="btn sm" data-a="dupTpl">複製此版型</button>
    <button class="btn sm warn" data-a="delTpl">刪除此版型</button><button class="btn sm" data-a="restore">補回內建範本</button></div>
    <p class="note">內建範本的欄位位置是示意，各家銀行、各版發票的格線不同，請先上傳掃描圖把欄位拖到正確位置。版型的匯出、匯入在「設定與說明」。</p>`;
  p.innerHTML = h;
}
function openCols() {
  const t = tpl();
  $('#colsBody').innerHTML = t.columns.map(colRow).join('');
  $('#dlgCols').showModal();
}
function colRow(c) {
  c = c || { name: '', kind: 'input', def: '', formula: '', party: '' };
  return `<tr data-orig="${esc(c.name)}"><td><input data-k="name" value="${esc(c.name)}" placeholder="欄位名稱"></td>
    <td><select data-k="kind">${Object.entries(KIND_LABEL).map(([k, v]) => `<option value="${k}" ${k === c.kind ? 'selected' : ''}>${v}</option>`).join('')}</select></td>
    <td><input data-k="val" value="${esc(c.kind === 'formula' ? c.formula : c.def)}" placeholder="${c.kind === 'formula' ? '例如 {數量1}*{單價1}' : c.kind === 'serial' ? '（不需要）' : '預設值，可留空'}"></td>
    <td><select data-k="party"><option value="">（不帶入）</option>${PARTY_FIELDS.map(([k, v]) => `<option value="${k}" ${k === c.party ? 'selected' : ''}>${v}</option>`).join('')}</select></td>
    <td class="c"><button class="btn sm" data-mv="-1" title="上移">↑</button> <button class="btn sm" data-mv="1" title="下移">↓</button> <button class="btn sm warn" data-rm>刪除</button></td></tr>`;
}
function applyCols() {
  const t = tpl(), trs = [...$('#colsBody').querySelectorAll('tr')], seen = new Set(), list = [], renames = [];
  for (const tr of trs) {
    const g = k => tr.querySelector(`[data-k="${k}"]`).value.trim();
    const name = g('name'); if (!name) continue;
    if (seen.has(name)) { alert(`欄位名稱「${name}」重複了，請改成不同的名稱。`); return; }
    if (/[{}]/.test(name)) { alert('欄位名稱不能包含大括號。'); return; }
    seen.add(name);
    const kind = g('kind'), val = g('val');
    list.push({ name, kind, formula: kind === 'formula' ? val : '', def: kind === 'input' ? val : '', party: kind === 'input' ? g('party') : '' });
    const orig = tr.dataset.orig; if (orig && orig !== name) renames.push([orig, name]);
  }
  if (!list.length) { alert('至少要有一個欄位。'); return; }
  if (list.filter(c => c.kind === 'serial').length > 1) { alert('一個版型只能有一個「單據號碼」欄位。'); return; }
  const bad = list.find(c => c.kind === 'formula' && !c.formula); if (bad) { alert(`「${bad.name}」是自動計算欄位，請填公式。`); return; }
  t.columns = list;
  renames.forEach(([a, b]) => {
    t.fields.forEach(f => { if (f.src === a) f.src = b; });
    t.columns.forEach(c => { if (c.formula) c.formula = c.formula.split('{' + a + '}').join('{' + b + '}'); });
    [ST.forms[t.id], ...(ST.drafts[t.id] || []), t.sample].forEach(r => { if (r && a in r) { r[b] = r[a]; delete r[a]; } });
  });
  saveTpl(t, 50); saveDraft(t);
  $('#dlgCols').close(); drawCanvas(); drawPanel(); toast('已更新資料欄位');
}
function pickBg() {
  return api.openFile([{ name: '圖片', extensions: ['png', 'jpg', 'jpeg', 'bmp', 'gif', 'webp'] }]).then(f => {
    if (!f) return null;
    const ext = (f.name.split('.').pop() || 'png').toLowerCase().replace('jpg', 'jpeg');
    return new Promise((res, rej) => {
      const im = new Image();
      im.onload = () => {
        const s = Math.min(1, 1800 / Math.max(im.width, im.height)), c = document.createElement('canvas');
        c.width = Math.round(im.width * s); c.height = Math.round(im.height * s);
        const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(im, 0, 0, c.width, c.height);
        res({ url: c.toDataURL('image/jpeg', .75), ratio: im.height / im.width });
      };
      im.onerror = () => rej(new Error('無法讀取圖片'));
      im.src = `data:image/${ext};base64,${f.base64}`;
    });
  });
}

/* ================= 印表機校正 ================= */
async function renderPrinter() {
  const t = tpl(); if (!t) return noTemplate();
  if (!ST.printers) await loadPrinters();
  const ps = pset(t), c = cal(t), pl = ST.printers || [], def = pl.find(p => p.isDefault);
  const missing = ps.printer && !pl.some(p => p.name === ps.printer);
  const opt = (v, cur, l) => `<option value="${v}" ${String(v) === String(cur) ? 'selected' : ''}>${l}</option>`;
  view.innerHTML = `<div class="split"><div class="panel" style="max-height:none">
    <h3>這台電腦怎麼印「${esc(t.name)}」</h3>
    <div class="row2">
      ${ST.info.web ? '<label>印表機</label><span class="note">網頁版在列印對話框選擇印表機；「紙張大小」選自訂格式，「邊界」選「無」。</span>' : `<label>印表機</label><span class="pair"><select data-ps="printer" style="flex:1;width:auto">
        <option value="">系統預設印表機${def ? `（${esc(def.displayName)}）` : ''}</option>
        ${pl.map(p => opt(esc(p.name), esc(ps.printer), esc(p.displayName))).join('')}
        ${missing ? `<option value="${esc(ps.printer)}" selected>${esc(ps.printer)}（找不到）</option>` : ''}</select>
        <button class="btn sm" data-a="reloadPrinters">重新整理</button></span>`}
      <label>紙張大小</label><select data-ps="paper">${opt('custom', ps.paper, `依版型尺寸 ${t.w} × ${t.h} mm`)}${opt('driver', ps.paper, '使用印表機目前設定的紙張')}</select>
      <label>單據放入方向</label><select data-ps="rotate">${opt(0, ps.rotate, '和畫面相同')}${opt(90, ps.rotate, '順時針轉 90 度')}${opt(270, ps.rotate, '逆時針轉 90 度')}${opt(180, ps.rotate, '上下顛倒')}</select>
      <label>每張印幾份</label><input type="number" min="1" max="9" data-ps="copies" value="${ps.copies || 1}">
    </div>
    <label class="chk"><input type="checkbox" data-ps="bold" ${ps.bold ? 'checked' : ''}> 字體加粗（點陣式印表機建議開啟）</label>
    ${ST.info.web ? '' : `<label class="chk"><input type="checkbox" data-ps="dialog" ${ps.dialog ? 'checked' : ''}> 每次列印都先顯示印表機對話框</label>`}
    <h3>位置校正：${esc(printerLabel(ps.printer))}</h3>
    <div class="row2">
      <label>往右移 (mm)</label><input type="number" step="0.1" data-cal="dx" value="${c.dx}">
      <label>往下移 (mm)</label><input type="number" step="0.1" data-cal="dy" value="${c.dy}">
      <label>水平比例 (%)</label><input type="number" step="0.1" data-cal="sx" value="${c.sx}">
      <label>垂直比例 (%)</label><input type="number" step="0.1" data-cal="sy" value="${c.sy}">
    </div>
    <p class="note">負數代表往左或往上。位移以單據本身的方向計算，和放入方向無關。校正值依「版型＋印表機」分別存在這台電腦。</p>
    <div class="toolbar"><button class="btn pri" data-a="printCalib">印校正頁</button><button class="btn" data-a="printTest">印測試頁（含底圖）</button>
      <button class="btn" data-a="pdfTest">另存 PDF 檢查</button><button class="btn warn" data-a="resetCal">歸零</button></div>
    <h3>用校正頁量測</h3>
    <p class="note">把校正頁印在白紙或單據背面，拿尺量兩個十字中心到紙張左緣、上緣的距離，填入後按「依量測調整」，再印一次確認。只量左上十字時只會調整位移。</p>
    <div class="row2">
      <label>左上十字 X、Y</label><span class="pair"><input id="m1x" type="number" step="0.1" placeholder="應為 20"><input id="m1y" type="number" step="0.1" placeholder="應為 20"></span>
      <label>右下十字 X、Y</label><span class="pair"><input id="m2x" type="number" step="0.1" placeholder="應為 ${t.w - 20}"><input id="m2y" type="number" step="0.1" placeholder="應為 ${t.h - 20}"></span>
    </div>
    <div class="toolbar" style="margin-top:10px"><button class="btn" data-a="applyMeasure">依量測調整</button></div>
  </div>
  <div><div class="pvcap"><b>送到印表機的頁面</b><span class="note" id="pvDims"></span></div><div id="prPv"></div>
    <div class="card help" style="margin-top:16px">
      <h4 style="margin-top:0">Epson 點陣式印表機（LQ-310、LQ-690C 等）</h4>
      <ol><li>Windows 的「控制台 › 裝置和印表機」選這台印表機，上方點「列印伺服器內容」，勾「建立新格式」，輸入單據寬高（邊界填 0）後儲存。</li>
        <li>在印表機的「列印喜好設定」把紙張改成剛建立的格式。這裡的「紙張大小」維持「依版型尺寸」。</li>
        <li>單張進紙時，紙張左緣每次都靠在進紙導板的同一個位置，校正值才會準。</li>
        <li>連續報表紙：自訂紙張的高度要等於一張單據的間距（從一張頂端量到下一張頂端）。</li></ol>
      <h4>雷射、噴墨印表機</h4>
      <ul><li>小張單據請用手動進紙槽，並把導板夾緊。很多機型是置中進紙，整張會往右偏，用「往右移」校正即可。</li>
        <li>單據比印表機進紙寬度還寬（例如支票含存根約 228 mm）時，把單據轉 90 度放入，並在「單據放入方向」選對應的方向。</li>
        <li>印出來完全空白或只印一部分，通常是超出可列印範圍：先印校正頁，從外框缺邊判斷方向。</li></ul>
    </div></div></div>`;
  drawPrinterPv();
}
function drawPrinterPv() {
  const box = $('#prPv'); if (!box) return;
  const t = tpl(), ps = pset(t), P = pageDims(t, ps.rotate);
  box.innerHTML = '';
  const { sc, pg } = scaledPage(t, designVals(t), Math.min(box.clientWidth || 640, 700), { rotate: ps.rotate, cal: cal(t), bold: ps.bold, bg: true, bgOp: .35 }, 480);
  box.appendChild(sc); fitAll(pg);
  $('#pvDims').textContent = `${P.w} × ${P.h} mm${ps.rotate ? `，單據已轉 ${ps.rotate === 180 ? '180' : '90'} 度` : ''}`;
}
async function printCalib() {
  const t = tpl(), html = pagesHtml(t, [{ t: Object.assign({}, t, { fields: [], bg: null }), vals: {}, extra: calibrationSvg(t) }]);
  const r = await sendToPrinter(t, html);
  toast(r.printed ? '校正頁已送出' : '沒有印出：' + (r.reason || ''));
}
function applyMeasure() {
  const t = tpl(), c = cal(t), g = id => { const v = $('#' + id).value; return v === '' ? NaN : parseFloat(v); };
  const m1x = g('m1x'), m1y = g('m1y'), m2x = g('m2x'), m2y = g('m2y');
  if (isNaN(m1x) && isNaN(m1y)) { toast('請至少填入左上十字的量測值'); return; }
  const adj = (m1, m2, a, b, d, s) => {
    if (isNaN(m1)) return [c[d], c[s]];
    if (isNaN(m2)) return [r1(c[d] + (a - m1)), c[s]];
    const k = (m2 - m1) / (b - a); if (!(k > 0.5 && k < 1.5)) { toast('量測值差異過大，請確認是否量錯'); return [c[d], c[s]]; }
    const icp = m1 - k * a;
    return [r1(c[d] - icp), Math.round(c[s] / k * 100) / 100];
  };
  [c.dx, c.sx] = adj(m1x, m2x, 20, t.w - 20, 'dx', 'sx');
  [c.dy, c.sy] = adj(m1y, m2y, 20, t.h - 20, 'dy', 'sy');
  saveLocal(); renderPrinter(); toast('已調整，請再印一次校正頁確認');
}

/* ================= 設定與說明 ================= */
async function renderSettings() {
  const info = ST.info, shared = ST.local.dataMode === 'shared';
  view.innerHTML = `<div class="settings">
  <section class="card"><h3>使用者</h3>
    <div class="row2"><label>你的名字</label><input id="setName" value="${esc(userName())}"><label>這台電腦</label><span>${esc(info.machine)}</span></div>
    <p class="note">名字會記錄在套印記錄裡。</p></section>
  <section class="card"><h3>資料夾</h3>
    <p>${shared ? '和同仁共用' : '只存在這台電腦'}</p><div class="path">${esc(ST.local.dataDir || '')}</div>
    <div class="toolbar">${ST.info.web ? '' : '<button class="btn" data-a="openDir">開啟資料夾</button>'}<button class="btn" data-a="changeShared">改用其他共用資料夾</button>${shared ? '<button class="btn" data-a="changeLocal">改成只存在這台電腦</button>' : ''}</div>
    <p class="note">版型、往來對象、套印記錄和號碼登錄都存在這個資料夾。印表機、校正值和批次草稿只存在這台電腦。換資料夾不會刪除原本的資料。</p>
    <label class="chk"><input type="checkbox" id="setAutoParty" ${ST.local.autoParty !== false ? 'checked' : ''}> 列印後自動新增或更新往來對象</label></section>
  <section class="card"><h3>版型與印表機設定的匯出、匯入</h3>
    <div class="toolbar"><button class="btn" data-a="exportTpl">匯出目前版型</button><button class="btn" data-a="exportAllTpl">匯出全部版型</button><button class="btn" data-a="importTpl">匯入版型</button></div>
    <p class="note">匯入也支援上一版網頁工具的備份檔，會一併帶入當時的校正值和資料。</p>
    <div class="toolbar"><button class="btn" data-a="exportPrinters">匯出這台電腦的印表機設定</button><button class="btn" data-a="importPrinters">匯入印表機設定</button></div>
    <p class="note">同仁用同型號的印表機時，可以把校正好的設定匯出給對方，省去重新校正。</p></section>
  ${ST.info.web ? `<section class="card"><h3>版本與更新</h3><p>網頁版 ${esc(info.version)}</p><p class="note">網頁版不需要安裝。要更新時，把新版的「單據套印工具.html」覆蓋共用資料夾裡的舊檔，同仁重新開啟即可。</p></section>` : `<section class="card"><h3>版本與更新</h3>
    <p>目前版本 ${esc(info.version)}</p>
    <div class="toolbar"><button class="btn" data-a="checkUpdate">檢查更新</button><button class="btn" data-a="openUpdateDir">開啟安裝檔資料夾</button></div>
    <p class="note">把新版的 SlipPrinter-Setup-版本.exe 放進共用資料夾裡的「安裝檔」資料夾，同仁開啟程式時就會看到更新提示。</p></section>`}
  <section class="card help" style="grid-column:1/-1"><h3>使用說明</h3>
    <h4>第一次使用</h4>
    <ol><li>到「版型設計」選擇單據，上傳空白單據的掃描圖，把每個欄位拖到對應的格線上。紙張寬高請用尺量實際尺寸。</li>
      <li>到「印表機校正」選擇這台電腦要用的印表機，印一張校正頁，量測後按「依量測調整」。</li>
      <li>到「往來對象」建立常用的受款人、帳戶或買受人（也可以匯入 Excel）。</li>
      <li>在「逐筆套印」輸入資料後按 Enter 列印；整批資料用「批次套印」貼上或匯入 Excel。建議先用影印的空白單據試印。</li></ol>
    <h4>每月固定單據</h4>
    <ul><li>到「每月固定」新增一組（例如「每月 5 日 房租與水電」），再加入單據；也可以在「批次套印」勾選資料後按「存成每月固定」，或在「套印記錄」按「加入每月固定」。</li>
      <li>設定提醒日後，過了那一天還沒印完，開啟程式時上方會出現提醒。</li>
      <li>按「列印本月單據」可先修改金額，日期自動帶入當天；換一種單據前會提示要放入哪一種、幾張。</li></ul>
    <h4>多人共用</h4>
    <ul><li>版型只要一位同仁調好，其他人就能直接使用；但每台電腦的印表機位置不同，各自要校正一次。</li>
      <li>兩個人同時修改同一個版型時，以最後存檔的為準。建議指定一位同仁負責調整版型。</li>
      <li>單據號碼由程式統一分配，兩台電腦同時列印也不會拿到相同的號碼。</li>
      <li>資料夾放在 OneDrive 或 Google 雲端硬碟時，同仁之間會有幾秒到幾分鐘的同步時間差；同時列印有號碼的單據時，建議使用網路磁碟或 NAS。</li></ul>
    <h4>金額與格式</h4>
    <ul><li>「金額逐格大寫」把每一位數字填成壹、貳、參⋯⋯，由右往左對齊，位數超過格數會在預覽標紅並在列印前提醒。</li>
      <li>「金額中文大寫（整串）」例如 125800 會印成「壹拾貳萬伍仟捌佰元整」，可在前綴加「新臺幣」。</li>
      <li>三聯式發票的營業稅以 ROUND（四捨五入）計算，零稅率或免稅時請調整公式。</li></ul>
  </section></div>`;
}
async function changeDir(mode) {
  let dir = ST.info.defaultDir;
  if (mode === 'shared') { dir = await api.chooseDir(); if (!dir) return; }
  const st = await api.dirStatus(dir);
  const copy = !st.initialized && ST.templates.length && confirm(`要把目前的 ${ST.templates.length} 個版型和 ${ST.parties.length} 筆往來對象複製到新的資料夾嗎？\n（套印記錄不會複製）`);
  const oldT = ST.templates, oldP = ST.parties;
  try { await api.useDir(dir, mode); } catch (e) { fail(e); return; }
  Object.assign(ST.local, { dataDir: dir, dataMode: mode });
  if (copy) { for (const t of oldT) await api.put('templates', t); for (const p of oldP) await api.put('parties', p); }
  ST.templates = []; ST.parties = []; ST.drafts = {};
  await refresh();
  if (!ST.templates.length) { await seedPresets(); await refresh(); }
  renderDatalists(); renderHeader(); renderSettings(); toast('已改用新的資料夾');
}
async function importTemplates() {
  const f = await api.openFile([{ name: '版型或備份檔', extensions: ['json'] }]); if (!f) return;
  let j; try { j = JSON.parse(new TextDecoder().decode(b64ToBytes(f.base64))); } catch (e) { toast('無法讀取：這不是版型檔'); return; }
  const list = Array.isArray(j.templates) ? j.templates : [];
  if (!list.length) { toast('檔案裡沒有版型'); return; }
  const idMap = {}; let n = 0;
  for (const src of list) {
    if (!src || !Array.isArray(src.fields) || !src.w || !src.h) continue;
    const t = normColumns(JSON.parse(JSON.stringify(src)));
    const ex = ST.templates.find(x => x.id === t.id);
    if (ex && !confirm(`「${ex.name}」已經存在。\n按「確定」用檔案內容取代；按「取消」另存一份新的版型。`)) { t.id = uid(); t.name += '（匯入）'; }
    if (!/^[\w-]+$/.test(t.id)) t.id = uid();
    t.order = t.order || Date.now() + n;
    idMap[src.id] = t.id;
    await api.put('templates', t); n++;
  }
  if (j.data && Array.isArray(j.profiles)) {   // 上一版網頁工具的備份
    for (const [oid, arr] of Object.entries(j.data)) {
      const nid = idMap[oid]; if (!nid || !Array.isArray(arr) || !arr.length) continue;
      await loadDraft(nid); ST.drafts[nid] = ST.drafts[nid].concat(arr); await api.draftPut(nid, ST.drafts[nid]);
    }
    const prof = j.profiles.find(p => p.id === j.prof) || j.profiles[0];
    if (prof && prof.cal) for (const [oid, c] of Object.entries(prof.cal)) {
      const nid = idMap[oid]; if (!nid) continue;
      const ps = pset({ id: nid }); if (prof.bold) ps.bold = true;
      ST.local.calib = ST.local.calib || {}; ST.local.calib[nid + '|' + (ps.printer || '')] = { dx: +c.dx || 0, dy: +c.dy || 0, sx: +c.sx || 100, sy: +c.sy || 100 };
    }
    saveLocal();
  }
  await refresh(); toast(`已匯入 ${n} 個版型`);
}

/* ================= 動作 ================= */
const ACTIONS = {
  /* 逐筆 */
  printSingle,
  toBatch() {
    const t = tpl(), form = ST.forms[t.id];
    if (!hasInput(t, form)) { toast('還沒有輸入資料'); return; }
    rows().push(Object.assign({}, form, { _sel: true })); saveDraft(t);
    if (!ST.local.keep) ST.forms[t.id] = blankRow(t);
    renderSingle(); toast(`已加入批次，目前共 ${rows().length} 筆`);
  },
  clearForm() { const t = tpl(); ST.forms[t.id] = blankRow(t); renderSingle(); },
  /* 批次 */
  addRow() { const t = tpl(); rows().push(Object.assign(blankRow(t), { _sel: true })); saveDraft(t); renderBatch(); const last = view.querySelector('tbody tr:last-child input[data-c]'); if (last) last.focus(); },
  paste() { $('#pasteTa').value = ''; $('#dlgPaste').showModal(); },
  async importRows() { try { const g = await readTableFile(); if (g) importGrid(g, rows().length && confirm('要取代現有資料嗎？\n按「確定」取代，按「取消」加在現有資料後面。') ? 'replace' : 'append'); } catch (e) { fail(e); } },
  async rowTemplate() {
    const t = tpl(), cols = t.columns.filter(c => c.kind === 'input').map(c => c.name);
    const recent = await recentRecords(t, 10);
    await saveXlsx(`${t.name}_匯入範本.xlsx`, [cols, ...recent.map(r => cols.map(c => r.values[c] ?? ''))]);
  },
  async exportRows() { const t = tpl(), C = t.columns.map(c => c.name); await saveXlsx(`${t.name}.xlsx`, [C, ...rows().map(r => { const v = rowVals(t, r); return C.map(c => v[c] ?? ''); })]); },
  delSel() { const t = tpl(), n = rows().filter(r => r._sel).length; if (!n) { toast('沒有勾選任何列'); return; } if (!confirm(`確定刪除勾選的 ${n} 筆資料？`)) return; ST.drafts[t.id] = rows().filter(r => !r._sel); saveDraft(t); renderBatch(); },
  clearDone() { const t = tpl(); ST.drafts[t.id] = rows().filter(r => !r._printed); saveDraft(t); renderBatch(); },
  printBatch,
  /* 記錄 */
  async exportRecs() {
    const list = filteredRecs(), keys = [];
    list.forEach(r => Object.keys(r.values || {}).forEach(k => { if (!keys.includes(k)) keys.push(k); }));
    await saveXlsx(`套印記錄_${ST.recMonth}.xlsx`, [['時間', '使用者', '電腦', '版型', '號碼', '狀態', '印表機', ...keys],
      ...list.map(r => [fmtTime(r.at), r.by || '', r.machine || '', r.tname || '', r.serial || '', r.status === 'void' ? '作廢' : '已列印', r.printer || '', ...keys.map(k => r.values[k] ?? '')])], '套印記錄');
  },
  async addBook() {
    const t = tpl(), b = parseSerialStart($('#bkStart').value), count = parseInt($('#bkCount').value, 10);
    if (!b) { toast('第一張號碼要以數字結尾，例如 AB12345678'); return; }
    if (!/^[\p{L}\p{N}_-]*$/u.test(b.prefix)) { toast('號碼只能包含英文字母、數字和連字號'); return; }
    if (!(count > 0 && count <= 5000)) { toast('張數請填 1 到 5000'); return; }
    await api.put(`serials/${t.id}/books`, Object.assign({ id: uid(), count, createdAt: new Date().toISOString() }, b));
    drawSerialBox(t); toast(`已登錄 ${serialStr(b, 0)}～${serialStr(b, count - 1)}`);
  },
  async voidNo() {
    const t = tpl(), s = $('#voidNo').value.trim(); if (!s) return;
    if (!/^[\p{L}\p{N}_-]+$/u.test(s)) { toast('號碼格式不正確'); return; }
    if (!(await api.create(`serials/${t.id}/used`, { id: s, status: 'void', by: userName() }))) { toast(`號碼 ${s} 已經用過或已作廢`); return; }
    drawSerialBox(t); toast(`已將 ${s} 登記為作廢`);
  },
  /* 往來對象 */
  addParty() {
    const p = { id: uid() }; PARTY_FIELDS.forEach(([k]) => p[k] = '');
    ST.parties.push(p); savePartySoon(p); ST.partyQ = ''; renderParties();
    const inp = view.querySelector(`tr[data-pid="${p.id}"] input[data-p="code"]`); if (inp) inp.focus();
  },
  async importParties() {
    let g; try { g = await readTableFile(); } catch (e) { fail(e); return; }
    if (!g) return;
    g = g.filter(r => r.some(c => String(c).trim()));
    if (g.length < 2) { toast('沒有讀到資料，第一列需要是標題'); return; }
    const head = g[0].map(s => String(s).trim()), map = head.map(h => Object.keys(PARTY_ALIASES).find(k => PARTY_ALIASES[k].includes(h)) || null);
    if (!map.includes('name') && !map.includes('code')) { toast('找不到「代號」或「名稱」欄位，請確認第一列的標題'); return; }
    let add = 0, upd = 0;
    for (const r of g.slice(1)) {
      const o = {}; map.forEach((k, i) => { if (k && String(r[i] ?? '').trim()) o[k] = o[k] && k === 'phone' ? o[k] : String(r[i]).trim(); });
      if (!o.name && !o.code) continue;
      let p = o.code ? ST.parties.find(x => x.code === o.code) : ST.parties.find(x => x.name === o.name);
      if (p) { Object.assign(p, o); upd++; } else { p = { id: uid() }; PARTY_FIELDS.forEach(([k]) => p[k] = ''); Object.assign(p, o); ST.parties.push(p); add++; }
      await api.put('parties', p);
    }
    renderDatalists(); renderParties(); toast(`新增 ${add} 筆、更新 ${upd} 筆`);
  },
  async exportParties() { await saveXlsx('往來對象.xlsx', [PARTY_FIELDS.map(x => x[1]), ...ST.parties.map(p => PARTY_FIELDS.map(([k]) => p[k] || ''))], '往來對象'); },
  async delParties() {
    const ids = [...ST.partySel]; if (!ids.length) { toast('沒有勾選任何資料'); return; }
    if (!confirm(`確定刪除勾選的 ${ids.length} 筆往來對象？所有同仁都會看不到這些資料。`)) return;
    for (const id of ids) await api.del('parties', id);
    ST.parties = ST.parties.filter(p => !ST.partySel.has(p.id)); ST.partySel.clear(); renderDatalists(); drawPartyRows();
  },
  /* 版型設計 */
  addField() { const t = tpl(), f = F(t.columns[0]?.name || '欄位', 'text', 20, 20); t.fields.push(f); selF = f.id; saveTpl(t); drawCanvas(); drawPanel(); },
  dupField() { const t = tpl(), f = curField(); if (!f) return; const n = Object.assign({}, f, { id: uid(), x: f.x + 3, y: f.y + 3 }); t.fields.push(n); selF = n.id; saveTpl(t); drawCanvas(); drawPanel(); },
  delField() { const t = tpl(); if (!selF) return; t.fields = t.fields.filter(f => f.id !== selF); selF = t.fields[0]?.id || null; saveTpl(t); drawCanvas(); drawPanel(); },
  editCols: openCols,
  async bgPick() {
    try {
      const r = await pickBg(); if (!r) return;
      const t = tpl(); t.bg = r.url;
      const h2 = r1(t.w * r.ratio);
      if (Math.abs(h2 - t.h) / t.h > 0.03 && confirm(`圖片比例和目前紙張尺寸不同。要依圖片比例把紙張高度改為 ${h2} mm 嗎？\n（寬度維持 ${t.w} mm，請確認寬度是實際量到的尺寸）`)) t.h = h2;
      saveTpl(t, 50); drawCanvas(); drawPanel();
    } catch (e) { fail(e); }
  },
  bgDel() { const t = tpl(); t.bg = null; saveTpl(t, 50); drawCanvas(); drawPanel(); },
  async newTpl() {
    const name = await ask('新版型的名稱', '新版型'); if (!name) return;
    const t = { id: uid(), name, w: 190, h: 100, font: 'kai', bg: null, bgOp: .5, order: Date.now(),
      columns: [{ name: '日期', kind: 'input', formula: '', def: '今天', party: '' }, { name: '金額', kind: 'input', formula: '', def: '', party: '' }], fields: [], sample: {} };
    ST.templates.push(t); ST.local.active = t.id; saveLocal(); saveTpl(t, 50); selF = null; renderHeader(); renderDesign();
  },
  async dupTpl() {
    const s = tpl(), name = await ask('複本的名稱', s.name + '（複本）'); if (!name) return;
    const t = JSON.parse(JSON.stringify(s)); t.id = uid(); t.name = name; t.order = (s.order || 0) + 0.5; t.fields.forEach(f => f.id = uid());
    delete t.updatedAt; delete t.updatedBy;
    ST.templates.push(t); sortT(); ST.local.active = t.id; saveLocal(); saveTpl(t, 50); selF = null; renderHeader(); renderDesign();
  },
  async delTpl() {
    if (ST.templates.length < 2) { toast('至少要保留一個版型'); return; }
    const t = tpl(); if (!confirm(`刪除版型「${t.name}」？\n所有同仁都會看不到這個版型。套印記錄會保留。建議先到「設定與說明」匯出備份。`)) return;
    await api.del('templates', t.id); ST.templates = ST.templates.filter(x => x.id !== t.id); ST.local.active = ST.templates[0].id; saveLocal(); selF = null; renderHeader(); go(ST.tab);
  },
  async restore() {
    const have = new Set(ST.templates.map(t => t.id)), list = presets().map((t, i) => Object.assign(t, { order: i + 1 })).filter(t => !have.has(t.id));
    if (!list.length) { toast('內建範本都還在'); return; }
    for (const t of list) await api.put('templates', t);
    await refresh(); go(ST.tab); toast(`已補回 ${list.length} 個內建範本`);
  },
  /* 印表機 */
  async reloadPrinters() { await loadPrinters(); renderPrinter(); toast(`找到 ${ST.printers.length} 台印表機`); },
  printCalib,
  async printTest() { const t = tpl(); await printJob(t, [sampleRow(t)], { test: true, bg: true }); },
  async pdfTest() { const t = tpl(); await printJob(t, [sampleRow(t)], { pdf: true, test: true, bg: true }); },
  resetCal() { Object.assign(cal(tpl()), { dx: 0, dy: 0, sx: 100, sy: 100 }); saveLocal(); renderPrinter(); },
  applyMeasure,
  /* 設定 */
  openDir() { api.openDir().catch(fail); },
  openUpdateDir() { api.openDir('安裝檔').catch(fail); },
  changeShared() { changeDir('shared').catch(fail); },
  changeLocal() { if (confirm('改成只存在這台電腦後，就看不到同仁的版型和記錄了。確定嗎？')) changeDir('local').catch(fail); },
  async exportTpl() { const t = tpl(); const p = await api.saveFile({ name: `${t.name}.json`, text: JSON.stringify({ app: '單據套印工具', type: 'templates', version: 1, templates: [t] }), filters: [{ name: '版型檔', extensions: ['json'] }] }); if (p) toast('已匯出'); },
  async exportAllTpl() { const p = await api.saveFile({ name: '全部版型.json', text: JSON.stringify({ app: '單據套印工具', type: 'templates', version: 1, templates: ST.templates }), filters: [{ name: '版型檔', extensions: ['json'] }] }); if (p) toast('已匯出'); },
  importTpl() { importTemplates().catch(fail); },
  async exportPrinters() { const p = await api.saveFile({ name: `印表機設定_${ST.info.machine}.json`, text: JSON.stringify({ app: '單據套印工具', type: 'printer-settings', pset: ST.local.pset || {}, calib: ST.local.calib || {} }), filters: [{ name: '設定檔', extensions: ['json'] }] }); if (p) toast('已匯出'); },
  async importPrinters() {
    const f = await api.openFile([{ name: '設定檔', extensions: ['json'] }]); if (!f) return;
    try {
      const j = JSON.parse(new TextDecoder().decode(b64ToBytes(f.base64)));
      if (j.type !== 'printer-settings') throw new Error('格式不符');
      ST.local.pset = Object.assign(ST.local.pset || {}, j.pset); ST.local.calib = Object.assign(ST.local.calib || {}, j.calib); saveLocal(); renderHeader(); toast('已匯入印表機設定');
    } catch (e) { toast('無法匯入：這不是印表機設定檔'); }
  },
  async checkUpdate() { const u = await api.checkUpdate().catch(() => null); if (u) showUpdate(u); else toast('目前已是最新版本'); }
};
function showUpdate(u) {
  const bar = $('#updateBar'); bar.hidden = false;
  bar.innerHTML = `<span>共用資料夾裡有新版本 ${esc(u.version)}（目前是 ${esc(ST.info.version)}）。</span><button class="btn sm" id="btnUpd">關閉程式並安裝</button>`;
  $('#btnUpd').onclick = () => api.runUpdate(u.file).catch(fail);
}

/* ================= 事件 ================= */
view.addEventListener('click', e => {
  const a = e.target.closest('[data-a]');
  if (a && ACTIONS[a.dataset.a]) { Promise.resolve(ACTIONS[a.dataset.a]()).catch(fail); return; }
  const fi = e.target.closest('[data-fid]'); if (fi) { selF = fi.dataset.fid; drawCanvas(); drawPanel(); return; }
  const ra = e.target.closest('[data-ra]'); if (ra) { recAction(ra.dataset.ra, ra.closest('tr').dataset.rid).catch(fail); return; }
  const bd = e.target.closest('[data-book-del]');
  if (bd) { const t = tpl(); if (confirm('刪除這組號碼登錄？')) api.del(`serials/${t.id}/books`, bd.dataset.bookDel).then(() => drawSerialBox(t)).catch(fail); return; }
  const rr = e.target.closest('tr[data-rid]');
  if (rr && !e.target.closest('button')) { ST.openRec = ST.openRec === rr.dataset.rid ? '' : rr.dataset.rid; drawRecRows(); }
});
view.addEventListener('input', e => {
  const el = e.target, t = tpl();
  if (el.matches('.entry input[data-col]')) { ST.forms[t.id][el.dataset.col] = el.value; updateSingleCalcs(t); return; }
  if (el.matches('#view td input[data-c]')) {
    const tr = el.closest('tr'); rows()[+tr.dataset.i][el.dataset.c] = el.value; updateBatchRow(tr); saveDraft(t); later('bpv', drawBatchPv, 300); return;
  }
  if (el.dataset.p) {
    const p = ST.parties.find(x => x.id === el.closest('tr').dataset.pid); if (!p) return;
    p[el.dataset.p] = el.value; savePartySoon(p); later('dl', renderDatalists, 800); return;
  }
  if (el.id === 'partyQ') { ST.partyQ = el.value; drawPartyRows(); return; }
  if (el.id === 'recQ') { ST.recQ = el.value; drawRecRows(); return; }
  if (['checkbox', 'radio'].includes(el.type)) return;
  if (el.dataset.t) {
    const k = el.dataset.t; let v = el.value;
    if (['w', 'h', 'bgOp'].includes(k)) v = parseFloat(v) || (k === 'bgOp' ? .5 : 10);
    t[k] = v; if (k === 'name') renderHeader(); drawCanvas(); saveTpl(t); return;
  }
  if (el.dataset.f) {
    const f = curField(); if (!f) return; const k = el.dataset.f; let v = el.value;
    if (['x', 'y', 'fs', 'w', 'cells', 'cellW'].includes(k)) v = parseFloat(v) || 0;
    if (k === 'cells') v = Math.max(0, Math.min(40, Math.round(v)));
    f[k] = v;
    if (k === 'tf' && CELL_TF.includes(v) && !f.cells) { f.cells = v === 'chars' ? 10 : 9; f.cellW = v === 'chars' ? 5 : 10; }
    drawCanvas(); if (k === 'tf' || k === 'src') drawPanel(); saveTpl(t); return;
  }
  if (el.dataset.cal) {
    const c = cal(t), k = el.dataset.cal; let v = parseFloat(el.value);
    if (isNaN(v)) v = k.startsWith('s') ? 100 : 0; if (k.startsWith('s') && v <= 0) v = 100;
    c[k] = v; saveLocal(); later('prpv', drawPrinterPv, 150); return;
  }
  if (el.id === 'setName') { ST.local.userName = el.value.trim(); saveLocal(); later('hdr', renderHeader, 300); }
});
view.addEventListener('change', e => {
  const el = e.target, t = tpl();
  if (el.matches('.entry input[data-col]')) { lookupSingle(el); return; }
  if (el.matches('#view td input[data-c]')) {
    const c = t.columns.find(x => x.name === el.dataset.c), tr = el.closest('tr');
    if (c && ['code', 'name'].includes(c.party)) { const p = findParty(el.value); if (p) { applyParty(t, rows()[+tr.dataset.i], p); updateBatchRow(tr); el.value = rows()[+tr.dataset.i][c.name]; saveDraft(t); } }
    return;
  }
  if (el.id === 'keepForm') { ST.local.keep = el.checked; saveLocal(); return; }
  if (el.id === 'selAll') { rows().forEach(r => r._sel = el.checked); saveDraft(t); renderBatch(); return; }
  if (el.classList.contains('rsel')) { rows()[+el.closest('tr').dataset.i]._sel = el.checked; saveDraft(t); renderBatch(); return; }
  if (el.id === 'showPv') { ST.showPv = el.checked; drawBatchPv(); return; }
  if (el.classList.contains('psel')) { const id = el.closest('tr').dataset.pid; el.checked ? ST.partySel.add(id) : ST.partySel.delete(id); return; }
  if (el.id === 'recMonth') { ST.recMonth = el.value; ST.openRec = ''; renderRecords().catch(fail); return; }
  if (el.id === 'recTpl') { ST.recTpl = el.value; drawRecRows(); return; }
  if (el.id === 'zoom') { zoom = el.value === 'fit' ? 'fit' : +el.value; drawCanvas(); return; }
  if (el.type === 'checkbox' && el.dataset.f) { const f = curField(); if (f) { f[el.dataset.f] = el.checked; drawCanvas(); saveTpl(t); } return; }
  if (el.dataset.ps) {
    const ps = pset(t), k = el.dataset.ps;
    ps[k] = el.type === 'checkbox' ? el.checked : (k === 'rotate' || k === 'copies') ? (parseInt(el.value, 10) || (k === 'copies' ? 1 : 0)) : el.value;
    saveLocal(); renderHeader();
    if (k === 'printer') renderPrinter(); else drawPrinterPv();
    return;
  }
  if (el.id === 'setAutoParty') { ST.local.autoParty = el.checked; saveLocal(); }
});
view.addEventListener('keydown', e => {
  if (e.key !== 'Enter' || e.ctrlKey) return;
  const el = e.target;
  if (el.matches('.entry input[data-col]')) {
    e.preventDefault(); lookupSingle(el);
    const ins = [...view.querySelectorAll('.entry input[data-col]')], i = ins.indexOf(el);
    if (i < ins.length - 1) { ins[i + 1].focus(); ins[i + 1].select(); } else $('#btnPrint').focus();
    return;
  }
  if (el.matches('#view td input[data-c]')) {
    e.preventDefault();
    const i = +el.closest('tr').dataset.i, c = el.dataset.c, t = tpl();
    if (i + 1 >= rows().length) { rows().push(Object.assign(blankRow(t), { _sel: true })); saveDraft(t); renderBatch(); }
    const nx = view.querySelector(`tr[data-i="${i + 1}"] input[data-c="${CSS.escape(c)}"]`); if (nx) nx.focus();
  }
});
document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.ctrlKey && ST.tab === 'single' && !document.querySelector('dialog[open]')) { e.preventDefault(); const a = document.activeElement; if (a && a.dataset.col) lookupSingle(a); printSingle(); return; }
  if (ST.tab !== 'design' || !selF || !e.key.startsWith('Arrow') || e.target.matches('input,textarea,select') || document.querySelector('dialog[open]')) return;
  const f = curField(); if (!f) return; e.preventDefault();
  const st = e.shiftKey ? 0.1 : 0.5, d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  f.x = r1(f.x + d[0] * st); f.y = r1(f.y + d[1] * st); drawCanvas(); drawPanel(); saveTpl(tpl());
});
$('#tplSel').addEventListener('change', async e => { ST.local.active = e.target.value; saveLocal(); selF = null; renderHeader(); await go(ST.tab); });
$('#tabs').addEventListener('click', e => { const b = e.target.closest('button[data-tab]'); if (b) go(b.dataset.tab); });
document.querySelectorAll('dialog [data-close]').forEach(b => b.addEventListener('click', () => b.closest('dialog').close()));
$('#pasteAppend').addEventListener('click', () => { $('#dlgPaste').close(); importGrid(parseDelimited($('#pasteTa').value), 'append'); });
$('#pasteReplace').addEventListener('click', () => { $('#dlgPaste').close(); importGrid(parseDelimited($('#pasteTa').value), 'replace'); });
$('#colsAdd').addEventListener('click', () => { $('#colsBody').insertAdjacentHTML('beforeend', colRow()); $('#colsBody tr:last-child input').focus(); });
$('#colsApply').addEventListener('click', applyCols);
$('#colsBody').addEventListener('click', e => {
  const tr = e.target.closest('tr'); if (!tr) return;
  if (e.target.closest('[data-rm]')) tr.remove();
  const mv = e.target.closest('[data-mv]');
  if (mv) { if (mv.dataset.mv === '-1' && tr.previousElementSibling) tr.parentNode.insertBefore(tr, tr.previousElementSibling); if (mv.dataset.mv === '1' && tr.nextElementSibling) tr.parentNode.insertBefore(tr.nextElementSibling, tr); }
});
$('#colsBody').addEventListener('change', e => {
  if (e.target.dataset.k !== 'kind') return;
  const tr = e.target.closest('tr'), k = e.target.value, val = tr.querySelector('[data-k="val"]');
  val.placeholder = k === 'formula' ? '例如 {數量1}*{單價1}' : k === 'serial' ? '（不需要）' : '預設值，可留空';
  tr.querySelector('[data-k="party"]').disabled = k !== 'input';
});
window.addEventListener('focus', () => refresh());
window.addEventListener('resize', () => later('rs', () => { if (ST.tab === 'single') drawSinglePv(); if (ST.tab === 'printer') drawPrinterPv(); if (ST.tab === 'design' && zoom === 'fit') drawCanvas(); }, 200));

/* ================= 啟動 ================= */
function showSetup() {
  const s = $('#setup'), info = ST.info; s.hidden = false;
  $('#suName').value = ST.local.userName || info.osUser;
  $('#suLocalPath').textContent = '存在「' + info.defaultDir + '」。日後可以再改成共用資料夾。';
  let picked = '';
  $('#suPick').onclick = async () => {
    const d = await api.chooseDir().catch(() => null); if (!d) return;
    picked = d; s.querySelector('input[value="shared"]').checked = true;
    const st = await api.dirStatus(d).catch(() => ({}));
    $('#suPath').textContent = d + (st.initialized ? '（同仁已在使用這個資料夾）' : '');
  };
  return new Promise(res => {
    $('#suGo').onclick = async () => {
      const err = $('#suErr'), name = $('#suName').value.trim(), mode = s.querySelector('input[name="suMode"]:checked').value;
      const dir = mode === 'shared' ? picked : info.defaultDir;
      err.hidden = true;
      if (!name) { err.hidden = false; err.textContent = '請填你的名字'; return; }
      if (!dir) { err.hidden = false; err.textContent = '請選擇共用資料夾，或改選「只存在這台電腦」'; return; }
      try { ST.local.userName = name; await api.setLocal({ userName: name }); await api.useDir(dir, mode); Object.assign(ST.local, { dataDir: dir, dataMode: mode }); s.hidden = true; res(); }
      catch (e) { err.hidden = false; err.textContent = e.message; }
    };
  });
}
function showUnreachable() {
  return new Promise(res => {
    view.innerHTML = `<div class="card" style="max-width:620px"><h2>${ST.info.web ? '連接資料夾' : '找不到資料夾'}</h2>
      <div class="path">${esc(ST.local.dataDir)}</div>
      <p>${ST.info.web ? '網頁版每次開啟都需要重新允許瀏覽器存取資料夾。按「再試一次」，再選「允許」或「編輯檔案」。' : '可能是網路磁碟還沒連線、NAS 沒有開機，或資料夾被移動了。'}</p>
      <div class="toolbar"><button class="btn pri" id="urRetry">再試一次</button><button class="btn" id="urChange">選擇其他資料夾</button></div></div>`;
    $('#urRetry').onclick = async () => { const st = await api.dirStatus(ST.local.dataDir); if (st.exists) res(); else toast('仍然找不到這個資料夾'); };
    $('#urChange').onclick = async () => { await showSetup(); res(); };
  });
}
async function boot() {
  const st = document.createElement('style'); st.textContent = PAGE_CSS; document.head.appendChild(st);
  ST.info = await api.init(); ST.local = ST.info.local || {};
  if (!ST.local.dataDir) await showSetup();
  else if (!ST.info.dir.exists) await showUnreachable();
  await refresh();
  if (!ST.templates.length) { await seedPresets(); await refresh(); ST.local.seedLayout = Core.BANK_LAYOUT; saveLocal(); }
  if (ST.local.seedLayout !== Core.BANK_LAYOUT) await upgradeBankTemplates();
  renderDatalists(); renderHeader();
  ST.booted = true;
  await go(ST.local.tab && RENDER[ST.local.tab] ? ST.local.tab : 'single');
  checkReminders();
  setInterval(refresh, 15000);
  setInterval(checkReminders, 30 * 60 * 1000);
  loadPrinters();
  api.checkUpdate().then(u => { if (u) showUpdate(u); }).catch(() => {});
}
window.addEventListener('DOMContentLoaded', () => boot().catch(fail));
