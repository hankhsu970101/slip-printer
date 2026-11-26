const { _electron: electron } = require('playwright');
const path = require('path'), fs = require('fs');
const APP = path.resolve(__dirname, '..');
const SP = process.argv[2] || path.join(require('os').tmpdir(), 'slip-e2e');
const SHARED = path.join(SP, 'shared'), OUT = path.join(SP, 'out'), SHOT = path.join(SP, 'shots');
for (const d of [SHARED, OUT, SHOT, path.join(SP, 'ud-A'), path.join(SP, 'ud-B')]) { fs.rmSync(d, { recursive: true, force: true }); }
for (const d of [SHARED, OUT + '/A', OUT + '/B', SHOT]) fs.mkdirSync(d, { recursive: true });
const errors = [];
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) errors.push(msg); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function launch(name) {
  const app = await electron.launch({
    executablePath: require(path.join(APP, 'node_modules', 'electron')), args: ['--no-sandbox', APP],
    env: { ...process.env, SLIP_USERDATA: path.join(SP, 'ud-' + name), SLIP_FAKE_PRINT: path.join(OUT, name), LANG: 'zh_TW.UTF-8' }
  });
  await app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
    dialog.showSaveDialog = async () => ({ canceled: true });
  }, SHARED);
  const page = await app.firstWindow();
  page.on('console', m => { if (m.type() === 'error' || /ALERT/.test(m.text())) console.log(name, 'console:', m.text()); });
  page.on('pageerror', e => { console.log(name, 'PAGEERROR', e.message); errors.push(name + ' pageerror ' + e.message); });
  await page.waitForLoadState('domcontentloaded');
  await page.evaluate(() => { window.confirm = m => { window.__conf = (window.__conf || []).concat(m); return true; }; window.alert = m => console.log('ALERT', m); });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1360, 860));
  return { app, page, name };
}
async function setup(c, user) {
  await c.page.waitForSelector('#setup:not([hidden])');
  await c.page.fill('#suName', user);
  await c.page.click('#suPick');
  await c.page.waitForFunction(() => document.querySelector('#suPath').textContent.includes('shared'));
  await c.page.click('#suGo');
  await c.page.waitForSelector('.entry');
}
const waitToast = (c, txt) => c.page.waitForFunction(t => document.querySelector('#toast').textContent.includes(t), txt, { timeout: 30000 });
const shot = (c, n) => c.page.screenshot({ path: path.join(SHOT, n + '.png') });
const files = d => { try { return fs.readdirSync(d).filter(n => n.endsWith('.json')); } catch (e) { return []; } };
const readAll = d => files(d).map(n => JSON.parse(fs.readFileSync(path.join(d, n), 'utf8')));
const month = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
async function pickTpl(c, id) { await c.page.selectOption('#tplSel', id); await sleep(300); }
async function tab(c, t) { await c.page.click(`#tabs button[data-tab="${t}"]`); await sleep(400); }

(async () => {
  const A = await launch('A');
  await setup(A, '王小明');
  ok(files(path.join(SHARED, 'templates')).length === 10, '首次設定後建立 10 個內建版型');
  ok(fs.existsSync(path.join(SHARED, '套印資料.json')), '共用資料夾已初始化');

  // 逐筆套印：存款單
  const fill = async (c, col, v) => { await c.page.fill(`.entry input[data-col="${col}"]`, v); };
  await fill(A, '代號', 'U01'); await fill(A, '帳號', '123456789012'); await fill(A, '戶名', '國立○○大學'); await fill(A, '金額', '125800'); await fill(A, '存款人', '王小明');
  await sleep(300);
  ok((await A.page.textContent('[data-hint="金額"]')).includes('壹拾貳萬伍仟捌佰元整'), '金額下方顯示中文大寫');
  await shot(A, '01-single');
  await A.page.focus('.entry input[data-col]:last-of-type'); await A.page.evaluate(() => { const a = [...document.querySelectorAll('.entry input[data-col]')]; a[a.length - 1].focus(); });
  await A.page.keyboard.press('Enter');
  ok(await A.page.evaluate(() => document.activeElement.id === 'btnPrint'), '最後一欄按 Enter 移到列印按鈕');
  await A.page.keyboard.press('Enter');
  await waitToast(A, '已送出');
  await sleep(500);
  ok(fs.readdirSync(OUT + '/A').filter(n => n.endsWith('.pdf')).length === 1, '送出一張到印表機');
  const recs = readAll(path.join(SHARED, 'records', month()));
  ok(recs.length === 1 && recs[0].values['金額'] === '125800' && recs[0].by === '王小明', '寫入套印記錄（含使用者）');
  const parties = readAll(path.join(SHARED, 'parties'));
  ok(parties.length === 1 && parties[0].code === 'U01' && parties[0].account === '123456789012', '列印後自動建立往來對象');
  ok(await A.page.inputValue('.entry input[data-col="帳號"]') === '', '列印後清空輸入');
  // 代號帶入
  await fill(A, '代號', 'U01'); await A.page.press('.entry input[data-col="代號"]', 'Enter');
  ok(await A.page.inputValue('.entry input[data-col="戶名"]') === '國立○○大學' && await A.page.inputValue('.entry input[data-col="帳號"]') === '123456789012', '輸入代號後自動帶入戶名與帳號');
  await A.page.click('[data-a="clearForm"]');

  // 號碼登錄：三聯式發票
  await pickTpl(A, 'inv3'); await tab(A, 'records');
  await A.page.waitForSelector('#bkStart');
  await A.page.fill('#bkStart', 'AB00000001'); await A.page.fill('#bkCount', '20'); await A.page.click('[data-a="addBook"]');
  await waitToast(A, '已登錄');
  ok(files(path.join(SHARED, 'serials/inv3/books')).length === 1, '登錄一組發票號碼');
  await shot(A, '02-records');

  // 第二位同仁
  const B = await launch('B');
  await setup(B, '李小華');
  ok(files(path.join(SHARED, 'templates')).length === 10, '第二位同仁加入後版型沒有重複');
  await pickTpl(B, 'inv3');

  const paste = async (c, who) => {
    await tab(c, 'batch'); await c.page.click('[data-a="paste"]');
    const lines = ['買受人\t統一編號\t品名1\t數量1\t單價1'];
    for (let i = 1; i <= 5; i++) lines.push(`${who}公司${i}\t1234567${i}\t講義印製\t${10 * i}\t85`);
    await c.page.fill('#pasteTa', lines.join('\n')); await c.page.click('#pasteAppend'); await sleep(300);
  };
  await paste(A, '甲'); await paste(B, '乙');
  ok((await A.page.$$('tbody tr[data-i]')).length === 5, '從 Excel 貼上 5 筆');
  await A.page.check('#showPv'); await sleep(400);
  await shot(A, '03-batch');
  // 兩人同時列印
  await Promise.all([A.page.click('[data-a="printBatch"]'), B.page.click('[data-a="printBatch"]')]);
  await Promise.all([waitToast(A, '已送出'), waitToast(B, '已送出')]);
  await sleep(800);
  const used = readAll(path.join(SHARED, 'serials/inv3/used'));
  const invRecs = readAll(path.join(SHARED, 'records', month())).filter(r => r.tid === 'inv3');
  const serials = invRecs.map(r => r.serial).sort();
  ok(used.length === 10 && used.every(u => u.status === 'used'), '同時列印共取用 10 個號碼且都標示已使用');
  ok(new Set(serials).size === 10 && serials[0] === 'AB00000001' && serials[9] === 'AB00000010', '兩台電腦的號碼不重複且連續：' + serials.join(','));
  ok(invRecs.filter(r => r.by === '李小華').length === 5 && invRecs.filter(r => r.by === '王小明').length === 5, '記錄分別記下兩位使用者');
  const r1 = invRecs.find(r => r.values['買受人'] === '甲公司2');
  ok(r1 && r1.values['銷售額合計'] === '1700' && r1.values['營業稅'] === '85' && r1.values['總計'] === '1785' && r1.values['發票號碼'] === r1.serial, '發票稅額、總計和號碼寫入記錄');
  ok((await A.page.$$('tr.done')).length === 5, '印過的列標示已印');

  // 版型修改同步到另一台
  await pickTpl(A, 'hn-deposit'); await tab(A, 'design');
  await A.page.click('.fieldlist div:has-text("戶名")');
  await A.page.fill('#panel [data-f="x"]', '45.5'); await sleep(1500);
  await B.page.evaluate(() => refresh()); await sleep(300);
  const bx = await B.page.evaluate(() => ST.templates.find(t => t.id === 'hn-deposit').fields.find(f => f.src === '戶名').x);
  ok(bx === 45.5, '同仁修改版型後，另一台電腦重新整理即可看到');
  await shot(A, '04-design');
  await A.page.click('[data-a="editCols"]'); await sleep(300); await shot(A, '05-columns'); await A.page.click('#dlgCols [data-close]');

  // 往來對象畫面
  await tab(A, 'parties'); await shot(A, '06-parties');
  ok((await A.page.$$('#partyBody tr[data-pid]')).length === 11, '往來對象共 11 筆（1 存款 + 10 發票買受人）');

  // 旋轉列印
  await tab(A, 'printer');
  await A.page.selectOption('[data-ps="rotate"]', '90'); await sleep(300);
  await A.page.fill('[data-cal="dx"]', '2.5'); await sleep(300);
  await shot(A, '07-printer');
  await A.page.click('[data-a="printCalib"]'); await waitToast(A, '校正頁已送出'); await sleep(500);
  await tab(A, 'single');
  await fill(A, '代號', 'U01'); await A.page.press('.entry input[data-col="代號"]', 'Enter'); await fill(A, '金額', '12345678901');
  await A.page.keyboard.press('Control+Enter'); await sleep(500);
  const conf = await A.page.evaluate(() => (window.__conf || []).join(' / '));
  ok(/超過格數/.test(conf) && /金額/.test(conf), '金額位數超過格數時列印前提醒');
  await sleep(1200);
  // 記錄畫面：作廢一筆發票
  await pickTpl(A, 'inv3'); await tab(A, 'records'); await sleep(500);
  await A.page.selectOption('#recTpl', 'inv3'); await sleep(300);
  await A.page.click('tr[data-rid] [data-ra="void"]'); await sleep(800);
  const voided = readAll(path.join(SHARED, 'records', month())).filter(r => r.status === 'void');
  ok(voided.length === 1 && readAll(path.join(SHARED, 'serials/inv3/used')).filter(u => u.status === 'void').length === 1, '作廢記錄時號碼一起標示作廢');
  await A.page.click('tr[data-rid] td.t'); await sleep(300);
  await shot(A, '08-records-detail');
  await tab(A, 'settings'); await shot(A, '09-settings');
  await tab(B, 'single'); await shot(B, '10-B-single');

  const pdfs = fs.readdirSync(OUT + '/A').filter(n => n.endsWith('.json')).map(n => ({ n, j: JSON.parse(fs.readFileSync(path.join(OUT, 'A', n), 'utf8')) }));
  console.log('A jobs:', pdfs.map(p => `${p.n} ${p.j.w}x${p.j.h} paper=${p.j.paper}`).join('\n'));
  await A.app.close(); await B.app.close();
  console.log(errors.length ? `\n${errors.length} 項失敗` : '\n全部通過');
  process.exit(errors.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
