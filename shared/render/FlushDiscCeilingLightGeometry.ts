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
  const rimMaterial = new THREE.MeshStandardMaterial({
    color: config.finish === 'silver_white' ? 0xc9ccd1 : 0xf2f0ea,
    emissiveIntensity: 0,
    roughness: 0.4,
    metalness: config.finish === 'silver_white' ? 0.55 : 0.05,
  });
  const diffuserMaterial = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xf7efdd),
    emissive: glow,
    emissiveIntensity: 1.0,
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
    const diffuser = namedPart(
      new THREE.Mesh(
        new THREE.CylinderGeometry(config.width / 2 - 0.008, config.width / 2 - 0.008, bodyThickness, 56),
        diffuserMaterial,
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
    const diffuser = namedPart(
      new THREE.Mesh(
        new THREE.BoxGeometry(config.width - 0.016, bodyThickness, config.depth - 0.016),
        diffuserMaterial,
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
