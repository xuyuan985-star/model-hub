// Loaded only by the isolated APK, before the original WebView entry point.
// All HTTP outside CardSaveNative is offline. No trial account or provider is bundled.
window.Native = new Proxy({
  info: () => LabNative.info(),
  trialBuild: () => LabNative.trialBuild(),
  readFile: k => LabNative.readFile(k),
  writeFile: (k, v) => LabNative.writeFile(k, v),
  deleteFile: k => LabNative.deleteFile(k),
  readAsset: k => LabNative.readAsset(k),
  studio: id => setTimeout(() => window.__studioDone(id, {error:'隔离试验包未接入生成服务。',terminal:true}), 0),
  http: id => setTimeout(() => window.__nativeDone(id, '{"status":0,"error":"隔离试验包仅连接本机测试服务"}'), 0)
}, {get: (obj, k) => obj[k] || (() => null)});
