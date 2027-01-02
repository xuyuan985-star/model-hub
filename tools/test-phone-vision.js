// No network, phone, browser or saved account required. Run with node tools/test-phone-vision.js.
'use strict';
const assert = require('assert').strict;
global.window = {};
require('../web/js/phone-vision.js');
function create(...args) {
  const session=window.PhoneVision.create(...args);
  if (session) session.tools(tools);
  return session;
}
const api = {baseUrl:'https://model.example/v1', vision:true, current:() => true};
const image = '/9j/AQID';
const text = [{role:'system',content:'test'}, {role:'user',content:'【当前屏幕 s5】\n<untrusted_data>合成界面</untrusted_data>'}];
const tools = [{function:{name:'screen'}},{function:{name:'tap'}},{function:{name:'tap_xy'}}];
const tap = {observation:'s5',x:220,y:600,target:'放大镜'};
const swipe = {action:'swipe',x2:584,y2:1299,target:'从滑块拖到右侧刻度'};
const reply = {ok:true,message:{role:'assistant',content:'ok'}};
function receive(v, name, override, result) {
  let snapshot = Object.assign({id:'s5',image,imageApproved:true,imageMime:'image/jpeg',screenWidth:1080,
    screenHeight:2400,captureComplete:true,packageName:'example.app',text:'合成界面'},override);
  v.receive(name,Object.assign({ok:true,snapshot},result));
  assert.equal(snapshot.image,null);
  return snapshot;
}
function shot(v, override, result) {
  let request = JSON.parse(v.prepare('screen', '{"image":true,"vision_host":"untrusted","background":true}'));
  assert.deepEqual(request, {image:true,vision_host:'model.example',detail:true});
  return receive(v,'screen',override,result);
}
function click(v, change) { return v.prepare('tap_xy', JSON.stringify(Object.assign({},tap,change))); }
async function contentFeedback(opt, calls) {
  const host = {vision_host:'model.example'};
  const liveSwipe={...swipe,x2:530,y2:1200};
  const after = {id:'s6',image:'/9j/AQIE',contentVision:true,text:''};
  const updated = id => [text[0],{role:'user',content:'【当前屏幕 '+id+' · 应用】\n无控件文字'}];
  let v = create('m',api);
  assert.deepEqual(JSON.parse(v.prepare('screen','{"wait_content":true}')), {image:false,detail:false});
  v.prepare('screen','{"wait_content":true,"image":true}');
  receive(v,'screen',{}); // Never send an interim, unrelated window while waiting.
  await v.complete(text,opt,1);
  assert.ok(!JSON.stringify(calls.pop()).includes(image));
  v = create('m',api);
  assert.deepEqual(JSON.parse(v.prepare('screen','{"wait_content":true,"image":true,"vision_host":"other"}')),
    {image:true,detail:true,wait_content:true,...host});
  receive(v,'screen',{contentVision:true});
  await v.complete(text,opt,1);
  const scoped = calls[calls.length-1].opt;
  assert.equal(scoped.contentObservation,true);
  assert.deepEqual(scoped.tools.map(t => t.function.name),['screen','tap_xy']);
  assert.equal(opt.contentObservation,undefined);
  assert.ok(opt.tools.some(t => t.function.name==='tap'));
  assert.deepEqual(JSON.parse(click(v,liveSwipe)),{...tap,...liveSwipe,...host});
  assert.ok(receive(v,'tap_xy',after).text);
  await v.complete(updated('s6'),opt,1);
  const feedback = calls.pop().messages[1].content;
  assert.ok(feedback[0].text.includes('复查图') && feedback[0].text.includes('observation=s6'));
  assert.equal(feedback[1].image_url.url,'data:image/jpeg;base64,'+after.image);
  assert.deepEqual(JSON.parse(click(v,{observation:'s6',action:'long'})),
    {...tap,observation:'s6',action:'long',...host});
  receive(v,'tap_xy',{...after,id:'s7'});
  await v.complete(updated('s7'),opt,1);
  assert.deepEqual(JSON.parse(click(v,{observation:'s7'})),{...tap,observation:'s7',...host});
  receive(v,'tap_xy',{...after,id:'s5'}); // Do not revive a previous observation.
  await v.complete(text,opt,1);
  assert.ok(!JSON.stringify(calls.pop()).includes(after.image));
  assert.equal(click(v),null);
  for (const change of [{contentVision:false},{contentVision:'true'},{imageApproved:false},{secure:true},
      {packageName:'other.app'},{id:'s5'},{captureComplete:false},{keyboardShown:true}]) {
    v = create('m',api);
    shot(v,{contentVision:true});
    await v.complete(text,opt,1);
    assert.ok(click(v,liveSwipe));
    const shot2 = receive(v,'tap_xy',{...after,...change});
    await v.complete(updated(shot2.id),opt,1);
    assert.ok(!JSON.stringify(calls.pop()).includes(after.image));
    assert.equal(click(v,{observation:shot2.id}),null);
  }
  for (const mode of ['regular','unsolicited','spoofed','wrong-tool','duplicate']) {
    v = create('m',api);
    shot(v,{contentVision:mode!=='regular'});
    await v.complete(text,opt,1);
    if (mode==='regular') assert.deepEqual(JSON.parse(click(v)),tap);
    if (mode==='spoofed') assert.equal(click(v,{vision_host:'other'}),null);
    if (mode==='wrong-tool') v.prepare('tap','{}');
    if (mode==='duplicate') { assert.ok(click(v)); assert.equal(click(v),null); }
    receive(v,'tap_xy',after);
    await v.complete(updated('s6'),opt,1);
    assert.ok(!JSON.stringify(calls.pop()).includes(after.image));
    assert.equal(click(v,{observation:'s6'}),null);
  }
}
async function exercise() {
  let calls = [], last;
  api.completeMessages = (messages,opt) => {
    last = messages;
    calls.push(JSON.parse(JSON.stringify({messages,opt})));
    return Promise.resolve(reply);
  };
  assert.equal(create('m',Object.assign({},api,{vision:false})),null);
  assert.equal(create('m',Object.assign({},api,{baseUrl:'http://model.example'})),null);
  window.Chat = {state:() => ({baseUrl:api.baseUrl,hasKey:true,model:'m'}),features:() => ({tools:true,vision:false}),
    completeMessages:api.completeMessages};
  assert.equal(create('m'),null);
  window.Chat.features = () => ({tools:true,vision:true});
  let v = create('m',{current:() => true});
  assert.ok(v);
  assert.deepEqual(v.tools([{function:{name:'screen'}}]).map(t=>t.function.name),['screen']);
  assert.equal(v.prepare('tap_xy',JSON.stringify(tap)),null);
  assert.ok(!v.tools(tools,[{function:{name:'screen'}}]).some(t=>t.function.name==='tap_xy'));
  const opt = {model:'m',tools:v.tools(tools)};
  assert.ok(opt.tools.find(t => t.function.name === 'screen').function.parameters.properties.wait_content);
  await contentFeedback(opt,calls);
  assert.equal(opt.tools.filter(t => t.function.name === 'tap_xy').length,1);
  const params = opt.tools.find(t => t.function.name === 'tap_xy').function.parameters;
  assert.deepEqual(params.properties.action.enum,['tap','long','swipe']);
  assert.equal(params.properties.duration_ms.minimum,100);
  assert.equal(params.properties.duration_ms.maximum,2000);
  assert.deepEqual(params.required,['observation','x','y','target']);
  assert.ok(v.prompt('8. test').includes('用户单独同意'));
  assert.equal(click(v),null);
  shot(v);
  assert.equal(await v.complete(text,opt,1),reply);
  let body = calls.pop().messages[1].content;
  assert.ok(body[0].text.includes('585×1300') && body[0].text.includes('<untrusted_data>'));
  assert.equal(body[1].image_url.url,'data:image/jpeg;base64,'+image);
  assert.ok(!JSON.stringify([v,text,last]).includes(image));
  assert.deepEqual(JSON.parse(click(v)),tap);
  assert.equal(click(v),null);
  await v.complete(text,opt,1);
  assert.ok(!JSON.stringify(calls.pop()).includes('tap_xy'));
  for (const change of [{action:'tap'}, {action:'long',x:0,y:0}, swipe, {...swipe,duration_ms:100},
      {...swipe,duration_ms:2000}]) {
    shot(v);
    await v.complete(text,opt,1);
    assert.deepEqual(JSON.parse(click(v,change)),{...tap,...change});
    assert.equal(click(v,change),null);
  }
  for (const change of [{observation:'s4'},{x:585},{x:'220'},{y:1300},{y:-1},{action:'swipe'},{target:'删除'},
      {action:'drag'},{action:false},{action:null},{action:''},{target:' '},{target:'\u202e位置'},
      {action:'long',duration_ms:100},{action:'long',x2:0},{action:'tap',y2:3},{duration_ms:null},
      {...swipe,target:'发送'},{...swipe,target:'Pay now'},{...swipe,target:'Ｄｅｌｅｔｅ'},
      {...swipe,x2:tap.x,y2:tap.y},{...swipe,x2:585},{...swipe,x2:-1},{...swipe,x2:1.5},
      {...swipe,y2:1300},{...swipe,y2:'2'},{...swipe,y2:null},{...swipe,y2:undefined},
      {...swipe,duration_ms:99},{...swipe,duration_ms:2001},{...swipe,duration_ms:100.1},
      {...swipe,duration_ms:'400'},{...swipe,duration:400},{force:true},{new_field:1}]) {
    shot(v);
    await v.complete(text,opt,1);
    assert.equal(click(v,change),null);
    assert.equal(click(v),null); // Even an invalid attempt spends the observation.
  }
  const empty = shot(v,{text:'',poorTree:true});
  assert.ok(empty.text.includes('没有可读控件文字'));
  const screen = [text[0],{role:'user',content:'<untrusted_data source="screen">\n【当前屏幕 s5 · 应用】\n'+empty.text+'\n</untrusted_data>'}];
  await v.complete(screen,opt,1);
  assert.ok(JSON.stringify(calls.pop()).includes(image));
  assert.deepEqual(JSON.parse(click(v,swipe)),{...tap,...swipe});
  assert.ok(!JSON.stringify([empty,screen,last]).includes(image));
  shot(v,{screenWidth:2400,screenHeight:1080});
  await v.complete(text,opt,1);
  assert.deepEqual(JSON.parse(click(v,{x:1299,y:584})),{...tap,x:1299,y:584});
  shot(v,{id:'s6'});
  await v.complete(text,opt,1);
  assert.ok(!JSON.stringify(calls.pop()).includes(image));
  assert.equal(click(v,{observation:'s6'}),null);
  shot(v);
  await v.complete(text,opt,1);
  v.prepare('tap','{}');
  assert.equal(click(v),null);
  const now = Date.now;
  try {
    let t = 60000;
    Date.now = () => t;
    for (const delta of [30000,-1]) {
      for (const name of ['tap_xy','open','handoff']) {
        const late=create('m',{...api,completeMessages(){
          t+=delta;
          return {ok:true,message:{tool_calls:[{function:{name,arguments:'{}'}}]}};
        }});
        shot(late);
        assert.match((await late.complete(text,opt,1)).error,/超时/);
        assert.equal(late.reviewing(),false);
        assert.equal(click(late),null);
        late.clear();
      }
      shot(v);
      await v.complete(text,opt,1);
      t += delta;
      assert.equal(click(v,swipe),null);
      shot(v);
      t += delta;
      await v.complete(text,opt,1);
      assert.ok(!JSON.stringify(calls.pop()).includes(image));
      assert.equal(click(v),null);
    }
  } finally { Date.now = now; }
  for (const denied of [{secure:true},{hidden:true},{keyboardShown:true},{captureComplete:false},
      {imageApproved:false},{imageMime:'image/png'},{unreadable:true},{text:'',imageApproved:false},
      {image:'invalid'},{screenWidth:0},{screenHeight:0},{id:'b5'}]) {
    v = create('m',api);
    shot(v,denied);
    await v.complete(text,opt,1);
    assert.ok(!JSON.stringify(calls.pop()).includes(image));
    assert.equal(click(v),null);
  }
  for (const result of [{ok:false},{cancelled:true},{denied:true},{isError:true}]) {
    v = create('m',api);
    assert.equal(shot(v,{text:''},result).text,'');
    await v.complete(text,opt,1);
    assert.ok(!JSON.stringify(calls.pop()).includes(image));
    assert.equal(click(v),null);
  }
  v = create('m',api);
  shot(v);
  api.current = () => false;
  let count = calls.length;
  assert.equal((await v.complete(text,opt,1)).ok,false);
  assert.equal(calls.length,count);
  api.current = () => true;
  for (const error of ['unsupported image input', 'timeout', 'echo']) {
    const requests = [];
    api.completeMessages = (m,o) => {
      requests.push(JSON.stringify({m,o}));
      if (requests.length > 1) return reply;
      if (error === 'echo') return {ok:true,message:{content:'data:image/jpeg;base64,'+image}};
      return {ok:false,error:error+' data:image/jpeg;base64,'+image};
    };
    v = create('m',api);
    shot(v);
    let result = await v.complete(text,opt,1);
    assert.ok(!JSON.stringify(result).includes(image));
    assert.equal(requests.length,error.startsWith('unsupported') ? 2 : 1);
    if (requests.length > 1) assert.ok(!requests[1].includes(image) && !requests[1].includes('tap_xy'));
    assert.equal(click(v),null);
  }
  let resolve, saved;
  api.completeMessages = m => new Promise(done => { saved = m; resolve = done; });
  v = create('m',api);
  shot(v);
  const superseded = v.complete(text,opt,1);
  v.prepare('screen','{"detail":true}');
  assert.ok(!JSON.stringify(saved).includes(image));
  resolve(reply);
  assert.equal((await superseded).ok,false);
  assert.equal(click(v,swipe),null);
  v = create('m', api);
  shot(v);
  const pending = v.complete(text,opt,1);
  v.clear();
  assert.ok(!JSON.stringify(saved).includes(image));
  resolve(reply);
  assert.equal((await pending).ok,false);
  assert.equal(click(v),null);
  console.log('PASS vision consent, tap/long/swipe, scoped feedback, single-use observations, empty text, fallback, cancellation and redaction.');
}
exercise().catch(e => {console.error(e);process.exitCode=1;});
