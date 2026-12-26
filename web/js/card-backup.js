/* Opt-in private bridge. Only an isolated test build with a provisioned trust certificate
   can provide CardSaveNative. Sessions and endpoints never go into Core.settings. */
(function (w) {
  'use strict';
  var C = w.Core, N = w.CardSaveNative, esc = C.esc;
  if (!N || !C.info || !N.available()) return;
  var isolated=['app.modelhub.trial.savelab','app.modelhub.trial.pointslab','app.modelhub.trial'].includes(C.info.packageName);
  if (!(isolated && w.Native.trialBuild()) && !(C.info.packageName==='app.modelhub' && w.AccountRoutes)) return;
  var spec = C.store.asset('web/seed/card-save-v1.json');
  if (!spec || spec.format !== 'game.json/cards-v1') return;
  var fields = Object.keys(spec.numbers).concat(spec.flags, spec.maps, spec.objects);
  var panel, game, trigger, account = '', revision = null, preview, confirm, busy = '', message = '';
  var screen = 'cards', registration = null, nickname = '', profileRev = null, compare = null, decision = '';
  var behind = null;
  var pending = Object.create(null), seq = 0, epoch = 0, failed = false;
  var offBack = null;
  var errors = {
    invalid_login:'测试账号或口令不正确，请重新输入。', invalid_login_format:'请使用 test- 开头的测试账号与分配的口令。',
    offline:'未连接存档服务。检查私有连接后重试，本机仍可照常抽卡。',
    slow_down:'操作频繁，请稍后再试。', session_expired:'登录已过期或被撤销，请重新登录。',
    invalid_save:'存档格式不兼容，已保留本机进度。', bad_json:'存档无法读取，已保留本机进度。',
    damaged_save:'存档内容与摘要不符，已取消操作。', too_large:'存档过大，请先保留本地副本。',
    revision_conflict:'云端已有新版本。请刷新并重新预览，未覆盖任何存档。',
    local_changed:'本机进度有变化，请再次预览。', write_failed:'本地备份或写入失败，请检查存储空间。原存档已保留。',
    unavailable:'存档服务暂不可用，请稍后重试。',
    account_exists:'这个测试账号已存在。换个名字，或返回登录。',invalid_invite:'邀请码无效、已使用或已过期，请联系测试管理员。',
    invalid_profile:'偏好版本或字段不兼容，本机未改动。',model_busy:'请先等当前 AI 工作结束，再恢复偏好。',
    stats_inactive:'统计已停止，请在隐私设置中重新核对授权。',stats_changed:'授权状态已改变，请重新核对。',
    withdraw_pending:'本机已停发。网络恢复并回到应用或下次登录同一账号时重试撤回。',
    withdraw_unsaved:'本次登录已停发，但无法保存撤回请求。请整理存储后重试撤回。',
    no_catalog:'暂未提供试验目录，可稍后再刷新。',damaged_catalog:'目录与校验信息不符，已停止展示本次内容。',
    invalid_reminder:'请重新选择提醒类型。',missing_backup:'先在对应页面手动备份一次，才能创建提醒。',
    reminder_exists:'已有待查看的提醒，请先查看最新提醒。',no_reminder:'这条提醒已失效或被处理，请重新查看。',
    not_found:'当前私有服务尚未开放这项功能，请联系测试管理员。'
  };
  var points=w.PointWallet&&w.PointWallet.create(call);
  var feed=w.PrivateFeed.create(call,checksum,function () {
    if (account && panel && screen==='feed' && !busy) draw();
  });
  var privacy = w.PrivateAccount.create(N,call,function (reason) {
    if (reason === 'session_expired') forget();
    if (!panel || busy) return;
    if (reason==='withdrawn' && screen==='privacy') {
      failed=false; message='已同步撤回，服务端已清除该账号的近期活动时间。';
    } else if (reason && screen === 'privacy') { failed=true; message=errors[reason]||errors.stats_inactive; }
    if ((account && screen==='privacy') || reason==='session_expired') draw();
  });
  function check(ok, code) { if (!ok) throw Error(code || 'invalid_save'); }
  function record(o) { return !!o && typeof o === 'object' && !Array.isArray(o); }
  function shape(o, names) {
    check(record(o) && Object.keys(o).length === names.length &&
      names.every(function (k) { return Object.prototype.hasOwnProperty.call(o,k); }));
  }
  function count(n, min, max) {
    check(Number.isSafeInteger(n) && n >= (min || 0) && n <= (max === undefined ? 2147483647 : max));
  }
  function safeText(s) { return typeof s === 'string' && !!s.length && s.length <= 256 && !/[\x00-\x1f]/.test(s); }
  function localKey(k) { return spec.localPrefixes.some(function (p) { return k.indexOf(p) === 0; }); }
  function eachMap(o, fn) {
    check(record(o) && Object.keys(o).length <= 10000);
    Object.keys(o).forEach(function (k) {
      check(safeText(k) && !spec.blockedKeys.includes(k));
      fn(k,o[k]);
    });
  }
  function date(s) {
    check(typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && isFinite(Date.parse(s)) &&
      new Date(s).toISOString().slice(0,10) === s);
  }
  function validate(o) {
    shape(o,fields);
    check(game.validate(o));
    Object.keys(spec.numbers).forEach(function (k) { count(o[k],spec.numbers[k][0],spec.numbers[k][1]); });
    spec.flags.forEach(function (f) {
      eachMap(o[f],function (k,v) { check(!localKey(k) && v === 1); });
    });
    spec.maps.forEach(function (f) {
      eachMap(o[f],function (k,v) { if (f === 'opensByDay') date(k); count(v,0,f === 'firstAt' ? 8640000000000000 : undefined); });
    });
    eachMap(o.collected,function (k,v) { check(safeText(v)); });
    shape(o.packs,['basic','sr','ssr','ur','v']);
    ['basic','sr','ssr','ur'].forEach(function(k){count(o.packs[k]);});
    eachMap(o.packs.v,function(k,v){count(v);});
    shape(o.counts,['R','SR','SSR','UR']);
    var drawn = 0;
    Object.keys(o.counts).forEach(function (k) { count(o.counts[k]); drawn += o.counts[k]; });
    check(drawn === o.drawn && Object.keys(o.collected).length <= drawn);
    ['week','month'].forEach(function (key) {
      shape(o[key],['k','n']); count(o[key].n);
      if (o[key].k !== '') date(o[key].k + (key === 'month' ? '-01' : ''));
    });
    check(Array.isArray(o.days) && o.days.length <= 30);
    o.days.forEach(date);
    shape(o.pity,['since','best']);
    ['since','best'].forEach(function (k) {
      shape(o.pity[k],['SR','SSR','UR']);
      ['SR','SSR','UR'].forEach(function (t,i) { count(o.pity[k][t],0,k === 'since' ? [9,44,79][i] : undefined); });
    });
    check(new Blob([JSON.stringify(o)]).size <= spec.maxBytes,'too_large');
    return o;
  }
  function project(src) {
    var out = {};
    fields.forEach(function (k) { out[k] = src[k]; });
    spec.flags.forEach(function (f) {
      out[f] = Object.create(null);
      eachMap(src[f],function (key,v) { if (!localKey(key)) out[f][key] = v; });
    });
    return validate(out);
  }
  function snapshot() { return project(game.snapshot()); }
  function localVersion() {
    // The active foreground timer advances once per second even while previewing.
    var data = snapshot(); data.timeAcc = 0;
    return JSON.stringify(data);
  }
  function parse(raw) {
    try { return JSON.parse(raw); } catch (ex) { throw Error('bad_json'); }
  }
  async function checksum(text) {
    var bytes = new TextEncoder().encode(text);
    if (!w.crypto || !w.crypto.subtle) return N.sha256(text);
    var hash = await w.crypto.subtle.digest('SHA-256',bytes);
    return Array.from(new Uint8Array(hash),function (b) { return b.toString(16).padStart(2,'0'); }).join('');
  }
  function call(action, body, expected) {
    var id='cards'+(++seq),direct=action.indexOf('assigned')===0;
    var promise=new Promise(function (resolve,reject) {
      var timer = setTimeout(function () {
        if(direct)try{N.cancelAssigned(id);}catch(e){}
        delete pending[id]; reject(Error('offline'));
      },18000);
      pending[id] = function (reply) {
        clearTimeout(timer); delete pending[id];
        if (!reply || reply.status !== 200) reject(Error((reply && reply.error) || 'offline'));
        else resolve(reply);
      };
      try { N.request(id,action,expected || 0,body || ''); }
      catch (ex) { pending[id](null); }
    });
    if(direct)promise.cancel=function(){
      if(!pending[id])return;
      try{N.cancelAssigned(id);}catch(e){}
      pending[id]({error:'cancelled'});
    };
    return promise;
  }
  w.__cardBackupDone = function (id, raw) {
    if (!pending[id]) return;
    var obj;
    try { obj = JSON.parse(raw); } catch (e) { obj = {error:'bad_json'}; }
    pending[id](obj);
  };
  function checkedMeta(data) {
    check(data.format === spec.format && Number.isSafeInteger(data.revision) && data.revision >= 0 && (!data.revision ||
      (/^[a-f0-9]{64}$/.test(data.sha256) && Number.isSafeInteger(data.savedAt))), 'invalid_save');
    return data;
  }
  function button(op,title,main) {
    return '<button type="button" class="btn'+(main?' main':'')+'" data-card-op="'+op+'"'+(busy?' disabled':'')+'>'+esc(title)+'</button>';
  }
  function summary(o,title) {
    var packs = o.packs, total = packs.basic + packs.sr + packs.ssr + packs.ur;
    Object.keys(packs.v).forEach(function (k) { total += packs.v[k]; });
    return '<section class="cs-summary"><h4>'+esc(title)+'</h4><strong>Lv. '+o.level+'</strong>'+
      '<span>图鉴 '+Object.keys(o.collected).length+' 张</span><span>卡包 '+total+' 个</span><span>星辰 '+o.stardust+'</span></section>';
  }
  function signForm() {
    return '<form autocomplete="off"><label>账号名<input name="account" maxlength="29" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="test- 开头的测试代号"></label>'+
      '<label>账号密码<input type="password" name="password" autocomplete="off" placeholder="请输入密码"></label>'+
      '<button type="submit" class="btn main" data-card-login'+(busy?' disabled':'')+'>登录</button></form>'+
      '<div class="cs-register">'+button('signUp','邀请码注册')+'</div>';
  }
  function prefsUI() {
    var h='<p>仅包含外观主题、显示币种、内测文字模型。不会上传 API 设置、密钥、聊天或授权状态。</p>';
    var before = privacy.previous();
    if (compare) {
      h+='<div class="cs-pair">'+privacy.summary(compare.before,'本机当前')+
        privacy.summary(compare.next,compare.local?'恢复前副本':'云端 · 第 '+compare.rev+' 版')+'</div>';
      if (!compare.local) h+='<p>备份于 '+esc(new Date(compare.at*1000).toLocaleString())+'</p>';
      if (decision) {
        var replace=decision==='profileReplace';
        h+='<p class="cs-warn">'+(replace?'确认替换云端偏好？旧版本会被覆盖。':'将替换这三项偏好，并在本机保留恢复前的副本。')+'</p>'+
          '<div class="cs-row">'+button('profileCancel','取消')+
          button(replace?'profilePut':'profileCommit',replace?'确认覆盖云端':'确认恢复偏好',true)+'</div>';
      } else {
        h+='<div class="cs-row">'+button('profileBack','返回')+button('profileRestore','恢复偏好',true)+'</div>';
        if (!compare.local) h+=button('profileReplace','用本机偏好更新云端');
      }
    } else {
      if (account) {
        if (profileRev===null) h+=button('profileRefresh','刷新偏好状态');
        else if (!profileRev) h+=privacy.summary(privacy.local(),'将备份到云端')+button('profileFirst','首次备份偏好',true);
        else h+='<p>云端已保存第 '+profileRev+' 版偏好。</p>'+button('profilePreview','预览云端偏好',true);
      }
      if (before) h+=button('profilePrevious','查看恢复前的本机偏好');
    }
    return h;
  }
  function profileMeta(value) {
    check(value && value.format==='preferences-v1' && Number.isSafeInteger(value.revision) && value.revision>=0 &&
      (!value.revision || (Number.isSafeInteger(value.savedAt) && /^[a-f0-9]{64}$/.test(value.sha256))), 'invalid_profile');
    return value;
  }
  async function profileAction(op, current) {
    var prior=compare, choice=decision, r, text;
    if (op==='profileRefresh') {
      r=profileMeta(await call('profileMeta'));
      if (current()) profileRev=r.revision;
    } else if (op==='profilePrevious') {
      compare={local:true,before:privacy.local(),next:privacy.profile(privacy.previous())};
    } else if (op==='profilePreview') {
      r=profileMeta(await call('profileRead'));
      check(r.revision>0 && typeof r.payload==='string' && r.payload.length<=512 &&
        await checksum(r.payload)===r.sha256,'damaged_save');
      if (!current()) return;
      compare={next:privacy.profile(parse(r.payload)),before:privacy.local(),rev:r.revision,hash:r.sha256,at:r.savedAt};
      profileRev=r.revision;
    } else if (op==='profileFirst' || op==='profilePut') {
      check(account && ((op==='profileFirst' && profileRev===0 && !prior) ||
        (choice==='profileReplace' && prior && !prior.local && profileRev===prior.rev)), 'revision_conflict');
      text=JSON.stringify(privacy.local());
      if (prior) check(text===JSON.stringify(prior.before),'local_changed');
      r=profileMeta(await call('profileUpload',text,profileRev));
      if (!current()) return;
      check(r.revision===profileRev+1 && r.sha256===await checksum(text),'damaged_save');
      if (!current()) return;
      profileRev=r.revision; compare=null; decision=''; message='已备份三项偏好。';
    } else if (op==='profileCommit') {
      check(prior && choice==='profileRestore','invalid_profile');
      if (!prior.local) {
        r=profileMeta(await call('profileMeta'));
        check(r.revision===prior.rev && r.sha256===prior.hash,'revision_conflict');
      }
      if (!current()) return;
      check(JSON.stringify(prior.before)===JSON.stringify(privacy.local()),'local_changed');
      privacy.apply(prior.next); compare=null; decision=''; message='三项偏好已恢复。可查看恢复前的本机偏好。';
      if (!account) screen=game?'cards':'privacy';
    }
  }
  function draw() {
    if (!panel) return;
    var view = panel.querySelector('.cs-view'), html = '';
    var wallet = !!(points && screen==='points');
    var title = wallet?'积分与用量':game?'抽卡云存档':'测试账号与隐私';
    panel.classList.toggle('pw-active',wallet);
    panel.querySelector('.cs-panel').setAttribute('aria-label',title);
    panel.querySelector('h3').textContent=title;
    panel.querySelector('[data-card-close]').setAttribute('aria-label','关闭'+title);
    if (!account && !preview && !compare) {
      if(points&&screen==='points')html+='<p class="pw-note">登录一次性测试账号后可参加数字挑战、签到和模型体验。无需开启在线统计。</p>';
      html += signForm();
    } else if (account) {
      html += '<div class="cs-account"><b>'+esc(account)+'</b>'+(nickname?'<span class="cs-nickname">'+esc(nickname)+'</span>':'')+button('logout','退出登录')+'</div>';
      html += '<div class="cs-tabs cs-sections">'+(game?button('cards','抽卡存档',screen==='cards'):'')+
        button('profile','偏好备份',screen==='profile')+button('privacy','隐私设置',screen==='privacy')+
        button('feed','目录',screen==='feed')+(points?button('points','积分',screen==='points'):'')+'</div>';
      if (privacy.pending() && screen!=='privacy') html+='<p>本机已停发统计，待同步撤回。</p>';
    }
    if (screen==='points' && account && points) {
      html+=points.render(busy);
    } else if (screen==='feed' && account) {
      html+=feed.render(button);
    } else if (screen==='privacy' && account) {
      html+=privacy.controls(button);
    } else if (screen==='profile' && (account || compare)) {
      try { html+=prefsUI(); } catch (e) { html+='<p>'+esc(errors.invalid_profile)+'</p>'; }
    } else if (preview) {
      var local = preview.local;
      html += '<div class="cs-pair">'+summary(game.snapshot(),'本机当前')+summary(preview.save,local?'本机上次备份':'云端 · 第 '+preview.rev+' 版')+'</div>';
      if (!local) html += '<p>备份于 '+esc(new Date(preview.savedAt*1000).toLocaleString())+'</p>';
      if (confirm === 'upload') {
        html += '<p class="cs-warn">确认用本机抽卡进度替换云端第 '+preview.rev+' 版？旧云档会被覆盖。</p>'+
          '<div class="cs-row">'+button('cancel','取消')+button('put','确认覆盖云端',true)+'</div>';
      } else if (confirm === 'restore') {
        html += '<p class="cs-warn">将替换本机抽卡进度。会先保留当前存档，其他游戏进度保持不变。</p>'+
          '<div class="cs-row">'+button('cancel','取消')+button('commit','确认恢复',true)+'</div>';
      } else {
        html += '<div class="cs-row">'+button('back','返回')+button('restore','恢复到本机',true)+'</div>';
        if (!local) html += button('upload','用本机进度更新云端');
      }
    } else if (account && screen==='cards' && game) {
      if (revision === null) html += button('refresh','刷新云端状态',true);
      else if (revision === 0) {
        html += summary(game.snapshot(),'本机当前')+'<p>只备份抽卡等级、星辰、卡包、收藏、开包次数、日期、保底和相关偏好。不会上传其他游戏存档。</p>'+
          button('first','首次备份到云端',true);
      } else {
        html += '<p>云端已有第 '+revision+' 版存档。请先预览，再选择恢复或更新。</p>'+
          button('preview','预览云端存档',true);
      }
    }
    if (!preview && game && screen==='cards' && N.hasPrevious()) html += button('previous','查看恢复前的本机存档');
    if (!account && !compare && !preview && privacy.previous()) html+=button('profilePrevious','查看恢复前的本机偏好');
    view.innerHTML = html;
    panel.querySelector('.cs-status').textContent = busy || message;
    panel.querySelector('.cs-status').setAttribute('aria-busy', String(!!busy));
    panel.querySelector('.cs-status').toggleAttribute('data-failed',failed);
  }
  function resetScreen() { compare=preview=confirm=null; decision=''; }
  function forget() {
    if(w.AccountRoutes)w.AccountRoutes.reset();
    privacy.reset(); feed.reset(); if(points)points.reset(); account=''; revision=profileRev=null; resetScreen(); nickname='';
    screen=game?'cards':points&&screen==='points'?'points':'privacy';
  }
  async function run(op, credentials) {
    if (!panel || busy) return;
    failed = false;
    if (op==='signUp') {
      if (account || (registration && registration.active())) return;
      var old=panel.querySelector('input[type=password]');
      if (old) old.value='';
      registration=w.RegistrationPage.open(panel,privacy.terms,function(payload){run('register',payload);});
      return;
    }
    if(points&&op==='points'&&account){
      if(screen==='feed')feed.reset();
      resetScreen();screen='points';op='pointLoad';
      panel.querySelector('.cs-panel').scrollTop=0;
    }
    if (op==='cards' || op==='privacy' || op==='profile' || op==='feed') {
      if (!account || (op==='cards' && !game)) return;
      if (screen==='feed') feed.reset();
      if (screen==='points'&&points)points.reset();
      resetScreen(); screen=op;
      if (op==='privacy' && privacy.pending()) { message=''; draw(); privacy.retry(); return; }
      op=op==='cards'?'refresh':op==='profile'?'profileRefresh':op==='feed'?'feedLoad':'privacyRefresh';
    }
    if (op==='profilePrevious') screen='profile';
    if (op==='profileCancel' || op==='profileBack') {
      if (op==='profileBack') { compare=null; if (!account) screen=game?'cards':'privacy'; }
      decision=message=''; draw(); return;
    }
    if (op==='profileRestore' || op==='profileReplace') { decision=op; message=''; draw(); return; }
    if (op === 'cancel') { confirm = null; message = ''; draw(); return; }
    if (op === 'back') { preview = confirm = null; message = ''; draw(); return; }
    if (op === 'restore' || op === 'upload') { confirm = op; message = ''; draw(); return; }
    var ticket = epoch, saved = preview, intention = confirm;
    var current = function () { return panel && ticket === epoch; };
    busy = ({login:'正在登录…',register:'正在注册…',preview:'正在校验云端存档…',put:'正在备份…',first:'正在备份…',
      privacyOff:'本机已停发，正在撤回…',privacyOn:'正在核对授权…',profileCommit:'正在核对偏好…',
      commit:'正在核对版本…',logout:'正在退出…'})[op] || '正在读取…';
    message = ''; draw();
    try {
      if (op.indexOf('point')===0) {
        if (!account || screen!=='points' || !points) return;
        await points.handle(op,current);
        if(current()&&!/^point(Pick|History)/.test(op))panel.querySelector('.cs-panel').scrollTop=0;
      } else if (op.indexOf('feed')===0) {
        if (!account || screen!=='feed') return;
        var feedback=await feed.handle(op,current);
        if (current()) message=feedback;
      } else if (op.indexOf('privacy')===0) {
        var changed=await privacy.change(op);
        if (current()) message=changed;
      } else if (op.indexOf('profile')===0) {
        await profileAction(op,current);
      } else if (op === 'previous') {
        var old = N.previous();
        check(typeof old === 'string' && old.length > 0, 'damaged_save');
        preview = {local:true,save:project(parse(old)),localVersion:localVersion()};
      } else if (op === 'logout') {
        forget();
        await call('logout');
        if (current()) message = '已退出测试账号。';
      } else if (op === 'login' || op === 'register' || op === 'refresh') {
        if (op !== 'refresh') {
          var request = call(op,JSON.stringify(credentials));
          credentials.password=''; delete credentials.invite;
          var result = await request;
          if (!current()) { if (!account && !panel) call('logout').catch(function(){}); return; }
          check(result.account === credentials.account,'invalid_login');
          account = result.account;
          if(w.AccountRoutes)w.AccountRoutes.connect(call,result.expiresAt,function(){
            forget();failed=true;message=errors.session_expired;if(panel&&!busy)draw();
          });
          nickname=typeof result.nickname==='string'?result.nickname:'';
          if (registration) { registration.finish(); registration=null; }
          await privacy.start(result);
          if (!current()) return;
        }
        if(screen==='points'&&points)await points.handle('pointLoad',current);
        else if (screen==='cards') {
          var meta = checkedMeta(await call('meta'));
          if (current()) revision = meta.revision;
        }
      } else if (op === 'preview') {
        var data = checkedMeta(await call('read'));
        if (!current()) return;
        check(data.revision > 0 && typeof data.payload === 'string');
        check(await checksum(data.payload) === data.sha256,'damaged_save');
        if (!current()) return;
        var obj = validate(parse(data.payload));
        revision = data.revision;
        preview = {rev:data.revision,save:obj,hash:data.sha256,savedAt:data.savedAt,localVersion:localVersion()};
      } else if (op === 'first' || op === 'put') {
        check(account && ((op === 'first' && revision === 0) ||
          (op === 'put' && intention === 'upload' && saved && !saved.local && revision === saved.rev)), 'revision_conflict');
        if (saved) check(saved.localVersion === localVersion(),'local_changed');
        var text = JSON.stringify(snapshot()), previousRev = revision;
        var written = checkedMeta(await call('upload', text, previousRev));
        if (!current()) return;
        check(written.revision === previousRev + 1 && written.sha256 === await checksum(text), 'damaged_save');
        if (!current()) return;
        revision = written.revision; preview = confirm = null;
        message = '备份成功，云端已保存第 '+revision+' 版。';
      } else if (op === 'commit') {
        check(saved && intention === 'restore');
        if (!saved.local) {
          var fresh = checkedMeta(await call('meta'));
          if (!current()) return;
          check(fresh.revision === saved.rev && fresh.sha256 === saved.hash,'revision_conflict');
        }
        check(current() && saved.localVersion === localVersion(),'local_changed');
        check(game.apply(validate(saved.save)), 'write_failed');
        preview = confirm = null;
        message = '恢复完成。已在本机保留恢复前的存档。';
      }
    } catch (err) {
      if (!current()) return;
      var key = err.message;
      if (op==='register' && registration && registration.active() && !account) {
        registration.rejected(key); return;
      }
      failed = true;
      if (key === 'session_expired' || key === 'invalid_login') forget();
      if (key === 'revision_conflict' || key === 'damaged_save' || op === 'first' || op === 'put') revision = null;
      if (op.indexOf('profile')===0) profileRev=null;
      if (op.indexOf('feed')===0) feed.clearTask();
      resetScreen();
      message = op === 'logout' ? '已从本机退出。服务暂不可用，远端登录会在到期后失效。' : errors[key] || errors.unavailable;
    } finally {
      if (current()) { busy = ''; draw(); }
    }
  }
  function close() {
    if (!panel) return false;
    if (registration && registration.active()) return registration.back();
    registration=null;
    if (offBack) { offBack(); offBack = null; }
    if (behind) {
      if (!behind.inert) behind.root.removeAttribute('inert');
      if (behind.hidden===null) behind.root.removeAttribute('aria-hidden');
      else behind.root.setAttribute('aria-hidden',behind.hidden);
      behind=null;
    }
    if(points)points.reset();
    ++epoch; panel.remove(); panel = null; game = null; resetScreen(); feed.reset(); busy = message = ''; failed = false;
    document.removeEventListener('keydown', keys);
    if (trigger && trigger.isConnected) trigger.focus({preventScroll:true});
    trigger = null;
    return true;
  }
  function keys(e) {
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    if (registration && registration.active()) return;
    if (e.key === 'Tab' && panel) {
      var nodes=panel.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled),summary');
      if (!nodes.length) return;
      if (e.shiftKey && document.activeElement===nodes[0]) { e.preventDefault(); nodes[nodes.length-1].focus(); }
      else if (!e.shiftKey && document.activeElement===nodes[nodes.length-1]) { e.preventDefault(); nodes[0].focus(); }
    }
  }
  function open(api,section) {
    if (registration && registration.active()) return;
    close(); game = api; screen=game?'cards':points&&section==='points'?'points':'privacy'; trigger = document.activeElement;
    var title=game?'抽卡云存档':'测试账号与隐私';
    panel = document.createElement('div'); panel.id = 'cardBackup';
    panel.innerHTML = '<section class="cs-panel" role="dialog" aria-label="'+title+'" aria-modal="true">'+
      '<header><h3>'+title+'</h3><button type="button" aria-label="关闭云存档" data-card-close>×</button></header>'+
      '<div class="cs-view"></div><p class="cs-status" role="status"></p>'+
      '<small>私有试验 · 只手动备份。聊天、密钥和其他游戏进度不参与备份。</small></section>';
    panel.onclick = function (e) {
      if (e.target === panel || e.target.closest('[data-card-close]')) { close(); return; }
      var btn = e.target.closest('[data-card-op]');
      if (btn) run(btn.dataset.cardOp);
    };
    panel.oninput = panel.onchange = function (e) {
      if (screen==='feed' && account) feed.filter(e.target);
    };
    panel.onsubmit = function (e) {
      e.preventDefault();
      var form = e.target, name = form.elements.account.value.trim(), password = form.elements.password.value;
      if (!/^test-[a-z0-9][a-z0-9-]{1,23}$/.test(name) || password.length < 12) {
        panel.querySelector('.cs-status').setAttribute('data-failed','');
        panel.querySelector('.cs-status').textContent = errors.invalid_login_format; return;
      }
      var credentials={account:name,password:password};
      form.elements.password.value = '';
      run('login',credentials);
    };
    document.body.appendChild(panel); document.addEventListener('keydown',keys);
    if (w.BackDispatcher && !offBack) offBack = w.BackDispatcher.register('card-backup', function () {
      if (!panel) return false;
      var node = panel.isConnected ? panel : (document.querySelector('.registration-page') || panel);
      var z = 0;
      try { z = parseInt(w.getComputedStyle(node).zIndex || '0', 10) || 0; } catch (eZ) { z = 0; }
      if (w.LayerStack && w.LayerStack.topZAbove && w.LayerStack.topZAbove(z)) return false;
      return close();
    }, 10600);
    draw(); panel.querySelector('[data-card-close]').focus({preventScroll:true});
    var page=document.getElementById('page'), root=page && page.parentElement;
    if (root && root!==document.body) {
      behind={root:root,hidden:root.getAttribute('aria-hidden'),inert:root.hasAttribute('inert')};
      root.setAttribute('aria-hidden','true'); root.setAttribute('inert','');
    }
    if (account) { privacy.retry(); run(screen==='cards'?'refresh':screen); }
  }
  w.CardBackup = {open:open,close:close};
  if(points)w.CardBackup.openPoints=function(){open(null,'points');};
})(window);
