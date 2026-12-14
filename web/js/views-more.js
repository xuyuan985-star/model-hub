/* views-more.js — 额度页、更多页、版本更新卡片、AA 官方接口卡片、赞赏页。ES2019。 */
(function (w) {
  'use strict';
  var C = w.Core, U = w.Usage, X = w.Extra, esc = C.esc;
  var $ = function (s, r) { return (r || document).querySelector(s); };

  function sizeOf(n) { return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; }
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
    var confirmSheet = A.confirmSheet, render = A.render, go = A.go, pickDlg = A.pickDlg, openDlg = A.openDlg;
    var updateDlgFn = null;
    // ---------- 子页面层级衔接（t43） ----------
    // mine 是根 tab：整页进出场交给 app.js 的 #page 动画，这里只给列表项开 stagger；
    // misc / 二级子页只在「我的」家族内部跳转，用「从右侧推入 / 从左侧回来」把层级看出来。
    var DEPTH = { mine: 0, misc: 1, setting: 2, update: 2, aasrc: 2, storage: 2, thanks: 2, usage: 2 };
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
    function setUpdateDlg(fn) { updateDlgFn = fn; }

    // 偏好设置：用居中小选择器代替原生下拉（v1.1.2）
    var PREFS = [
      { id: 'cur', name: '显示币种', opts: [['USD', '美元 $'], ['CNY', '人民币 ¥']], get: function () { return C.settings.currency || 'USD'; }, set: function (v) { C.saveSettings({ currency: v }); } },
      { id: 'th', name: '外观主题', opts: [['auto', '跟随系统'], ['light', '浅色'], ['dark', '深色']], get: function () { return C.settings.theme || 'auto'; }, set: function (v) { C.saveSettings({ theme: v }); } },
      { id: 'bl', name: '混合价比例', opts: [['1', '1 : 1'], ['3', '3 : 1'], ['5', '5 : 1'], ['10', '10 : 1']], get: function () { return String(C.settings.blend || 3); }, set: function (v) { C.saveSettings({ blend: +v }); toast('已更新混合价比例'); } },
      { id: 'dd', name: '榜单档位', opts: [['1', '只留最高档'], ['0', '全部档位']], get: function () { return C.settings.aaDedupe ? '1' : '0'; }, set: function (v) { C.saveSettings({ aaDedupe: v === '1' }); toast('已更新'); } },
      { id: 'dr', name: '数据抓取线路', opts: [['auto', '直连（失败走国内镜像）', '默认，有梯子时更实时'], ['mirror', '仅国内镜像', '无梯推荐'], ['direct', '仅直连原站', '只走官方原站']], get: function () { return C.settings.dataRoute || 'auto'; }, set: function (v) { C.saveSettings({ dataRoute: v }); toast('已切换数据线路'); } }
    ];
    function prefLabel(p) { var cur = p.get(); var hit = p.opts.filter(function (o) { return String(o[0]) === String(cur); })[0]; return hit ? hit[1] : String(cur); }
    function prefRows() {
      return PREFS.map(function (p) {
        return '<div class="kv"><span>' + esc(p.name) + '</span><button class="sel" id="pf_' + p.id + '">' + esc(prefLabel(p)) + '</button></div>';
      }).join('');
    }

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
            U.refreshAccount(a.id).then(function (r) { render(); toast(r.ok ? '查询成功' : '查询失败：' + r.error); });
            render();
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
        '<button class="btn sm" data-chat-acct="' + a.id + '">用于 AI 对话</button>' +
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

    /** 我的页：额度账号压成紧凑行（剩余额度当主信息），点开才看明细 */
    function usageHtml() {
      var info = U.accounts, html = '';
      var alerts = w.Tools ? w.Tools.alerts() : [];
      if (alerts.length) {
        html += '<div class="alert-bar"><b>额度提醒：</b>' + alerts.map(function (x) { return esc(x.name) + ' ' + esc(x.msg); }).join('；') + '</div>';
      }
      if (!info.length) {
        html += '<div class="card sp-empty-card"><div class="empty">' +
          '<i class="sp-ico">🔑</i>' +
          '<div class="sp-empty-tx"><b>还没有添加密钥</b>' +
          '<p>密钥仅存在本机硬件加密存储中，不上传、不备份。</p></div>' +
          '<div class="btns"><button class="btn main" id="add">添加密钥</button></div></div></div>';
        return html;
      }
      html += '<div class="list boxed">' + info.map(function (a) {
        var p = U.get(a.providerId), r = U.results[a.id], f = r && r.ok ? r.fields : null;
        var pg = pingState[a.id];
        var left = f && f.limit > 0 ? Math.max(0, Math.round(100 * f.remaining / f.limit)) : null;
        var amt = f && f.remaining != null ? acctMoney(a, f.remaining) : (r ? '查询失败' : '未查询');
        var cls = !f ? (r ? 'bad' : 'mut') : (left != null && left < 10 ? 'bad' : 'good');
        // 失败态不在行内铺整句错误：右栏 flex:none 会把左侧账号名挤成 2 个字，详情留给弹层
        var sub = f ? (left != null ? '剩余 ' + left + '%' : '可用余额')
          : (r ? '点开看原因' : '点开可查询');
        var meta = (p ? p.name : a.providerId) + (pg && pg.ok ? ' · ' + pg.ms + 'ms' : '');
        return '<button class="un-row acct-row' + (!f ? (r ? ' is-err' : ' is-idle') : '') + '" data-acct="' + a.id + '">' +
          '<span class="acct-l"><b>' + esc(a.label || (p ? p.name : '未知')) + '</b><small>' + esc(meta) + '</small></span>' +
          '<span class="acct-r"><b class="' + cls + '">' + esc(amt) + '</b><small>' + sub + '</small></span></button>';
      }).join('') + '</div>';
      html += '<div class="pad"><div class="btns"><button class="btn sm main" id="add">添加密钥</button>' +
        (info.length > 1 ? '<button class="btn sm" id="all">全部查询</button>' : '') + '</div></div>';
      return html;
    }
    function bindUsage(el, onDone) {
      el.onclick = function (e) {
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
        if (q) { e.target.textContent = '查询中…'; U.refreshAccount(q).then(function (r) { render(); toast(r.ok ? '已查询' : '查询失败'); if (onDone) onDone(); }); }
        if (pBtn && w.Tools) {
          var acct = U.accounts.filter(function (x) { return x.id === pBtn; })[0];
          if (acct) {
            e.target.textContent = '测速中…';
            w.Tools.testLatency(acct).then(function (res) { pingState[pBtn] = res; render(); toast(res.ok ? '延迟 ' + res.ms + 'ms' : (res.error || '测速失败')); if (onDone) onDone(); });
          }
        }
        if (d) confirmSheet('删除这个密钥？', '删除', function () { U.removeAccount(d); delete pingState[d]; render(); toast('已删除'); });
        if (e.target.id === 'add') addKeySheet();
        if (e.target.id === 'all') {
          U.accounts.reduce(function (p, a) { return p.then(function () { return U.refreshAccount(a.id); }); }, Promise.resolve())
            .then(function () { render(); toast('已全部查询'); });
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

    function doDownload(asset) {
      w.Update.start();
    }

    function upCard() {
      var el = $('#upcard'); if (!el) return;
      var Up = w.Update, v = Up.current(), l = Up.latest, d = Up.dl;
      var pref = C.settings.updateMirror || 'auto';
      var prefName = pref === 'auto' ? '国内加速自动' : ((Up.MIRRORS || []).filter(function (m) { return m.id === pref; })[0] || { name: pref }).name;
      var statusTag = Up.checking ? '<span class="tag">检查中…</span>'
        : l && l.newer ? '<span class="tag zhu">有新版 ' + esc(l.tag) + '</span>'
        : l ? '<span class="tag good">已是最新</span>' : '';
      var h = '<div class="kv"><span>当前版本</span><span>' + esc(v) + (statusTag ? ' ' + statusTag : '') + '</span></div>' +
        '<div class="kv"><span>更新线路</span><span>' + esc(prefName) + (l && l.via ? ' · ' + esc(l.via) : '') + '</span></div>';
      if (!Up.checking && !l && Up.error) h += '<p class="mut" style="margin-top:6px">' + esc(Up.error.message) + '</p>';
      if (d) {
        var pct = Math.max(0, Math.min(100, d.pct || 0));
        h += '<div class="ptrack"><i class="pfill" style="transform:scaleX(' + (pct / 100).toFixed(3) + ')"></i></div>' +
          '<p class="dlmsg">' + (pct >= 100 ? '下载与校验完成，正在打开安装' : pct + '%' + (d.total ? ' · ' + sizeOf(d.total) : '') + (d.via ? ' · ' + esc(d.via) : '')) + '</p>';
      }
      h += '<div class="btns">' +
        (l && l.newer
          ? '<button class="btn sm main" id="dl"' + (d ? ' disabled' : '') + '>' + (d ? '下载中…' : '一键更新' + (l.apk ? '（' + sizeOf(l.apk.size) + '）' : '')) + '</button>'
          : '<button class="btn sm" id="ck">检查更新</button>') +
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
      if ($('#dl')) $('#dl').onclick = function () { Up.start(); };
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

    /** 设置索引页：全部条目化，点条目进各自子页 */
    function viewMisc() {
      if (usageOpen) { viewUsage(); return; }
      page.innerHTML = '<div class="sp sp-page' + navCls('misc') + '"><div class="sp-hd"><b>设置</b><span>偏好、版本更新、数据源、存储备份与赞赏</span></div>' +
        '<div class="list boxed">' +
        '<button class="un-row" id="mSt"><span>偏好设置</span><span class="ar">›</span></button>' +
        '<button class="un-row" id="mUp"><span>版本更新</span><span class="ar">›</span></button>' +
        '<button class="un-row" id="mAa"><span>数据源</span><span class="ar">›</span></button>' +
        '<button class="un-row" id="mBg"><span>存储与备份</span><span class="ar">›</span></button>' +
        '<button class="un-row" id="mTh"><span>请作者喝杯茶</span><span class="ar">›</span></button></div></div>';
      $('#mSt').onclick = function () { go('setting'); };
      $('#mUp').onclick = function () { go('update'); };
      $('#mAa').onclick = function () { go('aasrc'); };
      $('#mBg').onclick = function () { go('storage'); };
      $('#mTh').onclick = function () { go('thanks'); };
    }

    /** 偏好选择弹窗：与 app.js 的 pickDlg 同构，只多传第 3 参 'sp'，
     *  让选项行跟着对话框一起进出场（app.js 的 pickDlg 不传 cls，#dlg.className 会被清空） */
    function pickDlgSp(title, items, cur, onPick) {
      openDlg('<h3>' + esc(title) + '</h3>' + items.map(function (it) {
        return '<button class="opt' + (String(it[0]) === String(cur) ? ' on' : '') + '" data-pv="' + esc(it[0]) + '"><span>' + esc(it[1]) + (it[2] ? '<small>' + esc(it[2]) + '</small>' : '') + '</span></button>';
      }).join(''), function (d) {
        d.onclick = function (e) {
          var b = e.target.closest('[data-pv]'); if (!b) return;
          closeDlg(); onPick(b.getAttribute('data-pv'));
        };
      }, 'sp');
    }

    /** 设置子页：偏好 */
    function viewSetting() {
      usageOpen = false;
      page.innerHTML = '<div class="sp sp-page' + navCls('setting') + '"><div class="sp-hd"><b>偏好设置</b><span>显示币种、外观、榜单档位与数据线路</span></div>' +
        '<div class="card">' + prefRows() +
        '<div class="sp-kv-col"><span>低余额提醒阈值</span><div><input id="au" type="number" class="inline-num sm" value="' + (C.settings.alertUsd != null ? C.settings.alertUsd : 2) + '"><em>美元</em><input id="ac" type="number" class="inline-num sm" value="' + (C.settings.alertCny != null ? C.settings.alertCny : 10) + '"><em>人民币</em></div></div></div></div>';
      PREFS.forEach(function (p) {
        var b = $('#pf_' + p.id); if (!b) return;
        b.onclick = function () { pickDlgSp(p.name, p.opts, p.get(), function (v) { p.set(v); render(); }); };
      });
      $('#au').onchange = function (e) { C.saveSettings({ alertUsd: Math.max(0, +e.target.value || 0) }); toast('已保存提醒阈值'); };
      $('#ac').onchange = function (e) { C.saveSettings({ alertCny: Math.max(0, +e.target.value || 0) }); toast('已保存提醒阈值'); };
    }

    /** 设置子页：版本更新 */
    function viewUpdate() {
      usageOpen = false;
      var l = w.Update && w.Update.latest;
      page.innerHTML = '<div class="sp sp-page' + navCls('update') + '"><div class="sp-hd"><b>版本更新</b><span>检查新版本、选择国内镜像线路</span></div>' +
        '<div class="card" id="upcard"></div>' +
        (l && l.newer ? '<div class="fhead" style="border:0"><button class="fmore" id="upNow" style="width:100%;justify-content:center">发现新版本 ' + esc(l.tag) + '，一键更新 ›</button></div>' : '') + '</div>';
      upCard();
      if ($('#upNow')) $('#upNow').onclick = function () { if (updateDlgFn) updateDlgFn(); };
    }

    /** 设置子页：数据源 */
    function viewAa() {
      usageOpen = false;
      page.innerHTML = '<div class="sp sp-page' + navCls('aasrc') + '"><div class="sp-hd"><b>数据源</b><span>榜单数据走公开页面还是官方接口</span></div><div class="card" id="aacard"></div></div>';
      aaCard();
    }

    /** 设置子页：存储与备份 */
    function viewStorage() {
      usageOpen = false;
      var inf = C.info || {};
      var devStr = inf.device ? (esc(inf.device) + ' · Android ' + esc(inf.release || inf.sdk || '')) : '浏览器 / 非原生环境';
      page.innerHTML = '<div class="sp sp-page' + navCls('storage') + '"><div class="sp-hd"><b>存储与备份</b><span>本机缓存占用与配置导出导入</span></div>' +
        '<div class="card">' +
        '<div class="kv"><span>当前设备</span><span>' + devStr + '</span></div>' +
        '<div class="kv"><span>本地缓存占用</span><span>' + (w.Native.dataSize() / 1048576).toFixed(1) + ' MB</span></div>' +
        '<div class="btns"><button class="btn sm" id="rf">刷新全部数据</button><button class="btn sm" id="cfg">导出 / 导入配置</button><button class="btn sm" id="cc">清空缓存和密钥</button></div></div></div>';
      $('#rf').onclick = function () { toast('正在刷新…'); C.refreshAll(true).then(function (r) { toast(r.every(Boolean) ? '已刷新' : '部分数据未刷新成功'); render(); }); };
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

    // ================= 用量统计（t74） =================
    // 落点：chat.js 的「用量统计」全屏页不在写范围（chat.js 不可改），所以在「我的」家族里新做一页。
    // 借 misc 这个已注册的二级视图位（app.js 的 TABS / go() / VIEWS 一律不动）：usageOpen 为真时
    // viewMisc 改画本页；app.js 自带的返回键（misc → mine）与底栏高亮（hi='mine'）因此自动成立。
    // 数据只读取用 chat.js 暴露的会话（Chat._internal.sessions）；chat.js 在本文件之后加载，运行时再取。
    var usageOpen = false;
    var uc = { range: 'today', metric: 'cost', tab: 'log', vendor: '' };
    var HOUR = 36e5, DAY = 864e5;
    var UC_RANGES = [['today', '今天'], ['7d', '近 7 天'], ['30d', '近 30 天'], ['90d', '近 90 天'], ['1y', '近 1 年'], ['all', '全部']];
    var UC_METRICS = [['cost', '总成本', '成本'], ['req', '总请求数', '请求数'], ['tok', '真实消耗 Tokens', 'Tokens'], ['hit', '缓存命中率', '缓存命中率']];
    var UC_UNIT = { hour: '小时', day: '天', week: '周', month: '月' };

    function ucPad(n) { return (n < 10 ? '0' : '') + n; }
    function ucInt(v) { return String(Math.round(v)).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
    function ucCompact(v) {
      var a = Math.abs(v);
      if (a >= 1e9) return (v / 1e9).toFixed(a >= 1e10 ? 0 : 1) + 'B';
      if (a >= 1e6) return (v / 1e6).toFixed(a >= 1e7 ? 0 : 1) + 'M';
      if (a >= 1e3) return (v / 1e3).toFixed(a >= 1e4 ? 0 : 1) + 'K';
      return String(Math.round(v));
    }
    function ucSym() { return C.settings && C.settings.currency === 'CNY' ? '\u00a5' : '\u0024'; }
    function ucFx() { return (C.settings && C.settings.currency === 'CNY' && C.fxRate) ? C.fxRate() : 1; }
    /** 金额（KPI / 日志）：按量级补小数位，小到 0.0001 也看得出 */
    function ucMoney(v) {
      var x = v * ucFx(), y = ucSym();
      if (!(x > 0)) return y + '0';
      if (x >= 1e6) return y + ucCompact(x);
      var d = x >= 1000 ? 0 : x >= 1 ? 2 : x >= 0.01 ? 4 : 5;
      return y + x.toFixed(d);
    }
    /** 纵轴刻度：尽量短 */
    function ucAxis(v, metric) {
      if (metric === 'hit') return Math.round(v) + '%';
      if (metric === 'cost') {
        var x = v * ucFx(), y = ucSym();
        if (!(x > 0)) return y + '0';
        return y + x.toFixed(x >= 10 ? 0 : x >= 1 ? 1 : x >= 0.1 ? 2 : x >= 0.01 ? 3 : 4);
      }
      return ucCompact(v);
    }
    function ucTime(at, unit) {
      var d = new Date(at);
      if (unit === 'hour') return ucPad(d.getHours()) + ':' + ucPad(d.getMinutes()) + ':' + ucPad(d.getSeconds());
      return ucPad(d.getMonth() + 1) + '-' + ucPad(d.getDate()) + ' ' + ucPad(d.getHours()) + ':' + ucPad(d.getMinutes());
    }

    /** 报价索引：模型名 → {i,o,cr,cw}。口径照抄 chat.js:1064 modelSpecOf（先平台价表、再兜底 AA 标价），只读不改 chat.js */
    var ucPriceCache = { key: '', idx: null };
    function ucPriceIndex() {
      var N = w.Norm, pr = C.sources && C.sources.prices, aa = C.sources && C.sources.aa;
      if (!N) return {};
      var key = (pr ? (pr.version || 0) : 0) + '|' + (aa ? (aa.version || 0) : 0);
      if (ucPriceCache.key === key && ucPriceCache.idx) return ucPriceCache.idx;
      var idx = {}, prData = pr && pr.data, aaData = aa && aa.data;
      var put = function (k, p) { if (k && k.length >= 3 && !idx[k] && (p.i || p.o)) idx[k] = p; };
      if (prData && prData.providers) {
        Object.keys(prData.providers).forEach(function (pid) {
          var pv = prData.providers[pid] || {};
          (pv.models || []).forEach(function (m) {
            if (!m || !(m.i || m.o)) return;
            var p = { i: +m.i || 0, o: +m.o || 0, cr: +m.cr || 0, cw: +m.cw || 0 };
            put(N.modelKey(m.id), p); put(N.modelKey(m.n), p);
          });
        });
      }
      if (aaData && aaData.models) {
        aaData.models.forEach(function (m) {
          if (!m || (m.priceInputPer1M == null && m.priceOutputPer1M == null)) return;
          var p = { i: +m.priceInputPer1M || 0, o: +m.priceOutputPer1M || 0, cr: +m.priceCacheReadPer1M || 0, cw: +m.priceCacheWritePer1M || 0 };
          [m.slug, m.releaseName, m.name].forEach(function (x) { put(N.modelKey(x), p); });
        });
      }
      ucPriceCache.key = key; ucPriceCache.idx = idx;
      return idx;
    }
    function ucCost(u, model) {
      var N = w.Norm, k = N ? N.modelKey(model) : '', p = k ? ucPriceIndex()[k] : null;
      if (!p) return { usd: 0, known: false };
      var fresh = Math.max(0, u.inTok - u.cr - u.cw);
      return { usd: (fresh * p.i + u.cr * (p.cr || p.i) + u.cw * (p.cw || p.i) + u.outTok * p.o) / 1e6, known: true };
    }
    /** chat.js 存进 m.use 的已经是 normUsage 归一化后的形状（inTok/outTok/cr/cw/total/est）；这里同时兼容原始字段名 */
    function ucNorm(u) {
      u = u || {};
      var num = function (x) { var v = +x; return isFinite(v) && v > 0 ? v : 0; };
      var pt = num(u.inTok) || num(u.prompt_tokens) || num(u.input_tokens);
      var ct = num(u.outTok) || num(u.completion_tokens) || num(u.output_tokens);
      var d = u.prompt_tokens_details || u.input_tokens_details || {};
      var cr = num(u.cr) || num(d.cached_tokens) || num(u.cached_prompt_tokens) || num(u.cache_read_input_tokens);
      var cw = num(u.cw) || num(d.cache_write_tokens) || num(u.cache_creation_input_tokens) || num(u.cached_write_tokens);
      return { inTok: pt, outTok: ct, cr: cr, cw: cw, total: num(u.total) || num(u.total_tokens) || (pt + ct), est: !!u.est };
    }
    /** 真实用量：只读 chat.js 的会话，不估算、不改写 */
    function ucRows() {
      var Ch = w.Chat, ss = (Ch && Ch._internal && Ch._internal.sessions) ? Ch._internal.sessions() : null;
      var rows = [];
      if (!ss || !ss.length) return rows;
      ss.forEach(function (s) {
        (s.msgs || []).forEach(function (m) {
          if (!m || m.role !== 'assistant' || m.err) return;
          var u = ucNorm(m.use); if (!u.total) return;
          var at = +m.at || +s.at || 0; if (!(at > 0)) return;
          var c = ucCost(u, m.model);
          rows.push({
            at: at, model: String(m.model || '未知模型'), vendor: String(m.provider || '未知供应商'),
            inTok: u.inTok, outTok: u.outTok, cr: u.cr, cw: u.cw, total: u.total, est: u.est,
            usd: c.usd, known: c.known, ms: +m.ms || 0, ttft: +m.ttftMs || 0
          });
        });
      });
      rows.sort(function (a, b) { return a.at - b.at; });
      return rows;
    }
    /** 演示用量：本机一条记录都没有时才用，页面上必须标「演示」（固定种子，跨 3 年，方便看四种横坐标单位） */
    function ucDemoRows(now) {
      var rows = [], seed = 20261214;
      var rnd = function () { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
      var models = [['minimax-m4', '会话日志', 0.9], ['claude-sonnet-4', '会话日志', 3.2], ['gpt-5', '会话日志', 2.4], ['deepseek-v3', '会话日志', 0.3]];
      var d0 = new Date(now), sod = new Date(d0.getFullYear(), d0.getMonth(), d0.getDate()).getTime(), nowH = d0.getHours();
      for (var d = 1100; d >= 0; d--) {
        var base = sod - d * DAY, n = Math.floor(rnd() * 5);
        if (d === 0) n = 9;
        for (var i = 0; i < n; i++) {
          var hour = d === 0 ? Math.floor(rnd() * (nowH + 1)) : Math.floor(rnd() * 24);
          var mm = models[Math.floor(rnd() * models.length)];
          var inTok = 800 + Math.floor(rnd() * 9000), outTok = 300 + Math.floor(rnd() * 3200);
          rows.push({
            at: base + hour * HOUR + Math.floor(rnd() * 3600) * 1000, model: mm[0], vendor: mm[1],
            inTok: inTok, outTok: outTok, cr: Math.floor(inTok * (0.55 + rnd() * 0.4)), cw: 0, total: inTok + outTok, est: false,
            usd: (inTok + outTok) / 1e6 * mm[2], known: true,
            ms: 4000 + Math.floor(rnd() * 9000), ttft: 800 + Math.floor(rnd() * 4000), demo: true
          });
        }
      }
      rows.sort(function (a, b) { return a.at - b.at; });
      return rows;
    }
    function ucBounds(rows, now) {
      var d = new Date(now), sod = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(), from;
      if (uc.range === 'today') from = sod;
      else if (uc.range === '7d') from = now - 7 * DAY;
      else if (uc.range === '30d') from = now - 30 * DAY;
      else if (uc.range === '90d') from = now - 90 * DAY;
      else if (uc.range === '1y') from = now - 365 * DAY;
      else from = rows.length ? Math.min(rows[0].at, sod) : sod;
      return { from: from, to: now };
    }
    /** 横坐标单位随跨度自适应：不足 2 天按小时，不足 60 天按天，不足 2 年按周，否则按月 */
    function ucUnitOf(span) {
      if (span < 2 * DAY) return 'hour';
      if (span < 60 * DAY) return 'day';
      if (span < 730 * DAY) return 'week';
      return 'month';
    }
    function ucFloor(t, unit) {
      var d = new Date(t);
      if (unit === 'hour') return new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours()).getTime();
      if (unit === 'day') return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
      if (unit === 'week') return new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7)).getTime();
      return new Date(d.getFullYear(), d.getMonth(), 1).getTime();
    }
    function ucShift(t, unit, n) {
      var d = new Date(t);
      if (unit === 'hour') return new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours() + n).getTime();
      if (unit === 'day') return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n).getTime();
      if (unit === 'week') return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7 * n).getTime();
      return new Date(d.getFullYear(), d.getMonth() + n, 1).getTime();
    }
    function ucLabel(t, unit) {
      var d = new Date(t);
      if (unit === 'hour') return ucPad(d.getHours()) + ':00';
      if (unit === 'month') return d.getFullYear() + '-' + ucPad(d.getMonth() + 1);
      return (d.getMonth() + 1) + '/' + d.getDate();
    }
    function ucNice(v) {
      if (!(v > 0)) return 1;
      var e = Math.floor(Math.log(v) / Math.LN10), f = v / Math.pow(10, e);
      return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * Math.pow(10, e);
    }
    function ucVal(s, metric) {
      if (metric === 'cost') return s.cost;
      if (metric === 'req') return s.req;
      if (metric === 'tok') return s.tok;
      return s.inTok > 0 ? s.cr / s.inTok * 100 : 0;
    }
    function ucMetricName(metric) {
      var hit = UC_METRICS.filter(function (m) { return m[0] === metric; })[0];
      return hit ? hit[2] : '成本';
    }
    function ucKpiVal(metric, tot) {
      if (metric === 'cost') return ucMoney(tot.usd);
      if (metric === 'req') return tot.req >= 1e6 ? ucCompact(tot.req) : ucInt(tot.req);
      if (metric === 'tok') return ucCompact(tot.total);
      return tot.inTok > 0 ? (tot.cr / tot.inTok * 100).toFixed(1) + '%' : '—';
    }

    function viewUsage() {
      var now = Date.now(), real = ucRows(), demo = !real.length;
      var all = demo ? ucDemoRows(now) : real;
      var vendorsAll = {};
      all.forEach(function (r) { vendorsAll[r.vendor] = 1; });
      var vendorNames = Object.keys(vendorsAll);
      if (uc.vendor && !vendorsAll[uc.vendor]) uc.vendor = '';
      var rows = uc.vendor ? all.filter(function (r) { return r.vendor === uc.vendor; }) : all;
      var b = ucBounds(rows, now), unit = ucUnitOf(Math.max(0, b.to - b.from));

      // 分桶：把 [from, to] 按单位铺满（没有数据的小时 / 天也留空位，柱距保持等距）
      var start = ucFloor(b.from, unit), n = 0, t = start;
      while (t <= b.to && n < 400) { t = ucShift(t, unit, 1); n++; }
      if (n < 1) n = 1;
      var list = [], map = {};
      for (var i = 0; i < n; i++) {
        var bt = ucShift(start, unit, i);
        map[bt] = { t: bt, label: ucLabel(bt, unit), cost: 0, req: 0, tok: 0, cr: 0, inTok: 0 };
        list.push(map[bt]);
      }
      var tot = { usd: 0, req: 0, total: 0, cr: 0, inTok: 0 }, inRange = [];
      rows.forEach(function (r) {
        if (r.at < b.from || r.at > b.to) return;
        inRange.push(r);
        tot.usd += r.usd; tot.req++; tot.total += r.total; tot.cr += r.cr; tot.inTok += r.inTok;
        var s = map[ucFloor(r.at, unit)];
        if (s) { s.req++; s.cost += r.usd; s.tok += r.total; s.cr += r.cr; s.inTok += r.inTok; }
      });

      var vals = list.map(function (s) { return ucVal(s, uc.metric); });
      var max = ucNice(Math.max.apply(null, vals.concat([0])));
      var step = Math.max(1, Math.ceil(n / 8)), bars = '', xls = '';
      list.forEach(function (s, i) {
        var v = vals[i], h = max > 0 ? Math.max(0, Math.min(100, v / max * 100)) : 0;
        bars += '<div class="uc-slot">' + (v > 0 ? '<i class="uc-bar" style="height:' + h.toFixed(1) + '%"></i>' : '') + '</div>';
        var last = i === n - 1, lab = i % step === 0 ||
          (last && (n - 1 - Math.floor((n - 1) / step) * step) >= Math.ceil(step / 2));
        if (!lab) return;
        // 首尾刻度贴边对齐，避免文字被 .uc-plot 的边界切掉
        var cls = i === 0 ? ' class="uc-xl-first"' : (last ? ' class="uc-xl-last"' : '');
        xls += '<span' + cls + ' style="left:' + ((i + 0.5) / n * 100).toFixed(2) + '%">' + esc(s.label) + '</span>';
      });

      var kpis = UC_METRICS.map(function (m) {
        return '<button class="uc-kpi' + (uc.metric === m[0] ? ' on' : '') + '" data-uc-metric="' + m[0] + '">' +
          '<span>' + m[1] + '</span><b>' + esc(ucKpiVal(m[0], tot)) + '</b></button>';
      }).join('');
      var chart = '<div class="uc-chart">' +
        '<div class="uc-ctitle">' + esc(ucMetricName(uc.metric)) + ' · 按' + UC_UNIT[unit] + (demo ? '<i>演示</i>' : '') + '</div>' +
        '<div class="uc-body">' +
        '<div class="uc-yaxis"><span>' + esc(ucAxis(max, uc.metric)) + '</span><span>' + esc(ucAxis(max / 2, uc.metric)) + '</span><span>' + esc(ucAxis(0, uc.metric)) + '</span></div>' +
        '<div class="uc-plotwrap"><div class="uc-plot' + (n > 60 ? ' uc-dense' : '') + '" style="min-width:' + (n * 8) + 'px">' +
        '<div class="uc-area"><div class="uc-grid"><i></i><i></i><i></i></div><div class="uc-bars">' + bars + '</div></div>' +
        '<div class="uc-xaxis">' + xls + '</div></div></div></div>' +
        '<div class="uc-unit">横坐标单位：' + UC_UNIT[unit] + '（每格 1 ' + UC_UNIT[unit] + '，共 ' + n + ' 格）</div>' +
        '</div>';

      // 请求日志 / 供应商 / 模型
      var vAgg = {}, mAgg = {};
      inRange.forEach(function (r) {
        var v = vAgg[r.vendor] || (vAgg[r.vendor] = { name: r.vendor, req: 0, tok: 0, usd: 0 });
        v.req++; v.tok += r.total; v.usd += r.usd;
        var m = mAgg[r.model] || (mAgg[r.model] = { name: r.model, req: 0, tok: 0, usd: 0 });
        m.req++; m.tok += r.total; m.usd += r.usd;
      });
      var aggRows = function (o) {
        var ks = Object.keys(o).map(function (k) { return o[k]; }).sort(function (a, b2) { return b2.tok - a.tok; });
        if (!ks.length) return '<div class="uc-empty">这个时间段没有记录</div>';
        return ks.map(function (x) {
          return '<div class="uc-agg"><b>' + esc(x.name) + '</b><span>' + ucInt(x.req) + ' 次 · ' + ucCompact(x.tok) + ' tok · ' + ucMoney(x.usd) + '</span></div>';
        }).join('');
      };
      var recent = inRange.slice(-60).reverse();
      var logBody = uc.tab === 'vendor' ? aggRows(vAgg) : uc.tab === 'model' ? aggRows(mAgg)
        : (!recent.length ? '<div class="uc-empty">这个时间段没有请求记录</div>'
          : '<div class="uc-tblwrap"><table class="uc-tbl"><thead><tr><th>时间</th><th>模型</th><th>成本</th><th>新增输入</th><th>输出</th><th>缓存命中</th><th>速度</th></tr></thead><tbody>' +
            recent.map(function (r) {
              var sp = r.ms > 0 && r.outTok > 0 ? Math.round(r.outTok / (r.ms / 1000)) : 0;
              return '<tr><td>' + ucTime(r.at, unit) + '</td><td>' + esc(r.model) + '</td><td class="uc-m">' +
                (r.known ? ucMoney(r.usd) : '—') + '</td><td>' + ucInt(r.inTok) + '</td><td>' + ucInt(r.outTok) +
                '</td><td>' + ucCompact(r.cr) + '</td><td>' + (sp ? '≈' + sp + ' tok/s' : '—') + '</td></tr>';
            }).join('') + '</tbody></table></div>');
      var tabs = '<div class="uc-tabs">' +
        '<button class="uc-tab' + (uc.tab === 'log' ? ' on' : '') + '" data-uc-tab="log">请求日志<em>' + ucInt(inRange.length) + '</em></button>' +
        '<button class="uc-tab' + (uc.tab === 'vendor' ? ' on' : '') + '" data-uc-tab="vendor">供应商<em>' + Object.keys(vAgg).length + '</em></button>' +
        '<button class="uc-tab' + (uc.tab === 'model' ? ' on' : '') + '" data-uc-tab="model">模型<em>' + Object.keys(mAgg).length + '</em></button></div>';

      var rangeChips = UC_RANGES.map(function (r) {
        return '<button class="chip' + (uc.range === r[0] ? ' on' : '') + '" data-uc-range="' + r[0] + '">' + r[1] + '</button>';
      }).join('');
      var vendorChips = vendorNames.length > 1 ? '<div class="chips uc-chips">' +
        '<button class="chip' + (!uc.vendor ? ' on' : '') + '" data-uc-vendor="">全部</button>' +
        vendorNames.map(function (v) {
          return '<button class="chip' + (uc.vendor === v ? ' on' : '') + '" data-uc-vendor="' + esc(v) + '">' + esc(v) + '</button>';
        }).join('') + '</div>' : '';

      page.innerHTML = '<div class="sp sp-page' + navCls('usage') + '">' +
        '<div class="sp-back"><button class="btn sm ghost" id="ucBack">‹ 返回</button><b>用量统计</b>' +
        '<button class="btn sm ghost" id="ucSync">↻ 刚刚同步</button></div>' +
        (demo ? '<p class="uc-demo-bar"><b>演示数据</b>本机还没有对话用量记录，下面是示意图；在「AI 对话」里聊几句后回到这里就是真实用量。</p>' : '') +
        '<div class="chips uc-chips">' + rangeChips + '</div>' + vendorChips +
        '<div class="uc-panel"><div class="uc-kpis">' + kpis + '</div>' + chart + '</div>' +
        '<div class="uc-log">' + tabs + logBody + '</div>' +
        '<p class="hint">成本按本机价格表估算，口径与「AI 对话」的用量统计一致。横坐标单位随时间跨度自动切换：不足 2 天按小时，不足 60 天按天，不足 2 年按周，更长按月。</p></div>';

      page.onclick = function (e) {
        var t = e.target.closest ? e.target.closest('#ucBack,#ucSync,[data-uc-range],[data-uc-metric],[data-uc-tab],[data-uc-vendor]') : null;
        if (!t) return;
        var v;
        if (t.id === 'ucBack') { go('mine'); return; }
        if (t.id === 'ucSync') { render(); toast('已同步'); return; }
        if ((v = t.getAttribute('data-uc-range'))) { uc.range = v; uc.vendor = ''; viewUsage(); return; }
        if ((v = t.getAttribute('data-uc-metric'))) { uc.metric = v; viewUsage(); return; }
        if ((v = t.getAttribute('data-uc-tab'))) { uc.tab = v; viewUsage(); return; }
        if (t.getAttribute('data-uc-vendor') !== null) { uc.vendor = t.getAttribute('data-uc-vendor'); viewUsage(); }
      };
    }

    /**
     * 我的页（t11 权重布局）：额度账号 → 常用（AI 对话 / 模型图鉴，给大行 + 一句说明）
     * → 更多（插件工坊 / 设置，收成普通小行）。低权重模块只降占比，入口一律保留、id 不变。
     */
    function viewMine() {
      usageOpen = false;   // 离开用量统计后复位，免得下次进「设置」还停在用量页
      var l = w.Update && w.Update.latest;
      page.innerHTML = '<div class="sp sp-page' + navCls('mine') + '">' +
        '<div class="sec">额度账号</div>' + usageHtml() +
        '<div class="sec">常用</div>' +
        '<div class="list boxed">' +
        '<button class="un-row hot" id="tycoonOpen"><span class="ur-l"><b>🌸 星樱商业街</b><small>二次元模拟经营挂机 · 抽到的模型卡化身看板娘</small></span><span class="ar">›</span></button>' +
        '<button class="un-row hot" id="chatOpen"><span class="ur-l"><b>AI 对话</b><small>填好 API Key 就能在应用内聊，不用跳浏览器</small></span><span class="ar">›</span></button>' +
        '<button class="un-row hot" id="usageOpen"><span class="ur-l"><b>用量统计</b><small>成本、请求数与 Tokens 的时间柱状图</small></span><span class="ar">›</span></button>' +
        '<button class="un-row hot" id="bookOpen"><span class="ur-l"><b>模型图鉴</b><small>抽到的卡都收在这里</small></span><span class="ar">›</span></button>' +
        '<button class="un-row hot" id="duelOpen"><span class="ur-l"><b>模型对决</b><small>用榜单上的模型卡打一局七圣召唤式对战</small></span><span class="ar">›</span></button></div>' +
        '<div class="sec">更多</div>' +
        '<div class="list boxed">' +
        '<button class="un-row" id="wsOpen"><span>插件工坊</span><span class="ar">›</span></button>' +
        '<button class="un-row" id="miscOpen"><span>设置</span><span class="ar">›</span></button></div></div>';
      bindUsage(page);
      $('#tycoonOpen').onclick = function () {
        if (w.Tycoon && w.Tycoon.open) { w.Tycoon.open(); return; }
        toast('商业街模块还没加载');
      };
      $('#usageOpen').onclick = function () { usageOpen = true; go('misc'); };
      $('#bookOpen').onclick = function () { go('game', 'book'); };
      $('#wsOpen').onclick = function () { go('workshop'); };
      // AI 对话：模块没加载也只提示，不报错（chat.js 由 index.html 引入）
      $('#chatOpen').onclick = function () {
        var Ch = w.Chat;
        if (Ch && Ch.open) { Ch.open(); return; }
        toast('对话模块还没加载');
      };
      // 模型对决：模块没加载也只提示，不报错（duel.js 由 index.html 引入）
      $('#duelOpen').onclick = function () {
        var D = w.Duel;
        if (D && D.open) { D.open(); return; }
        toast('对决模块还没加载');
      };
      $('#miscOpen').onclick = function () { go('misc'); };
    }

    function viewThanks() {
      usageOpen = false;
      page.innerHTML = '<div class="sp sp-page' + navCls('thanks') + '"><div class="thanks-page">' +
        '<h2>谢谢你用这个小工具</h2>' +
        '<p>个人做的公益小工具，没有广告，不收费，也不会收集你的任何数据。如果帮到了你，欢迎随意赞赏，完全自愿。</p>' +
        '<img class="thanks-qr" src="assets/donate.png" alt="赞赏码">' +
        '<p class="thanks-tip">保存后在微信「扫一扫」点右上角相册图标选择即可</p>' +
        '<div class="btns" style="justify-content:center"><button class="btn main" id="sv">保存到相册</button><button class="btn" id="bk">返回</button></div></div></div>';
      $('#sv').onclick = function () { toast(w.Native.saveImage('web/assets/donate.png', '赞赏码.png') ? '已保存到相册（Pictures/模型行情）' : '保存失败，可以直接截屏'); };
      $('#bk').onclick = function () { go('misc'); };
    }

    return { mine: viewMine, usage: viewUsage, misc: viewMisc, setting: viewSetting, update: viewUpdate, aasrc: viewAa, storage: viewStorage, thanks: viewThanks, upCard: upCard, setUpdateDlg: setUpdateDlg };
  };
})(window);
