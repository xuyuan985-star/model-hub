# 电子斗蛐蛐

入口在「抽卡 → 斗蛐蛐」。当前六名角色和技能用于验证规则，正式技能文档到位后修改 [brawl.json](../web/seed/brawl.json)。战斗只读取配置与像素图，不读写持有数量、图鉴进度或抽卡货币。

## 配置

| 字段 | 作用 |
| --- | --- |
| revision 和 demo | 目前采用第 1 版结构，demo 为 true 时显示演示标识 |
| limit | 对战上限，单位秒。超时且有多个存活队伍时判平局 |
| modes[].teams | 数组下标代表出场席位，相同数字代表队友。例如 [1,1,2,2] 表示两队各两人 |
| modes[].boss | 可选，指定强化席位的下标，从 0 开始 |
| fighters[].model | 必须是 web/js/px-pool.js 中 PX_MODELS 已有的型号键 |
| name / hp / power | 短名、生命值和普攻基础数值 |
| speed / range / interval | 每秒移动距离、普攻距离和普攻间隔。擂台边长为 360，间隔单位为秒 |
| skills | 从上至下检查已冷却且在距离内的技能。每个技能使用 name、cooldown、range 和 effects |
| effects[].kind | hit 单体、burst 目标周围范围、dash 接近目标、shield 护盾、heal 回复 |
| power / radius / push / stun | 效果量、范围半径、击退强度和定身秒数。多个效果按数组顺序执行 |

[结算逻辑](../web/js/brawl-engine.js)每秒执行 30 步。每次行动前，选择仍在场的最近敌人。每局保存阵容和随机种子，原局回放会重复索敌、暴击与技能时序。调速仅影响播放。临时的暴击、挑战强化和移动参数将按正式文档调整。

[观战界面](../web/js/brawl.js)根据战斗事件绘制技能和数字。战报记录技能释放、淘汰与结果，暂不保存跨次启动的比赛记录。

在仓库根目录运行 `node tools/test-brawl.cjs` 验证各模式下的索敌、场地边界、生命值、胜负和回放一致性。运行 `python tools/test-offline.py` 检查实际入口、暂停、战报、回放和退出。
