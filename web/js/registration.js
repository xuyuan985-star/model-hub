/* Two full-page routes. Only the current document owns the incomplete form. */
(function (w) {
  'use strict';
  var VERSION = 'test-terms-v1';
  var fields = [
    ['account','账号名','text','next'], ['nickname','账号昵称','text','next'],
    ['password','账号密码','password','next'], ['invite','邀请码','text','done']
  ];
  var failures = {
    invalid_account:['account','请用 test- 加 2 至 24 位小写字母或数字，可含短横线'],
    account_exists:['account','账号名已被使用'],
    invalid_nickname:['nickname','请输入 1 至 24 个可见字符'],
    invalid_password:['password','请输入 12 至 128 个可见字符'],
    invalid_invite:['invite','邀请码无效、已使用或已过期'],
    terms_required:['terms','请先阅读并同意条款'],
    invalid_registration:['terms','注册版本已更新，请检查更新'],
    slow_down:['submit','操作频繁，请稍后再试'],
    offline:['submit','未收到确认，请检查连接或返回登录']
  };
  var strokes={
    account:'M15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0Zm0-3.7v5.2a2.6 2.6 0 0 0 5.2.5A9 9 0 1 0 16 20.1',
    nickname:'M15.6 7.4a3.6 3.6 0 1 1-7.2 0 3.6 3.6 0 0 1 7.2 0ZM4.7 20c.4-3.7 3.3-5.6 7.3-5.6s6.9 1.9 7.3 5.6',
    password:'M7.4 10V7a4.6 4.6 0 1 1 9.2 0v3M7.7 10h8.6a3.1 3.1 0 0 1 3.1 3.1v4.6a3.1 3.1 0 0 1-3.1 3.1H7.7a3.1 3.1 0 0 1-3.1-3.1v-4.6A3.1 3.1 0 0 1 7.7 10ZM12 14.3v2.2',
    invite:'M4.8 5.2h14.4a2.3 2.3 0 0 1 2.3 2.3v2.1a2.4 2.4 0 0 0 0 4.8v2.1a2.3 2.3 0 0 1-2.3 2.3H4.8a2.3 2.3 0 0 1-2.3-2.3v-2.1a2.4 2.4 0 0 0 0-4.8V7.5a2.3 2.3 0 0 1 2.3-2.3ZM15.7 5.6v1.9m0 3.5v2m0 3.5v1.9'
  };
  function fieldIcon(key){
    return '<svg class="rg-icon" viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" '+
      'stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" aria-hidden="true">'+
      '<path d="'+strokes[key]+'"/>'+(key==='invite'?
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
  function open(origin,termsText,send) {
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
      if (e[0]==='terms') refs.terms.checked=false;
      fail(e[0],e[1]);
    }
    function validate(){
      var a=refs.account.value.trim(), n=refs.nickname.value.trim(), p=refs.password.value, inv=refs.invite.value.trim();
      if (!a) return fail('account','请输入账号名');
      if (!/^test-[a-z0-9][a-z0-9-]{1,23}$/.test(a)) return rejected('invalid_account');
      if (!n) return fail('nickname','请输入账号昵称');
      if (Array.from(n).length>24 || /[\x00-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e]/.test(n)) return rejected('invalid_nickname');
      if (!p) return fail('password','请输入账号密码');
      if (!p.trim() || Array.from(p).length<12 || Array.from(p).length>128 || /[\x00-\x1f\x7f-\x9f]/.test(p)) return rejected('invalid_password');
      if (!inv) return fail('invite','请输入邀请码');
      if (!/^LD-[a-f0-9]{32}$/.test(inv)) return rejected('invalid_invite');
      if (!refs.terms.checked) return rejected('terms_required');
      return {account:a,nickname:n,password:p,invite:inv,termsVersion:VERSION};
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
  // The signed public app can expose the account entry before a service has been
  // provisioned. This route has no transport, no storage and no native bridge.
  var leaveAccount=null;
  function localTerms() {
    return '<h2>账号服务</h2><p>本版本尚未接入账号服务，无法注册或登录。此页不接收账号、密码或邀请码，也不会创建本地账号。</p>'+
      '<h2>数据与选择</h2><p>查看本页不会上传聊天、模型密钥或游戏存档，不会开启在线统计。返回后可以继续使用本机功能。</p>';
  }
  function showAccount() {
    if (leaveAccount) return;
    var root=document.getElementById('app'), signup=null;
    var hidden=root.getAttribute('aria-hidden'), wasInert=root.hasAttribute('inert');
    var view=page('login','登录灵搭',
      '<div class="rg-login">'+
        '<p class="rg-status" role="status">账号服务尚未接入，可继续离线使用</p>'+
        '<div class="rg-fields">'+field(fields[0])+field(fields[2])+'</div>'+
        '<div class="rg-actions"><button class="rg-submit" type="button" disabled>登录</button></div>'+
        '<button class="rg-invite" type="button" data-card-op="signUp">邀请码注册</button>'+
      '</div>');
    view.querySelectorAll('input').forEach(function(input){input.disabled=true;});
    function close() {
      if (signup && signup.active()) signup.finish();
      leaveAccount=null;
      view.remove();
      if (!wasInert) root.removeAttribute('inert');
      if (hidden==null) root.removeAttribute('aria-hidden'); else root.setAttribute('aria-hidden',hidden);
      document.removeEventListener('keydown',keys);
      w.removeEventListener('pagehide',close);
      var trigger=document.getElementById('mineAccount');
      if (trigger) focus(trigger);
    }
    function back() {
      if (signup && signup.active()) return signup.back();
      close();
      return true;
    }
    function keys(e) {
      if (e.key==='Escape') { e.preventDefault(); e.stopPropagation(); back(); }
    }
    leaveAccount=back;
    view.querySelector('[data-rg-back]').onclick=back;
    view.querySelector('[data-card-op=signUp]').onclick=function(){signup=open(view,localTerms,null);};
    document.body.appendChild(view);
    focus(view.querySelector('h1'));
    root.setAttribute('inert','');
    root.setAttribute('aria-hidden','true');
    document.addEventListener('keydown',keys);
    w.addEventListener('pagehide',close);
  }
  w.RegistrationPage={open:open,showAccount:showAccount,back:function(){return !!leaveAccount && leaveAccount();}};
})(window);
