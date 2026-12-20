/* Opt-in staging view. A native/test host must inject a session-bound capability.
 * No endpoint, token, storage, network fallback or production bridge lives here. */
(function (w) {
  'use strict';
  var active = null;
  function mount(page) {
    var host = w.LingdaRoomPilotHost;
    if (!host || host.enabled !== true || typeof host.session !== 'function' ||
        typeof host.join !== 'function' || typeof host.exchange !== 'function') return;
    var epoch = host.session();
    if (!epoch) return;
    var wrap = document.createElement('section');
    wrap.className = 'lib-room-pilot';
    wrap.innerHTML = '<details><summary>好友房 · 本地联调</summary><form><label>房间类型 <select><option value="duel">模型对决</option><option value="brawl">电子斗蛐蛐</option></select></label><label>房间码 <input required maxlength="16" autocomplete="off"></label><button type="submit">加入房间</button><button type="button" disabled>重连</button><p role="status" aria-live="polite"></p></form></details>';
    page.appendChild(wrap);
    var form = wrap.querySelector('form'), input = form.querySelector('input');
    var choose = form.querySelector('select'), out = form.querySelector('[role=status]');
    var submit = form.querySelector('[type=submit]'), refresh = form.querySelector('[type=button]');
    var client = null, busy = false, room = '', roomGame = '';
    function current() { return active === wrap && wrap.isConnected && w.LingdaRoomPilotHost === host && host.session() === epoch; }
    function stale() { client=null; room=''; roomGame=''; input.value=''; out.textContent='账号已更换，请重新打开游戏大厅。'; refresh.disabled=true; submit.disabled=true; }
    function statuses(s) {
      out.textContent = '房间已连接 · 版本 ' + s.revision + (s.result ? ' · 已结算' : ' · 连接正常');
    }
    function matchesRoom() {
      return choose.value===roomGame && input.value.trim().toLowerCase()===room;
    }
    function edited() {
      if (!current()) { stale(); return; }
      if (client) out.textContent=matchesRoom()?'可重连查询当前房间。':'房间码或类型已变更，请加入新房间或恢复原信息后重连。';
    }
    input.addEventListener('input',edited);
    choose.addEventListener('change',edited);
    function setBusy(value) {
      busy=value;
      input.disabled=choose.disabled=value;
      var picker=wrap.querySelector('button.sel');
      if (picker) picker.disabled=value;
    }
    async function run(join) {
      if (!current()) { stale(); return; }
      if (busy) return;
      if (!join && !matchesRoom()) { edited(); return; }
      var game = join ? choose.value : roomGame;
      var code = join ? input.value.trim().toLowerCase() : room;
      if (!/^[a-f0-9]{12}$/.test(code)) { out.textContent='请输入有效房间码。'; return; }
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
    active=wrap;
    form.addEventListener('submit',function(event){event.preventDefault();run(true);});
    refresh.addEventListener('click',function(){if(client)run(false);});
  }
  w.GameRoomPilotView={mount:mount};
})(window);
