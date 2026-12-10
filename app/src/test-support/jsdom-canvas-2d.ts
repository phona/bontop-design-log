/**
 * 测试辅助：jsdom canvas 2D 上下文 shim（App.real-config.test.ts 的第一个 import）。
 *
 * 为什么需要它：jsdom 不带 node-canvas，`HTMLCanvasElement.getContext('2d')` 返回 null。
 * 而 `src/data/designData.ts` 在**模块装载期**就调用 `createMaterialTexture`（贴程序化
 * 木纹/瓷砖/法线贴图），`TextureFactory` 直接 `ctx.fillStyle = …`——在 App.real-config.test.ts
 * 里这会炸在 import 阶段，任何用例都跑不到。shim 必须在 App 的 import 图之前装好，
 * 所以独立成模块并排在该测试文件的第一个 import。
 *
 * 口径：shim 只让「画」这个动作不抛（fillRect/putImageData 等都是 no-op，
 * getImageData 回一张全零位图）。它不参与任何几何/坐标解算，不改变 config 语义；
 * 与 test-setup.ts 的 ResizeObserver shim 同一性质（承重墙：删它 = 本文件回到 import 崩）。
 */
const gradient = { addColorStop() {} };

const context: Record<string, unknown> = {
  canvas: null,
  fillStyle: '#000000',
  strokeStyle: '#000000',
  lineWidth: 1,
  globalAlpha: 1,
  font: '10px sans-serif',
  textAlign: 'left',
  textBaseline: 'alphabetic',
  shadowBlur: 0,
  shadowColor: '#000000',
  shadowOffsetX: 0,
  shadowOffsetY: 0,
  filter: 'none',
  globalCompositeOperation: 'source-over',
  lineCap: 'butt',
  lineJoin: 'miter',
  miterLimit: 10,
  fillRect() {},
  strokeRect() {},
  clearRect() {},
  beginPath() {},
  closePath() {},
  moveTo() {},
  lineTo() {},
  arc() {},
  ellipse() {},
  rect() {},
  roundRect() {},
  quadraticCurveTo() {},
  bezierCurveTo() {},
  fill() {},
  stroke() {},
  clip() {},
  save() {},
  restore() {},
  translate() {},
  rotate() {},
  scale() {},
  setTransform() {},
  resetTransform() {},
  drawImage() {},
  putImageData() {},
  createImageData(width: number, height: number) {
    return { width, height, data: new Uint8ClampedArray(Math.max(0, width * height * 4)) };
  },
  fillText() {},
  strokeText() {},
  createLinearGradient() { return gradient; },
  createRadialGradient() { return gradient; },
  createConicGradient() { return gradient; },
  createPattern() { return null; },
  measureText() {
    return { width: 0, actualBoundingBoxLeft: 0, actualBoundingBoxRight: 0, actualBoundingBoxAscent: 0, actualBoundingBoxDescent: 0 };
  },
  getImageData(_x: number, _y: number, width: number, height: number) {
    return { width, height, data: new Uint8ClampedArray(Math.max(0, width * height * 4)) };
  },
};

const canvasPrototype = (globalThis as unknown as { HTMLCanvasElement?: { prototype: { getContext?: unknown } } })
  .HTMLCanvasElement?.prototype;
// 无条件覆盖：jsdom 自己实现了 getContext('2d')（返回 null 并打一条
// "Not implemented" 警告），所以不能按「不存在才装」判断。
if (canvasPrototype) {
  canvasPrototype.getContext = function getContext(type: string): unknown {
    if (type !== '2d') return null;
    if (!context.canvas) context.canvas = this;
    return context;
  };
}
