// 在 Linux 打包 Windows 安裝檔時，改用 electron-builder 內建的 JavaScript 方式取出解除安裝程式，不需要 wine。
const fs = require('fs'), path = require('path');
const p = path.join(__dirname, '..', 'node_modules', 'app-builder-lib', 'out', 'targets', 'nsis', 'NsisTarget.js');
if (!fs.existsSync(p)) process.exit(0);
const s = fs.readFileSync(p, 'utf8'), a = 'if ((0, macosVersion_1.isMacOsCatalina)()) {';
if (s.includes(a)) { fs.writeFileSync(p, s.replace(a, 'if ((0, macosVersion_1.isMacOsCatalina)() || process.platform === "linux") {')); console.log('patched electron-builder for Linux builds'); }
