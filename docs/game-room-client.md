# 好友房客户端联调草案

这份接口用于本地模拟，尚未与账号服务约定。当前没有网络地址，不读取凭证，不更改离线对局存档。接线由主会话在共享入口处理。

1. 在游戏脚本前引入 `js/game-room-client.js`。账号层提供已认证的 `exchange(request)`，按当前登录身份和席位返回完整的可见快照。不得返回对手手牌等私有数据。
2. 进房时调用 `GameRoomClient.connect(game, room, exchange)`，首次进入、断线重回或请求结果不明时调用 `await client.resume()`。调用方保管不含凭证的房间标识。重连时不自动重发动作。
3. 对决用 `client.act(id)` 提交服务端给出的动作 ID。斗蛐蛐用 `client.lock(picks)` 提交固定席位数量的角色 ID。服务端按房间、席位和版本原子校验并推进，负责骰子、合法性、伤害、胜负和奖励。客户端只播放服务端事件。
4. 请求字段为 `game`（duel 或 brawl）、`room`、`revision`（初次为 -1）、`kind`（sync、act 或 lock）、`payload`。返回 `game, room, revision, actions, events, result`，斗蛐蛐另含 `locked, slots`。同一版本的快照不可变，成功写入必须升版。结算后 `client.replay()` 只复制事件和结果，不再模拟或发奖。事件时间轴格式、房间邀请、鉴权和两款游戏的在线渲染仍待联调。

运行 `node tools/test-game-room.cjs` 测试模拟服务已受理但响应丢失的场景。运行 `python tools/test-game-hall-actions.py` 验证隔离大厅入口。“嘴硬食客”仅由该测试注入选人界面，临时沿用原模型图，等待灵感视频后替换。