const { _electron: electron } = require('playwright'); const fs = require('fs'), path = require('path');
const APP = path.resolve(__dirname, '..'), W = path.join(require('os').tmpdir(), 'slip-monthly'), S = W + '/shared', OUT = W + '/out', SHOT = W + '/shots';
for (const d of [S, OUT, SHOT, W + '/udA', W + '/udB']) fs.rmSync(d, { recursive: true, force: true });
[S, OUT + '/A', OUT + '/B', SHOT].forEach(d => fs.mkdirSync(d, { recursive: true }));
const errors = []; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) errors.push(m); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const readAll = d => { try { return fs.readdirSync(d).filter(n => n.endsWith('.json')).map(n => JSON.parse(fs.readFileSync(path.join(d, n), 'utf8'))); } catch (e) { return []; } };
const month = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
async function launch(n) {
  const app = await electron.launch({ executablePath: require(APP + '/node_modules/electron'), args: ['--no-sandbox', APP], env: { ...process.env, SLIP_USERDATA: W + '/ud' + n, SLIP_FAKE_PRINT: OUT + '/' + n } });
  await app.evaluate(({ dialog }, dir) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] }); }, S);
  const page = await app.firstWindow(); page.on('pageerror', e => { console.log(n, 'PAGEERROR', e.message); errors.push(e.message); });
  await page.waitForLoadState('domcontentloaded');
  await page.evaluate(() => { window.confirm = m => { (window.__c = window.__c || []).push(m); return true; }; window.alert = () => {}; });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1360, 820));
  return { app, page };
}
const tab = async (p, t) => { await p.click(`#tabs button[data-tab="${t}"]`); await sleep(500); };
(async () => {
  let A = await launch('A'); const p = A.page;
  await p.waitForSelector('#setup:not([hidden])'); await p.fill('#suName', '王小明'); await p.click('#suPick'); await sleep(300); await p.click('#suGo');
  await p.waitForSelector('#tabs button[aria-selected="true"]'); await sleep(500);
  const P = (id, code, name, bank, branch, bankCode, account) => ({ id, code, name, bank, branch, bankCode, account, taxId: '', phone: '', address: '', contact: '', note: '' });
  [P('p1', 'V001', '○○物業管理股份有限公司', '臺灣銀行', '公館分行', '0040093', '009001234567'), P('p2', 'U01', '國立○○大學', '第一銀行', '○○分行', '0071234', '12345678901')]
    .forEach(x => fs.writeFileSync(`${S}/parties/${x.id}.json`, JSON.stringify(x)));
  await p.evaluate(() => refresh());
  // 建立一組
  await tab(p, 'monthly');
  await p.click('[data-a="newSet"]'); await p.fill('#dlgAsk [data-inp]', '每月 5 日 房租與水電'); await p.click('#dlgAsk [data-ok]'); await sleep(500);
  await p.selectOption('[data-s="day"]', '5'); await sleep(500);
  await p.fill('[data-s="note"]', '房租、管理費、零用金');
  // 新增：華南匯款
  await p.click('[data-a="addItem"]'); await p.selectOption('#itTpl', 'hn-remit'); await sleep(200);
  await p.fill('#dlgItem [data-ic="受款人代號"]', 'V001'); await p.press('#dlgItem [data-ic="受款人代號"]', 'Enter');
  ok(await p.inputValue('#dlgItem [data-ic="收款帳號"]') === '009001234567', '每月單據編輯時輸入代號帶入往來對象');
  await p.fill('#dlgItem [data-ic="金額"]', '30000'); await p.fill('#dlgItem [data-ic="匯款人"]', '國立○○大學'); await p.fill('#dlgItem [data-ic="附言"]', '11月房租');
  await p.click('#dlgItem [data-x="ok"]'); await sleep(400);
  // 新增：第一銀行取款
  await p.click('[data-a="addItem"]'); await p.selectOption('#itTpl', 'fb-withdraw'); await sleep(200);
  await p.fill('#dlgItem [data-ic="代號"]', 'U01'); await p.press('#dlgItem [data-ic="代號"]', 'Enter'); await p.fill('#dlgItem [data-ic="金額"]', '5000');
  await p.click('#dlgItem [data-x="ok"]'); await sleep(400);
  // 從批次存入：華南匯款第二筆
  await p.selectOption('#tplSel', 'hn-remit'); await tab(p, 'batch');
  await p.click('[data-a="paste"]'); await p.fill('#pasteTa', '受款人代號\t收款銀行\t收款分行\t收款帳號\t收款人戶名\t金額\t匯款人\t附言\nV001\t臺灣銀行\t公館分行\t009001234567\t○○物業管理股份有限公司\t2400\t國立○○大學\t11月管理費');
  await p.click('#pasteAppend'); await sleep(300);
  await p.click('[data-a="toSet"]'); await sleep(300); await p.click('#dlgPick [data-x="ok"]'); await sleep(600);
  const sets = readAll(S + '/sets');
  ok(sets.length === 1 && sets[0].items.length === 3 && sets[0].day === 5 && sets[0].items[0].values['收款帳號'] === '009001234567' && !('日期' in sets[0].items[0].values), '每月固定存入共用資料夾（3 張、提醒日、不含日期）');
  await tab(p, 'monthly'); await sleep(300); await p.screenshot({ path: SHOT + '/m1-set.png' });
  await A.app.close();
  // 重新開啟：提醒
  A = await launch('A'); const q = A.page;
  await q.waitForSelector('#tabs button[aria-selected="true"]'); await sleep(1500);
  const today = new Date().getDate();
  ok(await q.evaluate(() => !document.querySelector('#remindBar').hidden) === (today >= 5), '過了提醒日且沒印完時顯示提醒' + (today >= 5 ? '' : '（今天未到 5 日，應不顯示）'));
  await q.screenshot({ path: SHOT + '/m0-remind.png' });
  // 列印本月
  await tab(q, 'monthly'); await q.click('[data-a="runSet"]'); await sleep(400);
  await q.fill('#dlgRun tbody tr:first-child .ramt', '31000');
  await q.screenshot({ path: SHOT + '/m2-run.png' });
  await q.click('#dlgRun [data-x="ok"]');
  await q.waitForFunction(() => /本次共印出/.test(document.querySelector('#toast').textContent), null, { timeout: 30000 }); await sleep(800);
  const conf = await q.evaluate(() => window.__c.join(' / '));
  ok(/放入「華南銀行 匯款申請書」2 張/.test(conf) && /放入「第一銀行 取款憑條」1 張/.test(conf), '換單據前提示要放入哪一種、幾張');
  const jobs = fs.readdirSync(OUT + '/A').filter(n => n.endsWith('.json')).map(n => JSON.parse(fs.readFileSync(OUT + '/A/' + n)));
  ok(jobs.length === 2, '依版型分兩次送印（' + jobs.map(j => j.w + 'x' + j.h).join('、') + '）');
  const recs = readAll(`${S}/records/${month()}`).filter(r => r.setId);
  const remit = recs.find(r => r.values['附言'] === '11月房租');
  ok(recs.length === 3 && remit && remit.values['金額'] === '31000' && remit.values['日期'], '套印記錄標記所屬組別，金額採修改後的值，日期自動帶入');
  ok(readAll(S + '/sets')[0].items[0].values['金額'] === '31000', '修改後的金額存成下個月預設');
  ok(await q.evaluate(() => document.querySelector('#remindBar').hidden), '印完後提醒消失');
  ok(/已印 <b>3<\/b>／3/.test(await q.innerHTML('#setDetail')), '本月狀態 3／3');
  await q.screenshot({ path: SHOT + '/m3-done.png' });
  // 第二位同仁
  const B = await launch('B'); await B.page.waitForSelector('#setup:not([hidden])'); await B.page.fill('#suName', '李小華'); await B.page.click('#suPick'); await sleep(300); await B.page.click('#suGo');
  await B.page.waitForSelector('#tabs button[aria-selected="true"]'); await tab(B.page, 'monthly');
  ok(/本月已印完/.test(await B.page.textContent('.fieldlist')), '其他同仁也看得到這一組已印完');
  // 從記錄加入
  await tab(B.page, 'records'); await B.page.click('tr[data-rid] [data-ra="toSet"]'); await sleep(300); await B.page.click('#dlgPick [data-x="ok"]'); await sleep(500);
  ok(readAll(S + '/sets')[0].items.length === 4, '可從套印記錄加入每月固定');
  await A.app.close(); await B.app.close();
  console.log(errors.length ? errors.length + ' 項失敗' : '全部通過'); process.exit(errors.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
