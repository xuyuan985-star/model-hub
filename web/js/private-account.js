/* No registration, session or telemetry unless the isolated card bridge is explicitly provisioned. */
(function (w) {
  'use strict';
  var VERSION = 'online-v1';
  var MODELS = {'minimax-m4':'MiniMax M4', 'glm-5.4':'GLM-5.4',
    'deepseek-v4.1-flash-1214':'DeepSeek V4.1 Flash 1214', 'deepseek-v4.1-flash-eco':'DeepSeek V4.1 Flash Eco'};
  var THEMES = {auto:'跟随系统',light:'浅色',dark:'深色'};
  function requireValue(ok, reason) { if (!ok) throw Error(reason || 'invalid_profile'); }
  function profile(v) {
    requireValue(v && typeof v === 'object' && !Array.isArray(v) &&
      Object.keys(v).sort().join(',') === 'currency,textModel,theme' &&
      typeof v.theme === 'string' && Object.keys(THEMES).includes(v.theme) &&
      ['USD','CNY'].includes(v.currency) && typeof v.textModel === 'string' && Object.keys(MODELS).includes(v.textModel));
    return {theme:v.theme,currency:v.currency,textModel:v.textModel};
  }
  function summary(v, title) {
    v = profile(v);
    return '<section class="cs-summary cs-prefs"><h4>'+w.Core.esc(title)+'</h4><b>'+THEMES[v.theme]+'</b>'+
      '<span>'+(v.currency==='CNY'?'人民币 · CNY':'美元 · USD')+'</span><span>'+MODELS[v.textModel]+'</span></section>';
  }
  function local() {
    var cfg = w.Core.settings;
    return profile({theme:cfg.theme,currency:cfg.currency,textModel:w.Chat && w.Chat.trialPreference && w.Chat.trialPreference()});
  }
  function previous() {
    try { return profile(w.Core.settings.beforePrivateRestore); } catch (ignored) { return null; }
  }
  function apply(v) {
    var before = local(), next = profile(v);
    requireValue(w.Chat && w.Chat.canRestorePreference && w.Chat.canRestorePreference(), 'model_busy');
    // All three choices and the previous safe projection are committed in the same atomic settings write.
    requireValue(w.Core.saveSettings({theme:next.theme,currency:next.currency,trialTextModel:next.textModel,
      beforePrivateRestore:before}), 'write_failed');
  }
  function terms() {
    return '<h2>注册和登录所必需</h2><p>仅供邀请测试。服务器保留账号名、昵称、创建时间、同意的条款版本、随机盐和密码的不可逆校验值，直至测试账号清理。不要填写真实姓名、手机号或邮箱。邀请码用摘要核验，使用或撤销后删除，过期后清理。</p>'+
      '<p>会话只在本机内存中使用。服务端保存会话摘要、所属账号和到期时间，30 分钟失效，退出或撤销时删除。注册不附赠模型额度，不接入短信或真实账号。</p>'+
      '<h2>在线统计完全自愿</h2><p>在隐私设置中另外开启后，当前登录在前台约每 90 秒发送一次统计版本与同意版本号。服务端使用现有会话和接收时间，只保留每个参与会话最近一次时间。只统计近 5 分钟，超时不计入，运行中每 15 秒清理。其他设备要单独开启。</p>'+
      '<p>账号的授权状态与版本用于阻止旧请求。可在「我的 → 设置 → 测试账号与隐私」撤回。服务端确认后会清除所有设备的授权和活动时间。本机离线时先停发，联网回到前台或下次登录同一账号时重试。同步前其他设备仍可能上报。</p>'+
      '<h2>手动备份</h2><p>抽卡只上传等级、经验、货币、卡包与图鉴、开包记录和计数、保底及抽卡偏好。偏好备份只上传主题、显示币种和内测文字模型。两者单独操作，各保留最新一份、版本、摘要和时间，直至覆盖或清理测试账号。恢复前的副本只留在本机，下一次恢复时替换。</p>'+
      '<h2>目录与提醒</h2><p>手动查看试验目录时，本机缓存最近两版目录，不含账号资料。仅在你确认创建备份提醒后，服务端暂存所属账号、随机提醒编号、备份类型和到期时间，供同账号查看。标为已读或撤销时删除，5 分钟后失效，运行中每 15 秒清理。不发送消息、屏幕内容或设备指令。</p>'+
      (w.PointWallet?'<h2>积分试验</h2><p>仅在你进入积分页或主动参与时使用账号记录余额。每次操作记录编号、时间、类型、结算状态、积分变动、预留积分、模拟用量和请求摘要，用于防重和核账。数字挑战只提交题号和选项位置，题目在结算或过期清理时删除。明细保留到清理测试账号，限该账号及有数据库维护权限的测试运维人员查看。没有真实计费。可选在线统计独立关闭。</p>':'')+
      '<h2>谁能查看</h2><p>同一测试账号可查看自己的备份。授权管理员页面仅显示账号名、昵称、创建时间、状态和已授权的近期活动时间。管理访问只审计时间、操作类别及结果，保留 7 天。服务运维人员负责清理测试数据。</p>'+
      '<p>不采集设备标识、位置、聊天、模型密钥或其他游戏存档。不开统计也能注册、登录和备份。此说明用于私有试验，尚未完成正式合规审核。</p>';
  }
  function notice() {
    return '<details class="cs-notice"><summary>查看完整说明 · 测试草案</summary>'+
      terms().replace(/<(\/?)h2>/g,'<$1h4>')+'</details>';
  }
  function create(native, call, changed) {
    var user='', stats=null, timer=0, serial=0, withdrawing=null;
    var revoked=false, permitted=false, sending=false, nativeActive=true;
    function front() {
      return nativeActive && !document.hidden && (!native.foreground || native.foreground());
    }
    function reachable() { return navigator.onLine !== false && front(); }
    function pending() {
      if (!user) return false;
      try { return revoked || !!(native.withdrawalPending && native.withdrawalPending(user)); }
      catch (ignored) { return true; }
    }
    function known(data) {
      return data && data.version===VERSION && Number.isSafeInteger(data.revision) && data.revision>0 &&
        typeof data.granted==='boolean' && typeof data.here==='boolean';
    }
    function halt() {
      ++serial;
      clearTimeout(timer); timer=0; sending=false;
    }
    function reset() {
      halt(); user=''; stats=null; permitted=false; revoked=false; withdrawing=null;
    }
    function fail(key) {
      if (key === 'session_expired') { reset(); changed('session_expired'); return; }
      permitted=false;
      if (key === 'stats_inactive' || key === 'stats_changed') stats=null;
      changed(key);
    }
    function maySend() { return user && permitted && known(stats) && stats.here && stats.granted && !pending(); }
    function body() { return JSON.stringify({version:VERSION,revision:stats.revision}); }
    async function pulse() {
      if (!maySend() || !reachable() || sending || timer) return;
      var tag = serial;
      sending=true;
      try {
        var r = await call('pulse',body());
        if (tag===serial && maySend() && reachable() && r.ok===true) {
          timer=setTimeout(function () { timer=0; pulse(); },90000);
        }
      } catch (e) {
        if (tag===serial && front()) fail(e.message);
      } finally { if (tag===serial) sending=false; }
    }
    function syncOff() {
      if (!user || !pending()) return Promise.resolve();
      if (withdrawing) return withdrawing;
      if (!reachable()) return Promise.reject(Error('withdraw_pending'));
      var owner=user, tag=serial;
      withdrawing=call('withdraw').then(function (data) {
        if (user !== owner || tag!==serial) return;
        requireValue(data.granted===false, 'withdraw_pending');
        revoked=false; stats=known(data)?data:null;
        changed('withdrawn');
      }).finally(function () { if (tag===serial) withdrawing=null; });
      return withdrawing;
    }
    function resume() {
      if (!user || !reachable()) return;
      if (pending()) {
        syncOff().catch(function (err) { if (err.message==='session_expired') fail(err.message); });
      } else pulse();
    }
    function visibility() {
      if (!reachable()) { halt(); withdrawing=null; }
      else resume();
    }
    w.__privateForeground = function (value) { nativeActive=value===true; visibility(); };
    document.addEventListener('visibilitychange', visibility);
    w.addEventListener('offline',visibility);
    w.addEventListener('online',resume);
    async function start(reply) {
      reset(); user=reply.account;
      stats=known(reply.stats)?reply.stats:null;
      if (pending()) {
        revoked=true;
        try { await syncOff(); } catch (e) { if (e.message==='session_expired') throw e; }
      }
    }
    async function change(op) {
      if (op==='privacyOff') {
        halt(); permitted=false; revoked=true; withdrawing=null;
        var written=native.markWithdrawal && native.markWithdrawal(user);
        try { await syncOff(); }
        catch (e) {
          if (e.message==='session_expired') throw e;
          throw Error(written?'withdraw_pending':'withdraw_unsaved');
        }
        return '已撤回统计，服务端已清除该账号的近期活动时间。';
      }
      if (pending()) {
        await syncOff();
        return '已同步撤回。';
      }
      if (op==='privacyRefresh') {
        var fresh=await call('stats');
        stats=known(fresh)?fresh:null;
        if (!stats || !stats.here || !stats.granted) { permitted=false; halt(); }
        return '';
      }
      requireValue(op==='privacyOn' && known(stats) && reachable(), 'stats_inactive');
      var result=await call('consent',body());
      requireValue(known(result) && result.granted && result.here && !pending(), 'stats_inactive');
      stats=result; permitted=true; pulse();
      return '已为本次登录开启前台统计，可随时撤回。';
    }
    function controls(btn) {
      var enabled=maySend(), waiting=pending(), granted=stats && stats.granted;
      var status=waiting?'本机已停发，待同步撤回':!stats?'版本待核对 · 统计已关闭':
        enabled && reachable()?'本次登录已开启':granted?'本机未上报 · 账号已授权':'已关闭';
      var out='<section class="cs-consent"><h4>近 5 分钟在线统计 · 可选</h4><p class="cs-state">'+status+'</p>'+
        '<p>只在前台发送，服务端仅留最近活动时间。关闭后仍可登录和备份。</p>';
      if (waiting) out+=btn('privacyOff','重试同步撤回');
      else {
        if (!enabled && stats) out+=btn('privacyOn','同意并为本次登录开启');
        if (granted || !stats) out+=btn('privacyOff','撤回此账号所有设备的统计授权');
        if (!stats) out+=btn('privacyRefresh','核对统计版本');
      }
      return out+'</section>'+notice();
    }
    return {version:VERSION, start:start, reset:reset, change:change, controls:controls,
      retry:resume,pending:pending,terms:terms,notice:notice,local:local,profile:profile,previous:previous,apply:apply,summary:summary};
  }
  w.PrivateAccount={create:create};
})(window);
