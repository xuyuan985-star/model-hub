/* Public game menus can explain availability without granting a room capability.
 * Only a session-bound host can join or exchange a room snapshot. */
(function (w) {
  'use strict';
  var dialog = null;
  function roomHost() {
    var host = w.LingdaRoomPilotHost;
    if (!host || host.enabled !== true || typeof host.session !== 'function' ||
        typeof host.join !== 'function' || typeof host.exchange !== 'function') return null;
    return host;
  }
  function close() {
    if (!dialog) return false;
    dialog.close();
    dialog.remove();
    dialog = null;
    return true;
  }
  function open(game) {
    if (dialog || (game !== 'duel' && game !== 'brawl')) return;
    var host = roomHost(), epoch = host && host.session();
    dialog = document.createElement('dialog');
    dialog.className = 'friend-room';
    dialog.setAttribute('aria-labelledby','friendRoomTitle');
    dialog.innerHTML = '<section><header><h2 id="friendRoomTitle">'+
      (game === 'duel' ? '模型对决' : '电子斗蛐蛐')+' · 好友房</h2>'+
      '<button type="button" aria-label="关闭好友房">×</button></header>'+
      '<h3>创建房间与邀请</h3><p>当前版本暂不支持建房或发送邀请。</p>'+
      '<h3>输入房间码</h3><div class="friend-join"></div></section>';
    var join = dialog.querySelector('.friend-join');
    if (epoch) {
      join.innerHTML = '<p>请向好友索取这款游戏的房间码。</p>';
      bind(join, host, epoch, game);
    } else {
      join.innerHTML = '<p role="status"></p>';
      join.firstChild.textContent = host ?
        '请先到「我的 → 登录 / 注册」登录，再回到这里加入房间。' :
        '好友房服务尚未接入。请到「我的 → 设置 → 版本更新」检查新版。';
    }
    dialog.querySelector('header button').onclick = close;
    dialog.oncancel = function (e) { e.preventDefault(); close(); };
    dialog.onclick = function (e) { if (e.target === dialog) close(); };
    document.body.appendChild(dialog);
    dialog.showModal();
  }
  function mount(page) {
    var host = roomHost(), epoch = host && host.session();
    if (!epoch) return;
    var wrap = document.createElement('section');
    wrap.className = 'lib-room-pilot';
    wrap.innerHTML = '<details><summary>好友房 · 本地联调</summary></details>';
    bind(wrap.firstChild, host, epoch);
    page.appendChild(wrap);
  }
  function bind(wrap, host, epoch, fixedGame) {
    wrap.insertAdjacentHTML('beforeend','<form>'+
      (fixedGame ? '' : '<label>房间类型 <select><option value="duel">模型对决</option><option value="brawl">电子斗蛐蛐</option></select></label>')+
      '<input aria-label="房间码" placeholder="12 位房间码" required maxlength="16" autocomplete="off" autocapitalize="none" spellcheck="false" enterkeyhint="go">'+
      '<button type="submit">加入房间</button><button type="button" disabled>重连</button><p role="status" aria-live="polite"></p></form>');
    var form = wrap.querySelector('form'), input = form.querySelector('input');
    var choose = form.querySelector('select'), out = form.querySelector('[role=status]');
    var submit = form.querySelector('[type=submit]'), refresh = form.querySelector('[type=button]');
    var client = null, busy = false, room = '', roomGame = '';
    function current() { return wrap.isConnected && roomHost() === host && host.session() === epoch; }
    function stale() { client=null; room=''; roomGame=''; input.value=''; out.textContent='账号已更换，请重新打开游戏大厅。'; refresh.disabled=true; submit.disabled=true; }
    function statuses(s) {
      out.textContent = '房间已连接 · 版本 ' + s.revision + (s.result ? ' · 已结算' : ' · 连接正常');
    }
    function matchesRoom() {
      return (fixedGame || choose.value)===roomGame && input.value.trim().toLowerCase()===room;
    }
    function edited() {
      if (!current()) { stale(); return; }
      if (client) out.textContent=matchesRoom()?'可重连查询当前房间。':'房间码或类型已变更，请加入新房间或恢复原信息后重连。';
    }
    input.addEventListener('input',edited);
    if (choose) choose.addEventListener('change',edited);
    function setBusy(value) {
      busy=value;
      input.disabled=value;
      if (choose) choose.disabled=value;
      var picker=wrap.querySelector('button.sel');
      if (picker) picker.disabled=value;
    }
    async function run(join) {
      if (!current()) { stale(); return; }
      if (busy) return;
      if (!join && !matchesRoom()) { edited(); return; }
      var game = join ? (fixedGame || choose.value) : roomGame;
      var code = join ? input.value.trim().toLowerCase() : room;
      if (!/^[a-f0-9]{12}$/.test(code)) { out.textContent='请输入 12 位房间码，仅含数字和字母 A–F。'; return; }
      setBusy(true); submit.disabled=refresh.disabled=true; out.textContent='正在连接…';
      try {
        if (join) {
          // Remember the attempted room before joining. A lost reply is reconciled
          // by a read-only resume; no automatic retry of the join mutation.
          room=code; roomGame=game;
          client=w.GameRoomClient.connect(game,code,async function(req) {
            if (!current()) throw Error('account_changed');
            var result=await host.exchange(epoch,req);
            if (!current()) throw Error('account_changed');
            return result;
          });
          await host.join(epoch,game,code);
          if (!current()) { stale(); return; }
        }
        var snap=await client.resume();
        if (current()) statuses(snap); else stale();
      } catch (_) {
        if (current()) out.textContent='连接未确认。可点重连查询，不会自动重复加入。';
        else stale();
      } finally {
        setBusy(false);
        if (current()) { submit.disabled=false; refresh.disabled=!client; }
      }
    }
    form.addEventListener('submit',function(event){event.preventDefault();run(true);});
    refresh.addEventListener('click',function(){if(client)run(false);});
  }
  w.GameRoomPilotView={mount:mount,open:open,close:close};
})(window);
