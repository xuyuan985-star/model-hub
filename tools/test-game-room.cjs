const assert=require('node:assert/strict');
const {connect}=require('../web/js/game-room-client.js').GameRoomClient;
(async()=>{
  for(const game of ['duel','brawl']){
    let snapshot={room:'fixture',game,seat:0,revision:0,slots:2,locked:false,actions:['a','b'],events:[]};
    let commits=0;
    async function exchange(req){
      if(req.kind==='sync')return snapshot;
      assert.equal(req.revision,snapshot.revision);
      assert.deepEqual(req.payload,game==='duel'?'a':['a','b']);
      commits++;
      snapshot={...snapshot,revision:1,actions:[],locked:true,events:[{frame:4,damage:2}],result:{winner:'b'}};
      throw Error('lost reply');
    }
    const join=()=>connect(game,'fixture',exchange),p=join();
    await p.resume();
    snapshot.seat=1;
    await assert.rejects(p.resume(),/房间响应不一致/);
    assert.equal(p.snapshot().seat,0);
    snapshot.seat=0;
    await p.resume();
    await assert.rejects(p.act('invented'));
    await assert.rejects(p.lock(['a','a']));
    await assert.rejects(game==='duel'?p.act('a'):p.lock(['a','b']),/lost reply/);
    await assert.rejects(p.act('a'));
    await p.resume();
    const next=join();await next.resume();
    await assert.rejects(next.lock(['a','b']));
    const playback=p.replay();playback.result.winner='a';
    assert.deepEqual(p.replay(),next.replay());
    assert.equal(next.replay().result.winner,'b');
    assert.equal(commits,1);
    console.log(game,'lost response, rejoin, immutable playback OK');
  }
})().catch(e=>{console.error(e);process.exitCode=1});
