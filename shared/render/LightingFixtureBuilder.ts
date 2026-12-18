import * as THREE from 'three';
import type { LightingRenderConfig, RenderLightingFixture, TrackLightConfig } from '../types.js';
import { getResolvedTrackLightHeads, getTrackLightConfig } from './TrackLightLayout.js';
import { buildWallLampVisual, getWallLampConfig, wallSideNormal } from './WallLampGeometry.js';
import { buildNightLightVisual } from './NightLightGeometry.js';
import { buildSculpturalDomeVisual, getSculpturalDomeConfig } from './SculpturalDomeGeometry.js';
import { buildMultiGlobeChandelierVisual, getMultiGlobeChandelierConfig } from './MultiGlobeChandelierGeometry.js';
import { buildSemiFlushDomeVisual, getSemiFlushDomeConfig } from './SemiFlushDomeGeometry.js';
import { buildCloudOrbCeilingLightVisual, getCloudOrbCeilingLightConfig } from './CloudOrbCeilingLightGeometry.js';
import { buildIrregularCeilingLightVisual, getIrregularCeilingLightConfig } from './IrregularCeilingLightGeometry.js';
import { buildSlimRingCeilingLightVisual, getSlimRingCeilingLightConfig } from './SlimRingCeilingLightGeometry.js';
import { buildFlushDiscCeilingLightVisual, getFlushDiscCeilingLightConfig } from './FlushDiscCeilingLightGeometry.js';

export interface LightingFixtureBuildResult {
  group: THREE.Group;
  fixtures: Map<string, THREE.Group>;
  parts: number;
}

const CEILING_CLEARANCE = 0.05;

function material(color: number, roughness = 0.6, metalness = 0): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness });
}

function emissive(color: THREE.Color): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: 0xfff5e0,
    emissive: color,
    emissiveIntensity: 1.4,
    roughness: 0.6,
  });
}

function part<T extends THREE.Object3D>(object: T, fixture: RenderLightingFixture, name: string, role: string): T {
  object.name = `electrical:${fixture.id}:part=${name}:role=${role}`;
  object.userData = { part: name, materialRole: role };
  return object;
}

function addPendant(group: THREE.Group, fixture: RenderLightingFixture, glow: THREE.Color): number {
  const { x, y, z } = fixture.position;
  const cord = part(new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.9), material(0x333333, 0.5, 0.6)), fixture, 'cord', 'fixture_metal');
  cord.position.set(x, y - 0.45, z);
  const shade = part(new THREE.Mesh(new THREE.SphereGeometry(0.18, 16, 12, 0, Math.PI * 2, Math.PI * 0.35, Math.PI * 0.65), emissive(glow)), fixture, 'shade', 'fixture_diffuser');
  shade.position.set(x, y - 0.9, z);
  group.add(cord, shade);
  return 2;
}

function addTrack(group: THREE.Group, fixture: RenderLightingFixture, glow: THREE.Color, lighting?: LightingRenderConfig): number {
  const { x, y, z } = fixture.position;
  const config = getTrackLightConfig(lighting, fixture.id, fixture.heads);
  const black = material(0x111111, 0.35, 0.75);
  const track = part(new THREE.Mesh(new THREE.BoxGeometry(config.length, 0.045, 0.08), black), fixture, 'track', 'fixture_track');
  track.position.set(x, y - CEILING_CLEARANCE, z);
  track.rotation.set(config.rotation.x, config.rotation.y, config.rotation.z);
  group.add(track);
  for (const [index, resolved] of getResolvedTrackLightHeads(fixture.position, config).entries()) {
    const direction = new THREE.Vector3(resolved.direction.x, resolved.direction.y, resolved.direction.z);
    const headMetadata = {
      ...(resolved.purpose !== undefined ? { purpose: resolved.purpose } : {}),
      ...(resolved.role !== undefined ? { role: resolved.role } : {}),
    };
    const mount = part(new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.08, 12), black), fixture, `head:${index + 1}:mount`, 'fixture_metal');
    mount.userData = { ...mount.userData, ...headMetadata };
    mount.position.set(resolved.mountPosition.x, resolved.mountPosition.y - CEILING_CLEARANCE, resolved.mountPosition.z);
    const head = part(new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.065, 0.14, 12), black), fixture, `head:${index + 1}`, 'fixture_metal');
    head.userData = { ...head.userData, ...headMetadata };
    head.position.set(resolved.headPosition.x, resolved.headPosition.y - CEILING_CLEARANCE, resolved.headPosition.z);
    head.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction);
    const lens = part(new THREE.Mesh(new THREE.CircleGeometry(0.038, 16), emissive(glow)), fixture, `head:${index + 1}:lens`, 'fixture_diffuser');
    lens.userData = { ...lens.userData, ...headMetadata };
    lens.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), direction);
    lens.position.set(resolved.lensPosition.x, resolved.lensPosition.y - CEILING_CLEARANCE, resolved.lensPosition.z);
    group.add(mount, head, lens);
  }
  return 1 + config.heads.length * 3;
}

function addDome(group: THREE.Group, fixture: RenderLightingFixture, glow: THREE.Color, lighting?: LightingRenderConfig): number {
  const sculpturalConfig = getSculpturalDomeConfig(lighting, fixture.id);
  if (sculpturalConfig) {
    const visual = buildSculpturalDomeVisual(fixture, sculpturalConfig, glow);
    group.userData = { ...group.userData, ...visual.userData };
    group.add(visual);
    return visual.children.length;
  }
  // 客厅八头灯的可见几何与浏览器渲染共用同一构造器。
  const multiGlobeConfig = getMultiGlobeChandelierConfig(lighting, fixture.id);
  if (multiGlobeConfig) {
    const visual = buildMultiGlobeChandelierVisual(fixture, multiGlobeConfig, glow);
    group.userData = { ...group.userData, ...visual.userData };
    group.add(visual);
    return visual.children.length;
  }
  // DEC-2026-10-17-R8：餐厅中古风奶油云团灯，主图比例预演；与浏览器共用同一几何。
  const cloudOrbConfig = getCloudOrbCeilingLightConfig(lighting, fixture.id);
  if (cloudOrbConfig) {
    const visual = buildCloudOrbCeilingLightVisual(fixture, cloudOrbConfig, glow);
    group.userData = { ...group.userData, ...visual.userData };
    group.add(visual);
    return visual.children.length;
  }
  // 2026-12-10 软装/灯具：客厅主灯异形吸顶灯改贴顶薄环（黄铜环 + 磨砂蛋白石玻璃盘），贴顶、总厚 0.06m，不吊线、不是无主灯。
  // 2026-12-18 7+1：贴顶薄盘（米家/wow），与浏览器共用同一几何。
  const flushDiscConfig = getFlushDiscCeilingLightConfig(lighting, fixture.id);
  if (flushDiscConfig) {
    const visual = buildFlushDiscCeilingLightVisual(fixture, flushDiscConfig, glow);
    group.userData = { ...group.userData, ...visual.userData };
    group.add(visual);
    return visual.children.length;
  }
  const slimRingConfig = getSlimRingCeilingLightConfig(lighting, fixture.id);
  if (slimRingConfig) {
    const visual = buildSlimRingCeilingLightVisual(fixture, slimRingConfig, glow);
    group.userData = { ...group.userData, ...visual.userData };
    group.add(visual);
    return visual.children.length;
  }
  // 2026-12-10 半去客厅化：客厅主灯异形吸顶灯，三枚错位扁平蛋白石灯瓣。2026-12-10 软装换款后由贴顶薄环接管，配方保留供历史引用。
  const irregularConfig = getIrregularCeilingLightConfig(lighting, fixture.id);
  if (irregularConfig) {
    const visual = buildIrregularCeilingLightVisual(fixture, irregularConfig, glow);
    group.userData = { ...group.userData, ...visual.userData };
    group.add(visual);
    return visual.children.length;
  }
  // 保留 R12 半吸顶样式的通用几何；当前餐厅灯已由 R8 云团灯样式接管。
  const semiFlushConfig = getSemiFlushDomeConfig(lighting, fixture.id);
  if (semiFlushConfig) {
    const visual = buildSemiFlushDomeVisual(fixture, semiFlushConfig, glow);
    group.userData = { ...group.userData, ...visual.userData };
    group.add(visual);
    return visual.children.length;
  }
  const dome = part(new THREE.Mesh(new THREE.SphereGeometry(0.2, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), emissive(glow)), fixture, 'dome', 'fixture_diffuser');
  dome.scale.y = 0.4;
  dome.rotation.x = Math.PI;
  dome.position.copy(fixture.position);
  group.add(dome);
  return 1;
}

function addDownlight(group: THREE.Group, fixture: RenderLightingFixture, glow: THREE.Color): number {
  const { x, y, z } = fixture.position;
  const offset = fixture.recessed ? 0.04 : -CEILING_CLEARANCE - 0.04;
  const body = part(new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.065, 0.08, 20), material(0xd8d5ce, 0.45, 0.15)), fixture, 'body', 'fixture_metal');
  body.position.set(x, y + offset, z);
  const ring = part(new THREE.Mesh(new THREE.TorusGeometry(0.068, 0.012, 8, 20), material(0xb4afa6, 0.4, 0.3)), fixture, 'ring', 'fixture_metal');
  ring.rotation.x = Math.PI / 2;
  ring.position.set(x, y + (fixture.recessed ? -0.002 : -CEILING_CLEARANCE - 0.082), z);
  const lens = part(new THREE.Mesh(new THREE.CircleGeometry(0.052, 20), emissive(glow)), fixture, 'lens', 'fixture_diffuser');
  lens.rotation.x = Math.PI / 2;
  lens.position.set(x, y + (fixture.recessed ? -0.006 : -CEILING_CLEARANCE - 0.083), z);
  group.add(body, ring, lens);
  return 3;
}

function addWallLamp(group: THREE.Group, fixture: RenderLightingFixture, glow: THREE.Color, lighting?: LightingRenderConfig): number {
  const visual = buildWallLampVisual(fixture, getWallLampConfig(lighting, fixture.id), glow);
  group.userData = { ...group.userData, ...visual.userData };
  for (const child of [...visual.children]) group.add(child);
  return group.children.length;
}

/**
 * 灯带可见外形（单一实现）：页面 InteriorLightingSystem 与本构造器共用，
 * 长度 / 走向取 fixture.length / fixture.axis（缺省 2.4m 沿 z）。
 * 2026-12-07 全屋筒灯评审验收发现：页面原先另画一条固定 2.4m 沿 z 的灯带，
 * 主卧南臂灯带（沿 x、2.53m）在页面上画成南北向穿过房间。
 */
export function buildLedStripVisual(fixture: RenderLightingFixture, glow: THREE.Color): THREE.Group {
  const group = new THREE.Group();
  addLedStrip(group, fixture, glow);
  return group;
}

/**
 * 300×600 扣板灯等显式外形（单一实现）：width / depth 同时声明时为平板灯体 + 发光面，
 * 页面与吊顶 / 防穿模侧同一构造器。
 */
export function buildPanelLightVisual(fixture: RenderLightingFixture, glow: THREE.Color): THREE.Group {
  const group = new THREE.Group();
  addPanelLight(group, fixture, glow);
  return group;
}

function addLedStrip(group: THREE.Group, fixture: RenderLightingFixture, glow: THREE.Color): number {
  const length = fixture.length ?? 2.4;
  const geometry = fixture.axis === 'x'
    ? new THREE.BoxGeometry(length, 0.02, 0.02)
    : new THREE.BoxGeometry(0.02, 0.02, length);
  const strip = part(new THREE.Mesh(geometry, emissive(glow)), fixture, 'strip', 'cove_light');
  strip.position.copy(fixture.position);
  group.add(strip);
  return 1;
}

function addPanelLight(group: THREE.Group, fixture: RenderLightingFixture, glow: THREE.Color): number {
  const { x, y, z } = fixture.position;
  const width = fixture.width ?? 0.6;
  const depth = fixture.depth ?? 0.3;
  const body = part(new THREE.Mesh(new THREE.BoxGeometry(width, 0.05, depth), material(0xe4e1da, 0.5)), fixture, 'panel', 'fixture_metal');
  body.position.set(x, y - 0.025, z);
  const diffuser = part(new THREE.Mesh(new THREE.BoxGeometry(width - 0.02, 0.006, depth - 0.02), emissive(glow)), fixture, 'diffuser', 'fixture_diffuser');
  diffuser.position.set(x, y - 0.052, z);
  group.add(body, diffuser);
  return 2;
}

// 2026-10-05 起夜路径低位灯（DEC-2026-10-05-R15）：必须挂墙或吸附柜体面；
// 浏览器渲染使用的几何生成器。
function addNightLight(group: THREE.Group, fixture: RenderLightingFixture, glow: THREE.Color): number {
  const visual = buildNightLightVisual(fixture, glow);
  group.userData = { ...group.userData, ...visual.userData };
  group.add(visual);
  return visual.children.length;
}

function buildFixture(fixture: RenderLightingFixture, lighting?: LightingRenderConfig): { group: THREE.Group; parts: number } {
  const group = new THREE.Group();
  group.name = `electrical:${fixture.id}`;
  group.userData = {
    type: 'lighting_fixture',
    objectId: `electrical:${fixture.id}`,
    fixtureType: fixture.type,
    roomId: fixture.room,
    ...(fixture.wallId !== undefined ? { wallId: fixture.wallId } : {}),
    ...(fixture.wallSide !== undefined ? { wallSide: fixture.wallSide } : {}),
    ...(fixture.mountAnchor !== undefined ? { mountAnchor: fixture.mountAnchor } : {}),
    ...(fixture.type === 'wall_lamp' && fixture.wallSide !== undefined
      ? { mountNormal: wallSideNormal(fixture.wallSide)?.toArray() }
      : {}),
    ...(fixture.type === 'track_light' && lighting?.fixtures.find((config): config is TrackLightConfig => config.id === fixture.id && config.type === 'track_light')
      ? { headPurposes: lighting.fixtures
        .find((config): config is TrackLightConfig => config.id === fixture.id && config.type === 'track_light')!
        .heads.map((head) => ({ purpose: head.purpose, role: head.role })) }
      : {}),
  };
  const glow = new THREE.Color().setHSL(0.1, 0.25, 0.95);
  switch (fixture.type) {
    case 'pendant': return { group, parts: addPendant(group, fixture, glow) };
    case 'track_light': return { group, parts: addTrack(group, fixture, glow, lighting) };
    case 'downlight': return { group, parts: addDownlight(group, fixture, glow) };
    case 'wall_lamp': return { group, parts: addWallLamp(group, fixture, glow, lighting) };
    case 'led_strip': return { group, parts: addLedStrip(group, fixture, glow) };
    case 'night_light': return { group, parts: addNightLight(group, fixture, glow) };
    case 'ceiling_light':
      if (fixture.width !== undefined && fixture.depth !== undefined) return { group, parts: addPanelLight(group, fixture, glow) };
      return { group, parts: addDome(group, fixture, glow, lighting) };
    default: return { group, parts: addDome(group, fixture, glow, lighting) };
  }
}

export function buildLightingFixtures(fixtures: RenderLightingFixture[], lighting?: LightingRenderConfig): LightingFixtureBuildResult {
  const group = new THREE.Group();
  group.name = 'LIGHTING_FIXTURES';
  const index = new Map<string, THREE.Group>();
  let parts = 0;
  for (const fixture of fixtures) {
    if (!fixture.enabled) continue;
    const built = buildFixture(fixture, lighting);
    group.add(built.group);
    index.set(String(built.group.userData.objectId), built.group);
    parts += built.parts;
  }
  return { group, fixtures: index, parts };
}

export const buildLightingFixtureGeometry = buildLightingFixtures;
