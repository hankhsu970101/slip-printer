"""由 300 dpi 掃描檔量測值產生銀行單據版型（src/banks.js）。座標輸入為掃描像素，輸出為 mm。"""
import json, base64, io, os, sys
from PIL import Image
K = 25.4 / 300
PT = 0.3528
# 用法：SCAN_DIR=<300 dpi 掃描頁 hr-1.png… 所在資料夾> python tools/gen_banks.py
SCAN_DIR = os.environ.get('SCAN_DIR', 'scan')
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'src', 'banks.js')
LAYOUT = 'scan-2026-11-26'

class T:
    def __init__(s, id, name, bank, page, ox, oy, w, h):
        s.d = dict(id=id, name=name, bank=bank, w=w, h=h, font='kai', bgOp=.5, layout=LAYOUT, columns=[], fields=[], sample={})
        s.page, s.ox, s.oy, s._n = page, ox, oy, 0
    def mx(s, px): return round((px - s.ox) * K, 2)
    def my(s, py): return round((py - s.oy) * K, 2)
    def col(s, name, kind='input', d='', party='', formula=''):
        s.d['columns'].append(dict(name=name, kind=kind, formula=formula, def_=d, party=party))
    def _f(s, src, tf, x, y, **o):
        s._n += 1
        f = dict(id=f"{s.d['id']}-{s._n}", src=src, tf=tf, x=x, y=y, fs=12, w=0, align='left', cells=0, cellW=6, head='', prefix='',
                 suffix='', matchVal='', checkChar='V', bold=False, shrink=True)
        f.update(o); s.d['fields'].append(f)
    def text(s, src, x, cy, fs=12, w=0, tf='text', **o):
        s._f(src, tf, s.mx(x), round(s.my(cy) - fs * PT / 2, 2), fs=fs, w=round(w * K, 2), **o)
    def cells(s, src, x0, pitch, n, cy, fs=13, tf='chars'):
        s._f(src, tf, s.mx(x0), round(s.my(cy) - fs * PT / 2, 2), fs=fs, cells=n, cellW=round(pitch * K, 3))
    def chk(s, src, val, cx, cy, fs=11):
        s._f(src, 'match', round(s.mx(cx) - fs * PT * 0.24, 2), round(s.my(cy) - fs * PT / 2, 2), fs=fs, matchVal=val)
    def date(s, cy, yr, mr, dr, fs=11):
        for tf, r in (('rocY', yr), ('m', mr), ('d', dr)):
            s._f('日期', tf, s.mx(r), round(s.my(cy) - fs * PT / 2, 2), fs=fs, align='right')
    def bg(s):
        im = Image.open(os.path.join(SCAN_DIR, f'hr-{s.page}.png')).convert('RGB')
        W, H = round(s.d['w'] / K), round(s.d['h'] / K)
        canvas = Image.new('RGB', (W, H), 'white')
        canvas.paste(im.crop((s.ox, s.oy, s.ox + W, s.oy + H)), (0, 0))
        canvas = canvas.resize((1600, round(1600 * H / W)), Image.LANCZOS)
        b = io.BytesIO(); canvas.save(b, 'JPEG', quality=70, optimize=True)
        s.d['bg'] = 'data:image/jpeg;base64,' + base64.b64encode(b.getvalue()).decode()
        return s
    def out(s):
        for c in s.d['columns']: c['def'] = c.pop('def_')
        return s.d

def party_cols(t, code='代號', acct='帳號', name='戶名'):
    t.col(code, party='code'); t.col(acct, party='account'); t.col(name, party='name')

L = []
# ---------- 華南：活期性存款存款憑條（20.5×9.5，實量寬 202.4） ----------
t = T('hn-deposit', '華南銀行 存款憑條', '華南銀行', 1, 59, 1326, 202.4, 95)
t.col('日期', d='今天'); party_cols(t); t.col('金額'); t.col('存款種類', d='活期存款')
for c in ('存款人', '存款人身分證／統編', '存款人電話', '代理人', '代理人身分證／統編', '代理人電話'): t.col(c)
t.date(1520, 1500, 1615, 1715)
t.cells('帳號', 295, 75.8, 12, 1549, 14)
t.text('戶名', 330, 1680, 14, 870)
t.cells('金額', 1370, 61.5, 10, 1686, 13, 'digitsUpper')
for v, x, y in (('活期存款', 1907, 1494), ('支票存款', 1907, 1532), ('活期儲蓄存款', 2107, 1494), ('全行通收', 2107, 1532)): t.chk('存款種類', v, x, y)
t.text('存款人', 430, 1769, 12, 370); t.text('存款人身分證／統編', 580, 1860, 11, 215); t.text('存款人電話', 900, 1860, 11, 295)
t.text('代理人', 430, 1937, 12, 370); t.text('代理人身分證／統編', 580, 2013, 11, 215); t.text('代理人電話', 900, 1975, 11, 295)
t.d['sample'] = {'日期': '2026/11/26', '帳號': '123456789012', '戶名': '社團法人臺北市○○協會', '金額': '125800', '存款人': '王小明', '存款人電話': '02-2345-6789'}
L.append(t)

# ---------- 華南：取款憑條（20.5×9.5） ----------
t = T('hn-withdraw', '華南銀行 取款憑條', '華南銀行', 2, 58, 1148, 202.4, 95)
t.col('日期', d='今天'); t.col('代號', party='code'); t.col('帳號', party='account'); t.col('金額'); t.col('付款指示', d='現金'); t.col('轉入帳號'); t.col('轉入戶名')
t.date(1291, 2105, 2195, 2295)
t.cells('帳號', 413.5, 68, 12, 1376, 14)
t.cells('金額', 413.5, 74.1, 11, 1562, 13, 'digitsUpper')
for v, x, y in (('現金', 1288, 1347), ('同額轉帳', 1559, 1347), ('匯款', 1974, 1347), ('定期存款', 1288, 1392), ('其他', 1559, 1392), ('本行支票', 1288, 1436)): t.chk('付款指示', v, x, y)
t.cells('轉入帳號', 413.5, 68, 12, 1665, 13)
t.text('轉入戶名', 420, 1752, 12, 800)
t.d['sample'] = {'日期': '2026/11/26', '帳號': '123456789012', '金額': '20000', '付款指示': '現金'}
L.append(t)

# ---------- 華南：匯款申請書（兼取款憑條）（20.5×10.2） ----------
t = T('hn-remit', '華南銀行 匯款申請書', '華南銀行', 3, 51, -11, 205, 102)
t.col('日期', d='今天'); t.col('受款人代號', party='code'); t.col('收款銀行', party='bank'); t.col('收款分行', party='branch')
t.col('收款帳號', party='account'); t.col('收款人戶名', party='name'); t.col('金額'); t.col('匯款種類', d='跨行')
for c in ('匯款人', '匯款人電話', '匯款人身分證／統編', '代理人', '代理人身分證／統編', '附言', '扣款帳號'): t.col(c)
t.col('扣款方式', d='同匯款金額及手續費')
t.date(58, 1820, 1985, 2150, 12)
t.text('收款銀行', 350, 134, 12, 340); t.text('收款分行', 950, 134, 12, 400)
t.cells('收款帳號', 343, 72.5, 14, 212, 14)
t.text('收款人戶名', 350, 302, 14, 1000)
t.cells('金額', 343, 101.55, 10, 452, 15, 'digitsUpper')
for v, x in (('跨行', 1529), ('公庫', 1655), ('同業', 1785), ('證券', 1911), ('票券', 2039), ('聯行', 2165)): t.chk('匯款種類', v, x, 130)
t.cells('扣款帳號', 1532, 61.3, 12, 214, 13)
for v, x in (('同匯款金額', 1557), ('同匯款金額及手續費', 1847)): t.chk('扣款方式', v, x, 270)
t.text('匯款人', 480, 554, 12, 870); t.text('匯款人電話', 470, 641, 11, 280); t.text('匯款人身分證／統編', 980, 641, 11, 370)
t.text('代理人', 480, 730, 12, 270); t.text('代理人身分證／統編', 980, 730, 11, 370)
t.text('附言', 350, 818, 11, 1000)
t.d['sample'] = {'日期': '2026/11/26', '收款銀行': '臺灣銀行', '收款分行': '公館分行', '收款帳號': '009001234567', '收款人戶名': '○○股份有限公司',
                 '金額': '36500', '匯款種類': '跨行', '匯款人': '國立○○大學', '匯款人電話': '02-2345-6789', '扣款帳號': '123456789012', '附言': '發票 AB12345678'}
L.append(t)

# ---------- 第一銀行：匯款申請書（兼取款憑條）（20.5×10.2） ----------
t = T('fb-remit', '第一銀行 匯款申請書', '第一銀行', 3, 44, 1285, 205, 102)
t.col('日期', d='今天'); t.col('受款人代號', party='code'); t.col('收款銀行', party='bank'); t.col('收款分行', party='branch')
t.col('收款帳號', party='account'); t.col('收款人戶名', party='name'); t.col('金額'); t.col('匯款種類', d='跨行')
for c in ('匯款人', '匯款人身分證／統編', '匯款人電話', '代理人', '代理人身分證／統編', '附言', '扣款帳號'): t.col(c)
t.col('扣款方式', d='匯款金額+手續費')
t.date(1320, 1720, 1862, 2015)
t.text('收款銀行', 395, 1690, 10, 225); t.text('收款分行', 850, 1690, 11, 245)
for v, x, y in (('跨行', 1288, 1690), ('公庫', 1400, 1690), ('同業', 1508, 1690), ('聯行', 1288, 1733), ('證券', 1400, 1733), ('票券', 1508, 1733)): t.chk('匯款種類', v, x, y)
t.cells('收款帳號', 331, 95.3, 14, 1810, 14)
t.text('收款人戶名', 430, 1905, 14, 1230)
t.cells('金額', 327, 114.7, 10, 2054, 14, 'digitsUpper')
for v, x in (('匯款金額', 1869), ('匯款金額+手續費', 2031)): t.chk('扣款方式', v, x, 2000)
t.cells('扣款帳號', 1753.5, 50.8, 11, 2090, 12)
t.text('匯款人', 345, 2140, 12, 470); t.cells('匯款人身分證／統編', 974.5, 50, 10, 2140, 12)
t.text('匯款人電話', 990, 2208, 11, 480)
t.text('代理人', 345, 2262, 12, 470); t.cells('代理人身分證／統編', 974.5, 50, 10, 2270, 12)
t.text('附言', 380, 2340, 11, 1050)
t.d['sample'] = {'日期': '2026/11/26', '收款銀行': '臺灣銀行', '收款分行': '公館分行', '收款帳號': '009001234567', '收款人戶名': '○○股份有限公司',
                 '金額': '36500', '匯款人': '國立○○大學', '匯款人電話': '02-2345-6789', '扣款帳號': '12345678901', '附言': '發票 AB12345678'}
L.append(t)

# ---------- 第一銀行：存摺存款／支票存款存款憑條（20.5×10.2） ----------
t = T('fb-deposit', '第一銀行 存款憑條', '第一銀行', 4, 55, 1206, 205, 102)
t.col('日期', d='今天'); party_cols(t); t.col('金額')
for c in ('存款人', '存款人身分證／統編', '存款人電話', '代理人', '代理人身分證／統編', '代理人電話'): t.col(c)
t.date(1322, 1885, 2000, 2100)
t.cells('帳號', 457.5, 72, 11, 1851, 14)
t.text('戶名', 470, 1942, 13, 770)
t.cells('金額', 1394.5, 80.05, 11, 1942, 14, 'digitsUpper')
t.text('存款人', 490, 2169, 12, 400); t.cells('存款人身分證／統編', 1158.5, 50.75, 10, 2132, 12); t.text('存款人電話', 1170, 2215, 11, 480)
t.text('代理人', 490, 2328, 12, 400); t.cells('代理人身分證／統編', 1158.5, 50.75, 10, 2298, 12); t.text('代理人電話', 1170, 2375, 11, 480)
t.d['sample'] = {'日期': '2026/11/26', '帳號': '12345678901', '戶名': '社團法人臺北市○○協會', '金額': '125800', '存款人': '王小明', '存款人電話': '02-2345-6789'}
L.append(t)

# ---------- 第一銀行：取款憑條（20.5×10.2） ----------
t = T('fb-withdraw', '第一銀行 取款憑條', '第一銀行', 5, 57, 1215, 205, 102)
t.col('日期', d='今天'); t.col('代號', party='code'); t.col('帳號', party='account'); t.col('金額'); t.col('付款指示', d='現金')
t.col('轉入帳號'); t.col('轉入戶名'); t.col('存款人／電話')
t.date(1312, 1765, 1918, 2078)
t.cells('帳號', 432.5, 103.5, 11, 1782, 15)
t.cells('金額', 432, 103.4, 11, 1940, 15, 'digitsUpper')
for v, y in (('現金', 2100), ('本行支票', 2141), ('其他', 2183), ('轉帳', 2261), ('定期存款', 2319)): t.chk('付款指示', v, 237, y)
t.cells('轉入帳號', 1021.5, 49.7, 11, 2249, 12)
t.text('轉入戶名', 1030, 2331, 12, 540)
t.text('存款人／電話', 720, 2398, 10, 780)
t.d['sample'] = {'日期': '2026/11/26', '帳號': '12345678901', '金額': '20000', '付款指示': '現金'}
L.append(t)

# ---------- 聯邦：匯款申請書（兼取款憑條）（21×10） ----------
t = T('ub-remit', '聯邦銀行 匯款申請書', '聯邦銀行', 6, 6, 3, 210, 100)
t.col('日期', d='今天'); t.col('受款人代號', party='code'); t.col('收款銀行', party='bank'); t.col('收款分行', party='branch')
t.col('收款帳號', party='account'); t.col('收款人戶名', party='name'); t.col('金額'); t.col('匯款種類', d='跨行'); t.col('扣款方式', d='匯款金額+匯費'); t.col('扣款帳號')
for c in ('匯款人', '匯款人身分證／統編', '匯款人電話', '代理人', '代理人身分證／統編', '代理人電話', '附言'): t.col(c)
t.date(50, 1975, 2145, 2330, 12)
t.text('收款銀行', 520, 139, 12, 340); t.text('收款分行', 1010, 139, 12, 460)
t.cells('收款帳號', 524, 67.9, 14, 232, 14)
t.text('收款人戶名', 520, 327, 14, 950)
t.cells('金額', 523, 86.15, 11, 466, 15, 'digitsUpper')
for v, x in (('跨行', 1644), ('聯行', 1769), ('證券', 1896), ('同業', 2022), ('票券', 2149), ('公庫', 2277)): t.chk('匯款種類', v, x, 120)
for v, x in (('匯款金額', 1882), ('匯款金額+匯費', 2079)): t.chk('扣款方式', v, x, 247)
t.cells('扣款帳號', 1472, 74.7, 12, 350, 13)
for who, cy in (('匯款人', 546), ('代理人', 629)):
    t.text(who, 470, cy, 12, 290); t.text(who + '身分證／統編', 955, cy, 11, 280); t.text(who + '電話', 1345, cy, 11, 205)
t.text('附言', 470, 711, 11, 1080)
t.d['sample'] = {'日期': '2026/11/26', '收款銀行': '臺灣銀行', '收款分行': '公館分行', '收款帳號': '009001234567', '收款人戶名': '○○股份有限公司',
                 '金額': '36500', '扣款帳號': '012345678901', '匯款人': '國立○○大學', '匯款人電話': '02-2345-6789', '附言': '發票 AB12345678'}
L.append(t)

# ---------- 聯邦：存取款憑條（二聯式）（21×10） ----------
t = T('ub-dw', '聯邦銀行 存取款憑條', '聯邦銀行', 6, -52, 1222, 210, 100)
t.col('日期', d='今天'); t.col('取款帳號'); t.col('代號', party='code'); t.col('存款帳號', party='account'); t.col('存款戶名', party='name'); t.col('金額'); t.col('備註')
for c in ('存款人', '存款人身分證／統編', '存款人電話', '代理人', '代理人身分證／統編', '代理人電話'): t.col(c)
t.date(1322, 2098, 2255, 2376)
t.cells('取款帳號', 431, 73.2, 12, 1450, 14)
t.cells('存款帳號', 431, 73.2, 12, 1593, 14)
t.text('存款戶名', 450, 1711, 13, 830)
t.cells('金額', 1526, 82.5, 11, 1530, 14, 'digitsUpper')
t.text('備註', 1450, 1625, 10, 330)
for who, cy in (('存款人', 1840), ('代理人', 1977)):
    t.text(who, 320, cy, 12, 270); t.text(who + '身分證／統編', 680, cy, 11, 270); t.text(who + '電話', 1030, cy, 11, 260)
t.d['sample'] = {'日期': '2026/11/26', '存款帳號': '012345678901', '存款戶名': '國立○○大學', '金額': '125800', '存款人': '王小明', '存款人電話': '02-2345-6789'}
L.append(t)

data = [x.bg().out() for x in L]
for i, d in enumerate(data): d['order'] = i + 1
js = ("/* 由掃描檔量測產生（gen_banks.py），請勿手動修改 */\n'use strict';\n(function (root) {\n  const BANKS = "
      + json.dumps(data, ensure_ascii=False) + ";\n  const f = () => JSON.parse(JSON.stringify(BANKS));\n"
      "  if (typeof module !== 'undefined' && module.exports) module.exports = f; else root.bankTemplates = f;\n"
      "})(typeof window !== 'undefined' ? window : globalThis);\n")
open(OUT, 'w', encoding='utf-8').write(js)
print('wrote', OUT, len(js) // 1024, 'KB;', [ (d['id'], len(d['fields'])) for d in data])
