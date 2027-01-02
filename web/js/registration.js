/* Two full-page routes. Only the current document owns the incomplete form. */
(function (w) {
  'use strict';
  var VERSION = 'test-terms-v1';
  var ACCOUNT_VERSION = 'account-v1', accountName = /^[a-z][a-z0-9_-]{3,23}$/;
  var nameTip = '4–24 位，小写字母开头，可含数字、_ 和 -';
  var inviteTip = '请只粘贴一个完整邀请码（LD- 开头，共 35 位）';
  function readInvite(value) {
    // A 35-character input limit can drop the final digit before we trim pasted text.
    if (!value.trim()) return '';
    var match = /^LD-([a-f0-9]{32})$/i.exec(value.replace(/[\s\u200b-\u200d\u2060]/g, ''));
    return match ? 'LD-' + match[1].toLowerCase() : null;
  }
  var passwordField = ['password','账号密码','password','next'];
  var fields = [
    ['nickname','账号昵称','text','next'], ['account','账号','text','next'],
    passwordField, ['invite','邀请码','text','done']
  ];
  var failures = {
    invalid_account:['account','请用 test- 加 2 至 24 位小写字母或数字，可含短横线'],
    account_exists:['account','账号已被使用'],
    invalid_nickname:['nickname','请输入 1 至 24 个可见字符'],
    invalid_invite:['invite','邀请码无效、已使用或已过期'],
    terms_required:['terms','请先阅读并同意条款'],
    invalid_registration:['terms','注册版本已更新，请检查更新'],
    slow_down:['submit','操作频繁，请稍后再试'],
    offline:['submit','未收到确认，请检查连接或返回登录']
  };
  var strokes={
    mobile:'M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Zm3 16h2',
    smsCode:'M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-9l-5 3v-3a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm2 7h.2m4.7 0h.2m4.7 0h.2',
    account:'M15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0Zm0-3.7v5.2a2.6 2.6 0 0 0 5.2.5A9 9 0 1 0 16 20.1',
    nickname:'M15.6 7.4a3.6 3.6 0 1 1-7.2 0 3.6 3.6 0 0 1 7.2 0ZM4.7 20c.4-3.7 3.3-5.6 7.3-5.6s6.9 1.9 7.3 5.6',
    password:'M7.4 10V7a4.6 4.6 0 1 1 9.2 0v3M7.7 10h8.6a3.1 3.1 0 0 1 3.1 3.1v4.6a3.1 3.1 0 0 1-3.1 3.1H7.7a3.1 3.1 0 0 1-3.1-3.1v-4.6A3.1 3.1 0 0 1 7.7 10ZM12 14.3v2.2',
    invite:'M4.8 5.2h14.4a2.3 2.3 0 0 1 2.3 2.3v2.1a2.4 2.4 0 0 0 0 4.8v2.1a2.3 2.3 0 0 1-2.3 2.3H4.8a2.3 2.3 0 0 1-2.3-2.3v-2.1a2.4 2.4 0 0 0 0-4.8V7.5a2.3 2.3 0 0 1 2.3-2.3ZM15.7 5.6v1.9m0 3.5v2m0 3.5v1.9'
  };
  function fieldIcon(key){
    return '<svg class="rg-icon" viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" '+
      'stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" aria-hidden="true">'+
      '<path d="'+strokes[key==='currentPassword'?'password':key]+'"/>'+(key==='invite'?
        '<path stroke="none" fill="currentColor" d="M9.8 8.4Q10.3 11.4 13.3 12Q10.3 12.6 9.8 15.6Q9.3 12.6 6.3 12Q9.3 11.4 9.8 8.4Z"/>':'')+'</svg>';
  }
  function top(title,register) {
    return '<button class="rg-back" type="button" data-rg-back aria-label="返回">'+
      '<svg aria-hidden="true" viewBox="0 0 24 24" width="24" height="24" fill="none">'+
      '<path d="M14.8 4.6 7.4 12l7.4 7.4" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>'+
      '<header>'+(register?'<img class="rg-mark" width="60" height="60" alt="" src="assets/lingda.svg">':'')+
      '<h1 tabindex="-1">'+title+'</h1></header>';
  }
  function field(item) {
    var key=item[0];
    return '<div class="rg-field"><div class="rg-control">'+
      '<input type="'+item[2]+'" name="'+key+'" id="rg-'+key+'" aria-describedby="rg-err-'+key+'"'+
      ' placeholder=" " autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" enterkeyhint="'+item[3]+'" required>'+
      fieldIcon(key)+'<label for="rg-'+key+'">'+item[1]+'</label></div>'+
      '<span class="rg-error" role="alert" id="rg-err-'+key+'"></span></div>';
  }
  function page(route,title,html) {
    var main=document.createElement('main');
    main.className='registration-page';
    main.dataset.route=route;
    main.setAttribute('aria-label',title);
    main.innerHTML='<div class="rg-column">'+top(title,route==='register'||route==='login')+html+'</div>';
    return main;
  }
  function focus(el) { el.focus({preventScroll:true}); }
  function hideLabBar(flag) {
    try { if (w.LabNative && w.LabNative.registrationPage) w.LabNative.registrationPage(flag); } catch (_) {}
  }
  function open(origin,termsText,send,publicAccount,allowOpen) {
    var view=page('register','注册灵搭账号','<form autocomplete="off" novalidate>'+
      '<div class="rg-fields">'+fields.map(field).join('')+'</div>'+
      '<div class="rg-actions"><button type="submit" class="rg-submit" data-register aria-describedby="rg-err-submit">注册</button>'+
      '<div id="rg-err-submit" class="rg-error" role="alert"></div>'+
      '<div class="rg-consent"><label><input type="checkbox" name="terms" required aria-describedby="rg-err-terms">'+
      '<span>我已阅读并同意</span></label><button type="button" data-rg-terms>《条款》</button></div>'+
      '<div id="rg-err-terms" class="rg-error" role="alert"></div></div></form>');
    var form=view.querySelector('form'), submit=view.querySelector('[data-register]');
    var terms=view.querySelector('[data-rg-terms]'), article=null, pending=false, closed=false, savedY=0;
    var viewport=w.visualViewport, height=viewport?viewport.height:w.innerHeight;
    var width=w.innerWidth, baseline=height, keyboard=false, imeJustClosed=false;
    var refs=form.elements;
    var unavailable=typeof send!=='function';
    var passwordMin=publicAccount?6:12;
    if (publicAccount && !unavailable) {
      refs.account.maxLength=24;
      if (allowOpen) {
        refs.invite.required=false;
        view.querySelector('label[for=rg-invite]').textContent='邀请码（选填）';
      }
    }
    if (unavailable) {
      // A route can be shown without exposing an unprovisioned password form.
      fields.forEach(function(f){refs[f[0]].disabled=true;});
      refs.terms.disabled=submit.disabled=true;
      submit.textContent='注册暂未开放';
    }
    function inputActive(){return view.contains(document.activeElement)&&document.activeElement.matches('.rg-field input');}
    function measure(){
      var h=viewport?viewport.height:w.innerHeight;
      if (w.innerWidth!==width) { baseline=h; width=w.innerWidth; keyboard=imeJustClosed=false; }
      baseline=Math.max(h,baseline);
      var shown=baseline-h>84;
      // The viewport can expand between a normal and secure IME or while a hardware
      // keyboard is typing. Never blur a field from a resize callback.
      if (shown) imeJustClosed=false;
      else if (keyboard && inputActive()) imeJustClosed=true;
      keyboard=shown;
      view.style.setProperty('--rg-h',Math.round(h)+'px');
      view.style.setProperty('--rg-y',Math.round(viewport?viewport.offsetTop:0)+'px');
      if (inputActive() && shown) document.activeElement.scrollIntoView({block:'nearest'});
    }
    function enter(next) {
      var current=article||view;
      if (next==='terms') {
        savedY=view.scrollTop;
        article=page('registration-terms','条款','<article>'+termsText()+'</article>');
        current.replaceWith(article);
        article.querySelector('[data-rg-back]').onclick=back;
        focus(article.querySelector('h1'));
      } else {
        current.replaceWith(view);
        article=null; measure();
        view.scrollTop=savedY;
        focus(terms);
      }
    }
    function finish(){
      if (closed) return;
      closed=true;
      fields.forEach(function(f){refs[f[0]].value='';});
      refs.terms.checked=false;
      w.removeEventListener('resize',measure);
      if (viewport) { viewport.removeEventListener('resize',measure); viewport.removeEventListener('scroll',measure); }
      w.removeEventListener('pagehide',finish);
      (article||view).replaceWith(origin);
      article=null; hideLabBar(false);
      var target=origin.querySelector('[data-card-op=signUp]')||origin.querySelector('[data-card-close]');
      if (target) focus(target);
    }
    function back(){
      if (closed) return false;
      if (article) enter('register');
      else if (inputActive() && !imeJustClosed) document.activeElement.blur();
      else if (!pending) finish();
      return true;
    }
    function fail(key,message){
      var input=key==='submit'?submit:refs[key];
      input.setAttribute('aria-invalid','true');
      form.querySelector('#rg-err-'+key).textContent=message;
      if (key!=='submit') focus(input);
      (input.closest('.rg-field')||input.parentNode).scrollIntoView({block:'nearest'});
    }
    function clear(key){
      (key==='submit'?submit:refs[key]).removeAttribute('aria-invalid');
      form.querySelector('#rg-err-'+key).textContent='';
    }
    function lock(value){
      pending=value;
      submit.disabled=terms.disabled=refs.terms.disabled=value;
      fields.forEach(function(f){refs[f[0]].readOnly=value;});
      form.setAttribute('aria-busy',String(value));
      submit.textContent=value?'注册中…':'注册';
    }
    function rejected(code){
      if (closed || unavailable) return;
      lock(false);
      var e=Object.prototype.hasOwnProperty.call(failures,code)?failures[code]:['submit','注册未完成，请稍后再试'];
      if (code==='invalid_password') e=['password','密码需 '+passwordMin+' 至 128 个可见字符'];
      if (publicAccount && code==='invalid_account') e=['account',nameTip];
      if (publicAccount && code==='storage') e=['submit','账号已创建，但未保存登录状态。请返回登录'];
      if (e[0]==='terms') refs.terms.checked=false;
      fail(e[0],e[1]);
    }
    function validate(){
      var a=refs.account.value.trim(), n=refs.nickname.value.trim(), p=refs.password.value, inv=readInvite(refs.invite.value);
      if (!n) return fail('nickname','请输入账号昵称');
      if (Array.from(n).length>24 || /[\x00-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e]/.test(n)) return rejected('invalid_nickname');
      if (!a) return fail('account','请输入账号');
      if (!(publicAccount?accountName:/^test-[a-z0-9][a-z0-9-]{1,23}$/).test(a)) return rejected('invalid_account');
      if (!p) return fail('password','请输入账号密码');
      if (!p.trim() || Array.from(p).length<passwordMin || Array.from(p).length>128 || /[\x00-\x1f\x7f-\x9f]/.test(p)) return rejected('invalid_password');
      if (inv===null) return fail('invite',inviteTip);
      if (!inv && !allowOpen) return fail('invite','请输入邀请码');
      if (!refs.terms.checked) return rejected('terms_required');
      return {account:a,nickname:n,password:p,invite:inv,termsVersion:publicAccount?ACCOUNT_VERSION:VERSION};
    }
    form.onfocusin=function(){imeJustClosed=false;};
    form.oninput=function(e){
      imeJustClosed=false;
      if(e.target.name)clear(e.target.name);
      clear('submit');
    };
    form.onchange=function(e){if(e.target===refs.terms)clear('terms');};
    form.onkeydown=function(e){
      if(e.key!=='Enter'||e.isComposing||!inputActive())return;
      var i=fields.findIndex(function(f){return f[0]===e.target.name;});
      if(i>=0 && i<fields.length-1){e.preventDefault();refs[fields[i+1][0]].focus();}
    };
    form.onsubmit=function(e){
      e.preventDefault();
      if (unavailable || pending || closed || article) return;
      clear('submit');
      var payload=validate();
      if (!payload) return;
      if (inputActive()) document.activeElement.blur();
      lock(true); send(payload);
    };
    view.querySelector('[data-rg-back]').onclick=back;
    terms.onclick=function(){if(!pending)enter('terms');};
    origin.replaceWith(view);
    hideLabBar(true); measure();
    w.addEventListener('resize',measure);
    if (viewport) { viewport.addEventListener('resize',measure); viewport.addEventListener('scroll',measure); }
    w.addEventListener('pagehide',finish);
    focus(view.querySelector('h1'));
    return {back:back,finish:finish,rejected:rejected,active:function(){return !closed;}};
  }
  var leaveAccount=null, sequence=0, waiting=null;
  function configured() {
    try { return w.Native.accountConfigured()===true; } catch (_) { return false; }
  }
  function saved() {
    try { return configured() && w.Native.accountSaved()===true; } catch (_) { return false; }
  }
  function avatar() { return '<i class="rg-avatar" aria-label="默认头像">'+fieldIcon('nickname')+'</i>'; }
  function label() { return saved()?'个人资料':'登录 / 注册'; }
  // The profile and the account sheet may open during the same status check.
  var statusListeners;
  function checkStatus(done) {
    if (statusListeners) { statusListeners.push(done); return; }
    statusListeners=[done];
    request('status',{},function(result){
      var listeners=statusListeners;
      statusListeners=null;
      listeners.forEach(function(fn){fn(result);});
    });
  }
  function paintIdentity(el,result){
    if (!el || !el.isConnected) return;
    var active=result && result.ok && result.account;
    el.querySelector('b').toggleAttribute('data-no-i18n', !!active);
    el.querySelector('b').textContent=active ? (result.nickname || result.account) : saved() ? '个人资料' : '游客';
    el.querySelector('small').textContent=active && result.nickname ? '@'+result.account : '';
    el.closest('.mine-head').querySelector('.mine-account-label').textContent=saved() && !active ? '' : label();
  }
  function showIdentity(el){
    paintIdentity(el,null);
    if (saved() && !leaveAccount) checkStatus(function(r){paintIdentity(el,r);});
  }
  function localTerms() {
    return '<h2>账号服务</h2><p>本版本尚未接入账号服务，无法注册或登录。此页不接收账号、密码或邀请码，也不会创建本地账号。</p>'+
      '<h2>数据与选择</h2><p>查看本页不会上传聊天、模型密钥或游戏存档。返回后可以继续使用本机功能。</p>';
  }
  function accountTerms(allowOpen) {
    return '<h2>灵搭账号使用说明</h2><p>'+(allowOpen?'无需邀请码即可注册。邀请码可绑定一个由管理员配置的专属接口，模型和地址不可修改。选用后，输入的对话会直接发给所示服务商。':'当前服务需要有效的一次性邀请码。')+
      '请使用自己的账号和独立密码，妥善保管凭据，昵称不要包含私人信息。</p>'+
      '<h2>账号数据</h2><p>账号服务在中国香港处理注册和登录请求，保存账号名、昵称、注册时间、条款版本、加盐的密码验证值和会话验证信息。密码和邀请码通过 HTTPS 传输，不保存明文。</p>'+
      '<h2>手机号</h2><p>可在个人资料中自愿绑定或解绑。账号服务保存号码的带密钥摘要、尾号、验证状态及变更时间。发送验证码时，短信服务商会收到手机号和验证码。手机号不能用于重置密码。</p>'+
      '<h2>登录与退出</h2><p>登录状态在本机加密保存，最长 7 天。退出只影响本机当前登录。离线退出会清除本机凭据，服务器会话可能持续至到期。</p>'+
      '<h2>好友房</h2><p>发送好友申请会向对方显示你的账号名。服务保存双方的好友关系。建房和加入时记录参与账号、游戏和房间状态，房间 15 分钟后失效。</p>'+
      '<h2>公益 API</h2><p>本机已领取的成就达到 15 XP 后，可在申请页主动领取。登录或打开页面不会领取或启用。只提交达标结果，不上传游戏存档。流量卡申请由管理员审核。密钥可复制到其他客户端，请妥善保管。使用时，对话会发给所示服务商。</p>'+
      '<h2>隐私</h2><p>登录后，应用在前台定期确认会话在线状态，服务端只短时保留最近一次时间，用于汇总在线人数。游客不参与。不会上传聊天、模型密钥或游戏存档。不同账号在同一安装中共用本机内容。退出账号不会清除这些内容。</p>'+
      '<p>说明版本 · '+ACCOUNT_VERSION+'</p>';
  }
  var reasons={
    invalid_phone:'请输入 11 位手机号，其他地区请加国际区号，如 +852',
    wrong_password:'当前账号密码不正确',
    phone_unavailable:'此号码暂不可绑定，请检查号码或刷新资料',
    invalid_sms_code:'验证码错误，请重新输入',
    expired_sms_code:'验证码已失效，请重新发送',
    sms_unavailable:'短信暂时无法发送，请稍后再试',
    certificate:'无法验证服务器证书，请检查系统时间或稍后重试',
    incompatible:'账号服务版本不匹配，请检查应用更新',
    offline:'无法连接账号服务，请检查网络后重试',
    invalid_login:'账号或密码不正确，或账号暂不可用',
    slow_down:'操作频繁，请稍后再试',
    unlock_required:'请用手机锁屏 PIN、密码或图案解锁后重试；仅用人脸解锁可能不够',
    storage:'无法保存登录状态，请检查设备存储后重试',
    xp_required:'尚未读到已领取的本机徽章，请先在成就页领取，再回来刷新。',
    pool_unsupported:'当前账号服务暂不支持自动发放，请联系管理员更新服务。',
    assignment_expired:'公益 API 授权已变更或失效，请刷新状态。',
    clipboard_failed:'未能写入剪贴板，请在应用前台重新点复制。',
    locked:'无法读取已有登录，请解锁设备后重试，或退出本机登录',
    refresh:'登录状态已变化，请重新进入账号页'
  };
  w.__accountDone=function(id,raw){
    if (!waiting || waiting.id!==id) return;
    var done=waiting.done, result;
    clearTimeout(waiting.timer); waiting=null;
    try { result=JSON.parse(raw); } catch (_) {}
    done(result||{error:'offline'});
  };
  function request(op,data,done){
    if(waiting) return done({error:'slow_down'});
    var id=++sequence;
    waiting={id:id,done:done,timer:setTimeout(function(){w.__accountDone(id,'{}');},op==='assignedText'?95000:22000)};
    try {
      if(w.Native.accountRequest(id,op,JSON.stringify(data))===false)
        w.__accountDone(id,'{"error":"slow_down"}');
    } catch(_){w.__accountDone(id,'{"error":"offline"}');}
  }
  function roomRequest(scope, data) {
    return new Promise(function(resolve,reject){
      if (!saved() || !scope || scope!==w.Native.roomSession()) return reject(Error('account_changed'));
      request('rooms',Object.assign({},data,{scope:scope}),function(r){
        if (!r.ok || !r.room) return reject(Error(r.error||'offline'));
        if (scope!==w.Native.roomSession()) return reject(Error('account_changed'));
        resolve(r.room);
      });
    });
  }
  function publicPool(scope,route,done){
    function current(){return saved()&&scope&&scope===w.Native.roomSession();}
    if(!current())return done(null,'登录状态已变化，请重新登录后再试。');
    function finish(r){
      if(!current()||r.expired||r.error==='session_expired'||r.error==='account_changed')
        return done(null,'登录状态已变化，请重新登录后再试。');
      if(!r.ok)
        return done(null,reasons[r.error]||'请求未确认，请刷新查看结果。');
      var pool=r.access&&r.access.pool;
      if(!pool)return done(null,'当前账号服务暂不支持公益 API，请联系管理员更新服务。');
      if(pool.state==='active'&&!pool.base){
        request('poolUrl',{scope:scope,binding:pool.binding},function(reply){
          if(!current())return done(null,'登录状态已变化，请重新登录后再试。');
          if(!reply.ok||!reply.base)return done(null,reasons[reply.error]||'未能获取固定 URL，请刷新重试。');
          done(Object.assign({},pool,{base:reply.base}));
        });
        return;
      }
      done(pool);
    }
    if(route)request('poolApply',{scope:scope,route:route},finish);
    else checkStatus(finish);
  }
  function copyPool(scope,binding,field,done){
    function current(){return saved()&&scope&&scope===w.Native.roomSession();}
    if(!current())return done('登录已变化，请重新打开申请页。');
    request('poolCopy',{scope:scope,binding:binding,field:field},function(r){
      if(!current())return done('登录已变化，请重新打开申请页。');
      done(r.ok?null:reasons[r.error]||'复制未完成，请刷新状态后重试。');
    });
  }
  function direct(action,raw) {
    var pending=false;
    var q=new Promise(function(resolve,reject){
      if(!saved() || !['assignedList','assignedText','poolModels'].includes(action))return reject(Error('session_expired'));
      pending=true;
      request(action==='assignedList'?'status':action,raw?JSON.parse(raw):{},function(r){
        pending=false;
        if(!r.ok)return reject(Error(r.error||'offline'));
        if(action==='assignedList'&&!r.account)return reject(Error('session_expired'));
        if(action==='poolModels')return resolve(r.models);
        resolve(action==='assignedList'?(r.access||{active:false}):{text:r.text,calls:r.calls,reasoning:r.reasoning});
      });
    });
    q.cancel=function(){if(pending&&action==='assignedText')w.Native.cancelAccountText();};
    return q;
  }
  function mobile(value) {
    if(value.length>32)return '';
    var n=value.replace(/[\s()-]/g,'').replace(/^0086/,'+86');
    if(/^1[3-9][0-9]{9}$/.test(n))n='+86'+n;
    if(!/^\+[1-9][0-9]{7,14}$/.test(n) || (n.indexOf('+86')===0 && !/^\+861[3-9][0-9]{9}$/.test(n)))return '';
    return n;
  }
  // Account names are permanent. A mobile number is an optional login with the same password.
  function phoneEditor(row,profile,result,lock,refresh,isBusy) {
    var linked=result.phone, sms=result.phoneBinding==='sms', entry=row.querySelector('button');
    var editor=null, check=false;
    function close(restore) {
      if(!editor)return;
      editor.reset();
      editor.remove();
      editor=null;check=false;
      entry.setAttribute('aria-expanded','false');
      if(restore)focus(entry);
    }
    function open(){
      if(isBusy())return;
      if(editor)return close(true);
      var hint=linked?'解绑后，请用原账号和密码登录。':
        sms?'输入账号密码后，验证码将发到这个手机号。绑定后可用手机号和原密码登录。':
        '手机号仅用作登录名，未验证归属，不能用于找回密码。登录仍需原密码。';
      editor=document.createElement('form');
      editor.className='rg-phone-form';
      editor.autocomplete='off';
      editor.noValidate=true;
      editor.innerHTML='<p></p><div class="rg-fields">'+
        (linked?'':field(['mobile','手机号','tel','next']))+
        field(['currentPassword','当前账号密码','password','done'])+
        (!linked&&sms?field(['smsCode','6 位短信验证码','text','done']):'')+
        '</div><p role="status"></p><div class="rg-phone-actions">'+
        '<button type="button" class="rg-invite" data-phone-cancel>取消</button>'+
        '<button type="submit" class="rg-submit"></button></div>';
      var fields=editor.elements, number=fields.mobile, pass=fields.currentPassword, otp=fields.smsCode;
      var note=editor.querySelector('p'), error=editor.querySelector('[role=status]');
      var submit=editor.querySelector('[type=submit]'), cancel=editor.querySelector('[data-phone-cancel]');
      if(number)number.maxLength=32;
      if(otp){otp.inputMode='numeric';otp.maxLength=6;otp.autocomplete='one-time-code';}
      pass.maxLength=256;
      function step(verify){
        check=verify;
        if(otp)otp.closest('.rg-field').hidden=!check;
        pass.closest('.rg-field').hidden=check;
        if(number)number.readOnly=check;
        note.textContent=check?'验证码已发送，5 分钟内有效。60 秒后可返回重新发送。':hint;
        cancel.textContent=check?'返回':'取消';
        submit.textContent=linked?'确认解绑':check||!sms?'绑定手机号':'发送验证码';
        error.textContent='';
        var active=check?otp:number||pass;
        focus(active);
        active.scrollIntoView({block:'nearest'});
      }
      function warn(text,el){
        error.textContent=text;
        if(el)focus(el);
        error.scrollIntoView({block:'nearest'});
      }
      if(number)number.onkeydown=function(e){
        if(e.key==='Enter'&&!check){e.preventDefault();pass.focus();}
      };
      cancel.onclick=function(){
        if(isBusy())return;
        if(check){otp.value='';step(false);}else close(true);
      };
      editor.onsubmit=function(e){
        e.preventDefault();
        if(isBusy()||!editor)return;
        var data={phoneAction:linked?'unbind':sms&&!check?'send':'bind',forAccount:result.account};
        if(!linked){
          data.number=mobile(number.value);
          if(!data.number)return warn(reasons.invalid_phone,number);
        }
        if(check){
          if(!/^[0-9]{6}$/.test(otp.value))return warn('请输入 6 位短信验证码',otp);
          data.code=otp.value;otp.value='';
        }else{
          if(!pass.value||Array.from(pass.value).length>128)return warn('请检查账号密码',pass);
          data.password=pass.value;pass.value='';
        }
        lock(true);
        error.textContent='';
        request('phoneLink',data,function(r){
          if(!editor)return;
          lock(false);
          if(r.ok && r.sent)return step(true);
          if(r.ok || /^(session_expired|account_changed|phone_changed|phone_unsupported)$/.test(r.error)){
            close(false);return refresh();
          }
          if(r.error==='expired_sms_code')step(false);
          warn(reasons[r.error]||'操作未确认，请重新打开个人资料查看',check?otp:pass);
        });
      };
      profile.after(editor);
      entry.setAttribute('aria-expanded','true');
      step(false);
    }
    entry.onclick=open;
    return {opened:function(){return !!editor;},close:close,
      lock:function(busy){
        entry.disabled=busy;
        if(editor)Array.prototype.forEach.call(editor.elements,function(e){e.disabled=busy;});
      }};
  }
  function showAccount(afterFirst) {
    if (leaveAccount) return;
    var first=typeof afterFirst==='function';
    var root=document.getElementById('app'), signup=null, enabled=configured(), busy=false, checking=false, closed=false;
    var allowOpen=false, allowPhone=false, phone=null, phoneRow=null;
    var hidden=root.getAttribute('aria-hidden'), wasInert=root.hasAttribute('inert');
    var view=page('login','登录灵搭',
      '<div class="rg-login">'+
        '<p class="rg-status" role="status">账号服务尚未接入，可继续离线使用</p>'+
        '<form autocomplete="off" novalidate><div class="rg-fields">'+field(['account','账号','text','next'])+field(passwordField)+'</div>'+
        '<div class="rg-actions"><button class="rg-submit" type="submit" disabled>登录</button></div></form>'+
        '<button class="rg-invite" type="button" data-card-op="signUp">注册账号</button>'+
        '<dl class="rg-profile" hidden>'+
          '<div><dt>头像</dt><dd>'+avatar()+'</dd></div>'+
          '<div><dt>昵称</dt><dd><b></b></dd></div>'+
          '<div><dt>账号</dt><dd><span></span></dd></div></dl>'+
        '<section class="rg-access" hidden><button type="button" class="rg-code-toggle" aria-expanded="false">填写邀请码</button><p role="status"></p>'+
          '<form data-redeem autocomplete="off" novalidate><div class="rg-control">'+
          '<input id="rg-code" name="code" placeholder=" " autocapitalize="off" autocorrect="off" spellcheck="false">'+
          fieldIcon('invite')+'<label for="rg-code">填写邀请码</label></div>'+
          '<button class="rg-invite" type="submit">确认绑定</button></form></section>'+
        '<button type="button" class="rg-invite" data-retry hidden>重试</button>'+
        '<button type="button" class="rg-submit" data-logout hidden>退出登录</button>'+
        '<details class="rg-privacy"><summary>隐私与游客模式</summary>'+
          '<p>可以跳过登录和权限设置，先体验榜单、桌宠和本机游戏。好友和公益 API 需要登录。</p>'+
          '<p>退出登录后，本机对话和游戏记录仍会保留。换账号也能查看。</p>'+
          '<p>登录后，应用会定期向账号服务确认在线状态。使用公益 API 时，本机会将对话直接发给所选模型服务商。</p>'+
          '<p>应用内桌宠无需悬浮窗权限。手机助手需要单独授权，跨应用操作时可能把屏幕内容发给所选模型。可在系统设置中撤销授权。</p>'+
        '</details>'+
      '</div>');
    var form=view.querySelector('form'), login=form.querySelector('button'), refs=form.elements;
    var topButton=view.querySelector('[data-rg-back]');
    if(first){
      topButton.className='rg-guest';
      topButton.textContent='跳过登录';
      topButton.setAttribute('aria-label','跳过登录，以游客身份继续');
      topButton.setAttribute('data-rg-guest','');
    }
    var status=view.querySelector('.rg-status'), register=view.querySelector('[data-card-op=signUp]');
    var profile=view.querySelector('.rg-profile'), logout=view.querySelector('[data-logout]'), retry=view.querySelector('[data-retry]');
    var access=view.querySelector('.rg-access'), detail=access.querySelector('p'), redeem=access.querySelector('form');
    var code=redeem.elements.code;
    var inviteToggle=access.querySelector('.rg-code-toggle');
    inviteToggle.onclick=function(){
      redeem.hidden=!redeem.hidden;
      inviteToggle.setAttribute('aria-expanded',String(!redeem.hidden));
      if (!redeem.hidden) focus(code);
    };
    function profileMode(on){
      var title=on?'个人资料':'登录灵搭';
      view.classList.toggle('rg-personal',on);
      var privacy=view.querySelector('.rg-privacy');
      privacy.hidden=on;
      if(on)privacy.open=false;
      view.querySelector('h1').textContent=title;
      view.setAttribute('aria-label',title);
    }
    access.remove();
    if (saved()) {
      form.hidden=register.hidden=true;
      profileMode(true);
    }
    function message(text,error) {
      status.textContent=text;
      status.toggleAttribute('data-error',!!error);
    }
    function lock(value) {
      busy=value;
      if(phone)phone.lock(value);
      if(first)topButton.disabled=value&&!checking;
      login.disabled=refs.account.disabled=refs.password.disabled=value||!enabled;
      register.disabled=logout.disabled=retry.disabled=code.disabled=redeem.querySelector('button').disabled=value;
      view.setAttribute('aria-busy',String(value));
    }
    function phoneRowFor(result,active){
      if(phone){phone.close(false);phoneRow.remove();phone=null;}
      if(!result.ok)return;
      allowPhone=result.phoneBinding==='sms'||result.phoneBinding==='password';
      form.querySelector('[for=rg-account]').textContent=allowPhone?'账号或手机号':'账号';
      if(!active||(!allowPhone&&!result.phone))return;
      phoneRow=document.createElement('div');
      phoneRow.innerHTML='<dt>手机号</dt><dd><button type="button" data-phone-open aria-expanded="false">绑定手机号</button></dd>';
      var openPhone=phoneRow.querySelector('button');
      if(result.phone){
        openPhone.textContent='•••• '+result.phone.tail+' · '+(result.phone.verified?'已验证':'未验证');
        openPhone.setAttribute('aria-label','解绑手机号');
      }
      profile.appendChild(phoneRow);
      phone=phoneEditor(phoneRow,profile,result,lock,refresh,function(){return busy||closed;});
    }
    function render(result) {
      if (closed) return;
      lock(false);
      var active=result.ok && !!result.account, failed=!result.ok;
      if (result.ok && typeof result.openRegistration==='boolean') allowOpen=result.openRegistration;
      register.textContent=enabled && !allowOpen?'邀请码注册':'注册账号';
      form.hidden=register.hidden=!!active || failed;
      profile.hidden=!active;
      phoneRowFor(result,active);
      code.value='';
      var route=result.access||{};
      access.hidden=!active || !allowOpen || !!route.active || !!(route.state && route.state!=='pending');
      if(access.hidden)access.remove();else profile.after(access);
      redeem.hidden=true;
      inviteToggle.hidden=!!route.state;
      inviteToggle.setAttribute('aria-expanded','false');
      detail.textContent=route.state==='pending'?'邀请码已绑定':'';
      if (w.AccountRoutes && w.AccountRoutes.sync) w.AccountRoutes.sync(active?result:null);
      retry.hidden=!failed;
      logout.hidden=!active && !(failed && saved());
      logout.textContent=failed?'退出本机登录':'退出登录';
      profileMode(active || (failed && saved()));
      profile.querySelector('b').textContent=active?result.nickname:'';
      profile.querySelector('span').textContent=active?result.account:'';
      refs.password.value='';
      if (active) {
        refs.account.value='';
        message('');
      } else if (failed) {
        message(saved()?'资料暂不可用':(reasons[result.error]||reasons.offline),true);
        if(first&&!saved()){
          var hint=document.createElement('span');
          hint.className='rg-guest-hint';
          hint.textContent='可先跳过登录，稍后在「我的」重试。';
          status.appendChild(hint);
        }
      }
      else if (result.expired) message('登录已失效，请重新登录');
      else if (result.localOnly) message('已退出本机，服务器会话未确认撤销',true);
      else message(result.signedOut?'已退出登录':'使用灵搭账号登录');
      var trigger=document.getElementById('mineAccount');
      if (trigger) paintIdentity(document.querySelector('.mine-identity'),result);
      if(first&&active)advance();
    }
    function refresh(){
      if (!enabled || busy || closed) return;
      checking=true; lock(true); message(saved()?'正在加载资料…':'正在检查登录状态…');
      checkStatus(function(r){checking=false;render(r);});
    }
    function close() {
      if (closed) return;
      closed=true;
      if (view._offAccBack) { view._offAccBack(); view._offAccBack = null; }
      if (signup && signup.active()) signup.finish();
      if(phone)phone.close(false);
      refs.account.value=refs.password.value=code.value='';
      leaveAccount=null;
      view.remove();
      if (!wasInert) root.removeAttribute('inert');
      if (hidden==null) root.removeAttribute('aria-hidden'); else root.setAttribute('aria-hidden',hidden);
      document.removeEventListener('keydown',keys);
      document.removeEventListener('visibilitychange',resume);
      w.removeEventListener('pagehide',close);
      var trigger=document.getElementById('mineAccount');
      if (trigger) focus(trigger);
    }
    function resume(){
      if (!document.hidden && !profile.hidden && !(phone&&phone.opened())) refresh();
    }
    function advance(){
      if(closed)return;
      close();
      afterFirst();
    }
    function back() {
      if (signup && signup.active()) return signup.back();
      if(phone&&phone.opened()){if(!busy)phone.close(true);return true;}
      if (!busy || checking) { if(first)advance();else close(); }
      return true;
    }
    function keys(e) {
      if (e.key==='Escape') { e.preventDefault(); e.stopPropagation(); back(); }
    }
    leaveAccount=back;
    lock(false);
    view.querySelector('[data-rg-back]').onclick=back;
    form.onsubmit=function(e){
      e.preventDefault();
      if (!enabled || busy || closed || form.hidden || (signup && signup.active())) return;
      var name=refs.account.value.trim(), password=refs.password.value;
      if(!accountName.test(name))name=allowPhone?mobile(name):'';
      if(!name){
        message(allowPhone?'请输入有效的账号或手机号':nameTip,true);focus(refs.account);return;
      }
      if (!password || Array.from(password).length>128) { message('请检查账号密码',true); focus(refs.password); return; }
      lock(true); message('正在登录…');
      request('login',{account:name,password:password},function(r){
        if(closed) return;
        if (r.ok && r.account) return render(r);
        lock(false); refs.password.value='';
        message(reasons[r.error]||'登录未完成，请稍后重试',true);
        focus(refs.password);
      });
    };
    register.onclick=function(){
      if (busy || closed || register.hidden) return;
      refs.password.value='';
      signup=open(view,enabled?function(){return accountTerms(allowOpen);}:localTerms,enabled?function(data){
        request('register',data,function(r){
          if (closed || !signup.active()) return;
          if (!r.ok || !r.account) return signup.rejected(r.error||'offline');
          signup.finish(); render(r);
          if(!closed)focus(view.querySelector('h1'));
        });
      }:null,enabled,allowOpen);
    };
    redeem.onsubmit=function(e){
      e.preventDefault();
      if (busy||closed||access.hidden||redeem.hidden) return;
      var invite=readInvite(code.value);
      if (!invite){detail.textContent=inviteTip;focus(code);return;}
      lock(true);detail.textContent='正在绑定…';
      request('redeem',{invite:invite},function(r){
        if(closed)return;
        lock(false);
        if(r.ok)return render(r);
        if(r.error==='session_expired'||r.error==='already_bound')return refresh();
        detail.textContent=r.error==='invalid_invite'?failures.invalid_invite[1]:(reasons[r.error]||'绑定未确认，请重新进入账号页查看');
      });
    };
    logout.onclick=function(){
      if (busy || closed || !enabled || logout.hidden) return;
      lock(true); message('正在退出…');
      request('logout',{},function(r){
        if(r.ok) r.signedOut=true;
        render(r);
        if(r.localOnly) {
          form.hidden=register.hidden=true;
          retry.hidden=false;
        }
      });
    };
    retry.onclick=refresh;
    document.body.appendChild(view);
    focus(view.querySelector('h1'));
    root.setAttribute('inert','');
    root.setAttribute('aria-hidden','true');
    document.addEventListener('keydown',keys);
    document.addEventListener('visibilitychange',resume);
    w.addEventListener('pagehide',close);
    if (w.BackDispatcher) view._offAccBack = w.BackDispatcher.register('reg-account', function() {
      if (closed) return false;
      var dom = view.isConnected ? view : document.querySelector('.registration-page');
      if (!dom) return false;
      var z = 0;
      try { z = parseInt(w.getComputedStyle(dom).zIndex || '0', 10) || 0; } catch (eZ) { z = 0; }
      if (w.LayerStack && w.LayerStack.topZAbove && w.LayerStack.topZAbove(z)) return false;
      return back();
    }, 10600);
    refresh();
  }
  w.RegistrationPage={avatar:avatar,showIdentity:showIdentity,direct:direct,roomRequest:roomRequest,publicPool:publicPool,copyPool:copyPool,configured:configured,saved:saved,open:open,label:label,showAccount:showAccount,back:function(){return !!leaveAccount && leaveAccount();}};
})(window);
