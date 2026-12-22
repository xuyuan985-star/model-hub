/* Transport adapter for isolated friend matches. No account, save or reward writes.
   exchange(request) returns a complete, viewer-specific server snapshot.
   A server must authenticate the seat and atomically compare revision + action. */
(function(root){
  'use strict';
  function copy(value){return JSON.parse(JSON.stringify(value));}
  function connect(game,room,exchange){
    if(!['duel','brawl'].includes(game)||!room||typeof exchange!=='function')throw Error('房间参数不完整');
    var state=null,busy=false,online=false;
    async function request(kind,payload,mask){
      if(busy)throw Error('等待房间响应');
      busy=true;
      try{
        var rev=state?state.revision:-1;
        var message={game:game,room:room,revision:rev,kind:kind,payload:copy(payload)};
        if(mask!==undefined)message.mask=mask;
        var next=await exchange(message);
        if(!next||next.room!==room||next.game!==game||!Number.isSafeInteger(next.revision)||
           next.revision<0||next.revision<rev||(kind!=='sync'&&next.revision===rev)||
           !Array.isArray(next.actions)||!Array.isArray(next.events)||
           (state&&state.seat!==next.seat)||(state&&state.locked&&!next.locked))throw Error('房间响应不一致，请重新同步');
        if(!state||next.revision>rev)state=copy(next);
        else if(Number.isSafeInteger(next.serverTime))state.serverTime=next.serverTime;
        online=true;
        return copy(state);
      }catch(err){online=false;throw err;}
      finally{busy=false;}
    }
    return {
      resume:function(){return request('sync',null);},
      snapshot:function(){return copy(state);},
      act:async function(id,mask){
        // Only opaque actions offered for this viewer. Never submit dice, damage or results.
        if(!online||game!=='duel'||state.result||typeof id!=='string'||!state.actions.includes(id))
          throw Error('当前动作不可用');
        var action=state.match&&state.match.actions.find(function(a){return a.id===id;});
        if(action&&action.kind==='reroll'){
          if(!Number.isSafeInteger(mask)||mask<1||mask>=Math.pow(2,state.match.self.dice.length))
            throw Error('请先选择要重掷的骰子');
        }else if(mask!==undefined)throw Error('当前动作不接受骰子');
        return request('act',id,mask);
      },
      lock:async function(picks){
        if(!online||game!=='brawl'||state.locked||state.result||!Array.isArray(picks)||
           !picks.length||picks.length!==state.slots||new Set(picks).size!==picks.length||
           !picks.every(function(id){return typeof id==='string'&&state.actions.includes(id);}))
          throw Error('阵容不可锁定');
        return request('lock',picks);
      },
      replay:function(){
        if(!state||!state.result)throw Error('尚未结算');
        return copy({events:state.events,result:state.result});
      }
    };
  }
  root.GameRoomClient={connect:connect};
})(typeof window==='undefined'?module.exports:window);
