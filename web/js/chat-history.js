/* AI 工作本机历史。搜索不读取工具参数、屏幕回传、提示词或草稿。 */
(function (w) {
  'use strict';
  var C = w.Core, esc = C.esc;

  // 保持 UTF-16 偏移不变，方便在原文上标出全角和大小写不同的匹配。
  function fold(text) {
    return text.replace(/[！-～　]/g, function (c) {
      return c === '　' ? ' ' : String.fromCharCode(c.charCodeAt(0) - 0xfee0);
    }).replace(/İ/g, 'i').toLowerCase();
  }
  function terms(query) {
    return Array.from(new Set(fold(query).split(/\s+/).filter(Boolean)));
  }
  function matches(text, words) {
    var folded = fold(text);
    return words.every(function (word) { return folded.includes(word); });
  }
  function messageText(m) {
    if (m.untrusted || m.studio || m.err || (m.role !== 'user' && m.role !== 'assistant')) return '';
    return [m.content, m.computer && m.computer.text].filter(Boolean).join(' ');
  }
  function hits(s, words) {
    var result = [];
    if (words.length) s.msgs.forEach(function (m, i) {
      if (matches(messageText(m), words)) result.push(i);
    });
    return result;
  }
  function highlight(text, words, excerpt) {
    if (!words.length) return esc(text);
    var original = text.replace(/\s+/g, ' '), folded = fold(original);
    var start = 0, end = original.length;
    if (excerpt) {
      var first = words.reduce(function (at, word) {
        var i = folded.indexOf(word);
        return i < 0 ? at : Math.min(at, i);
      }, end);
      start = Math.max(0, first - 10);
      end = Math.min(end, start + 76);
    }
    var spans = [];
    words.forEach(function (word) {
      var i = folded.indexOf(word, start);
      while (i >= 0 && i < end) {
        spans.push([i, Math.min(i + word.length, end)]);
        i = folded.indexOf(word, i + word.length);
      }
    });
    spans.sort(function (a, b) { return a[0] - b[0]; });
    var pos = start, html = start ? '…' : '';
    spans.forEach(function (span) {
      if (span[1] <= pos) return;
      html += esc(original.slice(pos, span[0])) + '<mark>' +
        esc(original.slice(Math.max(pos, span[0]), span[1])) + '</mark>';
      pos = span[1];
    });
    return html + esc(original.slice(pos, end)) + (end < original.length ? '…' : '');
  }
  // 只从会话里现有的任务推导定位点。存档会过滤部分消息，不能持久化下标。
  function activity(s, running) {
    var result = {running:[], pending:[], unread:[]};
    s.msgs.forEach(function (m, i) {
      if (m.role !== 'assistant' || m.untrusted) return;
      var pc = m.computer;
      if ((pc && pc.job && !pc.done && !pc.error) || (m.studio && running && running(m.studio))) {
        result.running.push(i);
      }
      if (m.localList && Array.isArray(m.items) && m.items.some(function (_, n) {
        return !m.done || !m.done[n];
      })) result.pending.push(i);
      if (m.workUnread === true && (pc || m.studio || m.task)) result.unread.push(i);
    });
    return result;
  }
  function rows(sessions, titleOf, query, archived, running) {
    var words = terms(query), list = [];
    sessions.forEach(function (s) {
      if (archived !== null && !!s.archived !== archived) return;
      var title = titleOf(s), found = hits(s, words);
      if (words.length && !found.length && !matches(title, words)) return;
      var snippet = found.length ? messageText(s.msgs[found[found.length - 1]]) : '';
      list.push({s:s, activity:activity(s, running), title:highlight(title, words), snippet:snippet && highlight(snippet, words, true)});
    });
    return list.sort(function (a, b) {
      return Number(!!a.s.archived) - Number(!!b.s.archived) ||
        Number(!!b.s.pinned) - Number(!!a.s.pinned) || (b.s.at || 0) - (a.s.at || 0);
    });
  }

  // 按搜索和归档范围内的会话计数，同一会话可同时有任务、清单和未读结果。
  function select(rows, selected) {
    var counts = {all:rows.length, running:0, pending:0, unread:0};
    var visible = rows.filter(function (row) {
      var a = row.activity;
      if (a.running.length) counts.running++;
      if (a.pending.length) counts.pending++;
      if (a.unread.length) counts.unread++;
      return !selected || selected === 'all' || (a[selected] && a[selected].length);
    });
    return {rows:visible, counts:counts};
  }

  // 单独的小文件，输入不触发整个对话存档的序列化。配对内容和附件仅留内存。
  function drafts(sessions, warn) {
    var file = 'chat-drafts.json', entries = new Map(), timer, dirty = false, limit = 30;
    var saved = C.store.get(file, []), ids = new Set(sessions.map(function (s) { return s.id; }));
    if (Array.isArray(saved)) saved.forEach(function (d) {
      if (d && ids.has(d.id) && typeof d.text === 'string') entries.set(d.id, d);
    });
    function flush() {
      clearTimeout(timer);
      if (!dirty) return true;
      var recent = Array.from(entries.values()).filter(function (d) { return !d.temporary; }).slice(-limit);
      dirty = !C.store.set(file, recent);
      if (dirty) warn('草稿保存失败，请检查本机存储');
      return !dirty;
    }
    function put(id, text, manual) {
      var old = entries.get(id);
      if (!text && !old) return;
      var temporary = !manual || /dshgo:\/\/pair|dsh\.remote\.pairing|\/pair#v1\.|[?&]token=|data:image\/|\[附件: /i.test(text);
      entries.delete(id);
      if (text) entries.set(id, {id:id, text:text, temporary:temporary});
      if ((old && !old.temporary) || (text && !temporary)) {
        dirty = true;
        clearTimeout(timer);
        if (text && !temporary) timer = setTimeout(flush, 400);
        else flush();
      }
    }
    w.addEventListener('pagehide', flush);
    w.document.addEventListener('visibilitychange', function () { if (w.document.hidden) flush(); });
    return {
      get:function (id) { return (entries.get(id) || {}).text || ''; },
      put:put, flush:flush,
      volatile:function(id){return !!(entries.get(id)||{}).temporary;},
      clear:function () { entries.clear(); dirty = true; flush(); }
    };
  }
  w.ChatHistory = {rows:rows, activity:activity, select:select, hits:hits, terms:terms, drafts:drafts};
})(window);
