const { chromium, _electron: electron } = require('playwright'); const fs = require('fs'), path = require('path');
const APP = path.resolve(__dirname, '..'), W = path.join(require('os').tmpdir(), 'slip-web'), S = W + '/shared', SHOT = W + '/shots';
const HTML = 'file://' + APP + '/dist-web/單據套印工具.html';
for (const d of [S, SHOT, W + '/ud']) fs.rmSync(d, { recursive: true, force: true }); [S, SHOT].forEach(d => fs.mkdirSync(d, { recursive: true }));
const errors = []; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) errors.push(m); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const readAll = d => { try { return fs.readdirSync(d).filter(n => n.endsWith('.json')).map(n => JSON.parse(fs.readFileSync(path.join(d, n), 'utf8'))); } catch (e) { return []; } };
const month = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
// 把真實資料夾包成瀏覽器的資料夾代號
const FAKE = `(() => {
  class FH { constructor(p, n) { this.kind = 'file'; this.p = p; this.name = n; }
    async getFile() { const st = await window.__fs('stat', this.p); if (!st) { const e = new Error('nf'); e.name = 'NotFoundError'; throw e; } const t = await window.__fs('read', this.p); return { lastModified: st.m, size: st.s, text: async () => t }; }
    async createWritable() { let buf = ''; const p = this.p; return { write: async d => { buf += typeof d === 'string' ? d : new TextDecoder().decode(d); }, close: async () => { await window.__fs('write', p, buf); } }; } }
  class DH { constructor(p, n) { this.kind = 'directory'; this.p = p; this.name = n; }
    async queryPermission() { return 'granted'; } async requestPermission() { return 'granted'; }
    async getDirectoryHandle(n, o = {}) { const p = this.p + '/' + n; const st = await window.__fs('stat', p); if (!st) { if (!o.create) { const e = new Error('nf'); e.name = 'NotFoundError'; throw e; } await window.__fs('mkdir', p); } return new DH(p, n); }
    async getFileHandle(n, o = {}) { const p = this.p + '/' + n; const st = await window.__fs('stat', p); if (!st) { if (!o.create) { const e = new Error('nf'); e.name = 'NotFoundError'; throw e; } await window.__fs('write', p, ''); } return new FH(p, n); }
    async removeEntry(n) { const r = await window.__fs('rm', this.p + '/' + n); if (!r) { const e = new Error('nf'); e.name = 'NotFoundError'; throw e; } }
    async *entries() { for (const [n, isDir] of await window.__fs('ls', this.p)) yield [n, isDir ? new DH(this.p + '/' + n, n) : new FH(this.p + '/' + n, n)]; } }
  window.showDirectoryPicker = async () => new DH(window.__root, '會計共用');
})();`;
async function webUser(browser, name) {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 820 } });
  await ctx.exposeFunction('__fs', async (op, p, data) => {
    try {
      if (op === 'stat') { const s = fs.statSync(p); return { m: s.mtimeMs, s: s.size }; }
      if (op === 'read') return fs.readFileSync(p, 'utf8');
      if (op === 'write') { fs.writeFileSync(p, data); return true; }
      if (op === 'mkdir') { fs.mkdirSync(p, { recursive: true }); return true; }
      if (op === 'rm') { fs.unlinkSync(p); return true; }
      if (op === 'ls') return fs.readdirSync(p, { withFileTypes: true }).map(d => [d.name, d.isDirectory()]);
    } catch (e) { return null; }
  });
  await ctx.addInitScript(`window.__root = ${JSON.stringify(S)};` + FAKE + `window.confirm = m => { (window.__c = window.__c || []).push(m); return true; }; window.alert = () => {}; window.print = () => {};`);
  const page = await ctx.newPage(); page.on('pageerror', e => { console.log(name, 'PAGEERROR', e.message); errors.push(e.message); });
  await page.goto(HTML);
  // 讓頁框的列印不跳出視窗
  await page.evaluate(() => { const o = HTMLIFrameElement.prototype; const d = Object.getOwnPropertyDescriptor(o, 'contentWindow'); Object.defineProperty(o, 'contentWindow', { get() { const w = d.get.call(this); try { w.print = () => { window.__printed = (window.__printed || 0) + 1; window.__lastHtml = w.document.documentElement.outerHTML; }; } catch (e) {} return w; } }); });
  return { ctx, page };
}
(async () => {
  const browser = await chromium.launch();
  const A = await webUser(browser, 'A'), p = A.page;
  await p.waitForSelector('#setup:not([hidden])');
  await p.fill('#suName', '王小明'); await p.click('#suPick'); await sleep(300);
  ok((await p.textContent('#suPath')).includes('會計共用'), '網頁版可選擇資料夾');
  await p.screenshot({ path: SHOT + '/w1-setup.png' });
  await p.click('#suGo'); await sleep(3000); console.log('ERR', await p.evaluate(() => JSON.stringify({ t: ST.templates.length, booted: ST.booted, toast: document.querySelector('#toast').textContent, view: document.querySelector('#view').innerText.slice(0,200) }))); await p.waitForSelector('#tabs button[aria-selected="true"]'); await sleep(800);
  ok(readAll(S + '/templates').length === 10 && fs.existsSync(S + '/套印資料.json'), '網頁版建立共用資料夾與 10 個版型');
  // 逐筆列印
  await p.selectOption('#tplSel', 'hn-withdraw'); await p.click('#tabs button[data-tab="single"]'); await sleep(400);
  await p.fill('.entry input[data-col="帳號"]', '123456789012'); await p.fill('.entry input[data-col="金額"]', '20000');
  await p.keyboard.press('Control+Enter'); await sleep(1500);
  const printed = await p.evaluate(() => window.__printed || 0), html = await p.evaluate(() => window.__lastHtml || '');
  ok(printed === 1 && /@page\{size:202.4mm 95mm/.test(html) && html.includes('貳'), '網頁版送出列印（頁面尺寸 202.4×95 mm）');
  ok(readAll(`${S}/records/${month()}`).length === 1, '網頁版寫入套印記錄');
  await p.screenshot({ path: SHOT + '/w2-single.png' });
  // 發票號碼：網頁版兩人同時搶號
  await p.selectOption('#tplSel', 'inv3'); await p.click('#tabs button[data-tab="records"]'); await sleep(600);
  await p.fill('#bkStart', 'AB00000001'); await p.fill('#bkCount', '20'); await p.click('[data-a="addBook"]'); await sleep(600);
  const B = await webUser(browser, 'B'), q = B.page;
  await q.waitForSelector('#setup:not([hidden])'); await q.fill('#suName', '李小華'); await q.click('#suPick'); await sleep(300);
  ok((await q.textContent('#suPath')).includes('同仁已在使用'), '第二位同仁選同一資料夾時看得出已有資料');
  await q.click('#suGo'); await q.waitForSelector('#tabs button[aria-selected="true"]'); await sleep(600);
  for (const [c, who] of [[p, '甲'], [q, '乙']]) {
    await c.selectOption('#tplSel', 'inv3'); await c.click('#tabs button[data-tab="batch"]'); await sleep(400);
    await c.click('[data-a="paste"]'); await c.fill('#pasteTa', ['買受人\t品名1\t數量1\t單價1', ...[1, 2, 3].map(i => `${who}公司${i}\t講義\t${i}\t100`)].join('\n')); await c.click('#pasteAppend'); await sleep(300);
  }
  await Promise.all([p.click('[data-a="printBatch"]'), q.click('[data-a="printBatch"]')]); await sleep(4000);
  const serials = readAll(`${S}/records/${month()}`).filter(r => r.tid === 'inv3').map(r => r.serial).sort();
  ok(serials.length === 6 && new Set(serials).size === 6, '網頁版兩人同時列印發票，號碼不重複：' + serials.join(','));
  await browser.close();
  // 桌面版讀同一個資料夾
  fs.mkdirSync(W + '/ud', { recursive: true });
  fs.writeFileSync(W + '/ud/local.json', JSON.stringify({ userName: '桌面版', dataDir: S, dataMode: 'shared', seedLayout: 'scan-2026-11-26', tab: 'records' }));
  const app = await electron.launch({ executablePath: require(APP + '/node_modules/electron'), args: ['--no-sandbox', APP], env: { ...process.env, SLIP_USERDATA: W + '/ud' } });
  const e = await app.firstWindow(); await e.waitForSelector('#recBody tr[data-rid]'); await sleep(500);
  ok((await e.$$('#recBody tr[data-rid]')).length === 7, '桌面版看得到網頁版印的 7 筆記錄（兩種版本可共用資料夾）');
  await app.close();
  console.log(errors.length ? errors.length + ' 項失敗' : '全部通過'); process.exit(errors.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
