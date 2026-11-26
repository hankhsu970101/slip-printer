// 產生網頁版：把所有程式與樣式內嵌成一個 HTML 檔，放在共用資料夾用 Edge／Chrome 開啟即可
const fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '..'), src = path.join(root, 'src');
const ver = require(path.join(root, 'package.json')).version;
let html = fs.readFileSync(path.join(src, 'index.html'), 'utf8');
html = html.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>\n?/, '');
html = html.replace('<link rel="stylesheet" href="app.css">', () => `<style>\n${fs.readFileSync(path.join(src, 'app.css'), 'utf8')}\n</style>`);
const inline = f => `<script>\n${fs.readFileSync(path.join(src, f), 'utf8').replace(/<\/script/gi, '<\\/script')}\n</script>`;
html = html.replace('<script src="core.js"></script>', () => `<script>window.SLIP_VERSION = ${JSON.stringify(ver)};</script>\n${inline('web-api.js')}\n<script src="core.js"></script>`);
html = html.replace(/<script src="([\w/.-]+)"><\/script>/g, (_, f) => inline(f));
const out = path.join(root, 'dist-web'); fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, '單據套印工具.html'), html);
console.log('dist-web/單據套印工具.html', Math.round(html.length / 1024) + ' KB', 'v' + ver);
