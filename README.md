# 單據套印工具

銀行存款單、提款單、匯款單和手開統一發票的套印程式。Windows 桌面版，資料可放在共用資料夾讓多位同仁一起使用。

## 給同仁安裝

1. 執行 `SlipPrinter-Setup-版本.exe`。安裝在個人帳號下，不需要系統管理員權限。
   不能安裝軟體的電腦，改用 `SlipPrinter-Portable-版本.exe`，直接點兩下就能執行（每次開啟會先解壓縮，比較慢）。
2. Windows 若出現「Windows 已保護您的電腦」，按「其他資訊」再按「仍要執行」。這是因為安裝檔沒有數位簽章。
3. 第一次開啟時填自己的名字，選「和同仁共用」，再選共用資料夾（網路磁碟、NAS 或 OneDrive 同步資料夾）。
   第一位同仁選的資料夾會自動建立內建範本；其他人選同一個資料夾即可。
4. 到「印表機校正」選這台電腦用的印表機，印校正頁量測後調整。每台電腦、每種單據各自校正一次。

## 共用資料夾的內容

```
共用資料夾/
  套印資料.json            資料夾識別檔
  templates/<編號>.json    版型（大家共用）
  parties/<編號>.json      往來對象
  records/YYYY-MM/<編號>.json  套印記錄，每張一個檔
  serials/<版型>/books/    號碼領用登錄
  serials/<版型>/used/     已用號碼，每個號碼一個檔（以「只在不存在時建立」取號，兩台電腦不會拿到同一個號碼）
  安裝檔/                  放新版安裝檔，同仁開啟程式時會提示更新
```

每筆資料各自一個檔案，並以「先寫暫存檔再改名」的方式存檔，所以多人同時使用不會互相覆蓋整份資料。
印表機、校正值和批次草稿存在各自電腦的 `%APPDATA%\單據套印工具`。
備份只要複製整個共用資料夾。

## 發布新版本

1. 修改 `package.json` 的 `version`，例如 `1.0.1`。
2. `npm run dist`，在 `dist/` 取得 `SlipPrinter-Setup-1.0.1.exe`。
3. 把這個檔案放進共用資料夾的 `安裝檔` 資料夾。同仁下次開啟程式時，畫面上方會出現「關閉程式並安裝」。

檔名必須維持 `SlipPrinter-Setup-版本.exe` 的格式，程式才認得。

## 開發與打包

需要 Node.js 18 以上。

```
npm install
npm start          # 開發模式執行
npm run dist       # 產生 Windows 安裝檔與免安裝版（Windows 或 Linux 皆可，不需要 wine）
```

Mac 版：在 Mac 上執行 `npx electron-builder --mac`。

多人同時列印的自動測試（用 Playwright 開兩個程式、指向同一個資料夾、同時列印發票，檢查號碼不重複）：

```
npm i -D playwright
npm run test:e2e   # Linux 無螢幕環境請用 xvfb-run npm run test:e2e
```

測試時設定環境變數 `SLIP_FAKE_PRINT=<資料夾>` 會把送往印表機的內容改存成 PDF，`SLIP_USERDATA=<資料夾>` 可模擬另一台電腦。

## 重新量測銀行版型

`scan/銀行單據空白樣張.pdf` 是 8 種銀行單據的空白樣張（300 dpi 掃描）。`src/banks.js` 由 `tools/gen_banks.py` 依這份掃描的像素座標產生，修改座標後執行：

```
pdftoppm -r 300 -png scan/銀行單據空白樣張.pdf scan/hr
python tools/gen_banks.py
```

掃描新樣張時只放空白單據，不要放填過資料的。

## 檔案結構

```
main.js       主程式：資料夾讀寫、列印、更新檢查
preload.js    畫面可以呼叫的功能
src/core.js   格式化、中文大寫金額、公式、組版（不依賴畫面，可單獨測試）
src/app.js    畫面：逐筆套印、批次、記錄、往來對象、版型設計、印表機校正、設定
src/vendor/   SheetJS（讀寫 Excel）
src/banks.js  銀行單據版型（由 tools/gen_banks.py 產生）
scan/         銀行單據空白樣張
tools/        網頁版打包、掃描量測工具
```
