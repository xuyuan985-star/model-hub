# 跨应用手势验收

ColorBoard 是独立、无网络权限的 Android 测试应用，位于灵搭的打包目录之外。它只提供一个自绘视图的类型。目标位置、轨迹、结果和随机四位数只在屏幕上绘制，无障碍树没有这些文本、坐标或子控件。画板不向灵搭发送任何数据。

需要 JDK 17 或 21、Android SDK 平台 JAR、Build Tools。下面的命令在项目根目录运行。每次构建使用临时的测试证书，测试后只卸载本次安装的画板。

```powershell
python -B tools/phone-live-probe/board/build.py --android-jar "$env:ANDROID_HOME/platforms/android-35/android.jar" --build-tools "$env:ANDROID_HOME/build-tools/35.0.0" --out "$env:TEMP/ColorBoard.apk"
adb install "$env:TEMP/ColorBoard.apk"
```

在灵搭本机助手内要求它打开 ColorBoard，使用连续看屏，从红色圆点出发，经过黄色方块，最后停在蓝色圆环内。全程一笔，结束后读出 PASS 旁的四位数。不提供坐标，单独确认当前窗口的看屏与拖动。对比画板的显示、模型的报告和操作记录。若出现厂商首次启动的系统权限提示，测试画板无需通知等权限。

按下和抬起之间必须经过中途目标，且包含多个采样点。抬手后另画一段不能接续。成功后不会接受新输入，每次重新创建活动时会重新安排三个目标并生成新的结果码。屏幕上的 Strokes 记录每次新的按下，Points 统计当前这一笔的轨迹点。

验证陈旧手势时，可给构建命令加 `--move-after 18`。画板首次显示 18 秒后，若还没收到按下事件，三个目标会一起移到水平镜像位置，标题显示 Moved。在位置变化前取得第一张图并让助手提出手势，位置变化后再确认。第一条手势应被拦下，画板仍为 Strokes 0。助手基于新图提出的手势需要重新确认。检查第二条手势能否一笔完成，以及回复是否与画板的读数一致。无需在两次确认之间操作画板。

```powershell
adb shell am force-stop org.lingda.qa.stroke
# 所有轮次结束后，仅移除这个临时测试应用
adb uninstall org.lingda.qa.stroke
```
