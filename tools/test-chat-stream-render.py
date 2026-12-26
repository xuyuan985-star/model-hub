"""本地重放两路 DSH 事件，核对长对话增量、展开状态和会话隔离。"""
import runpy
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

tools = Path(__file__).resolve().parent
offline = runpy.run_path(str(tools / 'test-offline.py'))
fusion = runpy.run_path(str(tools / 'test-chat-dsh-fusion.py'))


def check(pg, measure_only=False):
    errors = []
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.evaluate(fusion['MOCK_JS'])
    pg.click('[data-tab="chat"]')
    pg.evaluate(r"""() => {
      window.host=Chat._internal.dshHost;
      window.fg=host.cur();
      Object.assign(fg,{engine:'dsh',dshSessionId:'front',msgs:[]});
      window.bg={id:'bg',engine:'dsh',dshSessionId:'back',msgs:[]};
      host.sessions().push(bg);
      window.pushEvents=list=>ChatDshFusion.handlePayload(list);
      window.snap=(id,records)=>({kind:'follow',sessionId:id,data:{type:'snapshot',records}});
      window.historyRows=[];
      for(let i=0;i<20;i++){
        const seq=i*4;
        const msg=__asstMsg(seq+3,i,1,'**Answer '+i+'**\n\n- one\n- two\n\n~~~js\nlet n = '+i+';\n~~~');
        msg.event.data.message.content.push({type:'reasoning',text:'Explanation '+i});
        historyRows.push(__usrMsg(seq+1,'id'+i,'Question '+i),__rec('turn/start',seq+2,{turn:i}),
          msg,__rec('turn/end',seq+4,{turn:i}));
      }
      pushEvents([snap('front',historyRows)]);
    }""")
    pg.wait_for_selector('.ch-msg[data-mi="39"] .ch-codebox')
    pg.evaluate("""() => {
      pushEvents([__evWrap('front',__usrMsg(81,'current','Current question')),
        __evWrap('front',__rec('turn/start',82,{turn:20})),
        __streamWrap('front',{type:'start',attemptId:'test',turn:20,step:1,startedAfterSeq:82}),
        __chunk('front','test',0,{type:'reasoning-delta',text:'Current explanation'}),
        __chunk('front','test',1,{type:'text-delta',text:'Current answer'})]);
    }""")
    pg.wait_for_selector('.ch-msg[data-mi="41"] .ch-think')
    pg.evaluate("""() => {
      window.body=document.querySelector('.ch-body');
      window.first=body.querySelector('.ch-codebox');
      body.querySelector('.ch-think').open=true;
      body.querySelector('.ch-usage').open=true;
      body.querySelector('[data-mi="41"] .ch-think').open=true;
      body.scrollTop=260;
      window.sanitized=0;
      const sanitize=DOMPurify.sanitize;
      DOMPurify.sanitize=function(...args){sanitized++;return sanitize.apply(this,args);};
      const paint=host.renderList;
      window.durations=[];
      host.renderList=function(...args){
        const start=performance.now();
        paint(...args);
        void body.scrollHeight;
        durations.push(performance.now()-start);
      };
    }""")
    pg.wait_for_timeout(100)
    pg.evaluate("() => {durations.length=0; sanitized=0;}")
    for n in range(2, 12):
        pg.evaluate("n => pushEvents([__chunk('front','test',n,{type:'text-delta',text:' part'+n})])", n)
        pg.wait_for_function("n=>durations.length>=n-1", arg=n)
    stats = pg.evaluate("""() => ({
      paints:durations.length, sanitized, medianMs:+durations.slice().sort((a,b)=>a-b)[4].toFixed(2),
      historyKept:body.querySelector('.ch-codebox')===first,
      open:body.querySelectorAll('details[open]').length, scroll:body.scrollTop,
      latest:body.lastElementChild.textContent.includes('part11')
    })""")
    print('40 条历史消息、10 次流式更新', stats, flush=True)
    # 同一时间窗先到后台、再到前台；另一次以后台轮次结束打断前台等待中的刷新。
    pg.evaluate("""() => pushEvents([
      snap('back',[__usrMsg(1,'b','background'),__rec('turn/start',2,{turn:1})]),
      __chunk('front','test',12,{type:'text-delta',text:' SYNCA'})
    ])""")
    pg.wait_for_timeout(180)
    sync_a = pg.evaluate("body.textContent.includes('SYNCA') && bg.msgs.some(m=>m.content==='background')")
    pg.evaluate("""() => pushEvents([
      __chunk('front','test',13,{type:'text-delta',text:' SYNCB'}),
      __evWrap('back',__asstMsg(3,1,1,'background finished')),
      __evWrap('back',__rec('turn/end',4,{turn:1}))
    ])""")
    pg.wait_for_timeout(180)
    sync_b = pg.evaluate("""body.textContent.includes('SYNCB') && !body.textContent.includes('background finished')
      && bg.msgs.some(m=>m.content==='background finished')""")
    print('跨会话刷新', sync_a, sync_b, flush=True)
    if measure_only:
        return
    assert sync_a and sync_b, '另一个会话拦截了前台刷新'
    assert stats['historyKept'] and stats['open'] == 3 and stats['latest'] and abs(stats['scroll']-260)<3
    assert stats['paints'] == 10 and stats['sanitized'] <= 20
    pg.evaluate("""() => {
      const answer=__asstMsg(83,20,1,'Final answer');
      answer.event.data.message.content.push({type:'reasoning',text:'Current explanation'});
      pushEvents([__evWrap('front',answer),__evWrap('front',__rec('turn/end',84,{turn:20}))]);
    }""")
    pg.wait_for_timeout(150)
    assert pg.evaluate("""body.lastElementChild.textContent.includes('Final answer') &&
      !body.querySelector('.ch-typing') && body.querySelectorAll('details[open]').length===3 &&
      body.querySelectorAll('.ch-codebox').length===20 && durations.length===13""")
    pg.evaluate("""() => {
      historyRows[2]=__asstMsg(3,0,1,'Revised history');
      pushEvents([snap('front',historyRows)]);
    }""")
    pg.wait_for_function("body.textContent.includes('Revised history') && !body.textContent.includes('Final answer')")
    assert pg.evaluate("body.querySelectorAll('.ch-codebox').length===19")
    # 先收到结束事件，跨线程传来的最终 assistant/message 稍后才补齐。
    pg.evaluate("""() => {
      window.savedLast=()=>JSON.parse(Native.readFile('chat.json')).sessions
        .find(row=>row.id===fg.id).msgs.filter(m=>m.dshTurn===21);
      const early=__asstMsg(83,21,1,'');
      early.event.data.usage={totalTokens:12};
      pushEvents([
        __evWrap('front',__usrMsg(81,'reorder','Test late final')),
        __evWrap('front',__rec('turn/start',82,{turn:21})),
        __evWrap('front',early),
        __evWrap('front',__rec('tool/call',84,{turn:21,callId:'abc',name:'bash',args:{command:'echo test'}})),
        __evWrap('front',__rec('tool/result',85,{turn:21,callId:'abc',output:'test'})),
        __streamWrap('front',{type:'start',attemptId:'late',turn:21,step:2,startedAfterSeq:85}),
        __chunk('front','late',0,{type:'text-delta',text:'Last draft'}),
        __evWrap('front',__rec('turn/end',87,{turn:21,reason:{kind:'completed'}}))
      ]);
      window.atEnd=savedLast().length;
      const final=__asstMsg(86,21,2,'Late final');
      final.event.data.usage={totalTokens:7};
      pushEvents([__evWrap('front',final)]);
    }""")
    pg.wait_for_function("body.textContent.includes('Late final')")
    late = pg.evaluate("""() => {
      const arr=savedLast();
      return [atEnd,arr.length,arr[0].content,arr[0].dshTools.length,arr[0].use.total];
    }""")
    assert late == [1,1,'Late final',1,19], late
    assert not errors, errors
    print('PASS 流式更新、后台并发、终态落屏、历史修订、工具后迟到的回复与用量存档')


if __name__ == '__main__':
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        try:
            check(offline['new_scene'](browser), '--measure-only' in sys.argv)
        finally:
            browser.close()
