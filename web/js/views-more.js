/* views-more.js — 「我的」、账户余额、版本更新卡片、AA 官方接口卡片、赞赏页。ES2019。 */
(function (w) {
  'use strict';
  var C = w.Core, U = w.Usage, X = w.Extra, esc = C.esc;
  var $ = function (s, r) { return (r || document).querySelector(s); };

  function fmtNum(v, d) { return v == null ? '—' : (+v).toFixed(d == null ? 1 : d); }

  function winRow(label, wobj) {
    if (!wobj || typeof wobj !== 'object' || !(wobj.cap > 0)) return '';
    var pct = Math.min(100, Math.round(100 * wobj.used / wobj.cap)), left = 100 - pct;
    var reset = wobj.resetAt ? (wobj.resetAt > 1e12 ? wobj.resetAt : wobj.resetAt * 1000) - Date.now() : 0;
    var rs = reset > 0 ? ' · ' + (reset > 864e5 ? Math.floor(reset / 864e5) + ' 天后重置'
      : reset > 36e5 ? Math.floor(reset / 36e5) + ' 小时后重置'
      : Math.max(1, Math.round(reset / 6e4)) + ' 分钟后重置') : '';
    return '<div class="kv"><span>' + label + '</span><span class="' + (left < 10 ? 'bad' : '') + '">剩余 ' + left + '%' + esc(rs) + '</span></div>';
  }
  function daysLeft(iso) {
    var t = Date.parse(iso); if (isNaN(t)) return String(iso);
    var d = Math.ceil((t - Date.now()) / 864e5);
    return d > 0 ? '还剩 ' + d + ' 天' : '今天到期';
  }

  w.registerMoreViews = function (A) {
    var page = A.page, toast = A.toast, openSheet = A.openSheet, closeSheet = A.closeSheet;
    var confirmSheet = A.confirmSheet, render = A.render, go = A.go, pickDlg = A.pickDlg;
    var DEPTH = { mine: 0, update: 1, aasrc: 1, storage: 1, thanks: 1 };
    var lastTab = '';
    function navCls(tab) {
      if (lastTab === tab) return '';   // 同一视图的刷新（后台数据回来、勾选变更）不重播
      var d = DEPTH[tab], p = DEPTH[lastTab];
      lastTab = tab;
      if (d === undefined || p === undefined) return ' sp-nav sp-fade';
      if (d > p) return ' sp-nav sp-push-in';
      if (d < p) return ' sp-nav sp-push-back';
      return ' sp-nav sp-fade';
    }

    function action(id, icon, label, valHtml) {
      return '<button type="button" class="un-row mine-action" id="' + id + '">' + w.LingdaIcon(icon) +
        '<span>' + label + '</span>' + (valHtml || '') + w.LingdaIcon('arrow') + '</button>';
    }
    var PRICE_PREFS = [
      { id: 'cur', name: '显示币种', opts: [['USD', '美元 $'], ['CNY', '人民币 ¥']], get: function () { return C.settings.currency || 'USD'; }, set: function (v) { return C.saveSettings({ currency: v }); } },
      { id: 'bl', name: '混合价比例', opts: [['1', '1 : 1'], ['3', '3 : 1'], ['5', '5 : 1'], ['10', '10 : 1']], get: function () { return String(C.settings.blend || 3); }, set: function (v) { return C.saveSettings({ blend: +v }); } }
    ];
    var DATA_ROUTE = { name: '数据抓取线路', opts: [['auto', '自动', '直连失败时使用国内镜像'], ['mirror', '仅国内镜像'], ['direct', '仅直连原站']], get: function () { return C.settings.dataRoute || 'auto'; } };
    function prefLabel(p) {
      var cur = p.get();
      var hit = p.opts.filter(function (o) { return o[0] === cur; })[0];
      return hit ? hit[1] : String(cur);
    }
    function priceSummary() { return PRICE_PREFS.map(prefLabel).join(' · '); }

    // ================= 额度 =================
    function customSheet() {
      openSheet('<div class="sp sp-sheet"><h2>添加其他平台</h2>' +
        '<label class="fld"><span>类型</span><select id="ck"><option value="newapi">中转站（One API / New API 一类）</option><option value="json">自定义 JSON 接口</option></select></label>' +
        '<label class="fld"><span>名称</span><input id="cn" placeholder="例如：我的中转站"></label>' +
        '<label class="fld"><span>网址</span><input id="cu" placeholder="https://xxx.com"></label><div id="cx"></div>' +
        '<div class="btns"><button class="btn main" id="cs">保存平台</button><button class="btn" id="cl">取消</button></div></div>', function () {
        function sync() {
          $('#cx').innerHTML = $('#ck').value === 'json'
            ? '<label class="fld"><span>查询路径</span><input id="cp" placeholder="/v1/user/balance"></label>' +
              '<label class="fld"><span>剩余额度路径</span><input id="cr" placeholder="data.balance"></label>' +
              '<label class="fld"><span>已用路径（可选）</span><input id="cd" placeholder="data.used"></label>' +
              '<label class="fld"><span>总额路径（可选）</span><input id="cm" placeholder="data.total"></label>' : '';
        }
        $('#ck').onchange = sync; sync(); $('#cl').onclick = closeSheet;
        $('#cs').onclick = function () {
          try {
            var p = U.fromForm({
              kind: $('#ck').value, name: $('#cn').value.trim(), baseUrl: $('#cu').value,
              path: $('#cp') && $('#cp').value, remainingPath: $('#cr') && $('#cr').value,
              usedPath: $('#cd') && $('#cd').value, limitPath: $('#cm') && $('#cm').value
            });
            U.custom.push(p); U.saveCustom(); closeSheet(); toast('已添加，现在可以填密钥了'); addKeySheet();
          } catch (e) { toast(e.message); }
        };
      });
    }

    function addKeySheet() {
      var opts = U.all().map(function (p) { return '<option value="' + esc(p.id) + '">' + esc(p.name) + '</option>'; }).join('');
      openSheet('<div class="sp sp-sheet"><h2>添加密钥</h2>' +
        '<label class="fld"><span>平台</span><select id="kp">' + opts + '<option value="__new">＋ 添加其他平台…</option></select></label>' +
        '<div id="kb"></div>' +
        '<label class="fld"><span>密钥</span><input id="kk" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="sk-..."></label>' +
        '<label class="fld"><span>备注（可选）</span><input id="kl" placeholder="我的主账号"></label>' +
        '<p class="sp-note" id="kn"></p>' +
        '<div class="btns"><button class="btn main" id="ks">保存并查询</button><button class="btn" id="cl">取消</button></div></div>', function () {
        function sync() {
          var v = $('#kp').value; if (v === '__new') { closeSheet(); customSheet(); return; }
          var p = U.get(v); $('#kn').textContent = p.note || '';
          $('#kb').innerHTML = '<label class="fld"><span>网址</span><input id="ku" value="' + esc(p.baseUrl || '') + '" placeholder="https://你的平台网址"></label>';
        }
        $('#kp').onchange = sync; sync(); $('#cl').onclick = closeSheet;
        $('#ks').onclick = function () {
          try {
            var p = U.get($('#kp').value);
            var a = U.addAccount({ providerId: p.id, label: $('#kl').value.trim(), baseUrl: $('#ku').value.trim() }, $('#kk').value);
            closeSheet(); toast('已保存，正在查询…');
            U.refreshAccount(a.id).then(function (r) { refreshBalances(); toast(r.ok ? '查询成功' : '查询失败：' + r.error); });
            refreshBalances();
          } catch (e) { toast(e.message); }
        };
      });
    }

    var pingState = {}; // acctId -> {ok, ms, grade, error}

    function acctUnit(a) {
      var p = U.get(a.providerId), r = U.results[a.id];
      return (r && r.unit) || (p && p.unit) || 'USD';
    }
    function acctMoney(a, v) {
      var sym = acctUnit(a) === 'CNY' ? '¥' : '$';
      return v == null ? '—' : sym + (+v).toFixed(v >= 100 ? 0 : 2);
    }

    /** 账号详情（点开紧凑行后弹出）：完整指标 + 查询 / 测速 / 删除 */
    function acctSheet(a, keepTop) {
      var p = U.get(a.providerId), r = U.results[a.id], f = r && r.ok ? r.fields : null;
      var pg = pingState[a.id];
      var html = '<div class="sp sp-sheet"><h2>' + esc(a.label || (p ? p.name : '未知')) + '</h2>' +
        '<p class="sp-sub">' + esc(p ? p.name : a.providerId) + ' · ' + esc(acctUnit(a)) + '</p>';
      if (f) {
        html += (f.remaining != null ? '<div class="big ' + (f.limit && f.remaining / f.limit < 0.1 ? 'bad' : 'good') + '">' + acctMoney(a, f.remaining) + '<small class="mut" style="font:400 12px var(--sans)"> 剩余</small></div>' : '') +
          (f.limit != null ? '<div class="kv"><span>总额度</span><span>' + acctMoney(a, f.limit) + '</span></div>' : '') +
          (f.used != null ? '<div class="kv"><span>已使用</span><span>' + acctMoney(a, f.used) + '</span></div>' : '') +
          (f.granted != null ? '<div class="kv"><span>赠送余额</span><span>' + acctMoney(a, f.granted) + '</span></div>' : '') +
          (f.topped != null ? '<div class="kv"><span>充值余额</span><span>' + acctMoney(a, f.topped) + '</span></div>' : '') +
          (f.free != null ? '<div class="kv"><span>免费额度</span><span>' + acctMoney(a, f.free) + '</span></div>' : '') +
          winRow('5 小时窗口', f.w5) + winRow('每周窗口', f.w7) +
          (f.periodEnd ? '<div class="kv"><span>本期结束</span><span>' + esc(daysLeft(f.periodEnd)) + '</span></div>' : '') +
          (f.plan != null ? '<div class="kv"><span>套餐</span><span>' + esc(f.plan) + (f.status ? '（' + esc(f.status) + '）' : '') + '</span></div>' : '') +
          '<div class="acct-meta">' + C.ago(r.at) + '查询' + (f.limit != null && f.limit > 1e6 ? ' · 额度极大，通常为不限额' : '') + '</div>';
      } else if (r) {
        html += '<p class="sp-note bad">' + esc(r.error) + '</p>';
      } else {
        html += '<p class="sp-note">尚未查询</p>';
      }
      if (pg) {
        html += '<div class="ping-tag">' + (pg.ok
          ? '<span class="tag good">延迟 ' + pg.ms + 'ms · ' + esc(pg.grade) + '</span>'
          : '<span class="tag zhu">' + esc(pg.error || '测速失败') + (pg.ms ? ' (' + pg.ms + 'ms)' : '') + '</span>') + '</div>';
      }
      html += '<div class="btns">' +
        '<button class="btn sm main" data-q="' + a.id + '">查询额度</button>' +
        '<button class="btn sm" data-chat-acct="' + a.id + '">用于 AI 工作</button>' +
        '<button class="btn sm" data-p="' + a.id + '">测速</button>' +
        '<button class="btn sm" data-d="' + a.id + '">删除</button></div></div>';
      openSheet(html, function (el) {
        bindUsage(el, function () {
          var nx = U.accounts.filter(function (x) { return x.id === a.id; })[0];
          if (nx) acctSheet(nx);
        });
        if (keepTop) el.scrollTop = keepTop;
      });
    }

    function isLowBalance(alert) { return /^余额偏低/.test(alert.msg); }
    function usageSummary() {
      if (!U.accounts.length) return '';
      var alerts = w.Tools ? w.Tools.alerts() : [];
      var low = alerts.some(isLowBalance);
      var text = U.accounts.length + ' 个账号' + (low ? ' · 余额偏低' : alerts.length ? ' · 有提醒' : '');
      return '<em class="mine-pref-val' + (alerts.length ? ' has-alert' : '') + '">' + text + '</em>';
    }
    function usageHtml() {
      var info = U.accounts, html = '';
      var addAttrs = 'id="add" data-add-quota';
      var reminder = '<div class="list boxed quota-reminder">' + action('mineAlert', 'bell', '低余额提醒') + '</div>';
      var alerts = w.Tools ? w.Tools.alerts() : [];
      if (alerts.length) {
        html += '<div class="alert-bar"><b>额度提醒：</b>' + alerts.map(function (x) { return esc(x.name) + ' ' + esc(x.msg); }).join('；') + '</div>';
      }
      if (!info.length) {
        html += '<button class="mine-balance" ' + addAttrs + '>' + w.LingdaIcon('key') +
          '<span><b>添加余额查询账号</b><small>与对话使用的密钥分开管理</small></span>' +
          w.LingdaIcon('arrow') + '</button>';
        return html + reminder;
      }
      html += '<div class="list boxed">' + info.map(function (a) {
        var p = U.get(a.providerId), r = U.results[a.id], f = r && r.ok ? r.fields : null;
        var pg = pingState[a.id];
        var left = f && f.limit > 0 ? Math.max(0, Math.round(100 * f.remaining / f.limit)) : null;
        var amt = f && f.remaining != null ? acctMoney(a, f.remaining) : (r ? '查询失败' : '未查询');
        var low = alerts.some(function (x) { return x.id === a.id && isLowBalance(x); });
        var cls = !f ? (r ? 'bad' : 'mut') : (low || (left != null && left < 10) ? 'bad' : 'good');
        // 失败态不在行内铺整句错误：右栏 flex:none 会把左侧账号名挤成 2 个字，详情留给弹层
        var sub = f ? (left != null ? '剩余 ' + left + '%' : '可用余额')
          : (r ? '点开看原因' : '点开可查询');
        var meta = (p ? p.name : a.providerId) + (pg && pg.ok ? ' · ' + pg.ms + 'ms' : '');
        return '<button class="un-row acct-row' + (!f ? (r ? ' is-err' : ' is-idle') : '') + '" data-acct="' + a.id + '">' +
          '<span class="acct-l"><b>' + esc(a.label || (p ? p.name : '未知')) + '</b><small>' + esc(meta) + '</small></span>' +
          '<span class="acct-r"><b class="' + cls + '">' + esc(amt) + '</b><small>' + sub + '</small></span></button>';
      }).join('') + '</div>';
      html += '<div class="pad"><div class="btns"><button class="btn sm main" ' + addAttrs + '>添加查询账号</button>' +
        (info.length > 1 ? '<button class="btn sm" id="all">全部查询</button>' : '') + '</div></div>';
      return html + reminder;
    }
    function refreshBalances() {
      render();
      // 用量页是独立的路由，刷新底层「我的」后也要同步正在查看的账号。
      var box = $('.ld-usage-wrap .ld-quota-box');
      if (box) box.innerHTML = usageHtml();
    }
    function bindUsage(el, onDone) {
      el.onclick = function (e) {
        if (e.target.closest('#mineAlert')) return alertSheet();
        var q = e.target.getAttribute('data-q'), pBtn = e.target.getAttribute('data-p'), d = e.target.getAttribute('data-d');
        var ca = e.target.getAttribute('data-chat-acct');
        if (ca && w.Chat && w.Chat._internal && w.Chat._internal.useUsageAccount) {
          closeSheet();
          w.Chat.open();
          w.Chat._internal.useUsageAccount(ca);
          return;
        }
        var ac = e.target.closest('[data-acct]');
        if (ac) {
          var hit = U.accounts.filter(function (x) { return x.id === ac.getAttribute('data-acct'); })[0];
          if (hit) acctSheet(hit);
          return;
        }
        if (q) { e.target.textContent = '查询中…'; U.refreshAccount(q).then(function (r) { refreshBalances(); toast(r.ok ? '已查询' : '查询失败'); if (onDone) onDone(); }); }
        if (pBtn && w.Tools) {
          var acct = U.accounts.filter(function (x) { return x.id === pBtn; })[0];
          if (acct) {
            e.target.textContent = '测速中…';
            w.Tools.testLatency(acct).then(function (res) { pingState[pBtn] = res; refreshBalances(); toast(res.ok ? '延迟 ' + res.ms + 'ms' : (res.error || '测速失败')); if (onDone) onDone(); });
          }
        }
        if (d) confirmSheet('删除这个密钥？', '删除', function () { U.removeAccount(d); delete pingState[d]; refreshBalances(); toast('已删除'); });
        if (e.target.closest('[data-add-quota]')) addKeySheet();
        if (e.target.id === 'all') {
          U.accounts.reduce(function (p, a) { return p.then(function () { return U.refreshAccount(a.id); }); }, Promise.resolve())
            .then(function () { refreshBalances(); toast('已全部查询'); });
        }
      };
    }

    // ================= 更多 =================
    function mirrorSheet() {
      var list = (w.Update && w.Update.MIRRORS) || [];
      var cur = C.settings.updateMirror || 'auto';
      var custom = C.settings.customMirror || '';
      var html = '<div class="sp sp-sheet"><h2>国内下载镜像与线路</h2>' +
        '<p class="sp-sub">默认优先走中国境内可直接访问的加速镜像，无需梯子即可检查和下载更新，并自带 SHA-256 完整性校验。</p>' +
        '<label class="fld"><span>下载线路优先</span><select id="um">' +
        '<option value="auto"' + (cur === 'auto' ? ' selected' : '') + '>自动（国内加速镜像优先）</option>' +
        list.map(function (m) { return '<option value="' + esc(m.id) + '"' + (cur === m.id ? ' selected' : '') + '>' + esc(m.name) + '</option>'; }).join('') +
        '</select></label>' +
        '<label class="fld"><span>自定义镜像前缀（可选）</span><input id="ucm" value="' + esc(custom) + '" placeholder="例如：https://你的代理域名/"></label>' +
        '<div class="sec">线路连通测速</div><div id="mTest"><p class="sp-note">点下方按钮一键测试当前网络下各镜像的耗时</p></div>' +
        '<div class="btns"><button class="btn main" id="umSave">保存线路</button><button class="btn" id="umPing">测速</button><button class="btn" id="cl">关闭</button></div></div>';
      openSheet(html, function () {
        $('#cl').onclick = closeSheet;
        $('#umSave').onclick = function () {
          C.saveSettings({ updateMirror: $('#um').value, customMirror: $('#ucm').value.trim() });
          closeSheet(); upCard(); toast('已保存下载线路');
        };
        $('#umPing').onclick = function () {
          if (!w.Insights) return;
          $('#mTest').innerHTML = '<p class="sp-note">正在并发测速…</p>';
          var draw = function (rows) {
            rows.sort(function (a, b) { return (b.ok - a.ok) || (a.ms - b.ms); });
            var box = $('#mTest'); if (!box) return;
            box.innerHTML = rows.map(function (r) {
              return '<button class="m-row" data-pick="' + esc(r.id) + '"><span class="mn">' + esc(r.name) + '</span>' +
                '<span class="ms ' + (r.ok ? 'good' : 'bad') + '">' + (r.ok ? r.ms + ' ms' : esc(r.error || '不可用')) + '</span></button>';
            }).join('');
            box.onclick = function (e) {
              var b = e.target.closest('[data-pick]'); if (!b) return;
              $('#um').value = b.getAttribute('data-pick');
              toast('已选中该线路，点「保存线路」生效');
            };
          };
          w.Insights.testMirrors(draw).then(draw);
        };
      });
    }

    function updateProgress(Up) {
      var l = Up.latest, d = Up.dl || Up.record, h = '';
      if (l && l.newer && Up.hasDelta() && (!d || d.delta)) {
        var n = Up.bytes(), saved = (1 - n / l.apk.size) * 100;
        var upper = l.patches.length > 1 && !(d && d.matchedSize);
        h += '<div class="kv"><span>增量包' + (upper ? '上限' : '') + '</span><b>' + Up.formatBytes(n) + '</b></div>' +
          '<p class="dlmsg">完整包 ' + Up.formatBytes(l.apk.size) + '，节省' + (upper ? '至少 ' : '约 ') +
          (Math.floor(saved * 100) / 100) + '% 流量</p>';
      }
      if (d && !Up.ready) {
        h += '<div id="dlStatus"><div class="ptrack" role="progressbar" aria-label="下载进度"><i class="pfill"></i></div>' +
          '<p class="dlmsg" id="dlBytes"></p><p class="dlmsg" id="dlPhase"></p></div>';
      }
      if (Up.problem) {
        h += '<p class="sp-note" role="status">' + esc(Up.problem) + '</p>';
      } else if (Up.ready) {
        h += '<p class="sp-note">'+esc(Up.installDetail())+'</p>';
      } else if (Up.dl && !d.cacheOnly) {
        h += '<p class="sp-note">' + (d.notifications ? '点通知可查看或暂停下载。' :
          '系统通知已关闭，可回到这里查看进度。') + '系统限制后台运行时，进度会保留，回到这里可继续。</p>';
      }
      return h;
    }
    // Only mutate the meter between phase changes. Keep touch targets and keyboard focus stable.
    function syncDownload(Up) {
      var node=$('#dlStatus'), p=Up.progress();
      if(!node||!p)return;
      var track=node.querySelector('.ptrack');
      track.hidden=p.pct===null;
      if(!track.hidden){
        track.querySelector('i').style.transform='scaleX('+(p.pct/100)+')';
        track.setAttribute('aria-valuenow',p.pct);
      }
      var bytes=p.bytes+(p.pct==null?'':' · '+p.pct+'%');
      if($('#dlBytes').textContent!==bytes)$('#dlBytes').textContent=bytes;
      if($('#dlPhase').textContent!==p.label)$('#dlPhase').textContent=p.label;
    }
    function downloadAction(Up) {
      var d=Up.dl||Up.record;
      return '<button class="btn sm main" id="dl"' + (Up.locked() ? ' disabled' : '') + '>' + Up.action() + '</button>' +
        (Up.retryPending()?'<button class="btn sm" id="pauseUpdateRetry">暂停自动重试</button>':'')+
        ((Up.canDefer()||Up.installPhase==='exit')&&!Up.installing?
          '<button class="btn sm" id="deferUpdate">'+(Up.installPhase==='exit'?'取消退出后更新':'退出后更新')+'</button>':'')+
        (d && !Up.installing && !Up.submitted() && !Up.checking && d.phase!=='discarding'?
          '<button class="btn sm" id="discardUpdate">'+(Up.ready?'删除安装包':'取消下载')+'</button>':'');
    }
    function bindDownload(Up) {
      syncDownload(Up);
      if ($('#dl')) $('#dl').onclick = function () { if(Up.dl)Up.pause();else Up.start(); };
      if ($('#pauseUpdateRetry')) $('#pauseUpdateRetry').onclick=Up.pauseRetry;
      if ($('#discardUpdate')) $('#discardUpdate').onclick=Up.discard;
      if ($('#deferUpdate')) $('#deferUpdate').onclick=function(){
        var enabled=Up.installPhase!=='exit';
        if(Up.setExit(enabled))toast(enabled?'已安排退出后更新':'已取消安排，安装包已保留');
        else toast(Up.problem||'请重新核对更新');
      };
      if ($('#fullUpdate')) $('#fullUpdate').onclick = function () { Up.start(true); };
    }
    function privateUpdateCard(el, Up) {
      var l = Up.latest, locked = !!(Up.dl || Up.installing || Up.checking);
      var h = '<div class="kv"><span>当前版本</span><span>' + esc(Up.current()) + ' · ' +
        esc(String((C.info || {}).versionCode || '内测版')) + '</span></div>';
      if (l) h += '<div class="kv"><span>' + esc(l.via) + ' 更新</span><b>' + esc(l.tag) + ' · ' + l.versionCode + '</b></div>';
      if (Up.checking) h += '<p class="sp-note">正在检查内测清单…</p>';
      h += updateProgress(Up);
      if (l) h += '<div class="btns">' + downloadAction(Up) +
        (l.testFull&&!Up.dl&&!Up.record&&!Up.ready?'<button class="btn sm" id="fullUpdate">测试完整包</button>':'')+'</div>';
      el.innerHTML = h;
      bindDownload(Up);
      $('#trialCheck').disabled = $('#trialUsb').disabled = $('#trialLink').disabled = locked;
      $('#trialSource').hidden = !!(Up.dl || Up.ready || Up.installing || Up.record && (!Up.record.needSource || l.usb));
    }

    function upCard() {
      var el = $('#upcard'); if (!el) return;
      var Up = w.Update, v = Up.current(), l = Up.latest, d = Up.dl;
      var key=d&&[d.sha,d.phase,d.delta,d.matchedSize,d.cacheOnly,d.stopping,d.notifications,
        Up.problem,Up.checking,C.settings.updateMirror,Up.installPhase].join('|');
      if(key && el.dataset.meter===key && $('#dlStatus')){syncDownload(Up);return;}
      el.dataset.meter=key||'';
      if (Up.privateOnly) { privateUpdateCard(el, Up); return; }
      var pref = C.settings.updateMirror || 'auto';
      var prefName = pref === 'auto' ? '国内加速自动' : ((Up.MIRRORS || []).filter(function (m) { return m.id === pref; })[0] || { name: pref }).name;
      var statusTag = Up.checking ? '<span class="tag">检查中…</span>'
        : Up.ready ? '<span class="tag good">已下载 '+esc(l.tag)+'</span>'
        : l && l.newer ? '<span class="tag zhu">有新版 ' + esc(l.tag) + '</span>'
        : l && !Up.error ? '<span class="tag good">已是最新</span>' : '';
      var h = '<div class="kv"><span>当前版本</span><span>' + esc(v) + (C.info && C.info.versionCode ? ' (' + esc(String(C.info.versionCode)) + ')' : '') + (statusTag ? ' ' + statusTag : '') + '</span></div>' +
        '<div class="kv"><span>更新线路</span><span>' + esc(prefName) + (l && l.via ? ' · ' + esc(l.via) : '') + '</span></div>';
      h+='<p class="sp-note">发现匹配的增量包时自动下载，Wi-Fi 和移动网络均可用。下载完整包前会先确认。</p>';
      h += updateProgress(Up);
      if (!Up.checking && Up.error && !(l && l.newer)) h += '<p class="mut" style="margin-top:6px">' + esc(Up.error.message) + '</p>';
      h += '<div class="btns">' +
        (l && l.newer
          ? downloadAction(Up)
          : '<button class="btn sm" id="ck">检查更新</button>') +
        (Up.problem && Up.hasDelta() && !Up.ready && !d && !(Up.record&&Up.record.downloaded) ? '<button class="btn sm" id="fullUpdate">改下完整包</button>' : '') +
        '<button class="btn sm" id="mir">选择线路</button>' +
        (l && l.newer && l.apk ? '<button class="btn sm" id="cpUrl">复制链接</button>' : '') +
        (l && l.newer && l.notes ? '<button class="btn sm" id="rn">更新说明</button>' : '') +
        '</div>';
      el.innerHTML = h;
      if ($('#ck')) $('#ck').onclick = function () { toast('正在检查…'); Up.check().then(function (r) { upCard(); toast(r ? (r.newer ? '发现新版本 ' + r.tag : '已是最新') : '检查失败'); }); };
      if ($('#mir')) $('#mir').onclick = mirrorSheet;
      if ($('#cpUrl')) $('#cpUrl').onclick = function () {
        var u = Up.copyUrl(l.apk);
        if (u) { w.Native.copy(u); toast('已复制当前镜像下载地址'); }
      };
      if ($('#rn')) $('#rn').onclick = function () {
        openSheet('<div class="sp sp-sheet"><h2>更新说明 ' + esc(l.tag) + '</h2>' + X.notesHtml(l.notes) +
          '<div class="btns"><button class="btn" id="pg2">在浏览器打开</button><button class="btn" id="cl">关闭</button></div></div>', function () {
          $('#pg2').onclick = function () { w.Native.openUrl(l.page); };
          $('#cl').onclick = closeSheet;
        });
      };
      bindDownload(Up);
    }

    function aaCard() {
      var el = $('#aacard'); if (!el) return;
      var api = C.settings.aaMode === 'api', has = w.Native.hasSecret(w.AaApi.SECRET), s = C.sources.aa, rate = s.meta && s.meta.rate;
      var h = '<div class="kv"><span>AA 数据源</span><span>' + (api ? '官方接口' : '公开页面') + '</span></div>';
      if (api && rate && rate.remaining != null) h += '<div class="kv"><span>今日剩余请求</span><span>' + rate.remaining + ' / ' + (rate.limit || 100) + '</span></div>';
      if (api && s.error) h += '<p class="bad" style="margin-top:6px">' + esc(s.error.message) + '</p>';
      h += '<div class="btns"><button class="btn sm main" id="aak">' + (has ? '更换密钥' : '填官方密钥') + '</button>' +
        (has ? '<button class="btn sm" id="aam">' + (api ? '改用公开页面' : '改用官方接口') + '</button>' : '') + '</div>';
      el.innerHTML = h;
      $('#aak').onclick = function () {
        openSheet('<div class="sp sp-sheet"><h2>AA 官方密钥</h2><label class="fld"><span>密钥</span><input id="aav" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="免费，每天 100 次请求"></label>' +
          '<div class="btns"><button class="btn main" id="aas">保存并使用</button><button class="btn" id="aag">去获取密钥</button><button class="btn" id="cl">取消</button></div></div>', function () {
          $('#aag').onclick = function () { w.Native.openUrl(w.AaApi.KEY_PAGE); };
          $('#cl').onclick = closeSheet;
          $('#aas').onclick = function () {
            var v = $('#aav').value.trim(); if (!v) { toast('请粘贴密钥'); return; }
            if (!w.Native.setSecret(w.AaApi.SECRET, v)) { toast('密钥未能保存到安全存储'); return; }
            var prev = C.settings.aaMode; C.settings.aaMode = 'api'; C.saveSettings(); closeSheet(); toast('正在验证…');
            C.refresh('aa', true).then(function (ok) {
              if (ok) toast('已切换到官方接口');
              else { C.settings.aaMode = prev; C.saveSettings(); toast(s.error ? s.error.message : '验证失败'); w.Native.deleteSecret(w.AaApi.SECRET); }
              render();
            });
          };
        });
      };
      if ($('#aam')) $('#aam').onclick = function () {
        C.settings.aaMode = api ? 'scrape' : 'api'; C.saveSettings(); toast('正在刷新…');
        C.refresh('aa', true).then(function (ok) {
          if (!ok) { C.settings.aaMode = api ? 'api' : 'scrape'; C.saveSettings(); toast(s.error ? s.error.message : '刷新失败'); }
          else toast('已切换');
          render();
        });
      };
    }

    function subpageHeader(title, note) {
      return '<header class="ld-screen-hd"><button type="button" class="ld-screen-back" data-mine-back aria-label="返回">' +
        (w.AppRouter ? w.AppRouter.backIcon : '‹') + '</button><div class="sp-hd"><b>' + esc(title) + '</b>' +
        (note ? '<span>' + esc(note) + '</span>' : '') + '</div></header>';
    }
    page.addEventListener('click', function (e) {
      if (e.target.closest('[data-mine-back]')) w.BackDispatcher.back();
    });

    // 在账号页恢复偏好也会改变币种和主题。只更新当前值，保留滚动位置和弹层。
    function syncPrefs() {
      var language = $('#mineLanguageVal', page);
      if (language) language.textContent = C.settings.language === 'en' ? 'English' : '简体中文';
      var theme = $('#mineThemeVal', page);
      if (theme) theme.textContent = themeSummary();
      var price = $('#minePriceVal', page);
      if (price) price.textContent = priceSummary();
      var route = $('#pf_dr .mine-pref-val', page);
      if (route) route.textContent = prefLabel(DATA_ROUTE);
    }
    if (C.on) {
      C.on('settings', syncPrefs);
      C.on('mods', syncPrefs);
    }
    function priceSheet() {
      var html = '<div class="sp sp-sheet mine-prices"><h2>价格显示</h2>';
      PRICE_PREFS.forEach(function (p) {
        var hint = p.id === 'cur' ? '1 美元 ≈ ' + C.fxRate().toFixed(4) + ' 元，余额保留原币种。' : '按输入与输出的 Token 比例估算混合价。';
        html += '<div class="sec">' + p.name + '</div><div class="price-options" role="group" aria-label="' + p.name + '" id="pf_' + p.id + '">' +
          p.opts.map(function (o) {
            return '<button type="button" data-pv="' + o[0] + '" aria-pressed="' + (o[0] === p.get()) + '">' + o[1] + '</button>';
          }).join('') + '</div><p class="sp-sub">' + hint + '</p>';
      });
      openSheet(html + '<div class="btns"><button class="btn main" id="cl">完成</button></div></div>', function (el) {
        PRICE_PREFS.forEach(function (p) {
          var group = $('#pf_' + p.id, el);
          group.onclick = function (e) {
            var b = e.target.closest('[data-pv]');
            if (!b || b.dataset.pv === p.get()) return;
            if (!p.set(b.dataset.pv)) return toast('未能保存' + p.name + '，请检查存储空间后重试');
            group.querySelectorAll('[data-pv]').forEach(function (item) {
              item.setAttribute('aria-pressed', String(item === b));
            });
          };
        });
        $('#cl', el).onclick = closeSheet;
      });
    }

    function alertSheet() {
      var usd = C.settings.alertUsd, cny = C.settings.alertCny;
      openSheet('<div class="sp sp-sheet"><h2>低余额提醒</h2><p class="sp-sub">账户余额低于对应币种的金额时提醒。</p>' +
        '<label class="fld"><span>美元</span><input id="au" type="number" inputmode="decimal" min="0" step="any" required value="' + esc(usd == null ? 2 : usd) + '"></label>' +
        '<label class="fld"><span>人民币</span><input id="ac" type="number" inputmode="decimal" min="0" step="any" required value="' + esc(cny == null ? 10 : cny) + '"></label>' +
        '<div class="btns"><button class="btn main" id="saveAlert">保存</button><button class="btn" id="cl">取消</button></div></div>', function () {
        $('#cl').onclick = closeSheet;
        $('#saveAlert').onclick = function () {
          var au = $('#au'), ac = $('#ac');
          if (!au.checkValidity() || !ac.checkValidity()) return toast('请填写大于或等于 0 的金额');
          if (!C.saveSettings({ alertUsd: +au.value, alertCny: +ac.value })) return toast('未能保存提醒阈值，请检查存储空间后重试');
          closeSheet();
          refreshBalances();
          toast('已保存提醒阈值');
        };
      });
    }

    /** 版本更新 */
    function viewUpdate() {
      if (w.Update && w.Update.privateOnly) {
        page.innerHTML = '<div class="sp sp-page' + navCls('update') + '">' + subpageHeader('版本更新', '灵搭 · 内测') +
          '<div class="card" id="upcard"></div><div class="card" id="trialSource">' +
          '<label class="fld"><span>内测清单链接</span><input type="url" id="trialLink" autocomplete="off" spellcheck="false" placeholder="https://…/trial-update.json"></label>' +
          '<div class="btns"><button class="btn sm main" id="trialCheck">检查内测更新</button><button class="btn sm" id="trialUsb">检查 USB 增量</button></div>' +
          '<p class="sp-note">请联系开发者获取内测更新包或清单链接。USB 检查仅供连接电脑调试时使用。请保留原应用和数据。</p></div></div>';
        $('#trialCheck').onclick = function () { w.Update.checkPrivate($('#trialLink').value); };
        $('#trialUsb').onclick = function () { w.Update.checkPrivate('usb'); };
        w.Update.restorePrivate();
        upCard();
        return;
      }
      page.innerHTML = '<div class="sp sp-page' + navCls('update') + '">' + subpageHeader('版本更新', '检查新版本、选择国内镜像线路') +
        '<div class="card" id="upcard"></div>' +
        '</div>';
      upCard();
    }

    /** 数据源 */
    function viewAa() {
      page.innerHTML = '<div class="sp sp-page' + navCls('aasrc') + '">' + subpageHeader('数据源与线路') +
        '<div class="list boxed">' + action('pf_dr', 'retry', DATA_ROUTE.name, '<em class="mine-pref-val">' + esc(prefLabel(DATA_ROUTE)) + '</em>') + '</div>' +
        '<div class="card" id="aacard"></div></div>';
      $('#pf_dr').onclick = function () {
        pickDlg(DATA_ROUTE.name, DATA_ROUTE.opts, DATA_ROUTE.get(), function (v) {
          if (v === DATA_ROUTE.get()) return;
          if (!C.saveSettings({ dataRoute: v })) return toast('未能保存数据线路，请检查存储空间后重试');
          toast('已切换数据线路');
        }, 'sp');
      };
      aaCard();
    }

    /** 存储与备份 */
    function viewStorage() {
      var inf = C.info || {};
      var devStr = inf.device ? (esc(inf.device) + ' · Android ' + esc(inf.release || inf.sdk || '')) : '浏览器 / 非原生环境';
      page.innerHTML = '<div class="sp sp-page' + navCls('storage') + '">' + subpageHeader('存储与备份', '本机缓存占用与配置导出导入') +
        '<div class="card">' +
        '<div class="kv"><span>当前设备</span><span>' + devStr + '</span></div>' +
        '<div class="kv"><span>本地缓存占用</span><span>' + (w.Native.dataSize() / 1048576).toFixed(1) + ' MB</span></div>' +
        '<div class="btns"><button class="btn sm" id="rf">刷新全部数据</button><button class="btn sm" id="cfg">导出 / 导入配置</button><button class="btn sm" id="cc">清空缓存和密钥</button></div></div></div>';
      $('#rf').onclick = function () { toast('正在刷新…'); C.refreshAll(true).then(function (r) { toast(C.refreshMessage(r)); render(); }); };
      $('#cfg').onclick = function () {
        if (!w.Tools) return;
        var exported = w.Tools.exportConfig();
        openSheet('<div class="sp sp-sheet"><h2>配置导出 / 导入</h2><p class="sp-sub">包含自选模型、置顶平台、自定义额度接口与自定义套餐；不含任何 API 密钥。</p>' +
          '<textarea class="cfg-box" id="cfgTxt">' + esc(exported) + '</textarea>' +
          '<div class="btns"><button class="btn main" id="cfgCp">复制配置</button><button class="btn" id="cfgIm">按文本框内容导入</button><button class="btn" id="cl">关闭</button></div></div>', function () {
          $('#cfgCp').onclick = function () { w.Native.copy($('#cfgTxt').value); toast('已复制到剪贴板'); };
          $('#cfgIm').onclick = function () {
            try { w.Tools.importConfig($('#cfgTxt').value); closeSheet(); render(); toast('配置已导入'); }
            catch (e) { toast(e.message); }
          };
          $('#cl').onclick = closeSheet;
        });
      };
      $('#cc').onclick = function () { confirmSheet('清空所有缓存和密钥？', '清空', function () { w.Native.clearData('清空全部数据'); toast('已清空，请重新打开应用'); }); };
    }

    function publicPoolSheet() {
      function claimed(){return w.RewardCenter && w.RewardCenter.claimedXp ? w.RewardCenter.claimedXp() : 0;}
      var xp = claimed();
      var config = w.LingdaPublicPoolPreview || {};
      var auth = w.RegistrationPage;
      var preview = !auth.configured(), confirmed = preview && config.promo === 'confirmed';
      var pending = preview && config.promo === 'pending';
      function windowRow(label, item) {
        var known = item && Number.isSafeInteger(item.tokens) && item.tokens >= 0 &&
          Number.isFinite(item.remaining) && item.remaining >= 0 && item.remaining <= 100;
        return '<div class="kv"><span>' + label + '</span><span>' +
          (known ? '约 ' + item.tokens.toLocaleString('zh-CN') + ' token' : '待更新') + '</span></div>' +
          (known ? '<progress style="width:100%" aria-label="' + label + '" max="100" value="' +
            item.remaining + '"></progress>' : '');
      }
      openSheet('<div class="sp sp-sheet"><div class="pool-heading"><h2>公益 API 申请</h2>' +
        '<button id="ldPoolClose" type="button" aria-label="关闭">×</button></div>' +
        '<p class="sp-sub">所有参与者共用同一份额度</p><div class="card">' +
        windowRow('五小时额度', config.fiveHour) + windowRow('七天额度', config.sevenDay) +
        '</div><div class="card" id="ldPoolEligibility">' +
        '<div class="kv"><span>小游戏成就</span><span>' + xp + ' / 15 XP</span></div>' +
        '<div class="kv"><span>申领流量卡（推广）</span><span id="ldPoolPromoState">' +
          (confirmed ? '已确认' : pending ? '待确认' : '申领后由管理员确认') + '</span></div>' +
        '<button class="btn" id="ldPoolPromo">查看流量卡推广</button></div>' +
        '<p class="sp-note" id="ldPoolStatus" role="status" aria-live="polite"></p>' +
        '<div id="ldPoolActions"></div><p id="ldPoolCopyStatus" role="status" hidden></p></div>', function () {
          var status=$('#ldPoolStatus'), actions=$('#ldPoolActions'), promo=$('#ldPoolPromoState');
          var copyStatus=$('#ldPoolCopyStatus'), eligibility=$('#ldPoolEligibility');
          $('#ldPoolClose').onclick = closeSheet;
          $('#ldPoolPromo').onclick = function () {
            w.Native.openUrl('https://www.haokaxinyao.com/#/pages/sales_index/my_store?mall_id=PPz0PTlF3DIwX49AxPhqKg%3D%3D');
          };
          function button(id,label,action) {
            var el=document.createElement('button');
            el.className='btn'+(actions.querySelector('.btn')?'':' main');
            el.id=id;el.textContent=label;el.disabled=!action;el.onclick=action;
            actions.appendChild(el);
          }
          function login(){
            button('ldPoolLogin','登录 / 注册',function(){closeSheet();auth.showAccount();});
          }
          if(preview){
            status.textContent=(xp>=15||confirmed?'已符合申请条件。':'')+'此版本未配置账号服务，请使用已接入账号服务的版本。';
            button('ldPoolOffline','申请暂未开放',null);
            return;
          }
          if(!auth.saved()){
            status.textContent='登录灵搭账号后可提交申请、查看审核结果和领取公益 API。';
            login();return;
          }
          var scope=w.Native.roomSession&&w.Native.roomSession();
          if(!scope){
            status.textContent='当前版本暂不支持公益 API，请更新灵搭后重新登录。';
            return;
          }
          function refresh(){load('');}
          function offerCopy(item,field,label,value){
            var row=document.createElement('div');
            row.className='pool-field';
            var title=document.createElement('label'), box=document.createElement('div');
            var input=document.createElement('input'), copy=document.createElement('button');
            input.id='ldPoolValue'+field;
            input.readOnly=true;
            input.value=value;
            title.htmlFor=input.id;
            title.textContent=label;
            box.className='pool-box';
            copy.type='button';
            copy.id='ldPoolCopy'+field;
            copy.textContent='复制';
            copy.setAttribute('aria-label','复制 '+label);
            box.append(input,copy);
            row.append(title,box);
            actions.appendChild(row);
            copy.onclick=function(){
              var controls=actions.querySelectorAll('button');
              controls.forEach(function(b){b.disabled=true;});
              copyStatus.hidden=false;
              copyStatus.textContent='正在核对授权…';
              auth.copyPool(scope,item.binding,field,function(error){
                if(!status.isConnected)return;
                controls.forEach(function(b){b.disabled=false;});
                copyStatus.textContent=error||('已复制 '+label);
              });
            };
          }
          function load(route){
            if(!status.isConnected)return;
            actions.textContent='';
            copyStatus.hidden=true;
            status.hidden=false;
            status.textContent=route==='xp'?'本机 XP 已达标，正在领取…':route?'正在提交申请…':'正在查询申请状态…';
            auth.publicPool(scope,route,function(item,error){
              if(!status.isConnected)return;
              eligibility.hidden=!!item&&item.state==='active';
              if(error){
                status.textContent=error;
                if(!auth.saved())login();
              }else{
                promo.textContent=item.route==='promo'?(item.state==='pending'?'待确认':item.state==='active'?'已确认':'请重新确认'):'申领后由管理员确认';
                var eligible=claimed()>=15;
                if(!route&&eligible&&['none','pending','expired'].includes(item.state)){
                  status.textContent=item.autoXp?'已达标。点领取后才会提交资格，使用前还需自行选择模型。':'当前服务暂不支持按 XP 领取。';
                  if(item.autoXp)button('ldPoolApplyXp','使用 15 XP 资格领取',function(){load('xp');});
                  if(item.state!=='pending')button('ldPoolApplyPromo','已申领流量卡，提交审核',function(){load('promo');});
                }else if(item.state==='active'){
                  status.hidden=true;
                  status.textContent='';
                  offerCopy(item,'key','API Key','••••••••••••••••');
                  offerCopy(item,'base','固定 URL',item.base);
                }else if(item.state==='empty'){
                  status.textContent='本机 XP 已达标，暂时没有可发放的密钥。补充后请点领取，无需审核。';
                  if(eligible&&item.autoXp)button('ldPoolApplyXp','重新领取',function(){load('xp');});
                }else if(item.state==='pending'){
                  status.textContent=(item.route==='xp'?'游戏成就':'流量卡申领')+'申请已提交，待审核。审核通过后刷新即可使用。';
                }else if(item.state==='unavailable'){
                  status.textContent='已审核，授权配置暂不可用。请联系管理员核对后刷新。';
                }else if(item.state==='revoked'){
                  status.textContent='授权已撤销，请联系管理员。';
                }else{
                  var reason=item.state==='expired'?'授权已到期。':'';
                  status.textContent=reason+'在成就页领取徽章，满 15 XP 后回到这里直接领取。已申领推广流量卡也可提交审核。';
                  button('ldPoolApplyPromo','已申领流量卡，提交审核',function(){load('promo');});
                }
              }
              button('ldPoolRefresh','刷新',refresh);
            });
          }
          refresh();
        });
    }

    function themeMode() {
      try {
        var st = w.Core && w.Core.settings ? (typeof w.Core.settings === 'function' ? w.Core.settings() : w.Core.settings) : null;
        return (st && st.theme) || 'auto';
      } catch (e) { return 'auto'; }
    }
    function themeSummary() {
      var m = themeMode();
      var mt = { auto: '跟随系统', light: '浅色', dark: '深色' }[m] || '跟随系统';
      var skin = (w.Mods && w.Mods.enabledId) || '';
      var nm = '';
      if (skin && w.Mods.list) {
        var list = w.Mods.list();
        for (var i = 0; i < list.length; i++) if (list[i] && list[i].id === skin) { nm = list[i].name || skin; break; }
      }
      return nm ? (mt + ' · ' + nm) : mt;
    }
    function openLanguagePicker() {
      var current = w.I18n.lang();
      var items = [{ value: 'zh', label: '简体中文' }, { value: 'en', label: 'English' }];
      function choose(value) {
        if (value !== current && !w.I18n.set(value)) toast('未能保存语言设置，请检查存储空间后重试');
      }
      if (w.LayerStack && w.LayerStack.picker) {
        w.LayerStack.picker({ title: '语言', items: items, value: current, search: false, onPick: choose });
      } else {
        pickDlg('语言', items.map(function (it) { return [it.value, it.label]; }), current, choose, 'sp');
      }
    }
    function openThemePicker() {
      var m = themeMode();
      var skin = (w.Mods && w.Mods.enabledId) || '';
      var items = [
        { value: 'mode:auto', label: '跟随系统', sub: '随系统外观自动切换浅色与深色', group: '深浅模式', badge: m === 'auto' ? '当前' : '' },
        { value: 'mode:light', label: '浅色', sub: '明亮纸面，白天阅读更清晰', group: '深浅模式', badge: m === 'light' ? '当前' : '' },
        { value: 'mode:dark', label: '深色', sub: '暗色墨底，夜间更护眼', group: '深浅模式', badge: m === 'dark' ? '当前' : '' },
        { value: 'skin:', label: '默认 · 墨纸朱印', sub: '品牌朱砂与纸墨原色', group: '皮肤主题', badge: !skin ? '当前' : '' }
      ];
      if (w.Mods && w.Mods.list) {
        var list = w.Mods.list();
        for (var i = 0; i < list.length; i++) {
          var it = list[i];
          if (it && it.type === 'theme' && it.id) {
            items.push({ value: 'skin:' + it.id, label: it.name || it.id, sub: it.description || '', group: '皮肤主题', badge: skin === it.id ? '当前' : '' });
          }
        }
      }
      function applyChoice(v) {
        if (v.indexOf('mode:') === 0) {
          if (!C.saveSettings({ theme: v.slice(5) })) return toast('未能保存主题，请检查存储空间后重试');
        } else if (v.indexOf('skin:') === 0 && w.Mods) {
          w.Mods.enable(v.slice(5) || null);
          if (w.ThemeBridge && w.ThemeBridge.sync) w.ThemeBridge.sync();
        }
      }
      var current = skin ? ('skin:' + skin) : ('mode:' + m);
      if (!w.LayerStack || !w.LayerStack.picker) {
        pickDlg('外观与主题', items.map(function (it) { return [it.value, it.label, it.sub]; }), current, applyChoice, 'sp');
        return;
      }
      w.LayerStack.picker({ title: '外观与主题', items: items, value: current, search: false, onPick: applyChoice });
    }

    function probeMineDsh(opts) {
      // 真机收口：页面节点可能被后续渲染整体替换，异步回调一律按 id 取当前仍在 DOM 中的最新节点。
      function mineEl(id) {
        if (typeof document === 'undefined' || !document.getElementById) return null;
        var el = document.getElementById(id);
        return (el && el.isConnected !== false) ? el : null;
      }
      // 单次受控轮询：外部每次进入先清掉上一轮尚未触发的 timer，并用代数令牌丢弃上一轮在途回调，避免并发叠加。
      if (probeMineDsh._timer) {
        if (typeof w.clearTimeout === 'function') w.clearTimeout(probeMineDsh._timer);
        else if (typeof clearTimeout === 'function') clearTimeout(probeMineDsh._timer);
        probeMineDsh._timer = null;
      }
      probeMineDsh._gen = (probeMineDsh._gen || 0) + 1;
      var gen = probeMineDsh._gen;
      var stateEl = mineEl('mineDshState');
      if (!stateEl) return;
      if (typeof w.workRequest !== 'function') {
        stateEl.textContent = '暂不可用';
        var sub0 = mineEl('mineDshSub');
        if (sub0) sub0.textContent = '当前版本未包含本机 DSH';
        return;
      }
      opts = opts || {};
      var intervalMs = (typeof opts.intervalMs === 'number' && isFinite(opts.intervalMs) && opts.intervalMs >= 0) ? opts.intervalMs : 1500;
      var maxAttempts = (typeof opts.maxAttempts === 'number' && isFinite(opts.maxAttempts) && opts.maxAttempts >= 0) ? Math.floor(opts.maxAttempts) : 8;
      function paint(v) {
        var el = mineEl('mineDshState');
        if (!el) return false;
        var subEl = mineEl('mineDshSub'), dot = mineEl('mineDshDot');
        if (v && (v.ready || (v.connected && v.ready !== false) || v.enginePhase === 'ready')) {
          el.textContent = '运行中';
          if (dot) dot.className = 'mt-dot ok';
          if (subEl) subEl.textContent = '本机引擎已就绪，点击继续对话';
          probeMineDsh._timer = null;
          return true;
        }
        if (dot) dot.className = 'mt-dot';
        if (v && (v.enginePhase === 'starting' || v.connected || /^(starting|connecting|installing)$/.test(v.phase))) {
          el.textContent = '启动中';
          if (subEl) subEl.textContent = '正在启动本机引擎…';
        } else if (v && v.phase === 'error') {
          el.textContent = '连接中断';
          if (subEl) subEl.textContent = '点击查看或重新连接本机引擎';
        } else if (v && v.linuxReady) {
          el.textContent = '可启动';
          if (subEl) subEl.textContent = '本机环境已就绪，点击开始对话';
        } else {
          el.textContent = '未启动';
          if (subEl) subEl.textContent = '点击查看或启动本机 DSH';
        }
        return false;
      }
      function scheduleNext(attempt) {
        if (attempt >= maxAttempts) return;
        var tick = function () {
          if (gen !== probeMineDsh._gen) return;
          probeMineDsh._timer = null;
          var cur = mineEl('mineDshState');
          if (!cur) return;
          probe(attempt + 1);
        };
        if (typeof w.setTimeout === 'function') probeMineDsh._timer = w.setTimeout(tick, intervalMs);
        else if (typeof setTimeout === 'function') probeMineDsh._timer = setTimeout(tick, intervalMs);
      }
      function probe(attempt) {
        Promise.resolve(w.workRequest('dsh_state', {}, 8000)).then(function (res) {
          if (gen !== probeMineDsh._gen) return;
          var v = (res && res.value !== undefined && !res.error) ? res.value : (res && !res.error ? res : null);
          if (paint(v)) return;
          // Launching the local Linux process can exceed the shorter idle
          // polling interval. Keep a bounded wait only while it is starting.
          if (v && (v.enginePhase === 'starting' || v.phase === 'starting') && opts.maxAttempts == null)
            maxAttempts = 60;
          scheduleNext(attempt);
        }, function () {
          if (gen !== probeMineDsh._gen) return;
          var el = mineEl('mineDshState');
          if (!el) return;
          el.textContent = '待检测';
          var dot = mineEl('mineDshDot');
          if (dot) dot.className = 'mt-dot';
          var subEl = mineEl('mineDshSub');
          if (subEl) subEl.textContent = '点击查看或启动本机 DSH';
          scheduleNext(attempt);
        });
      }
      probe(0);
    }

    function fmtTokens(n) {
      n = Number(n) || 0;
      if (n >= 1000000) return (n / 1000000).toFixed(2) + 'M';
      if (n >= 10000) return (n / 1000).toFixed(1) + 'K';
      return String(Math.round(n));
    }

    function renderUsageRoute(body, params, api) {
      var cur = params && params.tab === 'quota' ? 'quota' : 'stats';
      body.innerHTML = '<div class="ld-usage-wrap">' +
        '<div class="ld-seg" role="tablist" aria-label="用量与额度">' +
        '<button type="button" role="tab" data-useg="stats">用量统计</button>' +
        '<button type="button" role="tab" data-useg="quota">额度查询</button>' +
        '</div><div class="ld-usage-bd"></div></div>';
      var bd = body.querySelector('.ld-usage-bd');
      function draw() {
        var btns = body.querySelectorAll('[data-useg]');
        for (var i = 0; i < btns.length; i++) {
          var on = btns[i].getAttribute('data-useg') === cur;
          btns[i].className = on ? 'on' : '';
          btns[i].setAttribute('aria-selected', on ? 'true' : 'false');
        }
        if (cur === 'quota') {
          bd.innerHTML = '<div class="ld-usage-pane"><div class="sp ld-quota-box">' + usageHtml() + '</div></div>';
          bindUsage(bd);
        } else {
          bd.onclick = null;
          var from = curRange;
          var st = null;
          try {
            if (w.Chat && w.Chat._internal && w.Chat._internal.usageStats) st = w.Chat._internal.usageStats(from);
          } catch (e0) {}
          var groups = (st && st.groups) ? Object.keys(st.groups).map(function (k) { return st.groups[k]; }) : [];
          groups.sort(function (a, b) { return (b.total || 0) - (a.total || 0); });
          var html = '<div class="ld-usage-pane">' +
            '<div class="ld-range-row" role="group" aria-label="统计周期">' +
            ranges.map(function (r) {
              var on = r[0] === curRange;
              return '<button type="button" data-urange="' + r[0] + '" aria-pressed="' + on + '" class="' + (on ? 'on' : '') + '">' + r[1] + '</button>';
            }).join('') + '</div>';
          if (!st || !groups.length) {
            html += '<div class="ld-usage-card"><h3>这段时间暂无用量</h3><p>对话后可查看模型用量和估算费用。</p></div>';
          } else {
            html += '<div class="ld-stat-grid">' +
              '<div class="ld-stat-card"><b>' + fmtTokens(st.total) + '</b><small>总 Token</small></div>' +
              '<div class="ld-stat-card"><b>' + String(st.remote || 0) + '</b><small>云端请求次数</small></div>' +
              '<div class="ld-stat-card"><b>' + String(st.local || 0) + '</b><small>本地请求次数</small></div>' +
              '<div class="ld-stat-card"><b>' + (typeof st.usd === 'number' ? '$' + st.usd.toFixed(3) : '—') + '</b><small>估算费用' + (st.unknown ? '（部分未计价）' : '') + '</small></div></div>';
            html += '<div class="sec">按模型汇总</div><div class="list boxed" style="margin:0 16px">';
            for (var g = 0; g < groups.length; g++) {
              html += '<div class="un-row" style="justify-content:space-between"><span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(groups[g].name || groups[g].id || '模型') + '</span><span style="color:var(--c-ink-3);font-size:12px;flex:none;margin-left:8px">' + fmtTokens(groups[g].total) + ' tok</span></div>';
            }
            html += '</div>';
          }
          html += '<div class="pad"><button type="button" class="un-row" id="uFullPanel">每日用量与预算' + w.LingdaIcon('arrow') + '</button></div></div>';
          bd.innerHTML = html;
          var rbs = bd.querySelectorAll('[data-urange]');
          for (var r = 0; r < rbs.length; r++) {
            rbs[r].onclick = function () { curRange = Number(this.getAttribute('data-urange')); draw(); };
          }
          var uf = bd.querySelector('#uFullPanel');
          if (uf) uf.onclick = function () { api.close('navigate'); w.Chat.open({ panel: 'usage' }); };
        }
      }
      var now = Date.now();
      var ranges = [[new Date(now).setHours(0, 0, 0, 0), '今天'], [now - 7 * 86400000, '近 7 天'], [now - 30 * 86400000, '近 30 天'], [0, '全部']];
      var curRange = ranges[1][0];
      body.onclick = function (e) {
        var b = e.target.closest('[data-useg]');
        if (!b) return;
        cur = b.getAttribute('data-useg');
        body.scrollTop = 0;
        draw();
      };
      draw();
    }

    function renderPetRoute(body, params, api) {
      if (!w.Companion) { body.innerHTML = '<p class="wk-hint">陪伴组件未加载</p>'; return; }
      var c = {
        el: body,
        pane: params && params.pane != null ? Number(params.pane) : 2,
        card: null, avatar: '', draft: '', edit: '', previewClip: 'wave',
        esc: function (x) { return esc(x); },
        toast: function (m) { toast(m); },
        quiet: function () {},
        choose: function () {
          api.close('navigate');
          setTimeout(function () { w.Chat.open(); if (w.Chat._internal) w.Chat._internal.showPersonas(); }, 120);
        },
        preview: function (text) {
          if (w.Native && w.Native.speak) { try { w.Native.speak(text); return; } catch (e) {} }
          toast(text);
        },
        overlay: function (cb) {
          var nn = w.Native;
          if (nn && nn.hasPermission && nn.hasPermission('overlay')) { cb(true); return; }
          if (nn && nn.requestPermission) nn.requestPermission('overlay');
          toast('请在系统设置中允许悬浮窗后再开启');
          cb(false);
        }
      };
      function drawPet() {
        if (!body.isConnected) return;
        body.innerHTML = '<div class="ld-pet-wrap wk-page">' + w.Companion.profile(c) + '</div>';
        w.Companion.mount(c, drawPet);
      }
      drawPet();
    }

    // The home shortcut is available before the first visit to Me.
    if (w.AppRouter) {
      w.AppRouter.register('usage', { title: '用量与额度', render: renderUsageRoute });
      w.AppRouter.register('pet', { title: '桌宠与语音', render: renderPetRoute });
    }

    function viewMine() {
      var hasPoints = !!(w.CardBackup && w.CardBackup.openPoints);
      var hasAccounts = U.accounts.length > 0;
      var hasUpd = !!(w.Update && w.Update.latest && w.Update.latest.newer);
      var updVal = '<em class="mine-pref-val" id="mineUpdDot"' + (hasUpd ? '' : ' style="display:none"') + '>有新版本</em>';
      page.innerHTML = '<div class="sp sp-page ld-mine' + navCls('mine') + '">' +
        '<div class="ld-pagehead"><h1>我的</h1><button type="button" id="mineRewards"></button></div>' +
        '<button type="button" id="mineAccount" class="mine-head">' + w.RegistrationPage.avatar() +
        '<span class="mine-identity"><span><b>' + (w.CardBackup ? '账号与隐私' : '游客') + '</b><small></small></span></span>' +
        '<em class="mine-account-label">' + (w.CardBackup ? '' : w.RegistrationPage.label()) + '</em>' + w.LingdaIcon('arrow') + '</button>' +
        '<div class="list boxed" role="group" aria-label="账户与服务">' +
        action('mineDsh', 'cpu', '本机 DSH', '<em class="mine-pref-val mt-state"><i class="mt-dot" id="mineDshDot"></i><span id="mineDshState">检测中</span></em><small hidden id="mineDshSub">正在检测本机引擎…</small>') +
        action('mineUsage', 'rank', '用量与额度', usageSummary()) +
        (hasPoints ? action('minePoints', 'currency', '积分与内测') : '') +
        action('minePublicPool', 'approve', '公益 API 申请') +
        '</div>' +
        '<div class="sec">偏好与系统</div><div class="list boxed">' +
        action('mineTheme', 'theme', '外观与主题', '<em class="mine-pref-val" id="mineThemeVal">' + esc(themeSummary()) + '</em>') +
        action('mineLanguage', 'translate', '语言', '<em class="mine-pref-val" id="mineLanguageVal" data-no-i18n>' + (C.settings.language === 'en' ? 'English' : '简体中文') + '</em>') +
        action('minePrice', 'currency', '价格显示', '<em class="mine-pref-val" id="minePriceVal">' + esc(priceSummary()) + '</em>') +
        action('mAa', 'retry', '数据源与线路') +
        action('mPermissions', 'approve', '权限引导') +
        action('mineUpd', 'down', '检查更新', updVal) +
        action('mineStorage', 'folder', '存储与备份') +
        action('mineThanks', 'approve', '致谢') +
        '</div></div>';
      if (w.RewardCenter) w.RewardCenter.profile();
      if (!w.CardBackup) w.RegistrationPage.showIdentity($('.mine-identity'));
      $('#mineAccount').onclick = function () {
        if (w.CardBackup) w.CardBackup.open(null);
        else w.RegistrationPage.showAccount();
      };
      if ($('#minePoints')) $('#minePoints').onclick = w.CardBackup.openPoints;
      $('#minePublicPool').onclick = publicPoolSheet;
      $('#mineUsage').onclick = function () { if (w.AppRouter) w.AppRouter.open('usage', { tab: hasAccounts ? 'quota' : 'stats' }); else w.Chat.open({panel:'usage'}); };
      $('#minePrice').onclick = priceSheet;
      $('#mAa').onclick = function () { go('aasrc'); };
      $('#mPermissions').onclick = function () { w.AccessGuide.open(); };
      $('#mineTheme').onclick = openThemePicker;
      $('#mineLanguage').onclick = openLanguagePicker;
      $('#mineUpd').onclick = function () { go('update'); };
      $('#mineStorage').onclick = function () { go('storage'); };
      $('#mineThanks').onclick = function () { go('thanks'); };
      $('#mineDsh').setAttribute('aria-describedby', 'mineDshSub');
      $('#mineDsh').onclick = function () {
        if (w.Chat && w.Chat.open && typeof w.workRequest === 'function') { w.Chat.open({ engine: 'dsh' }); return; }
        toast('当前版本未包含本机 DSH');
      };
      probeMineDsh();
    }

    function viewThanks() {
      page.innerHTML = '<div class="sp sp-page' + navCls('thanks') + '">' + subpageHeader('致谢') + '<div class="thanks-page">' +
        '<h2>谢谢你用这个小工具</h2>' +
        '<p>个人做的公益小工具，没有广告，不收费，也不会收集你的任何数据。如果帮到了你，欢迎随意赞赏，完全自愿。</p>' +
        '<img class="thanks-qr" src="assets/donate.png" alt="赞赏码">' +
        '<p class="thanks-tip">保存后在微信「扫一扫」点右上角相册图标选择即可</p>' +
        '<div class="btns" style="justify-content:center"><button class="btn main" id="sv">保存到相册</button><button class="btn" id="bk" data-mine-back>返回</button></div></div></div>';
      $('#sv').onclick = function () { toast(w.Native.saveImage('web/assets/donate.png', '赞赏码.png') ? '已保存到相册（Pictures/模型行情）' : '保存失败，可以直接截屏'); };
    }

    return { mine: viewMine, update: viewUpdate, aasrc: viewAa, storage: viewStorage, thanks: viewThanks, upCard: upCard };
  };
})(window);
