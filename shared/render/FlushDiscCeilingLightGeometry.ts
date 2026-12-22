import * as THREE from 'three';
import type { FlushDiscCeilingLightConfig, LightingRenderConfig, RenderLightingFixture } from '../types.js';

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

export function getFlushDiscCeilingLightConfig(
  lighting: LightingRenderConfig | undefined,
  fixtureId: string,
): FlushDiscCeilingLightConfig | undefined {
  return lighting?.fixtures.find((fixture): fixture is FlushDiscCeilingLightConfig => (
    fixture.id === fixtureId
    && 'style' in fixture
    && fixture.style === 'flush_disc_ceiling_light'
  ));
}

/**
 * 2026-12-18 7+1 灯具方案：贴顶薄盘吸顶灯（米家 L90/D40/D30/D20 与 wow 上下发光）。
 * 色块程序化建模：白色漫射盘 + 细边框；wow 带边缘光晕环表达上光洗顶语义。
 * 尺寸为产品标称值（config 声明），位置/回路/墙控不动。
 */
export function buildFlushDiscCeilingLightVisual(
  fixture: RenderLightingFixture,
  config: FlushDiscCeilingLightConfig,
  glow: THREE.Color,
): THREE.Group {
  const { x, y, z } = fixture.position;
  const group = new THREE.Group();
  // 白天可读性（2026-12-19 业主指出白盘贴白顶看不见）：真实灯体靠 60mm 侧边、
  // 贴顶阴影缝、灯罩白与乳胶漆白的色差被看见。模型无 AO，故侧边压暗一档、
  // 盘顶加一圈略大的深灰阴影缝盘、盘面暖象牙与顶面拉开明度，仍是白色薄盘。
  const rimMaterial = new THREE.MeshStandardMaterial({
    color: config.finish === 'silver_white' ? 0xb9bdc4 : 0xcfc9bc,
    emissiveIntensity: 0,
    roughness: 0.45,
    metalness: config.finish === 'silver_white' ? 0.55 : 0.05,
  });
  const sideMaterial = new THREE.MeshStandardMaterial({
    color: config.finish === 'silver_white' ? 0xaeb3ba : 0xc4bda9,
    emissiveIntensity: 0,
    roughness: 0.55,
    metalness: config.finish === 'silver_white' ? 0.4 : 0.02,
  });
  const shadowGapMaterial = new THREE.MeshStandardMaterial({
    color: 0x8f8a7d, emissiveIntensity: 0, roughness: 0.9, metalness: 0,
  });
  const diffuserMaterial = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xf1e6cf),
    emissive: glow,
    emissiveIntensity: 0.55,
    roughness: 0.5,
    metalness: 0,
  });

  const rimThickness = Math.min(0.012, config.totalThickness * 0.35);
  const bodyThickness = config.totalThickness - rimThickness;
  if (config.shape === 'round') {
    const rim = namedPart(
      new THREE.Mesh(
        new THREE.CylinderGeometry(config.width / 2, config.width / 2, rimThickness, 56),
        rimMaterial,
      ),
      fixture, 'flush-disc-rim', 'fixture_metal',
    );
    rim.position.set(x, y - rimThickness / 2, z);
    group.add(rim);
    const shadowGap = namedPart(
      new THREE.Mesh(
        new THREE.CylinderGeometry(config.width / 2 + 0.006, config.width / 2 + 0.006, 0.004, 56),
        shadowGapMaterial,
      ),
      fixture, 'flush-disc-shadow-gap', 'fixture_shadow_gap',
    );
    shadowGap.position.set(x, y - 0.002, z);
    group.add(shadowGap);
    const diffuser = namedPart(
      new THREE.Mesh(
        new THREE.CylinderGeometry(config.width / 2 - 0.008, config.width / 2 - 0.008, bodyThickness, 56),
        [sideMaterial, diffuserMaterial, diffuserMaterial],
      ),
      fixture, 'flush-disc-diffuser', 'fixture_diffuser',
    );
    diffuser.position.set(x, y - rimThickness - bodyThickness / 2, z);
    group.add(diffuser);
    if (config.halo) {
      const halo = namedPart(
        new THREE.Mesh(
          new THREE.TorusGeometry(config.width / 2 + 0.012, 0.006, 10, 72),
          diffuserMaterial,
        ),
        fixture, 'flush-disc-halo', 'fixture_diffuser',
      );
      halo.rotation.x = Math.PI / 2;
      halo.position.set(x, y - 0.008, z);
      group.add(halo);
    }
  } else {
    const rim = namedPart(
      new THREE.Mesh(new THREE.BoxGeometry(config.width, rimThickness, config.depth), rimMaterial),
      fixture, 'flush-disc-rim', 'fixture_metal',
    );
    rim.position.set(x, y - rimThickness / 2, z);
    group.add(rim);
    const shadowGap = namedPart(
      new THREE.Mesh(
        new THREE.BoxGeometry(config.width + 0.012, 0.004, config.depth + 0.012),
        shadowGapMaterial,
      ),
      fixture, 'flush-disc-shadow-gap', 'fixture_shadow_gap',
    );
    shadowGap.position.set(x, y - 0.002, z);
    group.add(shadowGap);
    const diffuser = namedPart(
      new THREE.Mesh(
        new THREE.BoxGeometry(config.width - 0.016, bodyThickness, config.depth - 0.016),
        [sideMaterial, sideMaterial, diffuserMaterial, diffuserMaterial, sideMaterial, sideMaterial],
      ),
      fixture, 'flush-disc-diffuser', 'fixture_diffuser',
    );
    diffuser.position.set(x, y - rimThickness - bodyThickness / 2, z);
    group.add(diffuser);
  }

  group.userData = {
    style: config.style,
    finish: config.finish,
    dimensions: {
      shape: config.shape,
      width: config.width,
      depth: config.depth,
      totalThickness: config.totalThickness,
      halo: config.halo,
    },
  };
  return group;
}
