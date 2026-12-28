"""Offline regression checks for the ranking dialogs and device-local choices."""
import runpy
from pathlib import Path

from playwright.sync_api import sync_playwright

new_scene = runpy.run_path(str(Path(__file__).with_name("test-offline.py")))["new_scene"]


def check(page):
    errors = []
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    click = page.click
    modal = page.locator("#dlg")

    def board(kind):
        click('.rk-tabs [data-rm="%s"]' % kind)
        page.wait_for_selector("#fBtn")
        assert page.locator(".rk-tabs .on").get_attribute("data-rm") == kind

    def open_filters():
        click("#fBtn")
        modal.wait_for()
        assert modal.locator("[data-m]").count() == 0
        assert "其他厂商" not in modal.inner_text()
        assert modal.evaluate("d => d.scrollWidth <= d.clientWidth + 1")
        assert modal.locator("#fCl").evaluate(
            "b => { const r=b.getBoundingClientRect();return document.elementFromPoint(r.x+8,r.y+8)===b; }"
        )

    def active(attr, expected):
        assert modal.locator("[data-%s].on" % attr).get_attribute("data-" + attr) == expected

    def done():
        click("#dlg #fCl")
        modal.wait_for(state="hidden")

    def pick(attr, value):
        click('#dlg [data-%s="%s"]' % (attr, value))
        active(attr, value)

    page.set_viewport_size({"width": 320, "height": 660})
    page.wait_for_selector(".ar-row")
    assert not page.locator(".rk-tabs [data-rm=cn]").count()
    # A stale route should select an existing tab before rendering the header.
    page.locator(".rk-tabs [data-rm=aa]").evaluate("b => { b.dataset.rm='cn'; b.click(); }")
    assert page.locator(".rk-tabs .on").get_attribute("data-rm") == "llm"
    assert page.evaluate("""() => {
        const ms=[{name:'Test',creatorName:'A',variant:'High',score:9},
          {name:'Test',creatorName:'A',variant:'Low',score:99},
          {name:'Test',creatorName:'A',variant:'Max, Default Fallback',score:3},
          {name:'Test',creatorName:'B',variant:'Medium',score:2}];
        const run=(t)=>Filters.byTier(ms,t,m=>m.name);
        return run('low')[0]===ms[1] && run('top')[0]===ms[2] && run('low').length===2 &&
            run('all').length===4 && Filters.isCN('Z.ai') && Filters.isCN('深度求索');
    }""")
    open_filters()
    assert not modal.locator('[data-cr="Thinky"]').count()
    assert modal.locator("[data-tier]").count() == 3
    active("tier", "top")
    pick("scp", "intl")
    pick("cr", "OpenAI")
    high = page.locator(".ar-row .val").all_inner_texts()
    pick("tier", "low")
    low = page.locator(".ar-row .val").all_inner_texts()
    assert len(low) == len(high) > 0 and high != low
    pick("tier", "all")
    assert page.locator(".ar-row").count() > len(low)
    pick("tier", "low")
    click("#dlg [data-fav]")
    assert modal.locator("[data-fav].on").count() == 1
    done()
    click("[data-tab=mine]")
    assert not page.locator("#pf_dd").count()
    click("[data-tab=rank]")
    board("aa")
    open_filters()
    active("scp", "all")
    active("tier", "top")
    active("cr", "")
    assert not modal.locator("[data-fav].on").count()
    assert not modal.locator('[data-cr="AI21 Labs"]').count()
    pick("scp", "cn")
    pick("cr", "DeepSeek")
    pick("tier", "all")
    done()
    assert page.locator("[data-i]").count() > 0
    # Carry the old board preference through an upgrade, keeping the AA region.
    assert page.evaluate("""() => {
        const saved = Core.store.get('settings.json');
        saved.rankFilters.cn = {creator:'深度求索', domestic:true};
        return Core.store.set('settings.json', saved);
    }""")
    page.reload(wait_until="networkidle")
    assert page.evaluate("!('cn' in Core.settings.rankFilters)")
    open_filters()
    active("tier", "low")
    active("scp", "intl")
    active("cr", "OpenAI")
    assert modal.locator("[data-fav].on").count() == 1
    click("#fClr")
    active("tier", "top")
    active("scp", "all")
    active("cr", "")
    done()
    assert not page.locator("#fBtn.on").count()
    page.fill("#q", "Thinky")
    page.wait_for_selector(".ar-row .sub:text('Thinky')")
    board("aa")
    assert not page.input_value("#q")
    open_filters()
    active("tier", "all")
    active("cr", "DeepSeek")
    active("scp", "cn")
    click("#fClr")
    done()
    print("PASS tier order, vendor visibility, independent filters, reload and reset")

    assert page.evaluate("!('cn' in Core.store.get('settings.json').rankFilters)")
    for name, scope in [("t2i", "cn"), ("t2v", "intl"), ("prov", "cn")]:
        board(name)
        open_filters()
        pick("scp", scope)
        if name == "prov":
            pick("ps", "ttft")
        done()
    page.reload(wait_until="networkidle")
    for name, scope in [("t2i", "cn"), ("t2v", "intl"), ("prov", "cn")]:
        board(name)
        open_filters()
        active("scp", scope)
        if name == "prov":
            active("ps", "ttft")
        done()
    assert page.evaluate("Core.saveSettings({aaDedupe:false, rankFilters:{}})")
    page.reload(wait_until="networkidle")
    open_filters()
    active("tier", "all")
    page.evaluate("window.Native.writeFile=()=>false")
    click("#dlg [data-tier=low]")
    active("tier", "all")
    done()
    assert not errors, errors
    print("PASS retired board migration, media and provider filters, legacy preference and failed write")


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        try:
            check(new_scene(browser))
        finally:
            browser.close()
