# 潮汐航线 · Android 离线版

在「游戏 → 灵搭游乐场」选择第 5 张卡片。大厅使用原有卡片、左右切换和启动按钮。封面来自独立项目的 Cover.jpg，转换为 web/assets/covers/hall/neon-tide.webp。大厅不会预加载游戏、Three.js 或音乐。

## 在手机上操作

- 拖动飞船，巡航中拖动可接管驾驶。手动驾驶时点按道具或涂装技能。自动巡航的计分、金币结算规则沿用原版。
- 点按全屏键切换系统栏，长按该键隐藏界面，轻触画面恢复。拍照模式下单指环绕、双指缩放，保存时选择 PNG 的存放位置。
- Android 返回键先恢复隐藏的界面。飞行中按返回暂停，暂停或结算时返回起点。机库、帮助和拍照模式返回上一级。起点再次返回游戏大厅。
- 切到后台暂停飞行和音频。返回前台后点「继续飞行」。横竖屏切换复用同一个 WebView。退出游戏释放音频和 WebView。

## 运行时

MainActivity 从大厅打开非导出的 WebGameActivity，NeonTidePlayer 只提供独立页面和全屏、照片两个接口。页面地址 https://neon-tide.lingda.invalid/index.html 由本机拦截，映射到 APK 内 web/assets/neon-tide/index.html。该页面禁止外部网络加载，不需要服务器或下载资源包。需要支持 WebGL 2 的 Android 系统 WebView 和 GPU。保留原版的动态分辨率调整。

游戏沿用原版 localStorage，独立页面使用固定来源。金币、任务、道具、涂装及最高分保留在当前安装内，同一 Android 用户下切换灵搭账号共享进度。游客离线可玩，不自动关联临时会话标识，不上传进度。卸载或清除应用数据可能丢失存档。若将来启用云同步，需要稳定的用户 ID、游客数据迁移和冲突处理方案。

## 更新游戏

正常构建 APK 直接使用已导入的 HTML。只有更新游戏或适配层时才需准备原工程和已安装的 Node 依赖。在 App 项目根目录用 PowerShell 执行以下命令，将示例路径换成独立工程的实际位置。

```powershell
python -X utf8 tools/neon-tide/import.py "..\Neon-Tide" --verify-only
python -X utf8 tools/neon-tide/import.py "..\Neon-Tide"
python -X utf8 tools/test-neon-tide.py
```

导入脚本只在临时副本中运行 npm test 和 npm run build。先核对原始构建产物与提供的 index.html 逐字节相同，再应用 WebView 兼容处理、mobile.js 和 mobile.css。匹配不到预期源码时停止，以免升级时静默丢失适配。Python 测试使用 Playwright 和 Chromium，模拟原生接口并阻断外部请求。Android 打包脚本沿用 tools/app-assets.py，只会纳入游戏目录的 index.html。发布前还需在真机确认 WebGL 2、旋转、系统返回、后台暂停、PNG 保存和升级读档。
