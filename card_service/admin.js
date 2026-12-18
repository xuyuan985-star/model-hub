const $=s=>document.querySelector(s);
const dialog=$('dialog'), body=$('#inside'), search=$('#search');
let state=initial, query='', busy=false, currentRequest=0, editing=false, timer, lastRefresh=0;

function node(tag,text,cls){
  const item=document.createElement(tag);
  if(text!=null)item.textContent=String(text);
  if(cls)item.className=cls;
  return item;
}
function button(name,fn,cls){
  const b=node('button',name,cls);
  b.type='button';b.onclick=fn;
  return b;
}
function date(t,clock=false){
  if(t==null)return '—';
  const s=new Date((t+28800)*1000).toISOString().replace('T',' ');
  return clock?s.slice(11,19):s.slice(0,16);
}
function tell(el,text){
  el.textContent=text;el.hidden=!text;
}
function signOut(){
  document.body.replaceChildren();
  location.replace('/');
}
async function request(action,data={}){
  let res;
  try{
    res=await fetch('/operator/'+action,{
      method:'POST',cache:'no-store',credentials:'same-origin',redirect:'error',
      headers:{'Content-Type':'application/json','X-Lingda-Operator':'1'},
      body:JSON.stringify(data)
    });
  }catch(e){throw Error('连接中断，请刷新并核对当前状态');}
  if(res.status===401){signOut();throw Error('请重新登录');}
  if(!res.ok)throw Error(({
    400:'请检查填写内容',403:'没有此操作的权限',409:'记录已变化，请刷新后重试',
    429:'操作过于频繁，请稍后再试'
  })[res.status]||'服务暂不可用，请刷新后重试');
  return res.json();
}

function draw(d){
  state=d;
  $('#environment').textContent=d.accounts?'账号服务 · 只读':d.demo?'本机演示':d.manage?'本机管理':d.grants?'积分管理':d.bindings?'直连管理':'本机只读';
  $('#autoRefresh').hidden=d.basic;
  $('#asOf').textContent=date(d.asOf,true)+' 更新';
  $('#logout').hidden=d.basic;
  $('#invite').hidden=!d.manage;
  $('#actions').hidden=!(d.manage||d.grants||d.bindings);
  $('#total').textContent=d.total;
  $('#new').textContent='今日新增 '+d.today;
  $('#enabled').textContent=d.enabled;
  $('#disabled').textContent=d.disabled;
  $('#online').textContent=d.online==null?'—':d.online;
  $('#scope').textContent=d.accounts?'同账号多端去重':d.online==null?'暂无可统计数据':'已同意统计 '+d.optedIn+' 人';
  $('#matches').textContent=d.matched;
  const rows=$('tbody');
  rows.replaceChildren();
  for(const u of d.users){
    const tr=node('tr');
    const cell=(text,cls,label)=>{
      const td=node('td',text,cls);
      if(label)td.dataset.key=label;
      tr.append(td);return td;
    };
    const who=node('div',null,'identity'),name=u.displayName||u.accountId;
    const avatar=node('b',Array.from(name)[0].toUpperCase(),'avatar');
    avatar.setAttribute('aria-hidden','true');
    const label=node('span',name);
    if(u.displayName)label.append(node('small',u.accountId));
    who.append(avatar,label);cell().append(who);
    cell('#'+u.id,'muted','账号 ID');
    cell().append(node('span',u.tier,'tier '+u.tier.toLowerCase()));
    cell(date(u.createdAt),'muted','注册时间');
    cell(u.enabled?'启用':'停用',u.enabled?'enabled':'disabled');
    if(u.lastActive!=null){
      cell('在线','active','最近活跃').append(node('small',date(u.lastActive,true)));
    }else{
      cell(u.status==='not_opted_in'?(d.accounts?'仅汇总':'未统计'):'离线','muted','最近活跃');
    }
    if(d.manage||d.grants||d.bindings)cell().append(d.manage?button('管理',()=>manage(u),'manage'):
      d.grants?button('积分',()=>ledger(u),'manage'):button('直连',()=>bindings(u),'manage'));
    rows.append(tr);
  }
  if(!d.users.length){
    const row=node('tr'),td=node('td',d.total?'未找到匹配的账号':'暂无注册账号','empty');
    td.colSpan=d.manage||d.grants||d.bindings?7:6;row.append(td);rows.append(row);
  }
  const pages=Math.max(1,Math.ceil(d.matched/d.limit));
  $('#page').textContent=d.page+' / '+pages;
  $('#prev').disabled=d.page<=1;
  $('#next').disabled=d.page>=pages;
}
async function load(page=state.page,term=query){
  if(state.basic){
    location.assign('/?page='+page+'&limit='+state.limit);return;
  }
  const id=++currentRequest;
  busy=true;
  $('#directory').setAttribute('aria-busy','true');
  try{
    const d=await request('users',{page,limit:state.limit,search:term});
    if(id!==currentRequest)return;
    query=term;draw(d);tell($('#notice'),'');
  }catch(e){
    if(id===currentRequest){
      $('#asOf').textContent=date(state.asOf,true)+' · 刷新失败';
      tell($('#notice'),e.message+'。上次数据可能已过期。');
    }
  }finally{
    if(id===currentRequest){busy=false;$('#directory').removeAttribute('aria-busy');}
  }
}
function sheet(title){
  $('#dialogTitle').textContent=title;
  tell($('#error'),'');body.replaceChildren();
  if(!dialog.open)dialog.showModal();
}
function close(){
  if(editing)return;
  dialog.close();
  body.replaceChildren();
}
async function edit(action,data,done){
  if(editing)return;
  editing=true;tell($('#error'),'');
  dialog.setAttribute('aria-busy','true');$('#close').disabled=true;
  let result;
  try{
    result=await request(action,data);
    await load();
  }catch(e){
    tell($('#error'),e.message);
  }finally{
    editing=false;$('#close').disabled=false;dialog.removeAttribute('aria-busy');
  }
  if(result)await done(result);
}
function confirmChange(title,message,action,data,warning){
  if(editing)return;
  sheet(title);
  const bar=node('div',null,'editor');
  const yes=button('确认'+title,()=>edit(action,data,close),warning?'danger':'primary');
  bar.append(button('取消',close),yes);
  body.append(node('p',message),bar);
}
function manage(u){
  if(editing)return;
  sheet('管理账号');
  body.append(node('p','#'+u.id+' · '+u.accountId+' · '+(u.displayName||'无昵称')));
  const tier=node('select'),options=[['base',u.baseTier],['Plus','Plus'],['Pro','Pro']];
  tier.setAttribute('aria-label','调整档位');
  for(const [value,label] of options)tier.add(new Option(label,value,false,u.tier===label));
  const target={owner:u.id,revision:u.revision};
  const commit=button('调整档位',()=>{
    const chosen=tier.options[tier.selectedIndex].textContent;
    confirmChange('调整档位','将 '+u.accountId+' 从 '+u.tier+' 调整为 '+chosen+'。已有用量保留。',
        'account',{...target,change:'tier',value:tier.value},false);
  });
  tier.onchange=()=>{commit.disabled=tier.options[tier.selectedIndex].textContent===u.tier;};
  tier.onchange();
  const line=node('div',null,'editor entry');
  line.append(node('span','账号档位'),tier,commit);body.append(line);
  const control=node('div',null,'editor entry'), act=u.enabled?'停用账号':'启用账号';
  control.append(node('span',u.enabled?'已启用':'已停用'),button(act,()=>{
    const msg=u.enabled?'停用后，该账号所有已登录设备将立即退出，存档和余额保留。':'启用后可重新登录，旧会话仍然无效。';
    confirmChange(act,u.accountId+' · '+msg,'account',{...target,change:'enabled',value:!u.enabled},u.enabled);
  },u.enabled?'danger':''));
  body.append(control);
  if(state.grants)body.append(button('积分与流水',()=>ledger(u),'entry'));
  if(state.bindings)body.append(button('账号直连',()=>bindings(u),'entry'));
}
async function bindings(u){
  if(editing)return;
  const owner=u.id;
  sheet('账号直连');
  const status=node('p',u.accountId+' · 正在读取');
  body.append(status);
  try{
    const data=await request('binding',{owner});
    if(!status.isConnected||!dialog.open)return;
    const old=data.current,previous=old?old.binding:'';
    status.textContent=u.accountId+' · 仅本机模拟';
    const group=node('form',null,'binding');
    const title=node('label','上游名称');
    const name=node('input');name.type='text';name.maxLength=32;
    name.pattern='[a-z][a-z0-9\\x2d]{2,31}';name.required=true;
    name.placeholder='英文小写、数字或短横线';
    name.autocomplete='off';name.spellcheck=false;
    title.append(name);
    group.append(title);
    const fields={};
    function select(text,options){
      const wrap=node('label',text),item=node('select');
      for(const [value,label] of options)item.add(new Option(label,value));
      wrap.append(item);group.append(wrap);
      return item;
    }
    const labels={text:'对话',image:'图片',video:'视频'};
    for(const k of Object.keys(labels)){
      const list=data.models[k];
      fields[k]=select(labels[k],[['','不分配'],...list.map(m=>[m,m])]);
      if(old&&old.models[k])fields[k].value=old.models[k];
    }
    const duration=select('有效时间',[['15','15 分钟'],['60','1 小时'],['1440','24 小时']]);
    group.append(node('small',data.origin));
    const submit=node('button',old?'更新绑定':'绑定账号','primary');
    group.append(submit);
    function check(){
      submit.disabled=!Object.values(fields).some(select=>select.value);
    }
    group.onchange=check;check();
    if(old){
      body.append(node('p',old.name+' · '+date(old.expires)+(old.expired?' 已到期':' 到期')));
      body.append(button('解除绑定',()=>confirmChange('解除绑定',
        '解除 '+u.accountId+' 在灵搭内的分配。上游密钥需由上游单独撤销。','unbind',{owner,previous},true),'danger'));
    }
    if(!u.enabled)return;
    group.onsubmit=e=>{
      e.preventDefault();
      if(editing||!group.reportValidity()||submit.disabled)return;
      const models={};
      for(const [kind,field] of Object.entries(fields))if(field.value)models[kind]=field.value;
      confirmChange(old?'更新绑定':'绑定账号',
        '为 '+u.accountId+' 分配 '+Object.values(models).join('、')+'，有效期 '+duration.value+' 分钟。'+
         (old?'原密钥在上游的有效期不变。':''),'bind',
         {owner,previous,name:name.value,origin:data.origin,models,minutes:Number(duration.value)},false);
    };
    body.append(group);
  }catch(e){if(status.isConnected)tell($('#error'),e.message);}
}
const reasons={trial:'内测奖励',event:'活动奖励',correction:'积分补发'};
const events={go:'领取 Go',grant:'管理员发放',win:'凑一对成就',start:'开始挑战',miss:'挑战未答对',
  sign:'每日签到',use:'模型使用'};
async function ledger(u,before){
  if(editing)return;
  sheet('积分与流水');
  body.append(node('p','#'+u.id+' · '+u.accountId));
  const owner=u.id;
  const busyLine=node('p','正在核对余额…');body.append(busyLine);
  try{
    const l=await request('ledger',before?{owner,before}:{owner});
    if(!busyLine.isConnected||!dialog.open)return;
    busyLine.textContent='可用积分 '+l.balance;
    if(l.maxEach&&u.enabled&&!before){
      const grant=node('form',null,'grant'),input=node('input'),reason=node('select');
      input.type='number';input.min='1';input.max=String(l.maxEach);input.step='1';input.required=true;
      input.placeholder='1–'+l.maxEach+' 分';input.inputMode='numeric';
      input.setAttribute('aria-label','发放积分');
      reason.required=true;reason.setAttribute('aria-label','发放原因');
      reason.add(new Option('选择原因',''));
      for(const [value,label] of Object.entries(reasons))reason.add(new Option(label,value));
      grant.append(input,reason,node('button','发放积分','primary'));
      grant.onsubmit=e=>{
        e.preventDefault();
        if(editing||!grant.reportValidity())return;
        const data={owner,amount:Number(input.value),reason:reason.value,
          request:Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('')};
        sheet('确认发放');
        body.append(node('p','向 '+u.accountId+'（#'+owner+'）发放 '+data.amount+' 积分 · '+reasons[data.reason]));
        const bar=node('div',null,'editor');
        const go=button('确认发放',()=>edit('grant',data,()=>ledger(u)),'primary');
        bar.append(button('取消',close),go);body.append(bar);
      };
      body.append(grant);
    }
    for(const e of l.entries){
      const row=node('div',null,'entry cost');
      const title=node('span',events[e.action]||'积分变动');
      title.append(node('small','#'+e.seq+' · '+date(e.at)+(reasons[e.reason]?' · '+reasons[e.reason]:'')));
      const receipt=e.status==='released'?'已退回':e.held!=='0'?'预留 '+e.held:e.points==='0'?'—':
        (e.points.startsWith('-')?'':'+')+e.points;
      row.append(title,node('b',receipt,e.action==='use'?'outgoing':'enabled'));
      body.append(row);
    }
    if(!l.entries.length)body.append(node('p','暂无积分流水'));
    if(state.bindings&&!state.manage)body.append(button('账号直连',()=>bindings(u),'entry'));
    if(l.more)body.append(button('更早记录',()=>ledger(u,l.entries[l.entries.length-1].seq),'entry'));
    if(before)body.append(button('最近记录',()=>ledger(u),'entry'));
  }catch(e){if(busyLine.isConnected)tell($('#error'),e.message);}
}
function invites(newCode){
  if(editing)return;
  sheet('邀请码');
  if(newCode){
    body.append(node('p','本次生成的单次邀请码仅显示一次，15 分钟内有效。'),node('code',newCode));
  }else{
    body.append(node('p','每个邀请码仅供注册一次，15 分钟内有效。'),
      button('生成邀请码',()=>edit('invite',{},d=>invites(d.invite)),'primary'));
  }
  if(state.invites.length)body.append(node('p','有效邀请码 · 最近 20 条'));
  for(const row of state.invites){
    const box=node('div',null,'editor entry');
    box.append(node('span','#'+row.handle.slice(0,8)+' · '+date(row.expires,true)+' 到期'),
       button('撤销',()=>confirmChange('撤销','撤销编号 #'+row.handle.slice(0,8)+' 的邀请码？',
          'retract',{handle:row.handle},true)));
    body.append(box);
  }
}
$('#invite').onclick=()=>invites();
$('#close').onclick=close;
dialog.oncancel=e=>{e.preventDefault();close();};
$('#logout').onclick=async()=>{
  try{await request('logout');signOut();}catch(e){tell($('#notice'),e.message);}
};
$('#refresh').onclick=()=>{
  if(busy||Date.now()-lastRefresh<1000)return;
  clearTimeout(timer);
  lastRefresh=Date.now();load(query===search.value.trim()?state.page:1,search.value.trim());
};
$('#prev').onclick=()=>{if(!busy)load(state.page-1);};
$('#next').onclick=()=>{if(!busy)load(state.page+1);};
if(initial.basic)search.parentNode.hidden=true;
search.oninput=e=>{
  clearTimeout(timer);
  if(!e.isComposing)timer=setTimeout(()=>load(1,search.value.trim()),300);
};
search.onkeydown=e=>{
  if(e.key==='Enter'&&!e.isComposing){clearTimeout(timer);load(1,search.value.trim());}
};
window.addEventListener('pageshow',e=>{if(e.persisted)location.reload();});
function refreshVisible(){
  if(!document.hidden&&!busy&&!dialog.open&&query===search.value.trim()&&Date.now()-lastRefresh>1000)load();
}
if(!initial.basic){
  const updates=setInterval(refreshVisible,15000);
  document.addEventListener('visibilitychange',refreshVisible);
  window.addEventListener('pagehide',()=>{clearInterval(updates);document.removeEventListener('visibilitychange',refreshVisible);});
}
window.addEventListener('pagehide',()=>{document.body.replaceChildren();});
setTimeout(signOut,initial.expiresIn*1000);
draw(initial);
