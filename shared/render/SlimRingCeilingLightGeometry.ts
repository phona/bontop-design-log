import * as THREE from 'three';
import type { LightingRenderConfig, RenderLightingFixture, SlimRingCeilingLightConfig } from '../types.js';

function namedPart<T extends THREE.Object3D>(
  object: T,
  fixture: RenderLightingFixture,
  name: string,
  materialRole: string,
): T {
  object.name = 'electrical:' + fixture.id + ':part=' + name + ':role=' + materialRole;
  object.userData = { part: name, materialRole };
  return object;
}

export function getSlimRingCeilingLightConfig(
  lighting: LightingRenderConfig | undefined,
  fixtureId: string,
): SlimRingCeilingLightConfig | undefined {
  return lighting?.fixtures.find((fixture): fixture is SlimRingCeilingLightConfig => (
    fixture.id === fixtureId
    && fixture.type === 'dome'
    && fixture.style === 'slim_ring_ceiling_light'
  ));
}

/**
 * 2026-12-10 软装/灯具：客厅主灯改贴顶薄环（现代轻中古松弛版）。
 * 黄铜细环 + 磨砂蛋白石玻璃盘，贴顶、总厚 0.06m（≤0.08m 目标），不吊线、不挪位、不是无主灯；
 * 位置/回路/光通量与异形灯版相同，全部尺寸为预演值，待具体款式/SKU 定。
 * 环中心下沉 = totalThickness − ringTubeRadius；玻璃盘底面与环底面齐平于 totalThickness。
 * 2026-12-11 第三轮：环在常视角读不出——管径 0.03→0.04m（环带宽 0.08m）、黄铜加深
 * #8a6f3e→#7a5a24 且 metalness 0.9→0.7（高金属度在场景光下发黑/发平，读不出黄铜），
 * 盘自发光 1.35→1.1（盘过亮会把环边吞成白盘）。
 */
export function buildSlimRingCeilingLightVisual(
  fixture: RenderLightingFixture,
  config: SlimRingCeilingLightConfig,
  glow: THREE.Color,
): THREE.Group {
  const { x, y, z } = fixture.position;
  const group = new THREE.Group();
  const brassMaterial = new THREE.MeshStandardMaterial({
    color: 0x7a5a24,
    emissiveIntensity: 0,
    roughness: 0.35,
    metalness: 0.7,
  });
  const diffuserMaterial = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xf5e8cd),
    emissive: glow,
    emissiveIntensity: 1.1,
    roughness: 0.44,
    metalness: 0,
  });

  const canopy = namedPart(
    new THREE.Mesh(
      new THREE.CylinderGeometry(config.canopyDiameter / 2, config.canopyDiameter / 2, config.canopyThickness, 48),
      brassMaterial,
    ),
    fixture,
    'ceiling-mounting-canopy',
    'fixture_metal',
  );
  canopy.position.set(x, y - config.canopyThickness / 2, z);
  group.add(canopy);

  const ringCenterDrop = config.totalThickness - config.ringTubeRadius;
  const ring = namedPart(
    new THREE.Mesh(
      new THREE.TorusGeometry(config.ringRadius, config.ringTubeRadius, 16, 64),
      brassMaterial,
    ),
    fixture,
    'slim-brass-ring',
    'fixture_metal',
  );
  ring.rotation.x = Math.PI / 2;
  ring.position.set(x, y - ringCenterDrop, z);
  group.add(ring);

  const diffuser = namedPart(
    new THREE.Mesh(
      new THREE.CylinderGeometry(config.diffuserDiameter / 2, config.diffuserDiameter / 2, config.diffuserThickness, 48),
      diffuserMaterial,
    ),
    fixture,
    'opal-diffuser-disc',
    'fixture_diffuser',
  );
  diffuser.position.set(x, y - config.totalThickness + config.diffuserThickness / 2, z);
  group.add(diffuser);

  group.userData = {
    style: config.style,
    finish: config.finish,
    dimensions: {
      outerDiameter: config.outerDiameter,
      ringRadius: config.ringRadius,
      ringTubeRadius: config.ringTubeRadius,
      diffuserDiameter: config.diffuserDiameter,
      diffuserThickness: config.diffuserThickness,
      totalThickness: config.totalThickness,
      canopyDiameter: config.canopyDiameter,
      canopyThickness: config.canopyThickness,
    },
  };
  return group;
}
