/* dsh-go v1 panels for the followed local work session. No saved view or auto-replay. */
(function(w){
  'use strict';
  const esc=s=>w.Core.esc(String(s==null?'':s));
  function button(key,label,index,cls){
    return '<button type="button" class="'+(cls||'')+'" data-panel="'+key+'" data-index="'+index+'">'+esc(label)+'</button>';
  }
  function view(body,data,depth){
    if(!body||depth>8)throw Error('插件面板结构不兼容');
    function field(value){
      if(value && typeof value==='object'){
        const m=/^data\.([a-zA-Z0-9_]+)$/.exec(value.$||'');
        if(!m||!data||!Object.prototype.hasOwnProperty.call(data,m[1]))throw Error('暂未取得面板数据，请稍后刷新');
        value=data[m[1]];
      }
      if(typeof value!=='string'&&typeof value!=='number')throw Error('面板字段不兼容');
      // The upstream text assumes its write controls are present.
      if(value==='未安装：点「安装到工作区」即可写入。')return '工作区尚未安装协作规程。';
      if(value==='已安装，且内容与当前版本一致——重复安装不会改动任何文件。')return '已安装，内容与当前版本一致。';
      return esc(value);
    }
    switch(body.type){
      case 'stack':return body.children.map(x=>view(x,data,depth+1)).join('');
      case 'metric':return '<article><div>'+field(body.label)+'</div><strong>'+field(body.value)+'</strong></article>';
      case 'keyValue':return '<dl>'+body.items.map(x=>'<dt>'+field(x[0])+'</dt><dd>'+field(x[1])+'</dd>').join('')+'</dl>';
      case 'text':return '<p>'+field(body.text)+'</p>';
      // Controls come from the validated button list. Do not present file-write
      // instructions from the playbook callouts in a read-only inspection.
      case 'callout':case 'actions':case 'list':return '';
      default:throw Error('该插件组件尚未适配');
    }
  }
  function mount(root,session,active,close){
    let sid='',catalog=null,target=null,page=null,notice='',error='',insert='',busy=false,entries=[];
    const current=()=>root.isConnected&&active()&&session.engine==='dsh'&&(!sid||sid===session.dshSessionId);
    function catalogHtml(){
      entries=[];
      if(!catalog.plugins.length)return '<p>没有可用的会话面板。</p><p class="dt-note">请先在插件工坊启用兼容插件，再回到这里刷新。</p>';
      return catalog.plugins.map(p=>{
        let s='<section><b>'+esc(p.title)+'</b><small> '+(p.version?'v'+esc(p.version):'版本未知')+'</small>';
        if(p.reason)return s+'<p class="dt-note">'+esc(p.reason)+'</p></section>';
        s+='<div class="dp-row">';
        for(const d of p.entries){
          if(!d.usable){s+='<small>'+esc(d.title)+' · 暂不支持</small>';continue;}
          const i=entries.push({pkg:p.pkg,version:p.version,id:d.id,surface:d.surface})-1;
          const label=d.id==='conflicts'?'查看冲突':d.title;
          s+=button('select',label,i);
        }
        return s+'</div></section>';
      }).join('')+'<small>只列出本机插件声明的面板和会话操作。启用或更新后请刷新。<br>DSH Go Bridge '+esc(catalog.bridge)+'</small>';
    }
    function draw(){
      if(!root.isConnected||!active())return;
      let s='<header><h2>'+esc(page?page.title:'会话插件')+'</h2>';
      if(page)s+=button('back','全部');
      else if(!busy)s+=button('refresh','刷新');
      s+=button('close','关闭')+'</header>';
      if(error)s+='<p role="alert" class="dt-bad">'+esc(error)+'</p>';
      if(notice)s+='<p role="status" class="dp-receipt">'+esc(notice)+'</p>';
      if(busy)s+='<p role="status">正在核对本机会话…</p>';
      else if(page){
        s+='<section data-no-i18n>'+view(page.view,page.data,0);
        if(page.id==='conflicts'||page.id==='playbook')s+='<small>仅预览当前工作区。不会安装、覆盖或备份文件。</small>';
        if(page.id==='about')s+='<small>标记由当前插件进程保留，重启后可能重置。</small>';
        s+='<div class="dp-row">'+page.buttons.map((b,i)=>button('action',b.title,i)).join('')+'</div></section>';
        if(insert)s+='<section><b>模板预览</b><p data-no-i18n>'+esc(insert)+'</p>'+button('append','追加到草稿',0,'dt-go')+'</section>';
      }else if(catalog)s+=catalogHtml();
      root.innerHTML=s;
      root.parentElement.scrollTop=0;
    }
    function request(act,t,params){
      const args=Object.assign({sessionId:sid},t?{rev:catalog.rev,generation:catalog.generation}:null,t,params);
      return w.workRequest(act?'dsh_panel_act':'dsh_panel_read',args,22000);
    }
    async function run(t,b){
      if(busy||!current())return;
      busy=true;notice=error=insert='';page=null;target=null;draw();
      try{
        if(!t){
          const id=await w.ChatDshFusion.teamSession(session);
          if(!current())return;
          sid=id;
          if(!sid||!current())throw Error('当前工作会话尚未连接');
          catalog=await request(false);
        }else{
          if(b||t.surface==='session.actions'){
            const reply=await request(true,t,b?{action:b.id,choice:b.choice}:null);
            if(!current())return;
            notice=reply.toast||'';
            if(reply.open)t=Object.assign({},t,{id:reply.open});
            if(reply.insert)insert=reply.insert;
          }
          if(t.surface==='panels'){
            page=await request(false,t);
            if(!current())return;
            target=t;
            view(page.view,page.data,0);
          }
        }
      }catch(e){
        catalog=target=page=null;insert=notice='';
        const reason=String(e&&e.message||e||'主机未响应').replace(/。$/,'');
        error=reason+(reason.includes('刷新')?'。':'。请刷新核对。');
      }finally{
        busy=false;
        if(!current()){catalog=target=page=null;error='工作会话已切换，请关闭后重新打开。';notice=insert='';}
        draw();
      }
    }
    root.onclick=e=>{
      const el=e.target.closest('[data-panel]');
      if(!e.isTrusted||!el||el.disabled||!root.contains(el))return;
      const k=el.dataset.panel,i=Number(el.dataset.index);
      if(k==='close'){close();return;}
      if(!current()||busy)return;
      if(k==='back'||k==='refresh')run(null);
      else if(k==='select'&&catalog&&!page&&entries[i])run(entries[i]);
      else if(k==='action'&&page&&page.buttons[i])run(target,page.buttons[i]);
      else if(k==='append'&&page&&insert)close(insert);
    };
    run(null);
  }
  w.DshPanels={mount};
})(window);
