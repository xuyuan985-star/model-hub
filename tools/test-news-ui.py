"""Local Chromium checks for the bilingual feed, stale mirrors and offline article reader."""
import json
import runpy
import time
from pathlib import Path

from playwright.sync_api import sync_playwright


offline = runpy.run_path(str(Path(__file__).with_name('test-offline.py')))


def check(browser, lang):
    now = int(time.time()*1000)
    entry = dict(id='story', title='Scientists find a planet', summary='A world beyond the solar system.',
                 titleEn='Scientists find a planet', summaryEn='A world beyond the solar system.',
                 titleZh='科学家发现一颗行星', summaryZh='这颗行星位于太阳系之外。', lang='en',
                 cat='industry', src='IT之家', url='https://www.ithome.com/0/001/001.htm',
                 image='https://img.ithome.com/news/planet.webp', at=now)
    old = {k:v for k,v in entry.items() if k not in ('image','titleEn','summaryEn','titleZh','summaryZh','lang')}
    pin = dict(id='pinned', pin=True, cat='pin', title='obsolete announcement', at=now+9000)
    post = dict(id='post', title='新的工具', summary='代码助手支持本地运行。', cat='x', kind='x',
                titleZh='新的工具', summaryZh='代码助手支持本地运行。', lang='zh', titleEn='New tools',
                summaryEn='The coding assistant can run locally.', handle='qa', at=now-1000,
                url='https://x.com/qa/status/1', image='https://blocked.invalid/a.jpg')
    fixture = dict(data=dict(items=[entry,post],meta={'schema':2}),fetchedAt=now)
    cache = dict(data=dict(items=[pin,old]),checkedAt=now,fetchedAt=now)
    page = browser.new_page(viewport={'width':320,'height':650}, is_mobile=True, has_touch=True,
                            reduced_motion='reduce',service_workers='block')
    page.set_default_timeout(12000)
    failures,hosts = [],[]
    page.on('pageerror',lambda err:failures.append(str(err)))
    page.on('request',lambda req:hosts.append(req.url))
    page.route('**/*',offline['local_only'])
    page.route('**/web/seed/news.json',lambda route:route.fulfill(json=fixture))
    page.add_init_script(offline['SHIM']+"""
      localStorage.setItem('news.json',JSON.stringify("""+json.dumps(cache)+"""));
      localStorage.setItem('settings.json',JSON.stringify({language:'"""+lang+"""'}));
      window.sentNews=[];
    """)
    try:
        page.goto('https://app.test/web/index.html',wait_until='networkidle',timeout=45000)
        assert page.evaluate("I18n.lang()") == lang
        assert not page.locator('[data-tab=news].hasupd').count()
        page.evaluate("""() => {
          Chat.complete=async o=>{sentNews.push(o);throw Error('Unexpected model call')};
        }""")
        page.context.set_offline(True)
        page.tap('[data-tab=news]')
        page.wait_for_selector('.news-photo[data-news-src]',state='attached')
        assert not page.locator('.news-photo[src]').count() and entry['image'] not in hosts
        assert 'orbit.svg' in page.locator('.news-lead .news-visual').evaluate('e=>getComputedStyle(e).backgroundImage')
        page.context.set_offline(False)
        page.wait_for_selector('.news-photo',state='detached')
        assert entry['image'] in hosts
        title,summary = ('titleEn','summaryEn') if lang=='en' else ('titleZh','summaryZh')
        assert page.locator('.news-feed[data-no-i18n]').count()==1
        assert page.locator('.news-row').count()==2
        assert not page.locator('.is-pin,[data-ncat=pin]').count()
        assert 'obsolete announcement' not in page.inner_text('.ld-news')
        assert page.inner_text('.news-lead .news-title')==entry[title]
        assert page.inner_text('.news-lead .news-sum')==entry[summary]
        other = 'zh' if lang=='en' else 'en'
        assert page.evaluate('lang=>I18n.set(lang)',other)
        assert page.inner_text('.news-lead .news-title')==entry['titleZh' if other=='zh' else 'titleEn']
        assert page.evaluate('lang=>I18n.set(lang)',lang)
        assert page.inner_text('.news-lead .news-title')==entry[title]
        assert page.get_attribute('.news-row.is-x .news-title','class')=='news-title'
        page.wait_for_selector('.news-photo',state='detached')
        assert entry['image'] in hosts and post['image'] not in hosts
        assert 'orbit.svg' in page.locator('.news-lead .news-visual').evaluate('e=>getComputedStyle(e).backgroundImage')
        assert page.evaluate("""()=>[...document.querySelectorAll('.news-row')].every(el=>
            el.scrollWidth<=el.clientWidth+1 && el.getBoundingClientRect().right<=innerWidth+1)""")
        page.tap('.news-lead .news-title')
        page.wait_for_selector('.nw-story[data-no-i18n] .nw-status')
        assert page.inner_text('.nw-story h1')==entry[title] and entry[summary] in page.inner_text('.nw-story')
        if lang=='zh':
            page.tap('.nw-story .news-source summary')
            assert entry['title'] in page.inner_text('.nw-story .news-source')
        assert page.evaluate("window.__onBack()")
        page.tap('[data-ncat=x]')
        page.tap('.is-x .news-title')
        assert page.inner_text('#ntContent')==post[summary]
        assert page.is_visible('#nOpenExt')
        assert page.evaluate('window.__onBack()')
        page.tap('[data-ncat=all]')
        page.fill('#newsQ',entry['titleZh'] if lang=='en' else entry['titleEn'])
        page.wait_for_function("document.querySelectorAll('.news-row').length===1")
        assert page.inner_text('.news-title')==entry[title]
        page.tap('[data-clr=newsQ]')
        assert not page.evaluate('sentNews.length')
        # An old online mirror, even with the obsolete announcement, cannot erase known translations.
        page.evaluate("""async list=>{
          Core.fetchMirrorSeed=async()=>({data:{items:list}});
          await Core.refresh('news',true);
        }""",[pin,old])
        assert page.evaluate("Core.sources.news.data.items[0].titleZh")==entry['titleZh']
        assert not page.evaluate("Core.sources.news.data.items.some(i=>i.pin)")
        # New schema-1 posts remain available, but never eclipse a translated story.
        page.evaluate("""async newer=>{
          Core.fetchMirrorSeed=async()=>({data:{items:[newer],meta:{schema:1}}});
          await Core.refresh('news',true);
        }""",dict(old,title='A newer article',url='https://example.org/later',at=now+3600))
        page.wait_for_selector('.news-title:has-text("A newer article")')
        assert page.inner_text('.news-lead .news-title')==entry[title]
        # A changed title must not inherit a now-stale translation.
        page.evaluate("""async item=>{
          Core.fetchMirrorSeed=async()=>({data:{items:[item]}});
          await Core.refresh('news',true);
        }""",dict(old,title='A different story'))
        assert not page.evaluate("Core.sources.news.data.items[0].titleZh")
        page.tap('[data-ncat=custom]')
        page.tap('#newsRss')
        page.fill('#rnName','QA Feed')
        page.fill('#rnUrl','https://example.org/qa.xml')
        page.evaluate("""() => {
          Core.net=async()=>({status:200,body:'<item><title>RSS headline</title><link>https://example.org/one</link><media:thumbnail url="https://blocked.invalid/b.png"/></item>'});
        }""")
        page.tap('#rnAdd')
        page.wait_for_selector('.news-title:has-text("RSS headline")')
        assert not any('blocked.invalid' in url for url in hosts)
        assert not failures, failures
        print('PASS',lang,'cache and live fallback, images, no pins, offline reader, full X post, search and RSS')
    finally:
        page.close()


if __name__ == '__main__':
    with sync_playwright() as p:
        browser=p.chromium.launch()
        try:
            for language in ('zh','en'):
                check(browser,language)
        finally:
            browser.close()
