"""Exercise real language settings, offline navigation and storage, without network or a model."""
from pathlib import Path
import runpy
from playwright.sync_api import sync_playwright

offline = runpy.run_path(str(Path(__file__).with_name('test-offline.py')))


def check(browser):
    errors = []
    p = browser.new_page(viewport={'width': 360, 'height': 780}, is_mobile=True,
                         has_touch=True, reduced_motion='reduce')
    p.set_default_timeout(18000)
    p.route('**/*', offline['local_only'])
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.add_init_script(offline['SHIM'])
    p.goto('https://app.test/web/index.html', wait_until='networkidle')

    def tap(selector):
        p.locator(selector).first.click()

    def tab(name):
        tap('#tabs [data-tab=' + name + ']')

    def choose(code):
        tap('#mineLanguage')
        tap('[data-value=' + code + ']')
        p.wait_for_function('code => I18n.lang() === code', arg=code)
        p.wait_for_timeout(300)

    def english(selector):
        p.wait_for_function(r"""s => {
          const el = document.querySelector(s);
          return el && el.innerText.trim() && !/[\u3400-\u9fff]/.test(el.innerText);
        }""", arg=selector)

    assert p.evaluate("I18n.lang()==='zh' && document.documentElement.lang==='zh-CN'")
    assert p.evaluate("!seedReads.some(s=>s.endsWith('ui-en.json'))")
    tab('mine')
    assert p.locator('#mineLanguageVal').inner_text() == '简体中文'
    assert p.evaluate("""() => {
        Core.saveSettings({currency:'CNY'});
        const write=Native.writeFile;
        Native.writeFile=()=>false;
        const refused=!I18n.set('en') && I18n.lang()==='zh' && !I18n.set('fr');
        Native.writeFile=write;
        return refused;
    }""")
    choose('en')
    english('#tabs')
    english('.ld-mine')
    assert p.evaluate("document.documentElement.lang==='en' && Core.settings.currency==='CNY'")
    assert p.locator('#mineLanguageVal').inner_text() == 'English'
    p.reload(wait_until='networkidle')
    assert p.evaluate("I18n.lang()==='en' && Core.settings.currency==='CNY'")
    assert p.locator('[data-rm=cn]').count() == 0
    for mode in ['llm', 'aa', 'price', 't2i', 't2v', 'prov']:
        tap('[data-rm=' + mode + ']')
        p.wait_for_timeout(200)
        remaining = p.evaluate(r'''() => document.querySelector('#page').innerText.split(/\n/).filter(x=>/[\u3400-\u9fff]/.test(x)).slice(0, 4)''')
        assert not remaining, (mode, remaining)
        english('#page')
    tab('game')
    english('.lib-hall')
    tab('news')
    p.wait_for_selector('.news-feed[lang=en]')
    en = p.locator('.news-feed').inner_text()
    tab('chat')
    p.wait_for_selector('#chIn, .ch-root, .ch-ext-item, .ch-top-ico')
    assert p.evaluate("""() => {
        const host=document.createElement('div');
        host.id='language-test';
        host.innerHTML='<input value="保存" placeholder="搜索"><textarea placeholder="搜索">保存</textarea>'+
          '<div class="ch-md">保存</div><div class="ch-u"><div class="ch-bub">保存</div></div>'+
          '<div data-no-i18n>保存</div><div contenteditable>保存</div><button aria-label="返回">取消</button>';
        document.body.appendChild(host);
        return true;
    }""")
    p.wait_for_function("""() => {
        const e=s=>document.querySelector('#language-test '+s);
        return e('button').textContent==='Cancel' && e('button').ariaLabel==='Back'
          && ['input','textarea'].every(t=>e(t).placeholder==='Search' && e(t).value==='保存')
          && ['.ch-md','.ch-bub','[data-no-i18n]','[contenteditable]'].every(t=>e(t).textContent==='保存');
    }""")
    tab('mine')
    choose('zh')
    assert p.locator('#language-test button').inner_text() == '取消'
    assert p.locator('#language-test input').get_attribute('placeholder') == '搜索'
    assert p.locator('#tabs [data-tab=mine]').inner_text().endswith('我的')
    tab('news')
    p.wait_for_selector('.news-feed[lang=zh-CN]')
    assert p.locator('.news-feed').inner_text() != en
    p.reload(wait_until='networkidle')
    assert p.evaluate("I18n.lang()==='zh' && !seedReads.some(s=>s.endsWith('ui-en.json'))")
    assert not errors, errors
    p.close()


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        try:
            check(browser)
        finally:
            browser.close()
    print('Language switching, persistence, all six rankings, news and private content passed.')
