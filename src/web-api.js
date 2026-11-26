'use strict';
/* 網頁版：在 Edge／Chrome 裡用「檔案系統存取」功能讀寫共用資料夾，取代桌面版的主程式。
   資料格式與桌面版相同，兩種版本可以共用同一個資料夾。 */
(function () {
  if (window.api) return;   // 桌面版已由 preload 提供
  const VERSION = window.SLIP_VERSION || 'web';
  const LS = 'slipPrinter.local', DRAFT = 'slipPrinter.draft.', MARKER = '套印資料.json';
  const KIND_RE = /^(templates|parties|sets|records\/\d{4}-\d{2}|serials\/[\w-]{1,40}\/(books|used))$/;
  const ID_RE = /^[\p{L}\p{N}_-][\p{L}\p{N}_.-]{0,79}$/u;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const clone = o => JSON.parse(JSON.stringify(o));

  /* 本機設定（這個瀏覽器） */
  let local = {};
  try { local = JSON.parse(localStorage.getItem(LS) || '{}') || {}; } catch (e) {}
  if (!local.machineId) local.machineId = '瀏覽器-' + Math.random().toString(36).slice(2, 6).toUpperCase();
  const saveLocal = () => { try { localStorage.setItem(LS, JSON.stringify(local)); } catch (e) {} };
  saveLocal();

  /* 資料夾代號存在 IndexedDB，下次開啟時再請使用者允許存取 */
  let dbp;
  const db = () => dbp || (dbp = new Promise((res, rej) => {
    const r = indexedDB.open('slipPrinter', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
  const kvGet = async k => { const d = await db(); return new Promise((res, rej) => { const q = d.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); };
  const kvSet = async (k, v) => { const d = await db(); return new Promise((res, rej) => { const tx = d.transaction('kv', 'readwrite'); tx.objectStore('kv').put(v, k); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); }); };

  let root = null, picked = null;
  async function perm(h, ask) {
    if (!h.queryPermission) return true;
    const o = { mode: 'readwrite' };
    if ((await h.queryPermission(o)) === 'granted') return true;
    if (!ask) return false;
    try { return (await h.requestPermission(o)) === 'granted'; } catch (e) { return false; }
  }
  async function loadRoot(ask) {
    if (local.dataMode === 'local') { root = await navigator.storage.getDirectory(); return true; }
    const h = await kvGet('root').catch(() => null);
    if (!h || !(await perm(h, ask))) return false;
    root = h; return true;
  }
  async function hasMarker(d) { try { await d.getFileHandle(MARKER); return true; } catch (e) { return false; } }
  async function status(ask) {
    const st = { path: local.dataDir || '', exists: false, writable: false, initialized: false };
    if (!local.dataDir) return st;
    if (!root && !(await loadRoot(ask))) { st.error = '需要允許瀏覽器存取資料夾'; return st; }
    st.exists = st.writable = true; st.initialized = await hasMarker(root);
    return st;
  }
  async function dirOf(kind, create) {
    if (!KIND_RE.test(kind)) throw new Error('不支援的資料類別：' + kind);
    if (!root) throw new Error('尚未連接資料夾');
    let d = root;
    for (const part of kind.split('/')) d = await d.getDirectoryHandle(part, { create });
    return d;
  }
  const fileName = id => { if (!ID_RE.test(String(id))) throw new Error('不合法的編號：' + id); return id + '.json'; };
  async function writeText(dir, name, text) {
    const fh = await dir.getFileHandle(name, { create: true });
    const w = await fh.createWritable(); await w.write(text); await w.close();   // 關閉時才一次寫入，別人不會讀到一半
  }
  const stamp = o => Object.assign(o, { updatedAt: new Date().toISOString(), updatedBy: local.userName || '', machine: local.machineId });

  const cache = new Map();
  async function list(kind) {
    let d;
    try { d = await dirOf(kind, false); } catch (e) { if (e.name === 'NotFoundError' || e.name === 'TypeError') return []; throw e; }
    const out = [];
    for await (const [name, h] of d.entries()) {
      if (h.kind !== 'file' || !name.endsWith('.json') || name.includes('.tmp') || name.includes('.crswap')) continue;
      try {
        const f = await h.getFile(), k = kind + '/' + name, c = cache.get(k);
        if (c && c.m === f.lastModified && c.s === f.size) { out.push(clone(c.o)); continue; }
        const o = JSON.parse(await f.text()); cache.set(k, { m: f.lastModified, s: f.size, o }); out.push(clone(o));
      } catch (e) { /* 正在寫入，下次再讀 */ }
    }
    return out;
  }

  /* 列印：用隱藏的頁框呼叫瀏覽器列印 */
  function printHtml(html) {
    return new Promise(res => {
      const f = document.createElement('iframe');
      f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
      document.body.appendChild(f);
      const d = f.contentDocument; d.open(); d.write(html); d.close();
      setTimeout(async () => {
        try { await f.contentDocument.fonts.ready; await Promise.all([...f.contentDocument.images].map(i => i.complete ? 1 : new Promise(r => { i.onload = i.onerror = r; }))); } catch (e) {}
        f.contentWindow.focus(); f.contentWindow.print();
        setTimeout(() => { f.remove(); res(); }, 300);
      }, 60);
    });
  }
  function pickFile(filters) {
    return new Promise(res => {
      const inp = document.createElement('input'); inp.type = 'file';
      inp.accept = (filters || []).flatMap(f => f.extensions.map(e => '.' + e)).join(',');
      inp.onchange = () => {
        const f = inp.files[0]; if (!f) { res(null); return; }
        const r = new FileReader();
        r.onload = () => res({ name: f.name, base64: String(r.result).split(',')[1] || '' });
        r.onerror = () => res(null); r.readAsDataURL(f);
      };
      inp.addEventListener('cancel', () => res(null));
      inp.click();
    });
  }
  function download(name, blob) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  window.api = {
    web: true,
    async init() {
      return { local: clone(local), version: VERSION, machine: local.machineId, osUser: '', web: true,
        defaultDir: '這個瀏覽器的內部儲存空間', dir: await status(false), platform: 'web' };
    },
    async setLocal(patch) { Object.assign(local, patch); saveLocal(); return clone(local); },
    async chooseDir() {
      if (!window.showDirectoryPicker) throw new Error('這個瀏覽器不能存取資料夾，請改用 Edge 或 Chrome 開啟');
      try { picked = await window.showDirectoryPicker({ id: 'slipPrinter', mode: 'readwrite' }); }
      catch (e) { if (e.name === 'AbortError') return null; throw e; }
      return picked.name;
    },
    async dirStatus(dir) {
      if (picked && dir === picked.name) return { path: dir, exists: true, writable: true, initialized: await hasMarker(picked) };
      return status(true);   // 由按鈕觸發，可以請使用者允許存取
    },
    async useDir(dir, mode) {
      if (mode === 'local') root = await navigator.storage.getDirectory();
      else {
        if (!picked || picked.name !== dir) throw new Error('請先選擇資料夾');
        if (!(await perm(picked, true))) throw new Error('需要允許瀏覽器存取這個資料夾');
        root = picked; await kvSet('root', picked);
      }
      for (const d of ['templates', 'parties', 'sets', 'records', 'serials', '安裝檔']) await root.getDirectoryHandle(d, { create: true });
      if (!(await hasMarker(root))) await writeText(root, MARKER, JSON.stringify({ app: '單據套印工具', format: 1, createdAt: new Date().toISOString(), createdBy: local.userName || '' }));
      local.dataDir = mode === 'local' ? '瀏覽器內部儲存空間' : dir; local.dataMode = mode; saveLocal(); cache.clear();
      return status(false);
    },
    async openDir() { throw new Error('網頁版無法直接開啟資料夾，請從檔案總管開啟'); },
    list,
    async put(kind, obj) { const d = await dirOf(kind, true); stamp(obj); await writeText(d, fileName(obj.id), JSON.stringify(obj)); return clone(obj); },
    async create(kind, obj) {   // 搶號碼：檔案已存在就失敗；寫入後再讀回確認是自己寫的
      const d = await dirOf(kind, true), name = fileName(obj.id);
      try { await d.getFileHandle(name); return false; } catch (e) { if (e.name !== 'NotFoundError') throw e; }
      const token = Math.random().toString(36).slice(2);
      stamp(obj); obj._claim = token; await writeText(d, name, JSON.stringify(obj));
      await sleep(250);
      try { const o = JSON.parse(await (await (await d.getFileHandle(name)).getFile()).text()); return o._claim === token; } catch (e) { return false; }
    },
    async del(kind, id) { const d = await dirOf(kind, false).catch(() => null); if (!d) return true; try { await d.removeEntry(fileName(id)); } catch (e) { if (e.name !== 'NotFoundError') throw e; } return true; },
    async months() {
      const out = [];
      try { const d = await root.getDirectoryHandle('records'); for await (const [n, h] of d.entries()) if (h.kind === 'directory' && /^\d{4}-\d{2}$/.test(n)) out.push(n); } catch (e) {}
      return out.sort().reverse();
    },
    async draftGet(tid) { try { return JSON.parse(localStorage.getItem(DRAFT + tid) || '[]'); } catch (e) { return []; } },
    async draftPut(tid, rows) { try { localStorage.setItem(DRAFT + tid, JSON.stringify(rows)); } catch (e) {} return true; },
    async printers() { return []; },
    async print(job) {
      await printHtml(job.html);
      const ok = confirm('剛才有印出來嗎？\n按「確定」記錄這次列印；沒有印出或按了取消，請按「取消」。');
      return { printed: ok, reason: ok ? '' : 'cancelled' };
    },
    async pdf(job) { alert('列印對話框出現後，「目的地」請選「另存為 PDF」。'); await printHtml(job.html); return 'PDF'; },
    openFile: pickFile,
    async saveFile({ name, base64, text }) {
      const blob = base64 != null ? new Blob([Uint8Array.from(atob(base64), c => c.charCodeAt(0))]) : new Blob([text], { type: 'application/json;charset=utf-8' });
      download(name, blob); return name;
    },
    async checkUpdate() { return null; },
    async runUpdate() { throw new Error('網頁版不需要安裝更新'); }
  };
})();
