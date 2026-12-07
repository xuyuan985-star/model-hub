/* game-skill.js — 第 13 条：skill 卡 / mcp 卡（数据 + 卡面 / 卡背 / 图鉴片段）
 *
 * 加载顺序（index.html 由队长接）：duel-data.js → game-skill.js → duel.js
 * 依赖：window.DuelData（数值表，可选；缺了也能渲染，只是没有对战数值）
 *
 * ───────────────────────────── window.GAME_SKILL ─────────────────────────────
 *   list      Array<Card>   全部卡（skill 在前、mcp 在后，共 34 张）
 *   byKey     Object<key, Card>
 *   groups    { skill: Array<Card>, mcp: Array<Card>, byRarity: { R, SR, SSR, UR } }
 *   get(key)                 取一张卡（找不到返回 null）
 *   cardFace(m)              卡面 HTML（.gsk-face，含图标 / 名称 / 出品方 / 能力 / 词条 / 数值）
 *   cardBack(m)              卡背 HTML（.gsk-back，含稀有度纹样 + 种类图标 + 编号）
 *   skillHtml(m)             skill 卡整卡（卡面 + 卡背），图鉴 / 详情里用
 *   mcpHtml(m)               mcp 卡整卡（卡面 + 卡背）
 *   tileHtml(m)              图鉴格子（.gp-btile 结构 + data-gsk），与 game.js 的 tileHtml 对齐
 *   tilesHtml(opts)          图鉴整段 HTML（opts.kind / opts.rarity / opts.fold / opts.open）
 *   iconSvg(m)               24×24 内联 SVG（currentColor 描边），skill 与 mcp 两套画法
 *   FACES / BACKS            单例模板（给 duel.js 复用）
 *
 * Card 字段：{ key, kind:'skill'|'mcp', name, vendor, desc, tags[], hp, atk, cost,
 *             rarity:'R'|'SR'|'SSR'|'UR', rule, cardKind:'event'|'support'|'equip', icon, no }
 *   hp / atk / cost 是对战用的数值（duel.js 直接读 DuelData.CARDS[key]）。
 *
 * 硬约束：ES2019（不用 ?? / 可选链 / class fields / replaceAll / Object.fromEntries /
 * .at() / Array.flat）；模板一律字符串拼接 + esc()；颜色只用 app.css 变量 + 四个稀有度 hex
 * + 卡包印刷色 + rgba()；动效只用 transform / opacity。
 */
(function (w) {
  'use strict';
  var D = w.DuelData || null;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  var RARITY_COLOR = { R: '#8a94a6', SR: '#3b82f6', SSR: '#f59e0b', UR: '#ec4899' };
  var RARITY = ['R', 'SR', 'SSR', 'UR'];
  var TIER = { R: 1, SR: 2, SSR: 3, UR: 4 };

  /* ================= 图标：24×24 viewBox，currentColor 描边（对齐 game-art.js 的 emblemSvg） =================
   * skill 系：齿轮 / 闪电 / 放大镜 / 终端 / 画笔……（动作感）
   * mcp   系：插头 / 节点 / 服务器 / 协议握手……（连接感）
   * 两套的线宽与留白一致，14px 下仍能靠轮廓区分。 */
  var ICON = {
    /* ---------- skill ---------- */
    search:   '<circle cx="11" cy="11" r="6.2"/><path d="M15.6 15.6L21 21"/>',
    code:     '<path d="M8.5 7L3.5 12l5 5"/><path d="M15.5 7l5 5-5 5"/><path d="M13.4 5l-2.8 14"/>',
    browser:  '<rect x="3" y="4.5" width="18" height="15" rx="2.4"/><path d="M3 9h18"/><path d="M6.4 6.8h.01M9 6.8h.01"/>',
    cursor:   '<path d="M5 3.5l13.5 7.2-5.6 1.6-2 5.6z"/><path d="M14 14.4l4.4 4.4"/>',
    folder:   '<path d="M3 6.5A1.5 1.5 0 014.5 5h4.2l2 2.4h8.8A1.5 1.5 0 0121 8.9v8.6A1.5 1.5 0 0119.5 19h-15A1.5 1.5 0 013 17.5z"/>',
    doc:      '<path d="M6 3.5h7.5L19 9v11.5H6z"/><path d="M13.5 3.5V9H19"/><path d="M9 13h7M9 16.4h5"/>',
    brush:    '<path d="M14.5 4.2l5.3 5.3-8.4 8.4H6.1v-5.3z"/><path d="M12.2 6.5l5.3 5.3"/><path d="M4 20.5c1.4-1.2 3-.9 4.4 0"/>',
    compass:  '<circle cx="12" cy="12" r="8.6"/><path d="M15.4 8.6l-2 4.8-4.8 2 2-4.8z"/>',
    chart:    '<path d="M4 20V4"/><path d="M4 20h16"/><path d="M8 16.5v-4M12 16.5V8M16 16.5v-6.5"/>',
    db:       '<ellipse cx="12" cy="6.2" rx="7.2" ry="2.8"/><path d="M4.8 6.2v11.6c0 1.5 3.2 2.8 7.2 2.8s7.2-1.3 7.2-2.8V6.2"/><path d="M4.8 12c0 1.5 3.2 2.8 7.2 2.8s7.2-1.3 7.2-2.8"/>',
    branch:   '<circle cx="7" cy="5.5" r="2.2"/><circle cx="7" cy="18.5" r="2.2"/><circle cx="17" cy="9.5" r="2.2"/><path d="M7 7.7v8.6"/><path d="M17 11.7c0 3.6-4.2 3.4-8 4.6"/>',
    terminal: '<rect x="3" y="4.5" width="18" height="15" rx="2.4"/><path d="M7 9.4l3 2.6-3 2.6"/><path d="M12.6 15.2h4.6"/>',
    mail:     '<rect x="3" y="5.5" width="18" height="13" rx="2.2"/><path d="M3.6 7l8.4 6 8.4-6"/>',
    calendar: '<rect x="3.5" y="5" width="17" height="15" rx="2.2"/><path d="M3.5 10h17"/><path d="M8 3.4v3.2M16 3.4v3.2"/><path d="M8 13.6h2.2M13.8 13.6H16M8 16.8h2.2"/>',
    book:     '<path d="M4 5.2c2.6-1.2 5-1.2 8 .6 3-1.8 5.4-1.8 8-.6v12.6c-2.6-1.2-5-1.2-8 .6-3-1.8-5.4-1.8-8-.6z"/><path d="M12 5.8v12.6"/>',
    flow:     '<rect x="3.2" y="4" width="6.2" height="5" rx="1.4"/><rect x="14.6" y="15" width="6.2" height="5" rx="1.4"/><rect x="14.6" y="4" width="6.2" height="5" rx="1.4"/><path d="M9.4 6.5h5.2M9.4 6.5v11h5.2"/>',
    wave:     '<path d="M3.5 12h2.4l1.8-5 3 10 3-12 2.6 9 1.6-2H20.5"/>',
    speaker:  '<path d="M4 9.5h3.4L12 5.5v13l-4.6-4H4z"/><path d="M15.4 9.2a4 4 0 010 5.6M18 6.8a7.4 7.4 0 010 10.4"/>',
    /* ---------- mcp ---------- */
    plug:     '<path d="M9 3.5v5M15 3.5v5"/><path d="M6.5 8.5h11v3.2a5.5 5.5 0 01-11 0z"/><path d="M12 17.2v3.3"/>',
    server:   '<rect x="3.5" y="4.5" width="17" height="6" rx="1.6"/><rect x="3.5" y="13.5" width="17" height="6" rx="1.6"/><path d="M6.8 7.5h.01M6.8 16.5h.01"/><path d="M10.4 7.5h5M10.4 16.5h5"/>',
    nodes:    '<circle cx="6" cy="6" r="2.3"/><circle cx="18" cy="6" r="2.3"/><circle cx="12" cy="18" r="2.3"/><path d="M8.1 7.3l3.3 3.2M15.9 7.3l-3.3 3.2M12 11.4v4.3"/>',
    hub:      '<circle cx="12" cy="12" r="3"/><path d="M12 3v6M12 15v6M3 12h6M15 12h6"/><circle cx="12" cy="3" r="1.3"/><circle cx="12" cy="21" r="1.3"/><circle cx="3" cy="12" r="1.3"/><circle cx="21" cy="12" r="1.3"/>',
    cloud:    '<path d="M7.4 18.5a4 4 0 01-.6-7.9 5.2 5.2 0 0110.1-1.2 3.6 3.6 0 01.5 7.1z"/><path d="M9.4 14.4l2.6 2.6 2.6-2.6M12 11v6"/>',
    clock:    '<circle cx="12" cy="12" r="8.6"/><path d="M12 7v5.3l3.4 2"/>',
    flask:    '<path d="M9.5 3.5h5M10.5 3.5v5.4L5.2 18a2 2 0 001.7 3h10.2a2 2 0 001.7-3l-5.3-9.1V3.5"/><path d="M7.6 15h8.8"/>',
    chat:     '<path d="M4 5.5h16v11H9.5L5.5 20v-3.5H4z"/><path d="M8 9.4h8M8 12.6h5"/>',
    page:     '<rect x="4.5" y="3.5" width="15" height="17" rx="2"/><path d="M8 8h8M8 11.6h8M8 15.2h5"/>',
    drive:    '<path d="M8.4 4.5h7.2L20 9v10.5H4V9z"/><path d="M4 9h16"/><path d="M12 12.2v4.6M9.9 14.4h4.2"/>',
    table:    '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M3.5 9.5h17M3.5 14.5h17M9.5 4.5v15"/>',
    shield:   '<path d="M12 3.5l7.4 3v5.6c0 4.2-3 7.2-7.4 8.4-4.4-1.2-7.4-4.2-7.4-8.4V6.5z"/><path d="M9.2 12.2l2 2 3.6-3.8"/>',
    bolt:     '<path d="M13.6 3.2L5.8 13.4h5.2l-1 7.4 8.2-10.6h-5.4z"/>',
    grid:     '<rect x="3.5" y="3.5" width="7" height="7" rx="1.4"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.4"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.4"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.4"/>',
    link:     '<path d="M10.2 13.8a3.6 3.6 0 005.1 0l2.6-2.6a3.6 3.6 0 00-5.1-5.1l-1.2 1.2"/><path d="M13.8 10.2a3.6 3.6 0 00-5.1 0l-2.6 2.6a3.6 3.6 0 005.1 5.1l1.2-1.2"/>'
  };
  var SKILL_ICON = { search: 1, code: 1, browser: 1, cursor: 1, folder: 1, doc: 1, brush: 1, compass: 1, chart: 1, db: 1, branch: 1, terminal: 1, mail: 1, calendar: 1, book: 1, flow: 1, wave: 1, speaker: 1 };
  var MCP_ICON = { plug: 1, server: 1, nodes: 1, hub: 1, cloud: 1, clock: 1, flask: 1, chat: 1, page: 1, drive: 1, table: 1, shield: 1, bolt: 1, grid: 1, link: 1 };

  function iconSvg(icon) {
    var p = ICON[icon];
    if (!p) return '';
    return '<svg class="gsk-ic" viewBox="0 0 24 24" aria-hidden="true">' + p + '</svg>';
  }
  function kindBadge(kind) { return kind === 'mcp' ? 'MCP' : 'SKILL'; }
  function kindIcon(kind) { return iconSvg(kind === 'mcp' ? 'plug' : 'bolt'); }

  /* ================= 卡表 ================= */
  /* rule = 对战里的规则文本（duel.js 直接用）；desc = 一句话能力；tags = 特点词条 */
  var RAW = [
    /* ---------- skill 卡（18 张）= 事件牌 ---------- */
    ['sk-websearch', 'skill', 'Web Search', 'OpenAI', '实时联网检索，把最新网页结果带进回答。',
      ['联网', '实时', '引用'], 'SSR', 'search', '摸 2 张牌。'],
    ['sk-codeinterp', 'skill', 'Code Interpreter', 'OpenAI', '沙箱里写代码并执行，算数、画图、跑数据。',
      ['代码执行', '沙箱', '数据分析'], 'SSR', 'code', '本回合我方下一次攻击伤害 +2。'],
    ['sk-browser', 'skill', 'Browser Use', 'Anthropic', '让模型自己开浏览器点页面、填表单、截图。',
      ['自动化', '网页操作'], 'SR', 'browser', '弃掉对手 1 张手牌。'],
    ['sk-computer', 'skill', 'Computer Use', 'Anthropic', '直接看屏幕、动鼠标敲键盘，操作整台电脑。',
      ['桌面操控', '视觉', '长任务'], 'UR', 'cursor', '对手本回合下次行动骰耗 +2。'],
    ['sk-filesystem', 'skill', 'File System', 'Anthropic', '读写本地文件，改完存盘、批量重命名。',
      ['文件读写', '本地'], 'R', 'folder', '摸 1 张牌（0 费）。'],
    ['sk-docparse', 'skill', 'PDF / Doc Parse', 'Google', '把 PDF、Word、扫描件拆成结构化文字。',
      ['文档解析', 'OCR'], 'SR', 'doc', '摸 1 张牌，当前角色回复 1 点生命。'],
    ['sk-imagegen', 'skill', 'Image Generation', 'Google', '按文字描述出图，可指定画风与构图。',
      ['文生图', '多模态'], 'SSR', 'brush', '对对手任意一名存活角色造成 1 点伤害。'],
    ['sk-deepresearch', 'skill', 'Deep Research', 'OpenAI', '自己拆题目、查几十个来源、写出带引用的报告。',
      ['多步调研', '长报告'], 'UR', 'compass', '摸 3 张牌。'],
    ['sk-dataanalysis', 'skill', 'Data Analysis', 'Google', '读表格做统计、找趋势、出结论图表。',
      ['表格', '统计'], 'SR', 'chart', '本回合额外获得 1 次重掷全部骰子的机会。'],
    ['sk-sql', 'skill', 'SQL Query', 'Databricks', '写 SQL 查库，把结果整理成可读答案。',
      ['数据库', '查询'], 'SR', 'db', '拆掉对手 1 张支援牌（没有支援就改为弃对手 1 张手牌）。'],
    ['sk-git', 'skill', 'Git 操作', 'GitHub', '克隆仓库、建分支、提交、看 diff、提 PR。',
      ['版本控制', '协作'], 'SR', 'branch', '本回合我方下一次行动骰耗 -1。'],
    ['sk-shell', 'skill', 'Shell 执行', 'Anthropic', '在受控容器里跑命令行，装依赖、跑测试。',
      ['命令行', '高风险'], 'SSR', 'terminal', '对对手当前角色造成 2 点伤害。'],
    ['sk-email', 'skill', 'Email 收发', 'Google', '读收件箱、起草回复、按条件分类归档。',
      ['邮件', '自动化'], 'R', 'mail', '摸 1 张牌，对手本回合下次行动骰耗 +1。'],
    ['sk-calendar', 'skill', 'Calendar 日程', 'Google', '查日程、排会议、避开冲突时段。',
      ['日程', '提醒'], 'R', 'calendar', '本回合我方下一次切换角色不消耗骰子。'],
    ['sk-kb', 'skill', 'Knowledge Base 检索', 'Microsoft', '在企业知识库里做语义检索并给出出处。',
      ['向量检索', '企业'], 'SR', 'book', '摸 1 张牌；我方每有 1 张支援牌再摸 1 张。'],
    ['sk-workflow', 'skill', 'Workflow 编排', 'Microsoft', '把多个工具串成流水线，按条件分支重试。',
      ['编排', '多工具'], 'SSR', 'flow', '摸 2 张牌，本回合我方下一次行动骰耗 -1。'],
    ['sk-stt', 'skill', 'Speech-to-Text', 'OpenAI', '把录音转成文字，带时间戳与说话人区分。',
      ['语音识别', '转写'], 'R', 'wave', '弃掉我方最左边 1 张手牌，摸 2 张牌（0 费）。'],
    ['sk-tts', 'skill', 'Text-to-Speech', 'ElevenLabs', '把文字念成自然人声，可换音色与情绪。',
      ['语音合成', '音色'], 'SR', 'speaker', '当前角色回复 2 点生命。'],
    /* ---------- mcp 卡（16 张）= 装备牌 / 常驻支援牌 ---------- */
    ['mcp-filesystem', 'mcp', 'server-filesystem', 'Anthropic', '官方 MCP 服务器：受控目录里的文件读写、搜索、批量改。',
      ['官方', '文件', '本地'], 'SR', 'folder', '支援：每回合开始额外获得 1 颗万能骰。'],
    ['mcp-github', 'mcp', 'server-github', 'GitHub', '仓库、Issue、PR、代码搜索全部通过协议暴露给模型。',
      ['官方', '仓库', '协作'], 'SSR', 'branch', '支援：我方元素战技骰耗 -1。'],
    ['mcp-postgres', 'mcp', 'server-postgres', 'Anthropic', '只读连接 Postgres，执行查询并返回结构化结果。',
      ['官方', '数据库'], 'SSR', 'db', '支援：每回合结束摸 1 张牌。'],
    ['mcp-memory', 'mcp', 'server-memory', 'Anthropic', '基于知识图谱的长期记忆，跨会话记住实体与关系。',
      ['官方', '记忆', '知识图谱'], 'SR', 'nodes', '装备：佩戴角色每次行动后额外获得 1 点能量。'],
    ['mcp-fetch', 'mcp', 'server-fetch', 'Anthropic', '抓取网页并转成模型好读的 Markdown。',
      ['官方', '抓取', '网页'], 'R', 'cloud', '支援：我方普通攻击伤害 +1。'],
    ['mcp-seqthink', 'mcp', 'server-sequential-thinking', 'Anthropic', '把复杂问题拆成可回溯的思维步骤，一步步推。',
      ['官方', '推理', '结构化'], 'UR', 'hub', '装备：佩戴角色元素爆发伤害 +2。'],
    ['mcp-puppeteer', 'mcp', 'server-puppeteer', 'Anthropic', '无头浏览器自动化：导航、点击、截图、填表。',
      ['官方', '浏览器', '自动化'], 'SR', 'browser', '支援：我方每回合第一次切换角色不消耗骰子。'],
    ['mcp-playwright', 'mcp', 'server-playwright', 'Microsoft', '跨浏览器端到端测试：断言、录屏、跟踪。',
      ['官方', '测试', '浏览器'], 'SSR', 'cursor', '支援：我方元素战技命中时追加 1 点伤害。'],
    ['mcp-slack', 'mcp', 'server-slack', 'Anthropic', '频道消息收发、线程回复、文件上传。',
      ['官方', '聊天', '团队'], 'SR', 'chat', '支援：每回合额外获得 1 次重掷。'],
    ['mcp-notion', 'mcp', 'server-notion', 'Notion', '读写页面与数据库，把笔记变成模型可查的结构。',
      ['官方', '笔记', '知识库'], 'SR', 'page', '支援：手牌 ≤ 3 张时，每回合开始多摸 1 张。'],
    ['mcp-gdrive', 'mcp', 'server-google-drive', 'Google', '检索云端硬盘文件，导出文档内容给模型。',
      ['官方', '云盘', '文档'], 'R', 'drive', '支援：每回合可以弃 1 张手牌重摸 1 张。'],
    ['mcp-sqlite', 'mcp', 'server-sqlite', 'Anthropic', '本地 SQLite 建表、写入、查询一条龙。',
      ['官方', '数据库', '本地'], 'R', 'table', '装备：佩戴角色受到的伤害 -1（每次攻击，最低 1）。'],
    ['mcp-brave', 'mcp', 'server-brave-search', 'Brave', '独立索引的网页与本地搜索，结果不带广告。',
      ['官方', '搜索', '隐私'], 'SSR', 'search', '支援：我方触发的元素反应伤害 +1。'],
    ['mcp-everart', 'mcp', 'server-everart', 'Anthropic', '通过协议调用多种生图模型，直接把图存到本地。',
      ['官方', '生图', '多模型'], 'SR', 'brush', '装备：佩戴角色普通攻击额外附着自身元素。'],
    ['mcp-time', 'mcp', 'server-time', 'Anthropic', '时区换算、当前时间、日期推算的权威来源。',
      ['官方', '时间', '时区'], 'R', 'clock', '支援：每回合开始时把 1 颗骰子换成万能骰。'],
    ['mcp-everything', 'mcp', 'server-everything', 'Anthropic', '官方测试服务器：把协议的全部能力一次性演示出来。',
      ['官方', '参考实现', '全能力'], 'UR', 'grid', '支援：每回合开始额外获得 1 颗万能骰，重掷次数 +1。']
  ];

  var list = [], byKey = {};
  RAW.forEach(function (r, i) {
    var key = r[0], kind = r[1], cd = (D && D.CARDS && D.CARDS[key]) || null;
    var c = {
      key: key,
      kind: kind,
      name: r[2],
      vendor: r[3],
      desc: r[4],
      tags: r[5],
      rarity: r[6],
      icon: r[7],
      rule: r[8],
      cardKind: cd ? cd.kind : (kind === 'mcp' ? 'support' : 'event'),
      cost: cd ? cd.cost : 0,
      hp: cd ? cd.hp : 0,
      atk: cd ? cd.atk : 0,
      no: i + 1,
      tier: TIER[r[6]] || 1
    };
    if (kind === 'mcp' && !MCP_ICON[c.icon]) c.icon = 'plug';
    if (kind === 'skill' && !SKILL_ICON[c.icon]) c.icon = 'bolt';
    list.push(c);
    byKey[key] = c;
  });

  var groups = { skill: [], mcp: [], byRarity: { R: [], SR: [], SSR: [], UR: [] } };
  list.forEach(function (c) {
    groups[c.kind].push(c);
    groups.byRarity[c.rarity].push(c);
  });

  /* ================= 卡面 / 卡背 ================= */
  function stats(m) {
    var kindTxt = m.cardKind === 'event' ? '事件' : (m.cardKind === 'support' ? '支援' : '装备');
    var h = '<span class="gsk-st">';
    h += '<span class="gsk-st-c"><i>骰耗</i><b>' + esc(m.cost) + '</b></span>';
    if (m.cardKind === 'support') h += '<span class="gsk-st-c"><i>耐久</i><b>' + esc(m.hp) + '</b></span>';
    else h += '<span class="gsk-st-c"><i>攻击</i><b>' + (m.atk > 0 ? '+' + esc(m.atk) : '—') + '</b></span>';
    h += '<span class="gsk-st-c"><i>类型</i><b>' + kindTxt + '</b></span>';
    h += '</span>';
    return h;
  }

  function cardFace(m) {
    if (!m) return '';
    var h = '<span class="gsk-face gsk-k-' + esc(m.kind) + ' rar-' + esc(m.rarity) + '" style="--rc:' + RARITY_COLOR[m.rarity] + '">';
    h += '<i class="gsk-shine"></i>';
    h += '<span class="gsk-hd"><b class="gsk-kind">' + kindBadge(m.kind) + '</b><i class="gsk-rar">' + esc(m.rarity) + '</i></span>';
    h += '<span class="gsk-art">' + iconSvg(m.icon) + '</span>';
    h += '<b class="gsk-nm">' + esc(m.name) + '</b>';
    h += '<small class="gsk-vd">' + esc(m.vendor) + '</small>';
    h += '<span class="gsk-desc">' + esc(m.desc) + '</span>';
    h += '<span class="gp-tags gsk-tags">' + m.tags.map(function (t) { return '<i class="gp-sm">' + esc(t) + '</i>'; }).join('') + '</span>';
    h += stats(m);
    h += '<span class="gsk-rule">' + esc(m.rule) + '</span>';
    h += '</span>';
    return h;
  }

  /* 卡背：稀有度纹样按档叠加（1 → 4），只用 currentColor = var(--rc) 与卡包印刷色 */
  function star8(cx, cy, r1, r2) {
    var s = '', i, a, r;
    for (i = 0; i < 16; i++) {
      a = (i / 16) * Math.PI * 2 - Math.PI / 2;
      r = (i % 2) ? r2 : r1;
      s += (i ? 'L' : 'M') + f1(cx + Math.cos(a) * r) + ' ' + f1(cy + Math.sin(a) * r);
    }
    return s + 'Z';
  }
  function f1(n) { return (Math.round(n * 10) / 10).toString(); }
  function rays(cx, cy, r, n, wd) {
    var s = '', i, a0, a1;
    for (i = 0; i < n; i++) {
      a0 = (i / n) * Math.PI * 2;
      a1 = a0 + (wd / 360) * Math.PI * 2;
      s += '<path d="M' + cx + ' ' + cy + 'L' + f1(cx + Math.cos(a0) * r) + ' ' + f1(cy + Math.sin(a0) * r) +
        'L' + f1(cx + Math.cos(a1) * r) + ' ' + f1(cy + Math.sin(a1) * r) + 'Z"/>';
    }
    return s;
  }
  var bkSeq = 0;
  function backPattern(m) {
    var t = TIER[m.rarity] || 1, id = 'gskbk' + (++bkSeq), g = '';
    /* 白色层一律 currentColor + 各自的 opacity 属性：颜色由 .gsk-bk-pat 的 color 决定，代码里不写死色值 */
    g += '<defs>' +
      '<pattern id="' + id + 'd" width="10" height="10" patternUnits="userSpaceOnUse">' +
        '<circle cx="2.5" cy="2.5" r="1.1" fill="currentColor" fill-opacity=".24"/></pattern>' +
      '<pattern id="' + id + 'b" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(38)">' +
        '<rect width="6" height="1.1" fill="currentColor" fill-opacity=".10"/></pattern>' +
      '</defs>';
    g += '<rect width="216" height="284" fill="url(#' + id + 'd)"/>';
    if (t >= 2) g += '<g fill="currentColor" fill-opacity=".10">' + rays(108, 131, 250, 14, 8) + '</g>';
    if (t >= 3) {
      g += '<rect width="216" height="284" fill="url(#' + id + 'b)"/>' +
        '<circle cx="108" cy="131" r="96" fill="none" stroke="currentColor" stroke-opacity=".34" stroke-width="1.4" stroke-dasharray="6 8"/>' +
        '<path d="' + star8(108, 131, 90, 72) + '" fill="none" stroke="currentColor" stroke-opacity=".20" stroke-width="1.2"/>';
    }
    if (t >= 4) {
      g += '<circle cx="108" cy="131" r="104" fill="none" stroke="#ec4899" stroke-opacity=".55" stroke-width="2"/>' +
        '<circle cx="108" cy="131" r="108" fill="none" stroke="#f59e0b" stroke-opacity=".5" stroke-width="1.4" stroke-dasharray="18 10"/>' +
        '<circle cx="108" cy="131" r="112" fill="none" stroke="#3b82f6" stroke-opacity=".5" stroke-width="1.4" stroke-dasharray="4 9"/>' +
        '<g fill="#ffe600" fill-opacity=".9">' +
          '<path d="M26 30l3 9 9 3-9 3-3 9-3-9-9-3 9-3z"/>' +
          '<path d="M190 44l2.4 7 7 2.4-7 2.4-2.4 7-2.4-7-7-2.4 7-2.4z"/>' +
          '<path d="M186 236l2.4 7 7 2.4-7 2.4-2.4 7-2.4-7-7-2.4 7-2.4z"/>' +
          '<path d="M30 244l2.4 7 7 2.4-7 2.4-2.4 7-2.4-7-7-2.4 7-2.4z"/>' +
        '</g>';
    }
    return '<span class="gsk-bk-pat t-' + esc(m.rarity) + '"><svg viewBox="0 0 216 284" preserveAspectRatio="xMidYMid slice" aria-hidden="true">' + g + '</svg></span>';
  }

  function cardBack(m) {
    if (!m) return '';
    var h = '<span class="gsk-back gsk-k-' + esc(m.kind) + ' rar-' + esc(m.rarity) + '" style="--rc:' + RARITY_COLOR[m.rarity] + '">';
    h += backPattern(m);
    h += '<b class="gsk-bk-rar">' + esc(m.rarity) + '</b>';
    h += '<span class="gsk-bk-crest">' + kindIcon(m.kind) + '</span>';
    h += '<span class="gsk-bk-ic">' + iconSvg(m.icon) + '</span>';
    h += '<em class="gsk-bk-nm">' + esc(m.name) + '</em>';
    h += '<i class="gsk-bk-no">No.' + pad2(m.no) + ' · ' + kindBadge(m.kind) + '</i>';
    h += '<small>' + (m.kind === 'mcp' ? '协议典藏' : '技能典藏') + '</small>';
    h += '</span>';
    return h;
  }

  function skillHtml(m) {
    var c = typeof m === 'string' ? byKey[m] : m;
    if (!c) return '';
    return '<span class="gsk-card gsk-k-' + esc(c.kind) + ' rar-' + esc(c.rarity) + '" style="--rc:' + RARITY_COLOR[c.rarity] + '">' +
      cardFace(c) + cardBack(c) + '</span>';
  }
  function mcpHtml(m) {
    var c = typeof m === 'string' ? byKey[m] : m;
    if (!c || c.kind !== 'mcp') return '';
    return skillHtml(c);
  }

  /* ================= 图鉴片段 ================= */
  /* 复用 game.js tileHtml 的结构（.gp-btile + .gp-img + <b> + .gp-btile-sub），只把 data-book 换成 data-gsk */
  function tileHtml(m) {
    if (!m) return '';
    var tag = (m.tags && m.tags.length) ? '<i class="gp-sm">' + esc(m.tags[0]) + '</i>' : '';
    return '<button class="gp-btile gsk-tile rar-' + esc(m.rarity) + ' gsk-k-' + esc(m.kind) + '" type="button" data-gsk="' + esc(m.key) + '" style="--rc:' + RARITY_COLOR[m.rarity] + '">' +
      '<span class="gp-img gsk-img">' + iconSvg(m.icon) + '</span>' +
      '<b>' + esc(m.name) + '</b>' +
      '<span class="gp-btile-sub"><small>' + esc(m.vendor) + '</small>' + tag + '</span></button>';
  }

  /* opts.kind: 'skill' | 'mcp' | 'all'（默认 all）；opts.rarity 过滤；opts.fold 折叠张数（0 = 不折叠） */
  function tilesHtml(opts) {
    opts = opts || {};
    var wantKind = opts.kind || 'all', fold = opts.fold == null ? 0 : opts.fold;
    var out = '';
    ['skill', 'mcp'].forEach(function (kind) {
      if (wantKind !== 'all' && wantKind !== kind) return;
      var all = groups[kind];
      if (opts.rarity) all = all.filter(function (c) { return c.rarity === opts.rarity; });
      if (!all.length) return;
      out += '<div class="gp-book-pool gsk-pool"><span>' + (kind === 'mcp' ? 'MCP 协议卡' : 'Skill 技能卡') + '</span><small>' + all.length + ' 张</small></div>';
      var shown = 0, hidden = 0;
      RARITY.slice().reverse().forEach(function (r) {
        var arr = all.filter(function (c) { return c.rarity === r; });
        if (!arr.length) return;
        var tiles = '';
        arr.forEach(function (c) {
          if (fold && shown >= fold) { hidden++; return; }
          shown++; tiles += tileHtml(c);
        });
        if (!tiles) return;
        out += '<div class="gp-book-rar" style="--rc:' + RARITY_COLOR[r] + '"><span class="gp-rar-badge">' + r + '</span><small>' + arr.length + ' 张</small></div>';
        out += '<div class="gp-book">' + tiles + '</div>';
      });
      if (hidden) out += '<button class="gp-book-more gsk-more" type="button" data-gskmore="' + kind + '">展开其余 <b>' + hidden + '</b> 张</button>';
    });
    return out;
  }

  function get(key) { return byKey[key] || null; }

  w.GAME_SKILL = {
    list: list,
    byKey: byKey,
    groups: groups,
    get: get,
    cardFace: cardFace,
    cardBack: cardBack,
    skillHtml: skillHtml,
    mcpHtml: mcpHtml,
    tileHtml: tileHtml,
    tilesHtml: tilesHtml,
    iconSvg: iconSvg,
    RARITY: RARITY,
    RARITY_COLOR: RARITY_COLOR,
    TIER: TIER,
    ICON: ICON
  };
})(window);
