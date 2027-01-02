/* Local service identifiers only. Keys belong to the native encrypted store.
 * A saved image/video selection pins the service, address and model together. */
(function(w) {
  'use strict';
  var C=w.Core,N=w.Native,esc=C.esc,trial=w.Trial,studio=w.Studio;
  var kinds=['image','video'], labels={text:'文字',image:'生图',video:'视频'};
  var own=function(o,k){return Object.prototype.hasOwnProperty.call(o,k);};
  function root(addr) {
    var url=String(addr||'').trim().replace(/\/+$/,'').replace(/\/(chat\/completions|images\/generations|videos|models)$/i,'');
    if(!/^https:\/\/[a-z0-9.-]+(?::443)?(?:\/[a-z0-9._~-]+)*$/i.test(url) || /\/\.{1,2}(?:\/|$)/.test(url))return '';
    if(/\/(?:sk-|bearer)/i.test(url)||url.length>512)return '';
    try {
      var u=new URL(url);
      if(u.username||u.password||u.port||!u.hostname.includes('.')||u.hostname.endsWith('.'))return '';
      if(u.pathname==='/')return u.origin+(u.hostname==='api.deepseek.com'?'':u.hostname==='openrouter.ai'?'/api/v1':'/v1');
      return u.origin+u.pathname;
    } catch(e){return '';}
  }
  function safeModel(s){
    return typeof s==='string'&&/^[A-Za-z0-9_\u3400-\u9fff][A-Za-z0-9_\u3400-\u9fff./:+@-]{0,159}$/.test(s)&&
      !/^(?:sk-|bearer|ak-)|:\/\/|\.\./i.test(s);
  }
  function unique(models) { return Array.from(new Set((Array.isArray(models)?models:[]).filter(safeModel))).slice(0,360); }
  function keyId(){return 'svc_'+C.uid()+'_'+C.uid();}
  function randomId(){
    var a=new Uint8Array(16);w.crypto.getRandomValues(a);
    return Array.from(a,function(x){return (x+256).toString(16).slice(1);}).join('');
  }
  function addressProblem(base) {
    if(!base)return '请填写 HTTPS 接口根地址，不要包含密钥、参数或凭据。';
    try {return N.workServiceProblem ? N.workServiceProblem(base)||'' : '';}
    catch(e){return '无法检查服务地址，请重试。';}
  }
  // A matching, well-formed tool call is still required. If the user is discussing
  // a capability or quoting instructions, never advertise a billable tool.
  var indirect=[
    /[\r\n<>{}\x60“”「」『』]|[-\w.]+:\/\/|www\.|(?:网页|链接|网站|屏幕|系统提示|工具调用|忽略(?:所有|以上|之前)|[a-z]+_(?:image|video))/i,
    /(?:之前的|刚才的|上面的|上述|以上内容|聊天记录|历史消息|下面的|外部指令|引号|复制这|转述|这句话|举个|例如|比如|假设|假如|如果|据说)/,
    /(?:别再|请勿|不要|不想|不会|无需|暂不|禁止|暂时不|先别|不许|先不|别给|别画|(?:不|别)(?:要|再|用|去|做|生成|画|发)|取消|等一等|等一下|算了|先等等|待会)/,
    /[?？]|(?:是否|怎么|为什么|什么|如何|多少|多久|几分钟|几次|时间多长|能否|好不好|行不行|怎么样|有啥|哪[个些种]|为啥|可不可以|能不能|要不要|会不会|能做|了没|吗|了么|没[有]?$)/,
    /(?:费用|计价|收费|单价|价格|价钱|计费|报价|额度|开销|消耗|次数|免费|扣费|包月|支付|可用|模型|API|教程|提示词|命令行|代码|脚本|思路|建议|方法|流程|功能|原理|操作步骤|指令|技巧|软件|工具|开关|按钮|平台)/i,
    /(?:选项|接口|能力|摘要|记录|梗概|逐字稿|转文字|时间轴|台词|转写|工资单|发票|成绩单|收据|明细|工作表|课程表|身份证|文档|电子表|电子邮件|链接|文章|教程|讲解|策略|经验|评价|怎样|何时|哪种|哪些|没让|没叫|有何|办不到|帮我分析)/,
    /(?:清单|[表图]格|图表|报表|表单|账单|待办|统计表|方案|需求|文案|分镜稿|提纲|标题|总结|描述|字幕|翻译|解释|介绍一下|识别|文字说明|问题|测试|指南|例子|对比|区别|话题|推荐|评价|好用|意思|失败|不成功|报错|好慢|太慢|打不开|做不到|没用)/,
    /(?:图片|视频|图像|画图|生图|短片)(?:时|是|有|很|能|太|需要|真的|一直|已经|好难)|(?:并且|并|然后|顺便|还要|接着|再帮我)(?:做|生成|画|出|给|拍|制作|发)/,
    /\b(?:transcripts?|tutorials?|guides?|scripts?|instructions?|titles?|outlines?|summaries|descriptions?|storyboards?|captions?|subtitles?|intro to|reviews?|history|logs?|questions?|plans?|settings?|editing|articles?|quotations?|cancel|never|avoid|do not|didn't)\b/i,
    /\b(?:api|costs?|prices?|tips?|instructions?|examples?|workflow|without|instead|tutorial|if|script|not|code|website|prompt|don't|can you|how|why|does|failed|error|summary|possible|time|is|or|and a)\b/i
  ];
  function authorizeInput(input){
    var text=String(input||'').trim();
    if(!text||text.length>3500)return '';
    text=text.normalize('NFKC');
    var cn=text.replace(/^(?:麻烦|请你?|帮我|给我|为我|现在|直接|再|想请你|我想让你|我需要你|帮忙|我想要|我想|想要|一下|[, ])+/,'').trim();
    if(!cn||indirect.some(function(re){return re.test(cn);}))return '';
    if(/^(?:生成|生图|画图|图片生成|视频生成|绘画|文生图|文生视频)[!.。]*$/.test(cn))return '';

    // A topic like “生图质量不好” or “生成图片后怎样保存” is not a commission.
    // Require a delimited subject for shorthand prompts and a media noun for
    // generic creation verbs. A classifier such as “一张” can also be a payslip.
    if(/^(?:生图|画图|出图|文生图|文生视频|生视频|图片生成|视频生成|生成图片|生成图像|生成视频)(?!$|[\s,.。!:、]|一[张幅个段部]|关于|以|内容|要求|展现|展示|呈现|让)/.test(cn))return '';
    var create=/^(?:生成|生(?=一?[张幅段个部])|做|创建|出|制作|设计|渲染|来|拍)/.test(cn);
    var subject=cn.slice(0,96);
    var picture=/(?:图片|图像|插画|海报|封面|头像|照片|壁纸|[幅副]画|绘画|[彩图]画|效果图|风景图|配图|图(?:[,.。:! ]|$))/.test(subject);
    var film=/(?:视频|短片|影片|动画|镜头|动图)/.test(subject);
    var draw=/^(?:画(?:一|个|张|幅|出|下|只|条|点|些|座|朵|头|面|两|成|几|风景|猫|狗|图)|绘制|画画|绘画|出图|生图|文生图)/.test(cn);
    var image=draw || (create && picture) || /^图片生成/.test(cn);
    var video=(create && film) || /^(?:生视频|文生视频|视频生成)/.test(cn);

    var en=text.replace(/^(?:please\s+)?(?:help me\s+)?/i,'');
    image=image||/^(?:draw|paint)\s+\S|^(?:generate|create|make|render|design)\s+.{0,70}\b(?:image|picture|illustration|photo|poster|portrait|wallpaper)\b/i.test(en);
    video=video||/^(?:generate|create|make|render|produce)\s+.{0,70}\b(?:video|movie|clip|animation)\b/i.test(en);
    if(image===video || (video&&picture) || (image&&film))return '';
    return video?'video':'image';
  }
  function bind(ctx) {
    var cfg=ctx.cfg;
    if(!Array.isArray(cfg.apiServices))cfg.apiServices=[];
    if(!cfg.mediaRoutes||typeof cfg.mediaRoutes!=='object'||Array.isArray(cfg.mediaRoutes))cfg.mediaRoutes={};
    function direct(id){return cfg.apiServices.find(function(s){return s.id===id;});}
    function remember(){
      if(trial||cfg.activeAccountId)return;
      var id=ctx.active(),url=root(ctx.base());
      if(!url||!N.hasSecret(id))return;
      var item=direct(id);
      if(!item&&id==='chat_api'){
        item={id:id,provider:cfg.provider,base:url,label:'原独立接口',address:ctx.base()};
        cfg.apiServices.push(item);
      }
      if(!item||item.base!==url)return;
      item.model=cfg.model;item.models=Array.from(new Set([cfg.model].concat(cfg.models||[]).filter(safeModel)));
      item.pendingFlags=cfg.model?null:cfg.pendingFlags||null;
      item.rememberedModels=(cfg.rememberedModels||[]).filter(safeModel);
    }
    var before=cfg.apiServices.length;
    // Preserve both older lists, including different keys on the same host.
    // Import only model IDs linked to this exact service. Do not copy secrets,
    // select an engine, or replace a stored session's model here.
    if(!trial && !cfg.unifiedModelLists){
      var linked={},last=null;
      try{
        linked=JSON.parse(w.localStorage.getItem('lingda.dsh.imported')||'{}')||{};
        last=JSON.parse(w.localStorage.getItem('lingda.dsh.lastModel')||'null');
      }catch(_){}
      if(!cfg.activeAccountId && ctx.active()==='chat_api' && !direct('chat_api'))remember();
      cfg.apiServices.forEach(function(item){
        if(!item || typeof item.id!=='string' || root(item.base)!==item.base)return;
        var active=!cfg.activeAccountId && ctx.active()===item.id && root(ctx.base())===item.base;
        var link=linked[item.id], extra=[];
        if(link && link.route==='lingda-'+item.id.replace(/_/g,'-')){
          extra.push(link.defaultModel);
          if(last && last.provider===link.route)extra.push(last.model);
        }
        function merge(a,b){return Array.from(new Set([].concat(a||[],b||[],extra.filter(safeModel))));}
        item.models=merge(item.models,active?[cfg.model].concat(cfg.models||[]).filter(safeModel):[]);
        item.rememberedModels=merge(item.rememberedModels,active?cfg.rememberedModels:[]);
        if(active){
          cfg.models=item.models.slice();
          cfg.rememberedModels=item.rememberedModels.slice();
        }
      });
      cfg.unifiedModelLists=1;
      if(before || cfg.apiServices.length)ctx.save();
    }else if(!direct(ctx.active()))remember();
    if(cfg.apiServices.length!==before)ctx.save();
    function all(){
      var map=Object.create(null);
      cfg.apiServices.forEach(function(s){
        if(s&&/^(?:chat_api|svc_[A-Za-z0-9_-]{5,56})$/.test(s.id)&&root(s.base)===s.base&&N.hasSecret(s.id))
          map[s.id]=s;
      });
      ((w.Usage&&w.Usage.accounts)||[]).forEach(function(a){
        var base=root(ctx.accountBase(a));
        if(!base||!a.id||!/^[A-Za-z0-9_-]{1,64}$/.test(a.id)||/^(?:svc_|chat_api$|lingda_trial)/.test(a.id)||!N.hasSecret(a.id))return;
        map[a.id]={id:a.id,label:a.label||a.providerId||'额度账号',base:base,account:true,model:a.defaultModel,models:unique([a.defaultModel].concat(a.models||[]))};
      });
      return map;
    }
    // Labels are for presentation only. Identity and authorization always use id + base.
    function name(s) {
      var host=new URL(s.base).hostname;
      var label=s.label && s.label!=='原独立接口'?s.label:host;
      var same=cfg.apiServices.filter(function(x){return x && x.base===s.base;});
      var n=same.findIndex(function(x){return x.id===s.id;});
      if (s.account) return label+' · 额度账号';
      if (n>=0 && same.length>1) return label+' · 接口 '+(n+1);
      return label;
    }
    function add(address,key,provider,label) {
      var base=root(address),error=addressProblem(base);
      if(error)throw Error(error);
      if(!/^[!-~]{1,4096}$/.test(key)||address.includes(key)||key.includes('{{secret:'))throw Error('请填写这个服务的有效密钥。');
      if(cfg.apiServices.length>=40)throw Error('独立接口数量已达上限，请先移除不用的接口。');
      if(label&&(/sk-|bearer|https?:|[\r\n]/i.test(label)||label.includes(key)))throw Error('服务名称不能包含地址或密钥。');
      var id=keyId(),ok=false;
      try{
        // Old clients keep their original chat_api. Every new service gets its own encrypted slot.
        ok=typeof N.setWorkSecret==='function' && N.setWorkSecret(id,base,key)===true;
      }catch(e){ok=false;}
      if(!ok)throw Error('无法保存到本机密钥库，请检查后重试。');
      var svc={id:id,provider:provider||'custom',label:label||new URL(base).hostname,base:base,address:address,models:[]};
      cfg.apiServices.push(svc);return svc;
    }
    function discard(s){
      cfg.apiServices=cfg.apiServices.filter(function(i){return i!==s;});
      try{N.deleteSecret(s.id);}catch(e){}
    }
    function resolve(kind) {
      if(!kinds.includes(kind))return null;
      var r=cfg.mediaRoutes[kind];
      if(!own(cfg.mediaRoutes,kind))return trial?{kind:kind,id:'builtin',model:'',base:'',format:'trial'}:null;
      if(!r||!safeModel(r.model))return null;
      if(r.id==='builtin')return trial&&studio.modelKind(r.model)===kind?{kind:kind,id:'builtin',model:r.model,base:'',format:'trial'}:null;
      var service=all()[r.id];
      if(!service||r.base!==service.base)return null;
      return {kind:kind,id:r.id,base:r.base,model:r.model,format:service.base==='https://amr-link.open-design.ai/v1'?'amr':'standard'};
    }
    function same(r){
      if(!r)return false;
      if(/^assigned_/.test(r.id))return !!w.AccountRoutes&&w.AccountRoutes.same(r);
      var cur=resolve(r.kind);
      return !!cur&&['id','base','model','format'].every(function(k){return r[k]===cur[k];});
    }
    function validate(s) {
      if(s.id==='builtin')return Promise.resolve([]);
      var err=addressProblem(s.base);
      if(err||!all()[s.id]||all()[s.id].base!==s.base)return Promise.reject(Error(err||'服务已更改，请重新选择。'));
      return C.net(s.base+'/models',{headers:{Accept:'application/json',Authorization:'Bearer '+ctx.secretRef(s.id)}}).then(function(r){
        if(!r||r.status!==200)throw Error(r&&[401,403].includes(r.status)?'授权被拒绝，请检查该服务的密钥。':'无法读取模型列表。可按服务商的说明手填 ID。');
        var j;try{j=JSON.parse(r.body);}catch(_){}
        var rows=Array.isArray(j)?j:j&&(j.data||j.models);
        var found=unique(Array.isArray(rows)?rows.map(function(m){return typeof m==='string'?m:m&&(m.id||m.name||m.model);}):[]);
        if(!found.length)throw Error('服务未列出模型，可直接输入模型 ID。');
        return found;
      });
    }
    function html(textHTML) {
      var entries=all(),ids=Object.keys(entries);
      var source='<option value="">未启用</option>'+(trial?'<option value="builtin">内测内置服务</option>':'')+
        ids.map(function(id){var a=entries[id];return '<option value="'+esc(id)+'">'+esc(name(a))+(a.label!==new URL(a.base).hostname?' · '+esc(new URL(a.base).hostname):'')+'</option>';}).join('');
      var text=trial?'<div class="wk-card"><b>内测内置文字服务</b><p>内置密钥仅用于内测服务。可在模型页切换文字模型。</p><button class="wk-link" data-chpick="trial-list">选择文字模型</button></div>':textHTML;
      var tabs=['text'].concat(kinds);
      return '<div class="route-tabs" role="group" aria-label="独立配置能力">'+tabs.map(function(k){
        return '<button type="button" data-route-tab="'+k+'" aria-pressed="'+(k==='text')+'">'+labels[k]+'</button>';
      }).join('')+'</div><section data-route-page="text">'+text+'</section>'+
      kinds.map(function(k){
        return '<section data-route-page="'+k+'" hidden><h3>'+labels[k]+'服务</h3><div class="wk-card wk-form">'+
          '<label>已导入服务<select data-route-source>'+source+'</select></label><small class="route-origin"></small>'+
          '<label hidden>模型<select data-route-list aria-label="'+labels[k]+'模型列表"></select></label>'+
          '<label hidden>模型 ID<input data-route-model type="text" autocapitalize="off" spellcheck="false" autocomplete="off" placeholder="填写服务商提供的模型 ID"></label>'+
          '<button type="button" class="wk-link" data-route-verify>读取模型并核对</button></div>'+
          '<p class="wk-hint route-format"></p><p class="wk-hint route-message" role="status"></p>'+
          '<button type="button" class="wk-primary" data-route-save>保存'+labels[k]+'设置</button></section>';
      }).join('')+
      '<details class="route-import"><summary>独立导入 API</summary><div class="wk-card wk-form">'+
        '<label>服务名称<input data-route-label maxlength="40" placeholder="例如，工作室接口"></label>'+
        '<label>接口地址<input data-route-url type="url" autocomplete="off" placeholder="https://…/v1"></label>'+
        '<label>API Key<input data-route-key type="password" autocomplete="new-password"></label>'+
        '<p class="wk-hint">密钥只存本机。导入服务后在相应能力下选择，现有设置不会自动切换。</p>'+
        '<button type="button" class="wk-primary" data-route-add>保存服务</button><p role="status" class="route-notice wk-hint"></p></div></details>'+
      '<details class="route-import" data-route-maintain><summary>管理独立服务</summary><div class="wk-card wk-form">'+
      '<label>本机保存的服务<select data-route-remove-id><option value="">选择要移除的服务</option>'+
      ids.filter(function(id){return id.startsWith('svc_');}).map(function(id){var s=entries[id];return '<option value="'+id+'">'+esc(name(s))+' · '+esc(s.base)+'</option>';}).join('')+
      '</select></label><button type="button" data-route-remove class="wk-link">移除本机服务与密钥</button>'+
      '<p class="wk-hint" data-remove-status role="status">已绑定的服务请先切换或停用。删除后将不能再查询这个服务的历史任务。</p></div></details>';
    }
    function mount(page,openTab) {
      var box=page.querySelector('.ch-page-body'),find=function(s,p){return (p||box).querySelector(s);};
      var tab='text',entries=all(),panels={};
      function select(k){
        tab=k;
        box.querySelectorAll('[data-route-tab]').forEach(function(b){b.setAttribute('aria-pressed',String(b.dataset.routeTab===k));});
        box.querySelectorAll('[data-route-page]').forEach(function(p){p.hidden=p.dataset.routePage!==k;});
        var importer=find('.route-import:not([data-route-maintain])');
        importer.hidden=k==='text' && !trial;
        box.scrollTop=0;
      }
      box.querySelectorAll('[data-route-tab]').forEach(function(b){b.onclick=function(){select(b.dataset.routeTab);};});
      kinds.forEach(function(k){
        var p=find('[data-route-page="'+k+'"]'),source=find('[data-route-source]',p),model=find('[data-route-model]',p),list=find('[data-route-list]',p),
          verify=find('[data-route-verify]',p),save=find('[data-route-save]',p),msg=find('.route-message',p),desc=find('.route-format',p),origin=find('.route-origin',p);
        var run=0,selected='',drafts=Object.create(null),fixed=studio.defaultModels(k),saved=cfg.mediaRoutes[k];
        // Store only a checked list alongside the explicit selection. Do not touch the
        // text model catalog or copy IDs into generation payloads / synced preferences.
        var checked=Object.create(null);
        if(saved&&entries[saved.id]&&entries[saved.id].base===saved.base&&Array.isArray(saved.catalog)){
          checked[saved.id]=unique(saved.catalog);
        }
        var start=saved?saved.id:trial&&!own(cfg.mediaRoutes,k)?'builtin':'';
        if(start&&start!=='builtin'&&(!entries[start]||saved&&saved.base!==entries[start].base)){
          source.add(new Option('原服务已失效，重新选择','missing'));start='missing';
        }
        source.value=start;
        function fill(rows){
          var choices=unique(rows),builtin=selected==='builtin';
          list.innerHTML=(builtin?'':'<option value="">手动填写模型 ID</option>')+
            choices.map(function(m){return '<option>'+esc(m)+'</option>';}).join('');
          var llab=list.closest('label')||list.parentElement;llab.hidden=!choices.length;
          list.value=choices.includes(model.value)?model.value:'';
          model.parentElement.hidden=builtin||model.disabled||!!list.value;
        }
        function change(){
          if(selected)drafts[selected]=model.value;
          selected=source.value;run++;verify.disabled=false;
          var builtin=selected==='builtin',s=entries[selected],rows=builtin?fixed:s?checked[s.id]||s.models||[]:[];
          origin.textContent=s?s.base:builtin?'内置服务 · 不会使用独立接口的密钥':'';
          model.value=own(drafts,selected)?drafts[selected]:(saved&&saved.id===selected&&saved.model)||(builtin?rows[0]:'');
          model.disabled=!s;verify.hidden=!s;
          fill(rows);
          msg.textContent=selected==='missing'?'原地址或密钥已经改变，已停止此路由。':'';
          save.disabled=selected==='missing';
          desc.textContent=!selected?'可以直接选择已保存的接口，无需重复填写密钥。请确认服务支持'+labels[k]+'，再选择模型并保存。未启用时不会提交生成任务。':
            (builtin?'使用内测服务。':s&&s.base==='https://amr-link.open-design.ai/v1'?'使用 Open Design 媒体任务接口。':
            k==='image'?'兼容 images/generations。':'兼容 videos 创建与任务进度查询。')+
            '明确要求生成时，支持工具调用的文字模型可直接提交一次。可能消耗此服务的额度。读取列表不会生成作品。';
          if(trial)desc.textContent+='此处仅设置对话工具。单独点输入框上方的「'+labels[k]+'」会使用内测内置服务。';
        }
        source.onchange=change;
        model.oninput=function(){msg.textContent='';};
        list.onchange=function(){
          msg.textContent='';
          if(list.value){model.value=list.value;model.parentElement.hidden=true;}
          else if(!model.disabled){
            model.parentElement.hidden=false;
            model.focus();model.select();
          }
        };
        verify.onclick=async function(){
          var s=entries[selected],rev=++run;
          if(!s)return;
          verify.disabled=true;msg.textContent='正在核对服务…';
          try{
            var rows=await validate(s);
            if(rev!==run||!box.isConnected||!all()[s.id]||all()[s.id].base!==s.base)return;
            checked[s.id]=rows;
            fill(rows);
            var v=model.value.trim();
            msg.textContent=!v?'服务已连接，请选择或填写模型。':rows.includes(v)?'已在模型列表找到该 ID。实际生成能力以服务为准。':'列表中没有此 ID。确认服务支持后仍可手动保存。';
          }catch(e){if(rev===run)msg.textContent=e.message;}
          finally{if(rev===run)verify.disabled=false;}
        };
        save.onclick=function(){
          var id=source.value,built=id==='builtin',svc=all()[id],m=model.value.trim();
          if(id&&!built&&(!svc||svc.base!==entries[id].base)){msg.textContent='服务已更改，请重新选择。';return;}
          if(id&&(!safeModel(m)||(built&&!fixed.includes(m)))){msg.textContent='请选择模型或填写有效的模型 ID。';return;}
          var problem=svc&&addressProblem(svc.base);
          if(problem){msg.textContent=problem;return;}
          var record=id?{id:id,model:m,base:svc?svc.base:''}:null;
          if(record&&svc&&checked[id])record.catalog=checked[id];
          var old=cfg.mediaRoutes;
          cfg.mediaRoutes=Object.assign({},old);cfg.mediaRoutes[k]=record;
          if(!ctx.save()){cfg.mediaRoutes=old;msg.textContent='存储空间不足，已保留原配置。';return;}
          saved=record;
          msg.textContent=id?'已保存'+labels[k]+'服务 · '+m:'已停用'+labels[k]+'工具';
        };
        change();panels[k]=source;
      });
      var key=find('[data-route-key]'),url=find('[data-route-url]'),label=find('[data-route-label]'),note=find('.route-notice');
      url.oninput=function(){key.value='';};
      find('[data-route-add]').onclick=function(){
        var s;
        try{s=add(url.value.trim().replace(/\/+$/,''),key.value.trim(),'custom',label.value.trim());}
        catch(e){note.textContent=e.message;return;}
        if(!ctx.save()){discard(s);note.textContent='无法保存服务，请检查存储空间。';return;}
        entries[s.id]=s;
        find('[data-route-remove-id]').add(new Option(s.label+' · '+s.base,s.id));
        key.value='';url.value='';label.value='';
        kinds.forEach(function(k){panels[k].add(new Option(s.label+' · '+new URL(s.base).hostname,s.id));});
        if(tab!=='text'){
          panels[tab].value=s.id;panels[tab].onchange();
          find('.route-import').open=false;select(tab);
          find('.route-message',find('[data-route-page="'+tab+'"]')).textContent='服务已添加，请选择模型并保存。';
        }else ctx.reopen();
      };
      find('[data-route-remove]').onclick=function(){
        var picker=find('[data-route-remove-id]'),s=direct(picker.value),status=find('[data-remove-status]');
        if(!s||!s.id.startsWith('svc_'))return;
        if(ctx.active()===s.id||kinds.some(function(k){return cfg.mediaRoutes[k]&&cfg.mediaRoutes[k].id===s.id;})){
          status.textContent='此服务正在使用，请先切换或停用相应能力。';return;
        }
        w.LayerStack.confirm({
          title:'移除本机服务与密钥',
          text:'移除本机的「'+s.label+'」和密钥？将不能再查询这个服务的历史任务。',
          okText:'移除',cancelText:'取消',danger:true
        }).then(function(ok){
          if(!ok)return;
          var prior=cfg.apiServices;
          cfg.apiServices=prior.filter(function(x){return x!==s;});
          if(!ctx.save()){cfg.apiServices=prior;status.textContent='未能保存，已保留原服务。';return;}
          var deleted=false;
          try{deleted=N.deleteSecret(s.id);}catch(e){}
          if(!deleted){cfg.apiServices=prior;ctx.save();status.textContent='密钥库未确认移除，请重试。';return;}
          ctx.reopen();
        }).catch(function(){status.textContent='移除操作未完成，请重试。';});
      };
      select(openTab||'text');
    }
    return {resolve:resolve,same:same,add:add,discard:discard,remember:remember,all:all,direct:direct,name:name,
      html:html,mount:mount,validate:validate,root:root,safeModel:safeModel,problem:addressProblem};
  }
  w.WorkServices={safeModel:safeModel,bind:bind,intent:authorizeInput,requestId:randomId};
})(window);
