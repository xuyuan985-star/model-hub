/* DSH Go team mode is owned by the current lead session. Never persist cached members,
   permission state, activity or replies in the WebView. Read back mutations from the host. */
(function(w){
  'use strict';
  const esc=x=>w.Core.esc(String(x==null?'':x));
  function btn(cmd,title,type,extra){
    return '<button type="button" data-team="'+cmd+'" class="'+(type||'')+'" '+(extra||'')+'>'+esc(title)+'</button>';
  }
  function when(value){
    if(!Number.isFinite(value)||value<1)return '';
    return new Date(value).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'});
  }
  const labels={completed:'已完成',cancelled:'已取消',canceled:'已取消',interrupted:'已中断',failed:'失败',error:'失败',aborted:'已中断'};
  function mount(root,session,active,prepare){
    let sid='',board=null,tab='people',member='',pending=false,stamp=0,log=null,error='',notice='',draft='',confirm='',uncertain=false;
    let guide=null;
    const current=()=>root.isConnected&&active()&&session.engine==='dsh'&&(!sid||sid===session.dshSessionId);
    const selected=()=>board&&board.members.find(m=>m.id===member&&m.available);
    const call=(name,args)=>w.workRequest('dsh_team_'+name,Object.assign({sessionId:sid},args),30000);
    const empty=s=>'<p class="dt-note">'+esc(s)+'</p>';
    const badge=(x)=>x===true?'执行中':x===false?'空闲':'状态待确认';
    function people(){
      let html='<article><div><b>负责人</b><small>当前对话 · '+badge(board.running)+'</small></div>'+btn('lead','消息')+'</article>';
      board.members.forEach((m,i)=>{
        html+='<article><div><b data-no-i18n>'+esc(m.name)+'</b>'+
          (m.label&&m.label!==m.name?'<p data-no-i18n>'+esc(m.label)+'</p>':'')+
          '<small data-no-i18n>'+esc(m.model||'')+(m.model?' · ':'')+(m.available?badge(m.running):'暂不可用')+'</small></div>'+
          (m.available?btn('member','查看','', 'data-index="'+i+'"'):'')+'</article>';
      });
      if(!board.members.length)html+=empty('还没有可继续对话的队友。一次性任务和外部任务不列入成员。');
      return html;
    }
    function tasks(){
      const rows=board.tasks.filter(x=>x.status!=='deleted');
      if(!rows.length)return empty('任务板还没有记录。向负责人说明分工，并请它把任务写到任务板。');
      return ['in_progress','pending','completed','other'].map(phase=>{
        const items=rows.filter(x=>phase==='other'?!['in_progress','pending','completed'].includes(x.status):x.status===phase);
        if(!items.length)return '';
        const title={in_progress:'进行中',pending:'待办',completed:'已完成',other:'状态待确认'}[phase];
        return '<h3>'+title+' · '+items.length+'</h3>'+items.map(x=>{
          const owner=x.ownerName||(board.members.find(m=>m.id===x.ownerId)||{}).name||(x.ownerId===sid?'负责人':'尚未分配');
          return '<details><summary><b data-no-i18n>'+esc(x.subject)+'</b><small data-no-i18n>'+esc(x.id)+' · '+esc(owner)+
            (phase==='pending'?(x.ready?' · 可开始':' · 等待依赖'):'')+'</small></summary><p data-no-i18n>'+esc(x.description)+'</p>'+
            [['blockedBy','依赖'],['writeScopes','写入范围'],['writeScopeWarnings','范围重叠']].map(pair=>{
              const v=x[pair[0]];
              return Array.isArray(v)&&v.length?'<p>'+pair[1]+'　'+esc(v.join('、'))+'</p>':'';
            }).join('')+'</details>';
        }).join('');
      }).join('');
    }
    function messages(){
      const m=selected();
      let out='<div class="dt-line">'+btn('lead','负责人',!member?'dt-selected':'')+
        board.members.map((x,i)=>x.available?btn('member',x.name,member===x.id?'dt-selected':'','data-no-i18n data-index="'+i+'"'):'').join('')+'</div>';
      if(m){
        out+='<div class="dt-line"><b data-no-i18n>'+esc(m.model||'')+' · '+badge(m.running)+'</b>'+
          (m.running?btn('stop',confirm==='stop'?'确认停止此队友':'停止队友','dt-warn'):'')+'</div>';
        if(board.enabled&&!board.damaged){
          out+='<textarea rows="2" maxlength="2000" placeholder="发给此队友，使用当前模型" aria-label="发给队友"></textarea>'+
            '<div class="dt-line"><small>会调用模型，可能计费。</small>'+btn('send','发送给队友','dt-go',uncertain?'disabled':'')+'</div>';
        }
      }
      if(!log)return out;
      if(!log.rows.length)return out+empty('还没有消息。');
      return out+'<h3>最近消息与回执 · 最新在前</h3>'+log.rows.map(r=>{
        const status=r.who==='本轮状态'||/ · 回执$/.test(r.who);
        return '<div class="dt-msg"><small data-no-i18n>'+esc(r.who)+'　'+esc(when(r.time))+'</small><p data-no-i18n>'+
          esc(status&&Object.prototype.hasOwnProperty.call(labels,r.text)?labels[r.text]:r.text)+'</p></div>';
      }).join('')+(log.more?empty('仅显示近期记录。'):'');
    }
    function guideView(){
      let out='<h3>智能体团队协作规程</h3>'+empty('可选插件。内置团队无需安装它。');
      if(!guide)return out;
      if(!guide.installed)return out+empty('尚未安装。可在插件工坊搜索「智能体团队协作规程」，核对来源后自行安装。');
      out+='<p data-no-i18n>dsh-agent-team-playbook · '+esc(guide.version)+'</p>';
      if(!guide.ready)return out+empty(guide.issue||'当前不可用。');
      out+='<div class="dt-line">'+btn('guideSummary','查看摘要')+btn('guideHelp','查看用法')+'</div>'+
        empty('只读取本机插件返回的内容。手册中的项目写入命令不会在这里执行。');
      if(guide.text)out+='<details open><summary>插件回执</summary><p data-no-i18n>'+esc(guide.text)+'</p></details>';
      return out;
    }
    function draw(){
      if(!current())return;
      let h='<header><h2>智能体团队</h2>'+btn('refresh','刷新','',pending?'disabled':'')+btn('close','返回')+'</header>';
      if(pending)h+=empty('正在与会话主机核对…');
      if(error)h+='<p role="alert" class="dt-bad">'+esc(error)+'</p>';
      if(notice)h+='<p role="status" class="dt-note">'+esc(notice)+'</p>';
      if(board){
        h+='<div class="dt-line"><strong>'+(board.enabled?'团队模式已开启':'团队模式已关闭')+'</strong>'+
          btn('toggle',board.enabled?(confirm==='off'?'确认关闭':'关闭团队模式'):'开启团队模式','',board.damaged?'disabled':'')+'</div>';
        if(confirm==='off')h+=empty('关闭仅改变后续工具。已派出的队友会继续运行，任务记录保留。');
        if(board.damaged)h+=empty('记录异常，仅显示最后可核实的任务。请先检查主机。');
        if(!board.enabled)h+=empty('随 DSH 引擎提供，仅影响本对话。开启后由负责人组队，不会自动发送消息。');
        if(board.enabled&&!board.damaged)h+='<div class="dt-line">'+btn('prepare','给团队交代任务','dt-go')+'<small>带回输入框，由你发送</small></div>';
        h+='<nav aria-label="团队视图">'+[['people','成员 '+(1+board.members.length)],['tasks','任务 '+board.tasks.filter(x=>x.status!=='deleted').length],['log','消息'],['guide','规程']].map(a=>btn(a[0],a[1],a[0]===tab?'dt-selected':'','aria-pressed="'+(a[0]===tab)+'"')).join('')+'</nav>';
        h+=tab==='people'?people():tab==='tasks'?tasks():tab==='guide'?guideView():messages();
      }
      root.innerHTML=h;
      const input=root.querySelector('textarea');
      if(input){input.value=draft;input.oninput=()=>{draft=input.value;};}
      if(pending)root.querySelectorAll('button:not([data-team="close"]),textarea').forEach(b=>b.disabled=true);
    }
    async function refresh(change){
      if(!current()||pending)return;
      const token=++stamp;
      pending=true;error='';notice='';confirm='';log=null;guide=null;draw();
      try{
        if(!change){
          const id=await w.ChatDshFusion.teamSession(session);
          if(!current()||token!==stamp)return;
          sid=id;
        }
        if(!sid||!current())throw Error('请先进入工作模式。');
        if(change){
          const result=await call('write',Object.assign({generation:board.generation},change));
          if(!current())return;
          if(change.action==='guideSummary'||change.action==='guideHelp'){
            if(!result||result.ready!==true||!result.text)throw Error('插件没有返回有效内容。');
            guide=result;
          }else if(change.action==='message'){
            if(!result||result.received!==true)throw Error('没有收到消息回执。');
            draft='';notice='队友已收到消息。执行结果请刷新查看。';
          }else if(change.action==='interrupt'){
            if(!result||result.accepted!==true)throw Error('未收到停止回执。');
            notice='主机已受理停止请求，执行状态以回读为准。';
          }else if(!result||result.enabled!==change.enabled)throw Error('主机未确认团队模式。');
        }
        const next=await call('read',{action:'board'});
        if(!current()||token!==stamp)return;
        if(!next||next.lead!==sid||typeof next.enabled!=='boolean'||!Array.isArray(next.members)||!Array.isArray(next.tasks))
          throw Error('主机的团队协议不兼容。');
        board=next;
        if(member&&!selected()){member='';draft='';notice='原队友已不可用，请重新选择。';}
        if(tab==='guide'&&!guide){
          guide=await call('read',{action:'guide'});
          if(!guide||typeof guide.ready!=='boolean')throw Error('未能核对协作规程。');
        }
        if(tab==='log'){
          log=await call('read',Object.assign({action:'log'},member?{child:member}:{}));
          if(!log||!Array.isArray(log.rows))throw Error('未读到消息。');
          uncertain=false;
        }
      }catch(e){
        const why=String(e&&e.message||'无法读取团队').slice(0,180);
        error=why+'　'+(change?'请先刷新核对，未自动重试。':'请检查主机连接并刷新。');
        if(change&&change.action==='message')uncertain=true;
        if(tab!=='guide')board=null;
        guide=null;log=null;
      }finally{
        pending=false;
        draw();
      }
    }
    root.onclick=function(e){
      const b=e.target.closest('[data-team]');
      if(!b||!current()||b.disabled||!e.isTrusted)return;
      const key=b.dataset.team;
      if(key==='close'){prepare(false);return;}
      if(pending)return;
      if((key==='guideHelp'||key==='guideSummary')&&guide&&guide.ready){
        refresh({action:key});return;
      }
      if(key==='toggle'){
        if(board.enabled&&confirm!=='off'){confirm='off';draw();return;}
        refresh({action:'mode',enabled:!board.enabled});return;
      }
      if(key==='prepare'){prepare(true);return;}
      if(key==='stop'&&selected()){
        if(confirm!=='stop'){confirm='stop';draw();return;}
        refresh({action:'interrupt',child:member});return;
      }
      if(key==='send'&&selected()&&!uncertain){
        const target=w.ChatDshFusion.teamTarget(session);
        if(!target||!target.model||!target.provider){error='请先在负责人对话确认当前接口与模型。';draw();return;}
        if(!draft.trim()){error='请填写消息。';draw();return;}
        refresh({action:'message',child:member,text:draft.trim(),model:target.model,provider:target.provider});return;
      }
      if(key==='lead'||key==='member'){
        const id=key==='lead'?'':board.members[Number(b.dataset.index)].id;
        if(id!==member&&draft.trim()){error='先发出或清空当前队友的草稿，再切换成员。';draw();return;}
        member=id;tab='log';
      }else if(['people','tasks','log','guide'].includes(key))tab=key;
      refresh();
    };
    refresh();
  }
  w.DshTeam={mount:mount};
})(window);
