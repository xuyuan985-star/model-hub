/* UI strings stay on the device. The news reader handles its bilingual text separately. */
(function (w, d) {
  'use strict';
  var C = w.Core, locale, words, originals = new WeakMap();
  var attrs = ['placeholder', 'title', 'alt', 'aria-label', 'aria-description', 'aria-valuetext'];
  var ignore = '[data-no-i18n],[translate="no"],[contenteditable],script,style,code,pre,' +
    '.ch-md,.ch-u .ch-bub,.ch-offer-preview,.ch-history-preview,.ch-history-text,.ch-file-name,' +
    '.ch-dtool pre,.ch-terminal,.viewer-article,.mine-identity small,.ch-user-text,.ch-snippet';
  var han = /[\u3400-\u9fff]/;
  function catalogue() {
    if (!words) words = C.store.asset('web/seed/ui-en.json');
    return !!(words && words['语言'] && words['榜单']);
  }
  function exact(key) { return Object.prototype.hasOwnProperty.call(words, key) ? words[key] : ''; }
  function quantity(n, unit) { return n + ' ' + unit + (+n === 1 ? '' : 's'); }
  // Keep numbers, model names, units and version strings intact in composed labels.
  function label(s) {
    if (!s || !han.test(s)) return s;
    var known = exact(s);
    if (known) return known;
    var dynamic = /^(?:当前：)(工作区写入|完整权限|只读|正在读取…|正在切换…|未确认)$/.exec(s);
    if (dynamic) return exact(dynamic[1]) || dynamic[1];
    dynamic = /^当前执行权限：(工作区写入|完整权限|只读|未确认)$/.exec(s);
    if (dynamic) return 'Current permission: ' + label(dynamic[1]);
    dynamic = /^查询时权限：(工作区写入|完整权限|只读|未确认)$/.exec(s);
    if (dynamic) return 'Permission at the time: ' + label(dynamic[1]);
    dynamic = /^(执行权限已切换为 |已切换执行权限：)(.+)$/.exec(s);
    if (dynamic) return 'Permission changed to ' + label(dynamic[2]);
    dynamic = /^(会话历史已压缩 · |压缩未完成：)([\s\S]+)$/.exec(s);
    if (dynamic) return (dynamic[1] === '压缩未完成：' ? 'Couldn’t compact the chat: ' : 'Chat history compacted · ') + dynamic[2];
    dynamic = /^(.*)，刷新引擎状态$/.exec(s);
    if (dynamic) return label(dynamic[1]) + ', refresh engine status';
    dynamic = /^(正在启动本机 DSH 引擎|正在更新本机 DSH 引擎|正在展开 Linux 运行环境)( \d+%)?(，可先返回。)?$/.exec(s);
    if (dynamic) return (exact(dynamic[1]) || dynamic[1]) + (dynamic[2] || '') +
      (dynamic[3] ? '. You can go back while it starts.' : '');
    dynamic = /^已导入 (\d+) 个模型到本机 DSH$/.exec(s);
    if (dynamic) return 'Imported ' + quantity(dynamic[1], 'model') + ' into local DSH';
    dynamic = /^已自动接入灵搭模型接口（(\d+) 个模型）$/.exec(s);
    if (dynamic) return 'Connected your provider · ' + quantity(dynamic[1], 'model');
    dynamic = /^(发送给 |DSH 模型已切换为 )(.+)$/.exec(s);
    if (dynamic) return (dynamic[1] === '发送给 ' ? 'Send to ' : 'DSH model changed to ') + dynamic[2];
    dynamic = /^接口 (\d+)$/.exec(s);
    if (dynamic) return 'Provider ' + dynamic[1];
    dynamic = /^(AI 工作，)?(\d+) (条任务结果未读|条未读结果)$/.exec(s);
    if (dynamic) return (dynamic[1] ? 'AI Work, ' : '') + quantity(dynamic[2], 'unread result');
    dynamic = /^(\d+) (段思考|次工具调用|次失败)$/.exec(s);
    if (dynamic) return quantity(dynamic[1], {'段思考':'reasoning step','次工具调用':'tool call','次失败':'failure'}[dynamic[2]]);
    dynamic = /^输入 ([\d,.]+) 输出 ([\d,.]+)(?: 缓存 ([\d.]+%))?$/.exec(s);
    if (dynamic) return 'Input ' + dynamic[1] + ' · Output ' + dynamic[2] + (dynamic[3] ? ' · Cached ' + dynamic[3] : '');
    var m = /^(\d+)\s*(分钟|小时|天|秒)前$/.exec(s);
    if (m) return m[1] + {分钟:' min',小时:' hr',天:'d',秒:'s'}[m[2]] + ' ago';
    m = /^再看\s*([\d,]+)\s*[个条款家张]$/.exec(s);
    if (m) return 'Show ' + m[1] + ' more';
    m = /^当前平台：(.+)$/.exec(s);
    if (m) return 'Platform: ' + m[1];
    m = /^(?:共\s*|另\s*)?([\d,.]+)\s*(款模型|款|个模型|人|条|个|次|张|天|项|个结果|秒|分钟|小时|字|分|款免费\/套餐|条记录|次会话|个托管节点|个账号|款免费|家厂商|个平台)$/.exec(s);
    if (m) {
      var unit = {款模型:'model',款:'model',个模型:'model',人:'user',条:'item',个:'item',次:'time',
        张:'card',天:'day',项:'item',个结果:'result',秒:'second',分钟:'minute',小时:'hour',字:'character',分:'point',
        '款免费/套餐':'free or bundled model',条记录:'record',次会话:'session',个托管节点:'endpoint',个账号:'account',
        款免费:'free model',家厂商:'provider',个平台:'platform'}[m[2]];
      return quantity(m[1], unit);
    }
    m = /^(入|出|首字|混合|汇率)\s*([¥$\d].*)$/.exec(s);
    if (m) return ({入:'In ',出:'Out ',首字:'TTFT ',混合:'Blended ',汇率:'FX '})[m[1]] + label(m[2]);
    m = /^([\d$¥,.]+)\s*\/(分钟|千图|百万|次|张|月|天)$/.exec(s);
    if (m) return m[1] + '/' + ({分钟:'min',千图:'1K images',百万:'M',次:'call',张:'image',月:'mo',天:'day'})[m[2]];
    m = /^超过(?:全榜)?\s*([\d.]+)%\s*模型$/.exec(s);
    if (m) return 'Ahead of ' + m[1] + '% of models';
    m = /^更新于\s+(.+)$/.exec(s);
    if (m) return 'Updated ' + m[1];
    m = /^(进入|搜索|当前版本|最新版本|版本号|已下载|正在下载|更新至|上次更新|当前模型|余额|剩余|约|第)\s*[：:]?\s*(.+)$/.exec(s);
    if (m && (!han.test(m[2]) || exact(m[2]))) return ({
      进入:'Play ',搜索:'Search ',当前版本:'Current version ',最新版本:'Latest version ',版本号:'Version ',
      已下载:'Downloaded ',正在下载:'Downloading ',更新至:'Update to ',上次更新:'Last updated ',当前模型:'Model ',
      余额:'Balance ',剩余:'Remaining ',约:'~',第:'#'
    })[m[1]] + (exact(m[2]) || m[2]);
    m = /^(.*?)([（(]\s*[\d.,%/ +\-]+\s*[)）]|[\d,.]+%?|[：:…！?？])$/.exec(s);
    if (m && exact(m[1].trim())) return exact(m[1].trim()) + (/^\d|^[（(]/.test(m[2])?' ':'') +
      m[2].replace('（','(').replace('）',')').replace('：',':').replace('？','?').replace('！','!');
    m = /^([\d.,]+)\s*(字\/秒|元|美元|人民币|万|亿|倍|级|万 tokens|次\/天|分钟后|小时后|天后)$/.exec(s);
    if (m) return m[1] + { '字/秒':' chars/s',元:' CNY',美元:' USD',人民币:' CNY',万:' × 10k',亿:' × 100M',
      倍:'×',级:' levels','万 tokens':' × 10k tokens','次/天':'/day',分钟后:' min later',小时后:' hr later',天后:'d later'}[m[2]];
    return s;
  }
  function translate(value) {
    if (locale !== 'en' || !value || !han.test(value)) return value;
    // Model IDs and custom names can themselves be words in the UI dictionary.
    // Keep the portion after the DSH header verbatim, including spaces and dots.
    var header = /^(切换模型，)?本机 DSH · (.+)$/.exec(value);
    if (header) return (header[1] ? 'Switch model, ' : '') + 'Local DSH · ' +
      (/^(切换中…|默认模型|未记录模型)$/.test(header[2]) ? label(header[2]) : header[2]);
    // Only translate the action. A model ID can also be a UI dictionary entry.
    var model = /^切换模型，(.+)$/.exec(value);
    if (model) return 'Switch model, ' + (/^(切换中…|默认模型|未记录模型|选择模型|请选择模型|请检查 API 设置)$/.test(model[1]) ? label(model[1]) : model[1]);
    var key = value.trim().replace(/\s+/g, ' ');
    var text = exact(key) || key.split(/(\s*[·｜|•]\s*|\s+\/\s+)/).map(label).join('');
    return text === key ? value : value.replace(value.trim(), function () { return text; });
  }
  // Translate the view only. Never change settings values, data-* actions, editable text or saved messages.
  function apply(node, attr) {
    var raw = attr ? node.getAttribute(attr) : node.nodeValue;
    if (!raw) return;
    var table = originals.get(node), saved = table && table[attr];
    if (saved && raw === saved.output) {
      if (locale === 'en') return;
      raw = saved.input;
    } else if (!han.test(raw)) return;
    var next = translate(raw);
    if (next === raw && !saved) return;
    if (locale === 'en') {
      if (!table) originals.set(node, table = Object.create(null));
      table[attr] = { input: raw, output: next };
    } else if (table) delete table[attr];
    if (attr) node.setAttribute(attr, next);
    else node.nodeValue = next;
  }
  function visit(node) {
    if (node.nodeType === 3) { apply(node, ''); return; }
    if (node.nodeType !== 1 || node.matches(ignore)) return;
    // An option without value derives its form value from the label.
    if (node.tagName === 'OPTION' && !node.hasAttribute('value')) node.value = node.value;
    if (node.hasAttributes()) attrs.forEach(function (a) { if (node.hasAttribute(a)) apply(node, a); });
    if (node.tagName === 'INPUT' || node.tagName === 'TEXTAREA') return;
    for (var child = node.firstChild; child; child = child.nextSibling) visit(child);
  }
  var observer = new MutationObserver(function (batch) {
    var roots = new Set();
    batch.forEach(function (change) {
      if (change.type === 'childList') change.addedNodes.forEach(function (n) { roots.add(n); });
      else if (change.type === 'characterData') roots.add(change.target);
      else if (!change.target.closest(ignore)) apply(change.target, change.attributeName);
    });
    roots.forEach(function (n) {
      if (!n.isConnected || !n.parentElement || n.parentElement.closest(ignore + ',textarea')) return;
      if (n.nodeType === 3 && !han.test(n.nodeValue)) return;
      visit(n);
    });
  });
  function sync() {
    var next = C.settings.language === 'en' && catalogue() ? 'en' : 'zh';
    if (locale === next) return;
    observer.disconnect();
    var previous = locale;
    locale = next;
    d.documentElement.lang = locale === 'en' ? 'en' : 'zh-CN';
    if (previous || locale === 'en') {
      visit(d.body);
      visit(d.querySelector('title'));
    }
    if (locale === 'en') observer.observe(d.body, { subtree:true, childList:true, characterData:true, attributeFilter:attrs });
    else originals = new WeakMap();
    if (previous) C.emit('language', locale);
  }
  w.I18n = {
    lang: function () { return locale; },
    t: translate,
    set: function (value) {
      if (value !== 'zh' && value !== 'en' || value === 'en' && !catalogue()) return false;
      return locale === value || C.saveSettings({ language:value });
    }
  };
  C.on('settings', sync);
  sync();
})(window, document);
