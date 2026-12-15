import * as THREE from 'three';
import type { IrregularCeilingLightConfig, LightingRenderConfig, RenderLightingFixture } from '../types.js';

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

export function getIrregularCeilingLightConfig(
  lighting: LightingRenderConfig | undefined,
  fixtureId: string,
): IrregularCeilingLightConfig | undefined {
  return lighting?.fixtures.find((fixture): fixture is IrregularCeilingLightConfig => (
    fixture.id === fixtureId
    && fixture.type === 'dome'
    && fixture.style === 'irregular_ceiling_light'
  ));
}

/**
 * 2026-12-10 半去客厅化：客厅主灯改异形吸顶灯（现代轻中古松弛版）。
 * 三枚错位扁平蛋白石灯瓣组成不规则簇，胡桃木吸顶盘；全部尺寸为预演值，待具体款式/SKU 定。
 * 灯瓣顶面贴吸顶盘底面，最低点 = canopyThickness + 最厚灯瓣厚度 = totalThickness。
 */
export function buildIrregularCeilingLightVisual(
  fixture: RenderLightingFixture,
  config: IrregularCeilingLightConfig,
  glow: THREE.Color,
): THREE.Group {
  const { x, y, z } = fixture.position;
  const group = new THREE.Group();
  const walnutMaterial = new THREE.MeshStandardMaterial({
    color: 0x6a503b,
    emissiveIntensity: 0,
    roughness: 0.55,
    metalness: 0.05,
  });
  const diffuserMaterial = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xf8f2e6),
    emissive: glow,
    emissiveIntensity: 1.35,
    roughness: 0.44,
    metalness: 0,
  });

  const canopy = namedPart(
    new THREE.Mesh(
      new THREE.CylinderGeometry(config.canopyDiameter / 2, config.canopyDiameter / 2, config.canopyThickness, 48),
      walnutMaterial,
    ),
    fixture,
    'ceiling-mounting-canopy',
    'fixture_metal',
  );
  canopy.position.set(x, y - config.canopyThickness / 2, z);
  group.add(canopy);

  config.lobes.forEach((lobe) => {
    const mesh = namedPart(
      new THREE.Mesh(
        new THREE.SphereGeometry(lobe.diameter / 2, 48, 24),
        diffuserMaterial,
      ),
      fixture,
      `irregular-lobe-${lobe.id}`,
      'fixture_diffuser',
    );
    mesh.scale.y = lobe.thickness / lobe.diameter;
    mesh.position.set(x + lobe.xOffset, y - config.canopyThickness - lobe.thickness / 2, z + lobe.zOffset);
    group.add(mesh);
  });

  group.userData = {
    style: config.style,
    finish: config.finish,
    dimensions: {
      outerWidth: config.outerWidth,
      outerDepth: config.outerDepth,
      totalThickness: config.totalThickness,
      canopyDiameter: config.canopyDiameter,
      canopyThickness: config.canopyThickness,
      lobes: config.lobes.map((lobe) => ({ ...lobe })),
    },
  };
  return group;
}
