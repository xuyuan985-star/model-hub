"""验证「我的」和 AI 的实际入口，弹层和子页返回时不能经过旧设置页。"""
import runpy
from pathlib import Path

from playwright.sync_api import sync_playwright


helpers = runpy.run_path(str(Path(__file__).with_name("test-layer-stack.py")))


def check(page):
    def tab(name):
        page.click('#tabs [data-tab="' + name + '"]')

    def back(button=None):
        if button:
            page.click(button)
        else:
            assert page.evaluate("window.__onBack()") is True

    def expect_page(selector, path):
        assert page.locator(selector).is_visible(), (path, page.inner_text("#page")[:100])
        assert page.locator('#tabs [data-tab="mine"][aria-current="page"]').count() == 1

    def enter(row, child):
        # Let Playwright finish the same scroll it would perform for the tap before recording the position.
        page.locator(row).click(trial=True)
        top = page.eval_on_selector("#page", "el => el.scrollTop")
        page.click(row)
        expect_page(child, row)
        return top

    def expect_mine(top, path):
        expect_page("#mineStorage", path)
        assert not page.locator("#miscOpen, #mSt, #mUp, #mBg, #mTh, #mPrivate").count()
        for name in ("设置", "偏好设置"):
            assert not page.get_by_role("button", name=name, exact=True).count()
        actual = page.eval_on_selector("#page", "el => el.scrollTop")
        assert abs(top - actual) <= 1, (path, top, actual)

    tab("mine")
    expect_mine(0, "mine")
    assert not page.locator("#mineUsageHub,#phoneOpen,#mineLlm,#wsOpen,#minePet").count()
    assert not page.locator("#pf_dd,#pf_dr,#pf_cur,#pf_bl,#mineAlert,#add,[data-acct]").count()
    assert page.is_visible("#mineDshState") and page.is_visible("#mineDshDot")
    first_screen = page.eval_on_selector("#page", "el => el.getBoundingClientRect().bottom")
    for shortcut in ("#mineDsh", "#mineUsage"):
        rect = page.locator(shortcut).bounding_box()
        assert rect and rect["height"] >= 44 and rect["y"] + rect["height"] <= first_screen, shortcut
    page.click("#mineUsage")
    usage_top = page.eval_on_selector("#page", "el => el.scrollTop")
    assert page.locator("[data-useg]").count() == 2
    assert page.locator("[data-useg=stats][aria-selected=true]").is_visible()
    page.click('[data-urange="0"]')
    assert page.locator('[data-urange="0"][aria-pressed=true]').is_visible()
    assert page.locator("#uFullPanel").is_visible()
    page.click("[data-useg=quota]")
    page.click(".ld-quota-box [data-add-quota]")
    page.wait_for_selector("#kk")
    back()
    page.wait_for_selector("#sheet", state="hidden")
    assert page.locator(".ld-quota-box").is_visible()
    page.click(".ld-quota-box #mineAlert")
    page.wait_for_selector("#au")
    back()
    page.wait_for_selector("#sheet", state="hidden")
    assert page.is_visible("[data-useg=quota][aria-selected=true]")
    back()
    page.wait_for_selector(".ld-usage-wrap", state="hidden")
    expect_mine(usage_top, "usage")
    print("PASS first-screen shortcuts and unified usage navigation")
    scrolled = False
    for row, child, button in [
        ("#mineStorage", "#cfg", None),
        ("#mineStorage", "#cfg", "[data-mine-back]"),
        ("#mAa", "#aacard", "[data-mine-back]"),
        ("#mAa", "#aacard", None),
        ("#mineUpd", "#upcard", None),
        ("#mineThanks", "#bk", "#bk"),
        ("#mineThanks", "#bk", None),
        ("#mineUpd", "#upcard", "[data-mine-back]"),
    ]:
        top = enter(row, child)
        scrolled |= top > 0
        back(button)
        expect_mine(top, row)
    assert scrolled, "At least one navigation must test a scrolled page"
    top = enter("#mAa", "#aacard")
    page.click("#pf_dr")
    page.wait_for_selector("#dlg [data-pv=mirror]")
    back()
    page.wait_for_selector("#dlg", state="hidden")
    expect_page("#pf_dr", "close data route dialog")
    back()
    expect_mine(top, "data route")
    print("PASS direct shortcuts and scroll restoration")

    for row, overlay in [
        ("#mPermissions", "#accessGuide"),
        ("#mineTheme", ".ld-sheet .lopt-label"),
        ("#minePrice", "#sheet #pf_cur [data-pv=CNY]"),
    ]:
        page.locator(row).click(trial=True)
        top = page.eval_on_selector("#page", "el => el.scrollTop")
        page.click(row)
        page.wait_for_selector(overlay)
        back()
        page.wait_for_selector(overlay, state="hidden")
        expect_mine(top, row)
    page.evaluate("Core.saveSettings({theme:'dark', currency:'CNY'})")
    assert page.inner_text("#mineThemeVal") == "深色"
    assert "人民币 ¥" in page.inner_text("#minePriceVal")
    page.click("#minePrice")
    assert page.is_visible("#pf_cur [data-pv=CNY][aria-pressed=true]")
    page.click("#pf_cur [data-pv=USD]")
    page.click('#pf_bl [data-pv="5"]')
    for group, value in (("cur", "USD"), ("bl", "5")):
        assert page.is_visible(f'#pf_{group} [data-pv="{value}"][aria-pressed=true]')
        assert page.locator(f'#pf_{group} [aria-pressed=true]').count() == 1
    page.click("#sheet #cl")
    page.wait_for_selector("#sheet", state="hidden")
    assert page.inner_text("#minePriceVal") == "美元 $ · 5 : 1"
    page.evaluate("() => { window.savedPicker = LayerStack.picker; LayerStack.picker = null; }")
    page.click("#mineTheme")
    page.click('#dlg [data-pv="mode:light"]')
    page.wait_for_selector("#dlg", state="hidden")
    page.evaluate("() => { LayerStack.picker = window.savedPicker; delete window.savedPicker; }")
    assert page.inner_text("#mineThemeVal") == "浅色"
    page.click("#mineUsage")
    page.click("[data-useg=quota]")
    page.click(".ld-quota-box #mineAlert")
    page.fill("#au", "-1")
    page.click("#saveAlert")
    assert page.locator("#au").is_visible()
    page.fill("#au", "3.5")
    page.fill("#ac", "15")
    page.click("#saveAlert")
    page.wait_for_selector("#sheet", state="hidden")
    assert page.evaluate("[Core.settings.alertUsd, Core.settings.alertCny]") == [3.5, 15]
    assert page.is_visible(".ld-quota-box #mineAlert")
    back()
    page.wait_for_selector(".ld-usage-wrap", state="hidden")
    print("PASS direct preferences, permission guide and balance alerts")

    top = enter("#mineStorage", "#cfg")
    page.click("#cfg")
    page.wait_for_selector("#cfgTxt")
    back()
    page.wait_for_selector("#sheet", state="hidden")
    expect_page("#cfg", "close config sheet first")
    back()
    expect_mine(top, "storage after sheet")

    enter("#mineUpd", "#upcard")
    tab("news")
    tab("mine")
    top = enter("#mineStorage", "#cfg")
    back()
    expect_mine(top, "tab switch")
    tab("rank")
    page.evaluate("() => { Native.takeUpdateOpen = () => true; window.__updateOpen(); }")
    expect_page("#upcard", "notification")
    back()
    expect_mine(0, "notification")
    back()
    assert page.locator(".ar-row").first.is_visible()
    print("PASS modal priority, tab switch and notification")


def check_multi_account(page):
    page.evaluate("""() => {
        Usage.accounts = ["qa1", "qa2"].map(id => ({id, providerId:"deepseek", label:id}));
        Usage.results.qa1 = {ok:true, at:Date.now(), fields:{remaining:1}};
        Usage.refreshAccount = async id => Usage.results[id] = {
            ok:true, at:Date.now(), fields:{remaining:id === "qa1" ? 42 : 78}
        };
    }""")
    page.click("#tabs [data-tab=mine]")
    assert not page.locator(".ld-mine [data-acct],.ld-mine #add,.ld-mine #mineAlert").count()
    assert "2 个账号 · 余额偏低" in page.inner_text("#mineUsage")
    page.click("#mineUsage")
    assert page.locator("[data-useg=quota][aria-selected=true]").is_visible()
    assert page.locator(".ld-quota-box [data-acct]").count() == 2
    assert page.locator(".ld-quota-box [data-add-quota]").is_visible()
    page.click(".ld-quota-box #all")
    page.wait_for_selector(".ld-quota-box [data-acct=qa2] .good")
    assert "78" in page.inner_text(".ld-quota-box [data-acct=qa2]")
    assert "42" in page.inner_text(".ld-quota-box [data-acct=qa1]")
    assert page.evaluate("window.__onBack()") is True
    page.wait_for_selector(".ld-usage-wrap", state="hidden")
    assert page.inner_text("#mineUsage .mine-pref-val") == "2 个账号"
    page.click("#mineUsage")
    assert "42" in page.inner_text(".ld-quota-box [data-acct=qa1]")
    assert page.evaluate("window.__onBack()") is True
    page.wait_for_selector(".ld-usage-wrap", state="hidden")
    print("PASS balance preview, quota list and batch refresh")


def check_ai_entries(page):
    page.click("#tabs [data-tab=chat]")
    page.wait_for_selector(".ch-launch [data-chact=phone]")
    page.click(".ch-launch [data-worktab=plugins]")
    page.wait_for_selector(".wk-shop [data-scope=work]")
    assert page.is_visible(".wk-shop [data-scope=app]")
    page.click(".ch-page-back")
    page.click(".ch-top [data-chact=workspace]")
    page.click("[data-work=tab-pet]")
    page.wait_for_selector(".bd-room [data-buddy=tab2][aria-pressed=true]")
    page.click(".ch-page-back")
    page.click(".ch-top [data-chact=model]")
    page.click("[data-chact=localModels]")
    page.wait_for_selector(".llm [data-llm=back]")
    page.click(".llm [data-llm=back]")
    page.wait_for_selector(".llm", state="hidden")
    assert page.is_visible(".ch-launch [data-chact=phone]")
    print("PASS AI phone, workshop, pet and local model entries")


if __name__ == "__main__":
    with sync_playwright() as p:
        edge = helpers["EDGE"]
        browser = p.chromium.launch(headless=True, executable_path=edge if Path(edge).is_file() else None)
        try:
            page = browser.new_page(viewport={"width": 360, "height": 740}, is_mobile=True, has_touch=True)
            errors = []
            page.on("pageerror", lambda err: errors.append(str(err)))
            page.route("**/*", helpers["local_only"])
            page.add_init_script(helpers["SHIM"])
            page.goto("https://app.test/web/index.html", wait_until="networkidle")
            page.set_default_timeout(5000)
            page.wait_for_selector(".ar-row")
            check(page)
            check_multi_account(page)
            check_ai_entries(page)
            assert not errors, errors
        finally:
            browser.close()
