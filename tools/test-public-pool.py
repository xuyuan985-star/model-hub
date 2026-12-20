import os
from pathlib import Path
import runpy
h=runpy.run_path(str(Path(__file__).with_name('test-offline.py')))
with h['sync_playwright']() as pw:
 b=pw.chromium.launch(**({'executable_path': os.environ['LINGDA_TEST_BROWSER']} if os.environ.get('LINGDA_TEST_BROWSER') else {}))
 for xp,promo,eligible in [(14,'pending',False),(15,'pending',True),(0,'confirmed',True)]:
  page=b.new_page(viewport=dict(width=390,height=844),is_mobile=True,has_touch=True)
  page.route('**/*',h['local_only'])
  page.add_init_script(h['SHIM']+"window.LingdaPublicPoolPreview="+str({'promo':promo,'fiveHour':{'tokens':18000,'remaining':12}}).replace("'",'"')+";")
  page.goto('https://app.test/web/index.html',wait_until='networkidle',timeout=30000)
  if xp: page.evaluate('(xp)=>{RewardCenter.claimedXp=()=>xp}',xp)
  page.locator('[data-tab=mine]').click()
  page.locator('#minePublicPool').click()
  assert ('已符合申请条件' in page.locator('#ldPoolStatus').inner_text())==eligible
  assert page.locator('progress').get_attribute('value')=='12'
  assert page.get_by_text('待更新',exact=True).count()==1
  assert page.get_by_text('申请暂未开放',exact=True).is_disabled()
  page.locator('#ldPoolClose').click()
  assert page.locator('#minePublicPool').is_visible()
  page.close()
 print('PASS: My entry, XP gates, manual confirmation, quota, disabled issue, return')
