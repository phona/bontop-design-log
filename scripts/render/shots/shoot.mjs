// 一键机位拍摄：读 views.json 注册表，串行经 CDP 拍全部命名机位底图。
// 前置：截图服务已起（API 4000 / Vite 5173 / headless Chrome 9222），
// 本机重建见仓外 ~/workspace/bontop-shots/restart-shots.sh（指向当前仓）。
// 用法：npm run shots:views [-- --only living,dining] [-- --out tmp/capture/shots-views] [-- --list]
//       [-- --presentation finished] 完成面模式底图（隐藏腔内检视构件+补封板+关描边，
//       判美感/喂 AI 渲染的底图一律走它；缺省为工程视图，只查几何/碰撞）。
// 提示词 lock = 手写 lock（审美/材质/小物）+ lock_geo（几何自动生成，gen-lock.ts 刷新，冲突以几何为准）。
// 产物：<out>/<id>-raw.png + manifest.json（机位、标题、美化提示词）。
// 串行单页拍摄，不并行、不覆盖他人输出目录（默认目录带日期时分）。
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const registry = JSON.parse(readFileSync(join(HERE, 'views.json'), 'utf8'));
const style = readFileSync(join(HERE, 'style-template.md'), 'utf8');

const args = process.argv.slice(2);
const argVal = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
if (args.includes('--list')) {
  for (const v of registry.views) console.log(`${v.id}\t${v.title}\t${v.note}`);
  process.exit(0);
}
const only = argVal('--only')?.split(',').map((s) => s.trim()).filter(Boolean);
const presentation = argVal('--presentation');
if (presentation !== null && presentation !== 'finished') {
  console.error('--presentation 只支持 finished（完成面模式），缺省为工程视图');
  process.exit(2);
}
const views = only ? registry.views.filter((v) => only.includes(v.id)) : registry.views;
if (!views.length) { console.error('no views matched --only'); process.exit(2); }
const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
const OUT = argVal('--out') ?? `tmp/capture/shots-views-${stamp}`;
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function getWsUrl() {
  for (let i = 0; i < 30; i++) {
    try {
      const pages = await (await fetch('http://127.0.0.1:9222/json/list')).json();
      const page = pages.find((p) => p.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch {}
    await sleep(500);
  }
  throw new Error('no CDP page on 9222 — 先起截图服务（restart-shots.sh）');
}
let idSeq = 0; const pending = new Map(); let ws;
function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++idSeq; pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
    setTimeout(() => { if (pending.has(id)) { pending.delete(id); reject(new Error('timeout ' + method)); } }, 240000);
  });
}
async function evalJs(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true });
  if (r.exceptionDetails) throw new Error('JS error: ' + JSON.stringify(r.exceptionDetails).slice(0, 1000));
  return r.result?.value;
}
ws = new WebSocket(await getWsUrl());
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id).resolve(msg.result ?? msg); pending.delete(msg.id); }
};
await send('Page.enable'); await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
// 已就绪的页面不重导航（重载要重新编译+建场景，swiftshader 下数分钟）。
let ready = false;
try { ready = await evalJs(`!!(window.__APP__?.isReady?.())`); } catch {}
if (!ready) {
  // file:// 跳转绕 LNA（直连 loopback 被 Chrome 拦截，见仓外截图路线记录）
  await send('Page.navigate', { url: 'file:///tmp/go.html' });
}
for (let i = 0; i < 240 && !ready; i++) {
  await sleep(500);
  try { ready = await evalJs(`!!(window.__APP__?.isReady?.())`); if (ready) break; } catch {}
}
if (!ready) throw new Error('app not ready');
await sleep(1500);
if (presentation === 'finished') {
  const on = await evalJs(`(() => { const hs = window.__APP__.houseScene;
    if (typeof hs.setFinishedPresentation !== 'function') return false;
    hs.setFinishedPresentation(true); hs.render(); return hs.isFinishedPresentation(); })()`);
  if (!on) throw new Error('完成面模式开启失败：houseScene.setFinishedPresentation 不可用（服务指向的仓太旧？）');
  console.log('presentation: finished（完成面模式）');
  await sleep(800);
}

const manifest = [];
for (const v of views) {
  const expr = `(() => {
    const hs = window.__APP__.houseScene;
    try { hs.cameraAnimator.interrupt(); } catch(e) {}
    try { hs.setMode('first-person'); } catch(e) {}
    hs.camera.position.set(${v.pos.join(',')});
    hs.camera.lookAt(${v.target.join(',')});
    hs.camera.rotateZ(${v.tilt ?? 0});
    hs.camera.updateProjectionMatrix();
    hs.render();
    return (hs.canvas || document.querySelector('canvas')).toDataURL('image/png');
  })()`;
  const dataUrl = await evalJs(expr);
  if (!dataUrl?.startsWith('data:image/png')) throw new Error(v.id + ': no dataURL');
  writeFileSync(join(OUT, `${v.id}-raw.png`), Buffer.from(dataUrl.split(',')[1], 'base64'));
  manifest.push({ ...v, presentation: presentation ?? 'engineering', raw: `${v.id}-raw.png`, render: `${v.id}-render.png`,
    prompt: style.replaceAll('{{TITLE}}', v.title).replaceAll('{{NOTE}}', v.note).replaceAll('{{LOCK}}', [v.lock ?? '', v.lock_geo ?? ''].filter(Boolean).join('\n')).replaceAll('{{LIGHTS}}', v.lights ?? '') });
  console.log('saved', v.id);
  await sleep(400);
}
// 与已有 manifest 合并（--only 补拍不丢其他机位记录）
let prev = [];
try { prev = JSON.parse(readFileSync(join(OUT, 'manifest.json'), 'utf8')).views ?? []; } catch {}
const merged = [...prev.filter((v) => !manifest.some((m) => m.id === v.id)), ...manifest]
  .sort((a, b) => registry.views.findIndex((v) => v.id === a.id) - registry.views.findIndex((v) => v.id === b.id));
writeFileSync(join(OUT, 'manifest.json'), JSON.stringify({ generated_at: new Date().toISOString(), views: merged }, null, 2));
console.log('done', OUT, manifest.length, 'views');
process.exit(0);
