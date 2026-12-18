import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as THREE from 'three';
import { parseLightingRenderConfig } from '../../shared/project-render-facts-schema.js';
import type { RenderLightingFixture } from '../../shared/types.js';
import { buildLightingFixtures } from '../../shared/render/LightingFixtureBuilder.js';

// 2026-12-18 7+1 方案：餐厅主灯由奶油云团吊灯改为 wow 上下发光漫反射薄圆盘
// （Ø500×20mm，贴顶不吊），原 cloud-orb 造型断言随方案取代。
test('dining wow flush-disc fixture keeps declared Ø500x20 body and halo semantics', () => {
  const lighting = parseLightingRenderConfig(readFileSync('config/render/lighting.yaml', 'utf8'));
  const config = lighting.fixtures.find((fixture) => fixture.id === 'light_dining_pendant');
  assert.ok(config && config.type === 'ceiling_light');
  assert.equal(config.style, 'flush_disc_ceiling_light');
  assert.equal(config.shape, 'round');
  assert.ok(Math.abs(config.width - 0.5) < 1e-9);
  assert.ok(Math.abs(config.totalThickness - 0.02) < 1e-9);
  assert.equal(config.halo, true);

  const fixture: RenderLightingFixture = {
    id: 'light_dining_pendant',
    room: 'living_dining',
    type: 'ceiling_light',
    position: { x: 9.25, y: 2.826, z: 3.65 },
    temperatureK: 3000,
    enabled: true,
  };
  const built = buildLightingFixtures([fixture], lighting);
  const object = built.fixtures.get('electrical:light_dining_pendant');
  assert.ok(object);
  object.updateMatrixWorld(true);
  assert.equal(object.userData.style, 'flush_disc_ceiling_light');

  const bounds = new THREE.Box3().setFromObject(object);
  const size = bounds.getSize(new THREE.Vector3());
  // halo 环略大于盘径，整体仍在 Ø0.56 内；贴顶：顶面不高于点位高、底面不低于 2.79
  assert.ok(size.x > 0.5 && size.x < 0.56, `AABB x ${size.x}`);
  assert.ok(size.z > 0.5 && size.z < 0.56, `AABB z ${size.z}`);
  assert.ok(bounds.max.y <= 2.826 + 1e-6, `maxY ${bounds.max.y}`);
  assert.ok(bounds.min.y > 2.79, `minY ${bounds.min.y}`);
  assert.equal(built.group.getObjectByProperty('type', 'PointLight'), undefined, 'export builder must not add runtime lights');
  // 白天可读性：贴顶阴影缝盘必须存在（白盘贴白顶靠它+侧边压暗被看见）
  let hasShadowGap = false; object.traverse((c) => { if (c.userData.part === 'flush-disc-shadow-gap') hasShadowGap = true; }); assert.ok(hasShadowGap, 'shadow-gap plate missing');
});
