'use strict';
/* 每月固定單據：存放在共用資料夾 sets/<編號>.json，一組可包含不同銀行、不同版型的單據 */
ST.sets = ST.sets || [];
ST.setSel = '';
let monthCache = { m: '', recs: [] };

const thisMonth = () => monthOf(new Date());
async function monthRecs(force) {
  const m = thisMonth();
  if (force || monthCache.m !== m) monthCache = { m, recs: await api.list('records/' + m).catch(() => []) };
  return monthCache.recs;
}
const setOf = id => ST.sets.find(s => s.id === id);
const tplOf = id => ST.templates.find(t => t.id === id);
function sortSets() { ST.sets.sort((a, b) => (a.day || 99) - (b.day || 99) || (a.name || '').localeCompare(b.name || '', 'zh-Hant')); }
function saveSet(set, ms = 0) {
  const run = async () => { try { const r = await api.put('sets', set); set.updatedAt = r.updatedAt; set.updatedBy = r.updatedBy; } catch (e) { fail(e); } };
  if (ms) later('set:' + set.id, run, ms); else return run();
}
function itemStatus(set, recs) {
  const mine = recs.filter(r => r.setId === set.id && r.status !== 'void');
  const done = new Set(mine.map(r => r.setItem));
  const items = (set.items || []).filter(i => i.on !== false);
  const last = mine.sort((a, b) => b.at.localeCompare(a.at))[0];
  return { done, total: items.length, printed: items.filter(i => done.has(i.id)).length, last };
}
const amountCol = t => t && t.columns.find(c => c.kind === 'input' && c.name === '金額');
function cleanValues(t, row) {   // 只保留輸入欄位，日期等「今天」欄位列印時再帶入
  const v = {};
  t.columns.forEach(c => { if (c.kind === 'input' && c.def !== '今天' && row[c.name] != null && String(row[c.name]).trim() !== '') v[c.name] = String(row[c.name]); });
  return v;
}
function itemText(it) {
  const t = tplOf(it.tid); if (!t) return '（版型已被刪除）';
  return recSummary({ tid: it.tid, values: rowVals(t, it.values || {}) }) || '（尚未填寫）';
}
const dueDay = set => { const d = new Date(), last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(); return Math.min(set.day, last); };

/* ---------- 畫面 ---------- */
async function renderMonthly() {
  const recs = await monthRecs(true);
  sortSets();
  if (!setOf(ST.setSel)) ST.setSel = ST.sets[0] ? ST.sets[0].id : '';
  const list = ST.sets.map(s => {
    const st = itemStatus(s, recs), done = st.total && st.printed >= st.total;
    return `<div data-set="${s.id}" class="${s.id === ST.setSel ? 'sel' : ''}"><b>${esc(s.name || '未命名')}</b><br>
      <span class="note">${s.day ? `每月 ${s.day === 31 ? '月底' : s.day + ' 日'}｜` : ''}${done ? '本月已印完' : `本月 ${st.printed}／${st.total}`}</span></div>`;
  }).join('') || '<div class="note">還沒有每月固定的單據。</div>';
  view.innerHTML = `<div class="split"><div class="panel" style="max-height:none">
      <h3>每月固定單據</h3>
      <div class="fieldlist" style="max-height:none">${list}</div>
      <div class="toolbar" style="margin-top:10px"><button class="btn pri" data-a="newSet">新增一組</button></div>
      <p class="note">把每個月都要印的單據存成一組，例如「每月 5 日 房租與水電匯款」。一組可以混合不同銀行的單據。也可以在「批次套印」勾選資料後按「存成每月固定」，或在「套印記錄」把印過的單據加進來。所有同仁共用。</p>
    </div><div id="setDetail"></div></div>`;
  drawSetDetail(recs);
}
function drawSetDetail(recs) {
  const box = $('#setDetail'); if (!box) return;
  const set = setOf(ST.setSel);
  if (!set) { box.innerHTML = '<div class="card"><p>按「新增一組」建立第一組每月固定單據。</p></div>'; return; }
  const st = itemStatus(set, recs || monthCache.recs);
  const days = [[0, '不提醒'], ...Array.from({ length: 28 }, (_, i) => [i + 1, `每月 ${i + 1} 日`]), [31, '每月月底']];
  const rowsHtml = (set.items || []).map((it, i) => {
    const t = tplOf(it.tid), ac = amountCol(t);
    return `<tr data-it="${it.id}"><td class="c"><input type="checkbox" class="ion" ${it.on !== false ? 'checked' : ''} aria-label="每月列印"></td><td class="c note">${i + 1}</td>
      <td class="t">${esc(t ? t.name : '（已刪除）')}</td><td class="t wrap">${esc(itemText(it))}</td>
      <td class="t" style="text-align:right">${ac && it.values[ac.name] ? '$' + esc(fmtNum(it.values[ac.name])) : ''}</td>
      <td class="c">${st.done.has(it.id) ? '<span class="badge">已印</span>' : ''}</td>
      <td class="c"><button class="btn sm" data-ia="edit">編輯</button> <button class="btn sm" data-ia="up" title="上移">↑</button> <button class="btn sm" data-ia="down" title="下移">↓</button> <button class="btn sm warn" data-ia="del">刪除</button></td></tr>`;
  }).join('') || '<tr><td colspan="7" class="empty">這一組還沒有單據。按「新增單據」加入。</td></tr>';
  box.innerHTML = `<div class="card">
    <div class="row2" style="grid-template-columns:90px minmax(0,1fr)">
      <label>名稱</label><input data-s="name" value="${esc(set.name || '')}">
      <label>提醒日</label><select data-s="day">${days.map(([v, l]) => `<option value="${v}" ${+set.day === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <label>備註</label><input data-s="note" value="${esc(set.note || '')}" placeholder="例如：房租、水電、保全費">
    </div>
    <p style="margin:14px 0 6px">本月（${thisMonth()}）已印 <b>${st.printed}</b>／${st.total} 張${st.last ? `，最後一次 ${esc(fmtTime(st.last.at))} ${esc(st.last.by || '')}` : ''}</p>
    <div class="toolbar"><button class="btn pri" data-a="runSet" ${st.total ? '' : 'disabled'}>列印本月單據</button><button class="btn" data-a="addItem">新增單據</button>
      <span class="spacer"></span><button class="btn warn" data-a="delSet">刪除這一組</button></div>
    <div class="tablewrap"><table class="grid fit"><thead><tr><th title="取消勾選的單據不會列印">每月</th><th>#</th><th>版型</th><th>內容</th><th>金額</th><th>本月</th><th></th></tr></thead><tbody>${rowsHtml}</tbody></table></div>
    <p class="note">列印時日期會自動帶入當天，金額可以在列印前修改。不同版型會依序列印，每換一種單據都會提示要放入哪一種、幾張。最後修改：${esc(set.updatedBy || '')} ${set.updatedAt ? esc(fmtTime(set.updatedAt)) : ''}</p></div>`;
}

/* ---------- 對話框 ---------- */
function dialog(id, cls) {
  let d = document.getElementById(id);
  if (!d) { d = document.createElement('dialog'); d.id = id; if (cls) d.className = cls; document.body.appendChild(d); }
  return d;
}
function itemDialog(set, it) {
  return new Promise(res => {
    const d = dialog('dlgItem', 'wide'), isNew = !it;
    let tid = it ? it.tid : (tpl() && tpl().id), vals = Object.assign({}, it ? it.values : {});
    const draw = () => {
      const t = tplOf(tid);
      const cols = t ? t.columns.filter(c => c.kind === 'input' && c.def !== '今天') : [];
      d.innerHTML = `<h3>${isNew ? '新增' : '編輯'}每月單據</h3>
        <div class="row2" style="grid-template-columns:130px minmax(0,1fr);max-height:60vh;overflow:auto;padding-right:4px">
          <label>版型</label><select id="itTpl" ${isNew ? '' : 'disabled'}>${ST.templates.map(x => `<option value="${x.id}" ${x.id === tid ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>
          ${cols.map(c => `<label>${esc(c.name)}</label><input data-ic="${esc(c.name)}" value="${esc(vals[c.name] || '')}" ${c.party === 'code' ? 'list="dlCode"' : c.party === 'name' ? 'list="dlName"' : ''} autocomplete="off">`).join('')}
        </div>
        <p class="note">日期不必填，列印時自動帶入當天。輸入代號或名稱後按 Enter 會帶入往來對象。</p>
        <div class="dlg-actions"><button class="btn" data-x="cancel">取消</button><button class="btn pri" data-x="ok">儲存</button></div>`;
      const sel = d.querySelector('#itTpl'); if (sel) sel.onchange = () => { collect(); tid = sel.value; vals = {}; draw(); };
      d.querySelectorAll('[data-ic]').forEach(inp => {
        const lookup = () => {
          const c = t.columns.find(x => x.name === inp.dataset.ic);
          if (!c || !['code', 'name'].includes(c.party)) return;
          const p = findParty(inp.value); if (!p) return;
          collect(); applyParty(t, vals, p); d.querySelectorAll('[data-ic]').forEach(i => { i.value = vals[i.dataset.ic] || ''; });
        };
        inp.addEventListener('change', lookup);
        inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); lookup(); } });
      });
      d.querySelector('[data-x="cancel"]').onclick = () => { d.close(); res(null); };
      d.querySelector('[data-x="ok"]').onclick = () => { collect(); d.close(); res({ tid, values: cleanValues(tplOf(tid), vals) }); };
    };
    const collect = () => d.querySelectorAll('[data-ic]').forEach(i => { vals[i.dataset.ic] = i.value.trim(); });
    d.oncancel = () => res(null);
    draw(); d.showModal();
  });
}
function pickSetDialog(n) {
  return new Promise(res => {
    const d = dialog('dlgPick');
    d.innerHTML = `<h3>存成每月固定單據</h3><p class="note">把 ${n} 筆資料加入哪一組？</p>
      <div class="row2"><label>加入</label><select id="pkSet">${ST.sets.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}<option value="">（新增一組）</option></select>
      <label>新的一組名稱</label><input id="pkName" placeholder="例如：每月 5 日 房租水電"></div>
      <div class="dlg-actions"><button class="btn" data-x="cancel">取消</button><button class="btn pri" data-x="ok">加入</button></div>`;
    const sel = d.querySelector('#pkSet'), nm = d.querySelector('#pkName');
    const sync = () => { nm.disabled = !!sel.value; }; sel.onchange = sync; sync();
    d.querySelector('[data-x="cancel"]').onclick = () => { d.close(); res(null); };
    d.querySelector('[data-x="ok"]').onclick = async () => {
      if (sel.value) { d.close(); res(setOf(sel.value)); return; }
      const name = nm.value.trim(); if (!name) { nm.focus(); return; }
      d.close(); res(await createSet(name));
    };
    d.oncancel = () => res(null);
    d.showModal();
  });
}
function runDialog(set) {
  return new Promise(res => {
    const d = dialog('dlgRun', 'wide'), st = itemStatus(set, monthCache.recs);
    const items = (set.items || []).filter(i => i.on !== false && tplOf(i.tid));
    d.innerHTML = `<h3>列印「${esc(set.name)}」本月單據</h3>
      <p class="note">日期會自動帶入今天。本月已印過的單據預設不勾選。</p>
      <div class="tablewrap" style="max-height:55vh"><table class="grid fit"><thead><tr><th></th><th>版型</th><th>內容</th><th>金額</th><th>本月</th></tr></thead><tbody>
      ${items.map(it => { const t = tplOf(it.tid), ac = amountCol(t); return `<tr data-it="${it.id}"><td class="c"><input type="checkbox" class="rsel2" ${st.done.has(it.id) ? '' : 'checked'}></td>
        <td class="t">${esc(t.name)}</td><td class="t wrap">${esc(itemText(it))}</td>
        <td>${ac ? `<input class="ramt" value="${esc(it.values[ac.name] || '')}" style="border:0;width:120px;text-align:right;padding:7px 8px">` : '<span class="note" style="padding:0 8px">見內容</span>'}</td>
        <td class="c">${st.done.has(it.id) ? '<span class="badge">已印</span>' : ''}</td></tr>`; }).join('')}
      </tbody></table></div>
      <label class="chk"><input type="checkbox" id="runKeep" checked> 把修改後的金額存成下個月的預設</label>
      <div class="dlg-actions"><button class="btn" data-x="cancel">取消</button><button class="btn pri" data-x="ok">開始列印</button></div>`;
    d.querySelector('[data-x="cancel"]').onclick = () => { d.close(); res(null); };
    d.querySelector('[data-x="ok"]').onclick = () => {
      const pick = [];
      d.querySelectorAll('tbody tr[data-it]').forEach(tr => {
        if (!tr.querySelector('.rsel2').checked) return;
        const it = items.find(x => x.id === tr.dataset.it), amt = tr.querySelector('.ramt');
        pick.push({ it, amount: amt ? amt.value.trim() : null });
      });
      d.close(); res({ pick, keep: d.querySelector('#runKeep').checked });
    };
    d.oncancel = () => res(null);
    d.showModal();
  });
}

/* ---------- 動作 ---------- */
async function createSet(name) {
  const s = { id: uid(), name, day: 0, note: '', items: [] };
  ST.sets.push(s); await saveSet(s); ST.setSel = s.id; return s;
}
async function addToSet(t, rows) {
  rows = rows.filter(r => hasInput(t, r));
  if (!rows.length) { toast('沒有可加入的資料'); return; }
  const set = await pickSetDialog(rows.length); if (!set) return;
  set.items = set.items || [];
  rows.forEach(r => set.items.push({ id: uid(), tid: t.id, on: true, values: cleanValues(t, r) }));
  await saveSet(set); ST.setSel = set.id;
  toast(`已加入「${set.name}」，共 ${set.items.length} 張`);
}
async function runSet() {
  const set = setOf(ST.setSel); if (!set) return;
  await monthRecs(true);
  const r = await runDialog(set); if (!r || !r.pick.length) return;
  if (r.keep) {
    let changed = false;
    r.pick.forEach(({ it, amount }) => { const ac = amountCol(tplOf(it.tid)); if (ac && amount != null && amount !== (it.values[ac.name] || '')) { it.values[ac.name] = amount; changed = true; } });
    if (changed) await saveSet(set);
  }
  const groups = [];
  r.pick.forEach(p => { let g = groups.find(x => x.tid === p.it.tid); if (!g) groups.push(g = { tid: p.it.tid, list: [] }); g.list.push(p); });
  let printed = 0;
  for (const g of groups) {
    const t = tplOf(g.tid), ps = pset(t);
    if (!confirm(`請在「${printerLabel(ps.printer)}」放入「${t.name}」${g.list.length} 張。\n準備好後按「確定」開始列印；按「取消」略過這一種單據。`)) continue;
    const rows = g.list.map(({ it, amount }) => { const row = Object.assign(blankRow(t), it.values); const ac = amountCol(t); if (ac && amount != null) row[ac.name] = amount; return row; });
    const res = await printJob(t, rows, { meta: { setId: set.id, setName: set.name, itemIds: g.list.map(p => p.it.id) } });
    if (res.ok) printed += rows.length;
    else if (!confirm(`「${t.name}」沒有印出。要繼續列印其他單據嗎？`)) break;
  }
  await monthRecs(true);
  if (ST.tab === 'monthly') renderMonthly();
  checkReminders();
  if (printed) toast(`「${set.name}」本次共印出 ${printed} 張`, 5000);
}
Object.assign(ACTIONS, {
  async newSet() { const name = await ask('新的一組名稱', '', '例如：每月 5 日 房租水電匯款'); if (!name) return; await createSet(name); renderMonthly(); },
  async addItem() { const set = setOf(ST.setSel); if (!set) return; const r = await itemDialog(set, null); if (!r) return; set.items = set.items || []; set.items.push(Object.assign({ id: uid(), on: true }, r)); await saveSet(set); drawSetDetail(); },
  async delSet() { const set = setOf(ST.setSel); if (!set || !confirm(`刪除「${set.name}」這一組？所有同仁都會看不到。已印的套印記錄會保留。`)) return; await api.del('sets', set.id); ST.sets = ST.sets.filter(s => s !== set); ST.setSel = ''; renderMonthly(); checkReminders(); },
  runSet,
  async toSet() { const t = tpl(), list = rows().filter(r => r._sel); if (!list.length) { toast('請先勾選要存成每月固定的資料'); return; } await addToSet(t, list); }
});

view.addEventListener('click', async e => {
  if (ST.tab !== 'monthly') return;
  const s = e.target.closest('[data-set]');
  if (s) { ST.setSel = s.dataset.set; renderMonthly(); return; }
  const b = e.target.closest('[data-ia]'); if (!b) return;
  const set = setOf(ST.setSel), id = b.closest('tr').dataset.it, i = set.items.findIndex(x => x.id === id); if (i < 0) return;
  const act = b.dataset.ia;
  if (act === 'edit') { const r = await itemDialog(set, set.items[i]); if (!r) return; set.items[i].values = r.values; }
  if (act === 'up' && i > 0) set.items.splice(i - 1, 0, set.items.splice(i, 1)[0]);
  if (act === 'down' && i < set.items.length - 1) set.items.splice(i + 1, 0, set.items.splice(i, 1)[0]);
  if (act === 'del') { if (!confirm('從這一組移除這張單據？')) return; set.items.splice(i, 1); }
  await saveSet(set); drawSetDetail();
});
view.addEventListener('input', e => {
  if (ST.tab !== 'monthly' || !e.target.dataset.s || e.target.tagName === 'SELECT') return;
  const set = setOf(ST.setSel); if (!set) return;
  set[e.target.dataset.s] = e.target.value; saveSet(set, 600);
  if (e.target.dataset.s === 'name') { const el = view.querySelector(`[data-set="${set.id}"] b`); if (el) el.textContent = e.target.value || '未命名'; }
});
view.addEventListener('change', async e => {
  if (ST.tab !== 'monthly') return;
  const set = setOf(ST.setSel); if (!set) return;
  if (e.target.dataset.s === 'day') { set.day = +e.target.value; await saveSet(set); renderMonthly(); checkReminders(); return; }
  if (e.target.classList.contains('ion')) { const it = set.items.find(x => x.id === e.target.closest('tr').dataset.it); if (it) { it.on = e.target.checked; await saveSet(set); drawSetDetail(); } }
});

/* ---------- 提醒 ---------- */
async function checkReminders() {
  const bar = $('#remindBar'); if (!bar) return;
  const today = new Date().getDate(), recs = await monthRecs(true);
  const due = ST.sets.filter(s => s.day && today >= dueDay(s)).filter(s => { const st = itemStatus(s, recs); return st.total && st.printed < st.total; });
  if (!due.length) { bar.hidden = true; return; }
  bar.hidden = false;
  bar.innerHTML = `<span>本月還沒印完的固定單據：${due.map(s => esc(s.name)).join('、')}</span><button class="btn sm" id="btnRemind">前往列印</button>`;
  $('#btnRemind').onclick = () => { ST.setSel = due[0].id; go('monthly'); };
}
RENDER.monthly = renderMonthly;
