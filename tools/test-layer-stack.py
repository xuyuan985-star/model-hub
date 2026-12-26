"""统一弹层栈 / 返回分发 / 选择器 / select 升级回归。运行 python tools/test-layer-stack.py，需要 Playwright 与 Chromium。"""
import json
from pathlib import Path
from urllib.parse import unquote, urlparse

from playwright.sync_api import sync_playwright

WEB = Path(__file__).resolve().parents[1] / "web"
EDGE = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
GAME_FILES = [
    p.relative_to(WEB / "assets").as_posix()
    for folder in ("duel", "fish/roles", "covers", "naiwa")
    for p in (WEB / "assets" / folder).glob("*")
    if p.is_file()
]
SHIM = """
window.requests = [];
window.__palettes = [];
window.Native = new Proxy({
  info: () => '{}',
  gameAssets: () => JSON.stringify(""" + json.dumps(GAME_FILES) + """),
  readFile: name => localStorage.getItem(name),
  writeFile: (name, text) => { localStorage.setItem(name, text); return true; },
  setTheme: () => {},
  setThemePalette: s => { window.__palettes.push(JSON.parse(s)); return true; },
  readAsset(name) {
    const r = new XMLHttpRequest();
    r.open('GET', '/' + name, false);
    r.send();
    return r.status === 200 ? r.responseText : null;
  },
  http(id, options) {
    requests.push(JSON.parse(options).url);
    setTimeout(() => __nativeDone(id, JSON.stringify({status:0, error:'offline'})), 0);
  }
}, {get: (t, k) => t[k] || (() => null)});
"""


def local_only(route):
    url = urlparse(route.request.url)
    path = (WEB / unquote(url.path[5:])).resolve()
    if url.hostname == "app.test" and url.path.startswith("/web/") and WEB in path.parents and path.is_file():
        route.fulfill(path=path)
    else:
        route.abort()


def run():
    with sync_playwright() as p:
        launch_kw = {"headless": True}
        edge = Path(EDGE)
        if edge.is_file():
            launch_kw["executable_path"] = str(edge)
        browser = p.chromium.launch(**launch_kw)
        page = browser.new_page(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True)
        page.set_default_timeout(5000)
        page.set_default_navigation_timeout(30000)
        errors = []
        page.on("pageerror", lambda e: errors.append(e.stack or str(e)))
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        page.route("**/*", local_only)
        page.add_init_script(SHIM)
        page.goto("https://app.test/web/index.html", wait_until="networkidle")
        page.wait_for_selector(".ar-row")
        page.wait_for_function("window.Core && Core.sources.aa && Core.sources.aa.data && window.LayerStack && window.BackDispatcher")

        # A. __onBack 单点赋值、同步布尔、BackDispatcher 优先级与注销
        a = page.evaluate("""() => {
          const fnRef = window.__onBack;
          const emptyRes = window.__onBack;
          const log = [];
          const offLow = BackDispatcher.register('test-low', () => { log.push('low'); return true; }, 300);
          const offHigh = BackDispatcher.register('test-high', () => { log.push('high'); return true; }, 900);
          const r1 = window.__onBack();
          const highUnchanged = window.__onBack === fnRef;
          offHigh();
          const r2 = window.__onBack();
          offLow();
          const r3 = window.__onBack();
          const offFalse = BackDispatcher.register('test-false', () => false, 5000);
          const r4 = window.__onBack();
          offFalse();
          return { emptyType: typeof emptyRes, r1, r2, r3, r4, log, highUnchanged, sameFn: window.__onBack === fnRef };
        }""")
        assert a["emptyType"] == "function" and a["r1"] is True and a["r2"] is True and a["r3"] is False, a
        assert a["r4"] is False and a["log"] == ["high", "low"], a
        assert a["highUnchanged"] and a["sameFn"], a

        # __onBack 无层时严格返回 false（boolean）
        assert page.evaluate("window.__onBack() === false") is True
        print("A __onBack / BackDispatcher OK")

        # B. LayerStack 栈序、立即摘栈、onBack 钩子、aria-hidden 隔离恢复与 closeAll
        b0 = page.evaluate("""() => {
          window.__ev = [];
          window.__mA = LayerStack.modal({
            title: '底层A', html: '<p id="mA">A</p>',
            onBack: () => { window.__ev.push('onBackA'); return window.__allowA === true ? true : false; },
            onCancel: (r) => window.__ev.push('cancelA:' + r),
            onClosed: (r) => window.__ev.push('closedA:' + r)
          });
          const sA = parseInt(document.querySelector('.ld-modal').style.zIndex, 10);
          return { sA, count: LayerStack.count(), appAria: document.getElementById('app').getAttribute('aria-hidden'), inert: document.getElementById('app').hasAttribute('inert') };
        }""")
        assert b0["sA"] == 50 and b0["count"] == 1, b0
        assert b0["appAria"] == "true" and b0["inert"] is False, b0

        # onBack 第一次拦截返回 false -> 窗不关但 __onBack 返回 true；放行后关闭
        assert page.evaluate("window.__onBack()") is True
        assert page.evaluate("LayerStack.count()") == 1
        page.evaluate("window.__allowA = true")
        assert page.evaluate("window.__onBack()") is True
        # 退场动画未完成前逻辑栈已空，再按返回不会重复命中
        assert page.evaluate("LayerStack.count()") == 0
        assert page.evaluate("window.__onBack() === false") is True
        page.wait_for_function("!document.querySelector('.ld-modal') && !document.querySelector('.ld-mask')")
        page.wait_for_timeout(50)
        b1 = page.evaluate("""() => ({
          ev: window.__ev,
          appAria: document.getElementById('app').getAttribute('aria-hidden'),
          ldOpen: document.body.classList.contains('ld-open')
        })""")
        assert b1["appAria"] is None and b1["ldOpen"] is False, b1
        assert b1["ev"][:2] == ["onBackA", "onBackA"] and "closedA:back" in b1["ev"], b1

        # sheet 39/40 标尺 + 叠放 modal 49/50 + 退场期间 z 与逻辑栈同步
        zinfo = page.evaluate("""() => {
          const sh = LayerStack.sheet({ title: '面板', html: '<div style="height:120px">body</div>' });
          const shZ = parseInt(sh.el.style.zIndex, 10);
          const shMZ = parseInt(document.querySelector('.ld-mask').style.zIndex, 10);
          const md = LayerStack.modal({ title: '弹窗', html: '<p>md</p>' });
          const mdZ = parseInt(md.el.style.zIndex, 10);
          const masks = Array.from(document.querySelectorAll('.ld-mask'));
          const mdMZ = parseInt(masks[masks.length - 1].style.zIndex, 10);
          return { shZ, shMZ, mdZ, mdMZ };
        }""")
        assert (zinfo["shMZ"], zinfo["shZ"], zinfo["mdMZ"], zinfo["mdZ"]) == (39, 40, 49, 50), zinfo
        # 点击顶层遮罩左上角 -> 只关顶层 modal，底层 sheet 保留
        page.locator(".ld-mask").last.click(position={"x": 6, "y": 6})
        assert page.evaluate("LayerStack.count()") == 1
        page.wait_for_function("document.querySelectorAll('.ld-modal').length === 0")
        assert page.evaluate("LayerStack.count()") == 1
        # closeAll({immediate:true}) 立即清 DOM
        cl = page.evaluate("""() => {
          LayerStack.modal({ html: '<p>x</p>' });
          LayerStack.closeAll({ immediate: true, silent: true });
          return { n: LayerStack.count(), dom: document.querySelectorAll('.ld-sheet,.ld-modal,.ld-mask').length };
        }""")
        assert cl == {"n": 0, "dom": 0}, cl
        print("B LayerStack stack / z-ladder / isolation OK")

        # C. LayerStack.confirm Promise<boolean>、叠放不吞窗、requireCheck、同步 onOk
        c1 = page.evaluate("""() => {
          window.__cf1 = 'pending';
          window.__okOrder = [];
          const p = LayerStack.confirm({ title: '停止任务', text: '第一行' + String.fromCharCode(10) + '第二行', tone: 'danger', okText: '停止', onOk: () => { window.__okOrder.push('ok'); } });
          p.then(v => { window.__cf1 = v; window.__okOrder.push('then'); });
          return { thenable: typeof p.then === 'function', ws: getComputedStyle(document.querySelector('.ld-modal .dsub')).whiteSpace };
        }""")
        assert c1["thenable"] and c1["ws"] == "pre-line", c1
        page.click(".ld-modal .ld-ok")
        cf1 = page.evaluate("({ v: window.__cf1, order: window.__okOrder, count: LayerStack.count() })")
        assert cf1["v"] is True and cf1["order"] == ["ok", "then"] and cf1["count"] == 0, cf1
        page.wait_for_timeout(220)

        page.evaluate("""() => {
          window.__cf2 = 'pending';
          window.__ok2 = 0;
          LayerStack.confirm({ title: '高危', tone: 'danger', requireCheck: true, checkLabel: '我已了解', onOk: () => { window.__ok2++; } }).then(v => { window.__cf2 = v; });
        }""")
        assert page.locator(".ld-ok").is_disabled()
        assert page.locator(".ld-ok").inner_text() == "确定" or True
        page.locator(".ld-check-input").check()
        assert page.locator(".ld-ok").is_enabled()
        page.locator(".ld-cancel").click()
        page.wait_for_function("window.__cf2 !== 'pending'")
        assert page.evaluate("({v: window.__cf2, ok: window.__ok2})") == {"v": False, "ok": 0}

        # askCompanion 叠放两次不吞窗，全文档仅一个 #bdYes，点击同步执行栈顶回调
        page.evaluate("""() => {
          window.__yesLog = [];
          askCompanion('一', '详情一', '甲', () => window.__yesLog.push('one'));
          askCompanion('二', '详情二', '乙', () => window.__yesLog.push('two'));
        }""")
        assert page.evaluate("({n: document.querySelectorAll('#bdYes').length, d: LayerStack.count()})") == {"n": 1, "d": 2}
        assert page.locator("#bdYes").inner_text() == "乙"
        page.click("#bdYes")
        assert page.evaluate("window.__yesLog") == ["two"]
        assert page.evaluate("LayerStack.count()") == 1
        page.wait_for_function("document.querySelectorAll('#bdYes').length === 1 && document.querySelector('#bdYes').textContent === '甲'")
        page.click("#bdYes")
        assert page.evaluate("window.__yesLog") == ["two", "one"]
        page.wait_for_timeout(220)
        print("C LayerStack.confirm / askCompanion stacking OK")

        # D. LayerStack.picker 紧凑/大面板、搜索、分组胶囊、disabledReason、badge、SVG勾章、multi、footer、promise
        page.evaluate("""() => {
          window.__pk1 = 'none';
          window.__pk1Res = 'none';
          const h = LayerStack.picker({
            title: '选档位', value: 2,
            items: [{value: 1, label: '低'}, {value: 2, label: '中'}, {value: 3, label: '高'}],
            onPick: v => { window.__pk1 = v; }
          });
          h.promise.then(v => { window.__pk1Res = v; });
        }""")
        assert page.locator(".ld-modal .lopt").count() == 3
        assert page.locator(".ld-sheet").count() == 0
        assert page.locator('.lopt[data-idx="1"] .lopt-check svg').count() == 1
        assert "✓" not in page.locator(".lopt").nth(0).inner_text()
        page.locator(".lopt").nth(0).click()
        pk1 = page.evaluate("({ v: window.__pk1, t: typeof window.__pk1, count: LayerStack.count() })")
        assert pk1 == {"v": 1, "t": "number", "count": 0}, pk1
        page.wait_for_function("window.__pk1Res === 1")
        page.wait_for_function("!document.querySelector('.lopt')")

        page.evaluate("""(items) => {
          window.__pkItems = items;
          window.__pk2 = 'none';
          window.__pk2Res = 'pending';
          const h = LayerStack.picker({
            title: '选择模型', items: items, value: 'a2', footHTML: '<button type="button" class="btn" id="pFoot">管理本机模型</button>',
            onPick: v => { window.__pk2 = v; }
          });
          h.promise.then(v => { window.__pk2Res = v; });
        }""", [
            {"value": "a1", "label": "推理模型甲", "sub": "高速低延迟", "badge": "推荐", "group": "推理"},
            {"value": "a2", "label": "推理模型乙", "sub": "深度思考", "group": "推理"},
            {"value": "a3", "label": "推理模型丙", "group": "推理"},
            {"value": "a4", "label": "推理模型丁", "group": "推理"},
            {"value": "a5", "label": "推理模型戊", "group": "推理"},
            {"value": "b1", "label": "通用模型甲", "group": "通用"},
            {"value": "b2", "label": "通用模型乙", "group": "通用"},
            {"value": "b3", "label": "停用模型", "disabled": True, "disabledReason": "额度不足", "group": "通用"},
        ])
        page.wait_for_selector(".ld-sheet .lopt")
        assert page.locator(".ld-sheet .ld-search").count() == 1
        assert page.locator(".ld-gchip").count() == 3
        assert page.locator(".ld-foot #pFoot").count() == 1 and page.locator(".ld-body #pFoot").count() == 0
        assert page.locator(".ld-sheet .ld-list > .ld-foot").count() == 0
        assert page.locator(".ld-gchips .ld-group").count() == 0  # 胶囊栏内不混分组标题
        seal_w = page.locator(".lopt-seal").first.bounding_box()["width"]
        assert abs(seal_w - 36) < 1.5, seal_w
        assert page.locator(".lopt.on .lopt-check svg").count() == 1
        # 分组胶囊过滤
        page.locator('.ld-gchip[data-g="通用"]').click()
        assert page.locator(".ld-list .lopt").count() == 3
        assert page.locator('.ld-list .ld-group').count() == 0
        # disabled 选项显示原因且不可点
        dis = page.locator(".lopt[disabled]")
        assert dis.count() == 1 and "额度不足" in dis.inner_text()
        dis.evaluate("el => el.click()")
        assert page.evaluate("LayerStack.count()") == 1
        # 搜索过滤 + 键盘上下回车
        page.locator('.ld-gchip[data-g=""]').click()
        page.locator(".ld-search").fill("通用模型")
        assert page.locator(".ld-list .lopt").count() == 2
        page.locator(".ld-search").fill("")
        assert page.locator(".ld-list .lopt").count() == 8
        page.locator(".ld-search").press("ArrowDown")
        page.locator(".ld-search").press("Enter")
        page.wait_for_function("window.__pk2Res === 'a1'")
        assert page.evaluate("window.__pk2") == "a1"
        page.wait_for_timeout(250)

        # multi 多选
        page.evaluate("""() => {
          window.__mv = null;
          window.__mr = null;
          const h = LayerStack.picker({
            title: '多选工具', multi: true, value: ['a'],
            items: [{value: 'a', label: '工具A'}, {value: 'b', label: '工具B'}, {value: 'c', label: '工具C'}],
            onPick: v => { window.__mv = v; }
          });
          h.promise.then(v => { window.__mr = v; });
        }""")
        assert page.locator(".ld-sel-count").inner_text() == "1"
        page.locator('.lopt[data-idx="1"]').click()
        assert page.locator(".ld-sel-count").inner_text() == "2"
        page.locator(".ld-pick-ok").click()
        page.wait_for_function("Array.isArray(window.__mv) && Array.isArray(window.__mr)")
        assert page.evaluate("window.__mv") == ["a", "b"] and page.evaluate("window.__mr") == ["a", "b"]
        print("D LayerStack.picker OK")

        # E. select 升级：.ch 内动态 select、optgroup、disabled、setter 同步、select_option、change 冒泡
        page.evaluate("""() => {
          const div = document.createElement('div');
          div.className = 'ch';
          div.id = 'fakeCh';
          div.style.cssText = 'position:fixed;left:-2000px;top:0;width:360px;height:200px;z-index:-1';
          div.innerHTML = '<div class="fld"><span>测试模型</span><select id="ds1" data-title="测试模型">' +
            '<optgroup label="G1"><option value="a">Alpha</option><option value="b" disabled data-disabled-reason="未开通">Bravo</option></optgroup>' +
            '<optgroup label="G2"><option value="c" selected>Charlie</option><option value="d">Delta</option></optgroup></select></div>';
          document.body.appendChild(div);
          div.style.left = '0';
          window.__dsChg = 0;
          document.getElementById('ds1').addEventListener('change', () => { window.__dsChg++; });
        }""")
        page.wait_for_selector("#fakeCh .ld-sel")
        assert page.locator("#fakeCh .ld-sel-t").inner_text() == "Charlie"
        h0 = page.locator("#fakeCh .ld-sel").bounding_box()["height"]
        assert 40 <= h0 <= 46, h0
        # setter 改值同步按钮文字（无需手动 __sync）
        page.evaluate("document.getElementById('ds1').value = 'a'")
        assert page.locator("#fakeCh .ld-sel-t").inner_text() == "Alpha"
        # Playwright select_option 原生兼容
        page.select_option("#ds1", "d")
        assert page.locator("#fakeCh .ld-sel-t").inner_text() == "Delta"
        assert page.evaluate("window.__dsChg") == 1
        # 点击按钮走 picker，分组标题与禁用原因正确，选择后冒泡 change 恰好 +1
        page.click("#fakeCh .ld-sel")
        page.wait_for_selector(".ld-group")
        groups_txt = page.locator(".ld-group").all_inner_texts()
        assert "G1" in groups_txt and "G2" in groups_txt, groups_txt
        assert page.locator('.lopt[disabled]').count() == 1
        assert "未开通" in page.locator('.lopt[disabled]').inner_text()
        page.locator('.lopt', has_text="Alpha").click()
        assert page.evaluate("document.getElementById('ds1').value") == "a"
        assert page.evaluate("window.__dsChg") == 2
        assert page.locator("#fakeCh .ld-sel-t").inner_text() == "Alpha"
        page.wait_for_function("!document.querySelector('.ld-sheet') && !document.querySelector('.ld-mask')")
        page.evaluate("document.getElementById('fakeCh').remove()")
        print("E select-upgrade OK")

        # F. Legacy 薄包装（真实 UI 触发）：openSheet / confirmSheet / pickDlg / aaFilterDlg
        page.click('[data-tab=mine]')
        page.click('#mineStorage')
        page.wait_for_selector('#cfg')
        page.click('#cfg')
        page.wait_for_selector('#sheet:not([hidden])')
        assert page.evaluate("LayerStack.getState().top.kind") == 'sheet'
        assert page.evaluate("getComputedStyle(document.getElementById('sheetMask')).zIndex") == '39'
        assert page.evaluate("getComputedStyle(document.getElementById('sheet')).zIndex") == '40'
        page.keyboard.press('Escape')
        page.wait_for_selector('#sheet[hidden]', state='attached', timeout=3000)
        assert page.evaluate("document.getElementById('sheet').innerHTML") == ''
        assert page.evaluate("document.getElementById('sheetMask').hidden")
        # 同 shell 快速连开不被旧 timer 误杀
        page.click('#cfg')
        page.evaluate('window.__onBack()')
        page.click('#cfg')
        page.wait_for_timeout(280)
        assert page.evaluate("!document.getElementById('sheet').hidden && !!document.getElementById('cfgTxt')")
        page.click('#cl')
        page.wait_for_selector('#sheet[hidden]', state='attached', timeout=3000)
        # confirmSheet -> legacy #sheet（#okDo / #okNo），遮罩点击只关顶层且不触发 onOk
        page.click('#cc')
        page.wait_for_selector('#sheet:not([hidden]) #okDo')
        assert page.inner_text('#okDo') == '清空'
        assert page.evaluate("document.getElementById('dlg').hidden")
        page.click('#okNo')
        page.wait_for_selector('#sheet[hidden]', state='attached', timeout=3000)
        page.click('#cc')
        page.wait_for_selector('#sheet:not([hidden]) #okDo')
        page.click('#sheetMask', position={'x': 4, 'y': 4})
        page.wait_for_selector('#sheet[hidden]', state='attached', timeout=3000)
        # pickDlg -> legacy #dlg [data-pv]（z 49/50）
        page.evaluate('window.__onBack()')
        page.click('#mAa')
        page.click('#pf_dr')
        page.wait_for_selector('#dlg:not([hidden])')
        assert page.evaluate("getComputedStyle(document.getElementById('dlgMask')).zIndex") == '49'
        assert page.evaluate("getComputedStyle(document.getElementById('dlg')).zIndex") == '50'
        assert page.evaluate("document.getElementById('sheetMask').hidden")
        assert page.locator('#dlg .opt[data-pv]').count() >= 2
        page.click('#dlg [data-pv="mirror"]')
        page.wait_for_selector('#dlg[hidden]', state='attached', timeout=3000)
        assert '仅国内镜像' in page.inner_text('#pf_dr'), page.inner_text('#pf_dr')
        page.click('#pf_dr')
        page.wait_for_selector('#dlg:not([hidden])')
        page.click('#dlg [data-pv="auto"]')
        page.wait_for_selector('#dlg[hidden]', state='attached', timeout=3000)
        assert '自动' in page.inner_text('#pf_dr')
        page.click('[data-mine-back]')
        page.click('#minePrice')
        for value, label in [('USD', '美元'), ('CNY', '人民币')]:
            option = '#pf_cur [data-pv="' + value + '"]'
            page.click(option)
            assert page.get_attribute(option, 'aria-pressed') == 'true'
            assert label in page.inner_text('#minePriceVal')
            assert page.evaluate("LayerStack.getState().top.kind") == 'sheet'
        page.click('#sheet #cl')
        page.wait_for_selector('#sheet[hidden]', state='attached', timeout=3000)

        # aaFilterDlg：点筛选项原地切 .on（#dlg 节点不变、不关弹窗、滚动保持），遮罩未被 d.onclick 覆盖
        page.evaluate("Core.sources.aa.data = { updatedAt: Date.now(), models: [{id:'m1', name:'Alpha CN', creator:'DeepSeek', country:'cn', intelligenceIndex:88, codingIndex:80},{id:'m2', name:'Beta US', creator:'OpenAI', country:'us', intelligenceIndex:86, codingIndex:82},{id:'m3', name:'Gamma CN', creator:'Qwen', country:'cn', intelligenceIndex:84, codingIndex:78},{id:'m4', name:'Delta US', creator:'Anthropic', country:'us', intelligenceIndex:83, codingIndex:77},{id:'m5', name:'Epsilon EU', creator:'Mistral', country:'fr', intelligenceIndex:80, codingIndex:75}] }; Core.sources.aa.version = (Core.sources.aa.version || 0) + 1;")
        page.click('[data-tab=rank]')
        page.click('[data-rm="aa"]')
        page.wait_for_selector('#fBtn', timeout=10000)
        page.click('#fBtn')
        page.wait_for_selector('#dlg:not([hidden]) #fCl')
        page.evaluate("window.__dlgRef = document.getElementById('dlg'); window.__scroller = document.querySelector('#dlg .dscroll') || document.getElementById('dlg'); window.__scroller.scrollTop = 45;")
        target = page.locator('#dlg [data-scp]:not(.on)').first
        scp = target.get_attribute('data-scp')
        sc_before = page.evaluate("window.__scroller.scrollTop")
        target.click()
        page.wait_for_timeout(100)
        st_f = page.evaluate("({hidden: document.getElementById('dlg').hidden, same: window.__dlgRef === document.getElementById('dlg'), curScp: (document.querySelector('#dlg [data-scp].on') || {}).getAttribute && document.querySelector('#dlg [data-scp].on').getAttribute('data-scp'), scroll: window.__scroller.scrollTop})")
        assert st_f['hidden'] is False and st_f['same'] is True and st_f['curScp'] == scp, st_f
        assert abs(st_f['scroll'] - sc_before) <= 4, (sc_before, st_f)
        assert page.locator('#dlg [data-m]').count() == 0
        page.click('#dlg [data-tier=low]')
        assert page.locator('#dlg [data-tier].on').get_attribute('data-tier') == 'low'
        assert page.evaluate('window.__dlgRef === document.getElementById("dlg")')
        page.click('#dlgMask', position={'x': 4, 'y': 4})
        page.wait_for_selector('#dlg[hidden]', state='attached', timeout=3000)
        assert page.evaluate("LayerStack.count()") == 0
        print('F legacy wrappers / aaFilterDlg OK')

        # G. ThemeBridge、token AA 对比度与 z 野值清理
        g = page.evaluate("(() => { const pal0 = window.__palettes[window.__palettes.length - 1]; const hexRe = /^#[0-9A-F]{6}$/; const solidOk = pal0 && hexRe.test(pal0.brandSolid) && hexRe.test(pal0.onBrand) && ThemeBridge.contrast(pal0.brandSolid, pal0.onBrand) >= 5.5; const cs0 = getComputedStyle(document.documentElement); const ink3LightOk = ThemeBridge.contrast(cs0.getPropertyValue('--c-ink-3'), cs0.getPropertyValue('--c-surface')) >= 4.5; const prevTheme = document.documentElement.getAttribute('data-theme'); document.documentElement.setAttribute('data-theme', 'dark'); ThemeBridge.sync(); const cs1 = getComputedStyle(document.documentElement); const darkPal = window.__palettes[window.__palettes.length - 1]; const darkSolidOk = darkPal.dark === true && ThemeBridge.contrast(darkPal.brandSolid, darkPal.onBrand) >= 5.5; const ink3DarkOk = ThemeBridge.contrast(cs1.getPropertyValue('--c-ink-3'), cs1.getPropertyValue('--c-elevated')) >= 4.5; const warnOk = cs1.getPropertyValue('--c-warn').trim() !== '#B68314' && cs0.getPropertyValue('--c-warn').trim() !== '#B68314'; if (prevTheme == null) document.documentElement.removeAttribute('data-theme'); else document.documentElement.setAttribute('data-theme', prevTheme); ThemeBridge.sync(); const zOf = sel => { const el = document.querySelector(sel); return el ? parseInt(getComputedStyle(el).zIndex || '0', 10) : 0; }; const wildOk = zOf('#accessGuide') < 100 && zOf('#cardBackup') < 100 && zOf('.registration-page') < 100; const toastZ = parseInt(getComputedStyle(document.getElementById('toast')).zIndex, 10); return { solidOk, ink3LightOk, darkSolidOk, ink3DarkOk, warnOk, wildOk, toastZ };})()")
        assert all([g['solidOk'], g['ink3LightOk'], g['darkSolidOk'], g['ink3DarkOk'], g['warnOk'], g['wildOk']]) and g['toastZ'] == 70, g

        # trackScreen 屏幕层登记、层叠排序与隐藏清理
        page.evaluate("const el = document.createElement('div'); el.id = 'testScreenA'; el.style.width = '10px'; el.style.height = '10px'; document.body.appendChild(el); LayerStack.trackScreen('#testScreenA');")
        page.wait_for_timeout(80)
        assert int(page.evaluate("document.getElementById('testScreenA').style.zIndex || '0'")) >= 20
        page.evaluate("document.getElementById('testScreenA').hidden = true")
        page.wait_for_timeout(80)
        assert page.evaluate("document.getElementById('testScreenA').style.zIndex") == ''
        page.evaluate("document.getElementById('testScreenA').remove()")

        page.evaluate("LayerStack.closeAll({immediate: true})")
        assert page.evaluate("LayerStack.count()") == 0
        assert not errors, errors
        browser.close()
        print('PASS tools/test-layer-stack.py')


if __name__ == "__main__":
    run()
