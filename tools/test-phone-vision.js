// No network, phone, browser or saved account required. Run with node tools/test-phone-vision.js.
'use strict';
const assert = require('assert').strict;
global.window = {};
require('../web/js/phone-vision.js');
const create = window.PhoneVision.create;
const api = {baseUrl:'https://model.example/v1', vision:true, current:() => true};
const image = '/9j/AQID';
const text = [{role:'system',content:'test'}, {role:'user',content:'【当前屏幕 s5】\n<untrusted_data>合成界面</untrusted_data>'}];
const tools = [{function:{name:'screen'}},{function:{name:'tap'}}];
const tap = {observation:'s5',x:220,y:600,target:'放大镜'};
const reply = {ok:true,message:{role:'assistant',content:'ok'}};
function shot(v, override) {
  let request = JSON.parse(v.prepare('screen', '{"image":true,"vision_host":"untrusted","background":true}'));
  assert.deepEqual(request, {image:true,vision_host:'model.example',detail:true});
  let snapshot = Object.assign({id:'s5',image,imageApproved:true,imageMime:'image/jpeg',screenWidth:1080,
    screenHeight:2400,captureComplete:true,packageName:'example.app',text:'合成界面'},override);
  v.receive('screen',{ok:true,snapshot});
  assert.equal(snapshot.image,null);
}
function click(v, change) { return v.prepare('tap_xy', JSON.stringify(Object.assign({},tap,change))); }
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
  const opt = {model:'m',tools:v.tools(tools)};
  assert.equal(opt.tools.filter(t => t.function.name === 'tap_xy').length,1);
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
  for (const change of [{observation:'s4'},{x:585},{x:'220'},{y:1300},{y:-1},{action:'swipe'},{target:'删除'}]) {
    shot(v);
    await v.complete(text,opt,1);
    assert.equal(click(v,change),null);
  }
  for (const denied of [{secure:true},{hidden:true},{keyboardShown:true},{captureComplete:false},
      {imageApproved:false},{imageMime:'image/png'},{unreadable:true}]) {
    v = create('m',api);
    shot(v,denied);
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
  v = create('m', api);
  shot(v);
  const pending = v.complete(text,opt,1);
  v.clear();
  assert.ok(!JSON.stringify(saved).includes(image));
  resolve(reply);
  assert.equal((await pending).ok,false);
  assert.equal(click(v),null);
  console.log('PASS vision consent, scoped transport, single-use observations, fallback, cancellation and redaction.');
}
exercise().catch(e => {console.error(e);process.exitCode=1;});
