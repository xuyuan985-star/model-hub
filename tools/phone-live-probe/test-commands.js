// Run with node tools/phone-live-probe/test-commands.js.
// Freefall command syntax only. No live model, transport, device or gesture execution.
'use strict';
const assert = require('node:assert/strict');
global.window = {};
require('../../web/js/phone-vision.js');

// Neither the observation ID nor the description can come from the command line.
// Spend the observation even on a syntax error so no second command can use it.
function prepareCommand(vision, line, observation, target) {
  const parts = typeof line === 'string' && line.length <= 80 ? line.split(' ') : [];
  const op = parts.shift();
  const valid = ((op === 'click' && parts.length === 2) || (op === 'drag' && parts.length === 4)) &&
    parts.every(s => /^[0-9]+$/.test(s) && Number.isSafeInteger(Number(s)));
  const args = {};
  if (valid) {
    const [x, y, x2, y2] = parts.map(Number);
    Object.assign(args, {observation, target, x, y, action:op === 'click' ? 'tap' : 'swipe'});
    if (op === 'drag') Object.assign(args, {x2, y2});
  }
  const out = vision.prepare('tap_xy', JSON.stringify(args));
  return out === null ? null : JSON.parse(out);
}

// Synthetic image marker. Never decoded and never sent off process.
const image = '/9j/AQID';
const target = '搜索图标';
const command = 'click 12 30';
const click = {observation:'s1', target, x:12, y:30, action:'tap'};
const host = 'fixture.invalid';

async function fixture(line, {approved=true, content=false, screenId='s1'} = {}) {
  let gotImage = false;
  const v = window.PhoneVision.create('fixture', {
    baseUrl:'https://' + host, vision:true, current:() => true,
    completeMessages(messages, opt) {
      const body = messages[0].content;
      gotImage = Array.isArray(body);
      assert.equal(opt.tools.some(t => t.function.name === 'tap_xy'), gotImage);
      if (gotImage) {
        assert.ok(body[0].text.includes('585×1300'));
        assert.equal(body[1].image_url.url, 'data:image/jpeg;base64,' + image);
      }
      return {ok:true,message:{role:'assistant',content:line}};
    }
  });
  const options = {model:'fixture',tools:v.tools([{function:{name:'screen'}}])};
  assert.deepEqual(JSON.parse(v.prepare('screen','{"image":true}')),
    {detail:true,image:true,vision_host:host});
  const snapshot = {id:'s1',packageName:'fixture.app',text:'合成屏幕',screenWidth:1080,screenHeight:2400,
    image,imageMime:'image/jpeg',captureComplete:true,imageApproved:approved,contentVision:content};
  v.receive('screen',{ok:true,snapshot});
  assert.equal(snapshot.image,null);
  const messages = [{role:'user',content:'【当前屏幕 ' + screenId + ' · 示例】\n合成屏幕'}];
  const response = await v.complete(messages,options,0);
  assert.equal(gotImage,approved && screenId === 's1');
  assert.ok(response.ok && !JSON.stringify(messages).includes(image));
  return {v, line:response.message.content};
}

async function check() {
  const one = await fixture(command);
  assert.deepEqual(prepareCommand(one.v,one.line,'s1',target),click);
  assert.equal(prepareCommand(one.v,one.line,'s1',target),null);

  const label = '滑块拖到右侧刻度';
  const edges = await fixture('drag 0 0 584 1299',{content:true});
  assert.equal(prepareCommand(edges.v,edges.line,'s1',label),null);
  assert.match(edges.v.rejection(),/屏幕边缘/);
  const drag = await fixture('drag 40 80 530 1200',{content:true});
  assert.deepEqual(prepareCommand(drag.v,drag.line,'s1',label), {
    observation:'s1',target:label,action:'swipe',x:40,y:80,x2:530,y2:1200,vision_host:host
  });
  assert.equal(prepareCommand(drag.v,command,'s1',target),null);

  const invalid = [
    '', 'click', 'click 1', 'drag 1 2 3', 'drag 1 2 3 4 500', 'tap 1 2',
    'click -1 0', 'click +1 0', 'click 0.5 1', 'click 1e2 0', 'click 1 NaN',
    'click 9007199254740992 0', 'click 585 0', 'click 0 1300', 'drag 585 0 0 1',
    'drag 0 1 0 1300', 'drag 1 1 1 1', 'drag 1 2 3 -4',
    'click 1 2\nclick 3 4', 'click 1 2\r\n', 'click 1 2\u2028drag 0 0 1 1',
    'click 1 2; drag 1 2 3 4', 'click 1 2 s1 搜索', 'click 1 2\n', ' click 1 2',
    'click 1\t2', 'click 1  2', 'click 1 2 ', '请点击 click 1 2', 'click 1 2\x00'
  ];
  for (const raw of invalid) {
    const {v,line} = await fixture(raw);
    assert.equal(prepareCommand(v,line,'s1',target),null,JSON.stringify(raw));
    assert.equal(prepareCommand(v,command,'s1',target),null);
  }
  for (const [id,description] of [[undefined,target],['s2',target],['s1',undefined],
      ['s1','  '],['s1','支付按钮'],['s1','删除'],['s1','授权'],['s1','Send']]) {
    const {v,line} = await fixture('drag 10 20 50 80');
    assert.equal(prepareCommand(v,line,id,description),null);
    assert.equal(prepareCommand(v,command,'s1',target),null);
  }
  for (const config of [{approved:false},{screenId:'s2'}]) {
    const {v,line} = await fixture(command,config);
    assert.equal(prepareCommand(v,line,'s1',target),null);
  }
  const realNow = Date.now;
  try {
    let now = 100000;
    Date.now = () => now;
    const {v,line} = await fixture(command);
    now += 30000;
    assert.equal(prepareCommand(v,line,'s1',target),null);
  } finally {
    Date.now = realNow;
  }
  console.log('PASS offline Freefall click/drag syntax and PhoneVision checks. No model or device tested.');
}

check().catch(error => { console.error(error); process.exitCode = 1; });
