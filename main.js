'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');

const MARKER = '套印資料.json';
const UPDATE_DIR = '安裝檔';
let win = null;
let local = {};

/* ---------- 本機設定（每台電腦各自一份） ---------- */
const localFile = () => path.join(app.getPath('userData'), 'local.json');
const draftDir = () => path.join(app.getPath('userData'), 'drafts');
function loadLocal() { try { local = JSON.parse(fs.readFileSync(localFile(), 'utf8')) || {}; } catch (e) { local = {}; } }
async function saveLocal() { await fsp.mkdir(app.getPath('userData'), { recursive: true }); await atomicWrite(localFile(), JSON.stringify(local, null, 1)); }

/* ---------- 檔案寫入：先寫暫存檔再改名，避免別人讀到寫一半的檔案 ---------- */
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function atomicWrite(file, text) {
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  await fsp.writeFile(tmp, text, 'utf8');
  for (let i = 0; i < 6; i++) {
    try { await fsp.rename(tmp, file); return; }
    catch (e) { if (!['EPERM', 'EBUSY', 'EACCES'].includes(e.code) || i === 5) { await fsp.unlink(tmp).catch(() => {}); throw e; } await sleep(80 * (i + 1)); }
  }
}

/* ---------- 共用資料夾 ---------- */
const KIND_RE = /^(templates|parties|sets|records\/\d{4}-\d{2}|serials\/[\w-]{1,40}\/(books|used))$/;
const ID_RE = /^[\p{L}\p{N}_-][\p{L}\p{N}_.-]{0,79}$/u;
function dataDir() { if (!local.dataDir) throw new Error('尚未設定資料夾'); return local.dataDir; }
function kindDir(kind) {
  if (!KIND_RE.test(kind)) throw new Error('不支援的資料類別：' + kind);
  return path.join(dataDir(), ...kind.split('/'));
}
function idFile(kind, id) {
  if (!ID_RE.test(String(id))) throw new Error('不合法的編號：' + id);
  return path.join(kindDir(kind), id + '.json');
}
const cache = new Map();
async function listKind(kind) {
  const dir = kindDir(kind);
  let names;
  try { names = await fsp.readdir(dir); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  const out = [];
  await Promise.all(names.filter(n => n.endsWith('.json') && !n.includes('.tmp')).map(async n => {
    const fp = path.join(dir, n);
    try {
      const st = await fsp.stat(fp); const c = cache.get(fp);
      if (c && c.m === st.mtimeMs && c.s === st.size) { out.push(c.o); return; }
      const o = JSON.parse(await fsp.readFile(fp, 'utf8'));
      cache.set(fp, { m: st.mtimeMs, s: st.size, o }); out.push(o);
    } catch (e) { /* 正在寫入或已刪除，下次再讀 */ }
  }));
  return out;
}
const stamp = o => Object.assign(o, { updatedAt: new Date().toISOString(), updatedBy: local.userName || os.userInfo().username, machine: os.hostname() });
async function dirStatus(dir) {
  const st = { path: dir, exists: false, writable: false, initialized: false };
  if (!dir) return st;
  try { st.exists = (await fsp.stat(dir)).isDirectory(); } catch (e) { return st; }
  try { await fsp.access(path.join(dir, MARKER)); st.initialized = true; } catch (e) {}
  const probe = path.join(dir, `.寫入測試-${os.hostname()}-${process.pid}`);
  try { await fsp.writeFile(probe, 'ok'); await fsp.unlink(probe); st.writable = true; } catch (e) { st.error = e.message; }
  return st;
}
async function initDir(dir) {
  for (const d of ['templates', 'parties', 'sets', 'records', 'serials', UPDATE_DIR]) await fsp.mkdir(path.join(dir, d), { recursive: true });
  const mk = path.join(dir, MARKER);
  try { await fsp.access(mk); } catch (e) {
    await fsp.writeFile(mk, JSON.stringify({ app: '單據套印工具', format: 1, createdAt: new Date().toISOString(), createdBy: local.userName || '' }, null, 1));
  }
  await fsp.writeFile(path.join(dir, UPDATE_DIR, '請把新版安裝檔放在這裡.txt'),
    '把新版的「SlipPrinter-Setup-版本.exe」放進這個資料夾，同仁開啟程式時就會看到更新提示。\r\n', 'utf8').catch(() => {});
}

/* ---------- IPC ---------- */
function handle(ch, fn) {
  ipcMain.handle(ch, async (e, ...a) => {
    try { return { ok: true, v: await fn(...a) }; } catch (err) { return { ok: false, error: err && err.message || String(err) }; }
  });
}
handle('init', async () => ({
  local, version: app.getVersion(), machine: os.hostname(), osUser: os.userInfo().username,
  defaultDir: path.join(app.getPath('documents'), '單據套印資料'),
  dir: await dirStatus(local.dataDir), platform: process.platform
}));
handle('local:set', async patch => { Object.assign(local, patch); await saveLocal(); return local; });
handle('dir:choose', async () => {
  const r = await dialog.showOpenDialog(win, { title: '選擇資料夾', properties: ['openDirectory', 'createDirectory'] });
  return r.canceled ? null : r.filePaths[0];
});
handle('dir:status', dir => dirStatus(dir));
handle('dir:use', async (dir, mode) => {
  await fsp.mkdir(dir, { recursive: true });
  const st = await dirStatus(dir);
  if (!st.writable) throw new Error('這個資料夾無法寫入：' + (st.error || dir));
  await initDir(dir);
  local.dataDir = dir; local.dataMode = mode; cache.clear(); await saveLocal();
  return dirStatus(dir);
});
handle('dir:open', async sub => { const p = sub ? path.join(dataDir(), sub) : dataDir(); await fsp.mkdir(p, { recursive: true }); return shell.openPath(p); });

handle('store:list', kind => listKind(kind));
handle('store:put', async (kind, obj) => {
  const fp = idFile(kind, obj.id); await fsp.mkdir(path.dirname(fp), { recursive: true });
  stamp(obj); await atomicWrite(fp, JSON.stringify(obj)); return obj;
});
handle('store:create', async (kind, obj) => {   // 只在檔案不存在時建立，用來搶號碼
  const fp = idFile(kind, obj.id); await fsp.mkdir(path.dirname(fp), { recursive: true });
  stamp(obj);
  try { await fsp.writeFile(fp, JSON.stringify(obj), { flag: 'wx' }); return true; }
  catch (e) { if (e.code === 'EEXIST') return false; throw e; }
});
handle('store:del', async (kind, id) => { await fsp.unlink(idFile(kind, id)).catch(e => { if (e.code !== 'ENOENT') throw e; }); return true; });
handle('store:months', async () => {
  try { return (await fsp.readdir(path.join(dataDir(), 'records'))).filter(n => /^\d{4}-\d{2}$/.test(n)).sort().reverse(); }
  catch (e) { return []; }
});

handle('draft:get', async tid => {
  if (!/^[\w-]+$/.test(tid)) return [];
  try { return JSON.parse(await fsp.readFile(path.join(draftDir(), tid + '.json'), 'utf8')); } catch (e) { return []; }
});
handle('draft:put', async (tid, rows) => {
  if (!/^[\w-]+$/.test(tid)) return false;
  await fsp.mkdir(draftDir(), { recursive: true });
  await atomicWrite(path.join(draftDir(), tid + '.json'), JSON.stringify(rows)); return true;
});

handle('printers', async () => (await win.webContents.getPrintersAsync()).map(p => ({ name: p.name, displayName: p.displayName || p.name, isDefault: !!p.isDefault })));

async function renderJob(job, fn) {
  const w = new BrowserWindow({ show: false, width: 900, height: 700, webPreferences: { sandbox: true, javascript: true } });
  const tmp = path.join(os.tmpdir(), `slip-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.html`);
  try {
    await fsp.writeFile(tmp, job.html, 'utf8');
    await w.loadFile(tmp);
    await w.webContents.executeJavaScript(
      'document.fonts.ready.then(()=>Promise.all([...document.images].map(i=>i.complete?1:new Promise(r=>{i.onload=i.onerror=r}))))');
    return await fn(w);
  } finally { if (!w.isDestroyed()) w.destroy(); fsp.unlink(tmp).catch(() => {}); }
}
const pdfOpts = job => ({ pageSize: { width: job.w / 25.4, height: job.h / 25.4 }, margins: { top: 0, bottom: 0, left: 0, right: 0 },
  printBackground: true, preferCSSPageSize: true });
handle('print', job => renderJob(job, async w => {
  if (process.env.SLIP_FAKE_PRINT) {   // 測試用：把要送到印表機的內容存成 PDF
    const f = path.join(process.env.SLIP_FAKE_PRINT, `print-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
    await fsp.writeFile(f + '.pdf', await w.webContents.printToPDF(pdfOpts(job)));
    await fsp.writeFile(f + '.json', JSON.stringify(Object.assign({}, job, { html: undefined })));
    return { printed: true, reason: '' };
  }
  return new Promise(res => {
    const opts = { silent: !job.dialog, printBackground: true, deviceName: job.printer || '', copies: Math.max(1, job.copies | 0 || 1),
      margins: { marginType: 'none' }, landscape: false };
    if (job.paper !== 'driver') opts.pageSize = { width: Math.round(job.w * 1000), height: Math.round(job.h * 1000) };
    w.webContents.print(opts, (ok, reason) => res({ printed: ok, reason: reason || '' }));
  });
}));
handle('pdf', async job => {
  let file = job.file;
  if (!file) {
    const r = await dialog.showSaveDialog(win, { title: '另存 PDF', defaultPath: job.name || '套印.pdf', filters: [{ name: 'PDF', extensions: ['pdf'] }] });
    if (r.canceled) return null; file = r.filePath;
  }
  const buf = await renderJob(job, w => w.webContents.printToPDF(pdfOpts(job)));
  await fsp.writeFile(file, buf);
  if (!job.file) shell.openPath(file);
  return file;
});

handle('file:open', async filters => {
  const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters });
  if (r.canceled) return null;
  const p = r.filePaths[0], buf = await fsp.readFile(p);
  return { name: path.basename(p), base64: buf.toString('base64') };
});
handle('file:save', async ({ name, base64, text, filters }) => {
  const r = await dialog.showSaveDialog(win, { defaultPath: name, filters });
  if (r.canceled) return null;
  await fsp.writeFile(r.filePath, base64 != null ? Buffer.from(base64, 'base64') : text, base64 != null ? undefined : 'utf8');
  return r.filePath;
});

/* ---------- 更新：檢查共用資料夾的「安裝檔」 ---------- */
const verNum = v => v.split('.').map(Number).reduce((a, b) => a * 1000 + b, 0);
handle('update:check', async () => {
  if (!local.dataDir) return null;
  let names; try { names = await fsp.readdir(path.join(local.dataDir, UPDATE_DIR)); } catch (e) { return null; }
  let best = null;
  for (const n of names) {
    const m = n.match(/^SlipPrinter-Setup-(\d+\.\d+\.\d+)\.exe$/i);
    if (m && verNum(m[1]) > verNum(app.getVersion()) && (!best || verNum(m[1]) > verNum(best.version))) best = { version: m[1], file: n };
  }
  return best;
});
handle('update:run', async file => {
  if (!/^SlipPrinter-Setup-\d+\.\d+\.\d+\.exe$/i.test(file)) throw new Error('檔名不符');
  const err = await shell.openPath(path.join(local.dataDir, UPDATE_DIR, file));
  if (err) throw new Error(err);
  setTimeout(() => app.quit(), 1200);
  return true;
});

/* ---------- 視窗 ---------- */
function createWindow() {
  const b = local.bounds || { width: 1360, height: 860 };
  win = new BrowserWindow({
    ...b, minWidth: 1000, minHeight: 640, show: false, title: '單據套印工具', backgroundColor: '#F1F5F2',
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false }
  });
  if (local.maximized) win.maximize();
  win.once('ready-to-show', () => win.show());
  win.loadFile(path.join(__dirname, 'src', 'index.html'));
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && ((input.control && input.shift && input.key.toLowerCase() === 'i') || input.key === 'F12')) win.webContents.toggleDevTools();
  });
  win.on('close', () => {
    local.maximized = win.isMaximized();
    if (!local.maximized) local.bounds = win.getBounds();
    try { fs.mkdirSync(app.getPath('userData'), { recursive: true }); fs.writeFileSync(localFile(), JSON.stringify(local, null, 1)); } catch (e) {}
  });
}

if (process.env.SLIP_USERDATA) app.setPath('userData', process.env.SLIP_USERDATA);
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    loadLocal();
    createWindow();
  });
  app.on('window-all-closed', () => app.quit());
}
