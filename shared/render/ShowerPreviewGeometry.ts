import * as THREE from 'three';
import type { PlanPoint } from './PipeBoxNicheGeometry.js';
import type { ShowerInterface, WallSide } from '../types.js';
import {
  resolveShowerColdHotMidpoint,
  showerInterfaceEnvelope,
  type ShowerNichePlumbingPoint,
} from './PipeBoxNicheGeometry.js';
import type { PointWall } from '../point-placement.js';

const EPS = 1e-6;

export interface ShowerPreviewGeometrySpec {
  wallId: string;
  wallSide: WallSide;
  /** 声明安装面（墙完成面 + mount_standoff；挂柱面时 = 柱前脸）。 */
  mountFace: PlanPoint;
  normal: PlanPoint;
  tangent: PlanPoint;
  rotationY: number;
  valve: {
    width: number;
    height: number;
    depth: number;
    bottom: number;
    top: number;
  };
  /** 置物台；未声明 platform 时为 null。 */
  platform: {
    width: number;
    height: number;
    depth: number;
    top: number;
  } | null;
  rail: {
    centerAlongOffset: number;
    diameter: number;
    bottom: number;
    top: number;
    bracketHeight: number;
    bracketDepth: number;
  };
  handset: {
    centerAlongOffset: number;
    length: number;
    restHeight: number;
  };
}

function positive(value: number, label: string): number {
  if (!Number.isFinite(value) || value <= 0) throw new Error(`花洒预览 ${label} 必须是 > 0 的有限数`);
  return value;
}

function nonNegative(value: number, label: string): number {
  if (!Number.isFinite(value) || value < 0) throw new Error(`花洒预览 ${label} 必须是 ≥ 0 的有限数`);
  return value;
}

function metalMaterial(color: number): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, metalness: 0.55, roughness: 0.32 });
}

function partMesh(
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  part: string,
  position: [number, number, number],
): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = part;
  mesh.userData = { part, materialRole: 'fixture_metal' };
  mesh.position.set(...position);
  mesh.castShadow = true;
  return mesh;
}

/**
 * 客卫专用花洒预览件：所有尺寸来自 interface.preview_geometry，平面锚点来自冷热水口中点解算。
 * 本地 +X = 沿墙 tangent，+Z = 朝房间法线；组原点贴在声明安装面（墙完成面 + mount_standoff），
 * 挂包管柱面时 mount_standoff = 柱深 0.20，不使用给排水薄板 0.075m 偏移。
 */
export function buildShowerPreview(
  host: ShowerNichePlumbingPoint,
  plumbing: readonly ShowerNichePlumbingPoint[],
  walls: ReadonlyMap<string, PointWall>,
): { group: THREE.Group; geometry: ShowerPreviewGeometrySpec } {
  const value = host.interface;
  if (!value?.preview_geometry) throw new Error(`花洒 ${host.id}: 缺 interface.preview_geometry，无法构建专用预览件`);
  const preview = value.preview_geometry;
  const valveDepth = positive(preview.valve_body_depth, 'valve_body_depth');
  const valveHeight = positive(preview.valve_body_height, 'valve_body_height');
  const railDiameter = positive(preview.rail_diameter, 'rail_diameter');
  const handsetLength = positive(preview.handset_length, 'handset_length');
  const handsetRestHeight = nonNegative(preview.handset_rest_height, 'handset_rest_height');
  const mountStandoff = nonNegative(preview.mount_standoff, 'mount_standoff');
  const bracketHeight = positive(preview.rail_bracket_height, 'rail_bracket_height');
  const platformDepth = positive(preview.platform_depth, 'platform_depth');
  const valveBottom = nonNegative(preview.valve_bottom, 'valve_bottom');
  const railBottom = nonNegative(preview.rail_bottom, 'rail_bottom');
  const railTop = positive(preview.rail_top, 'rail_top');
  if (railTop <= railBottom + EPS) throw new Error(`花洒 ${host.id}: preview rail_top 必须大于 rail_bottom`);
  if (railDiameter > value.rail_max_width + EPS) {
    throw new Error(`花洒 ${host.id}: 预览杆径 ${railDiameter} 超过 rail_max_width=${value.rail_max_width}`);
  }
  const valveTop = valveBottom + valveHeight;
  if (valveTop > value.valve_top_max + EPS) {
    throw new Error(`花洒 ${host.id}: 预览开关实际顶标高 ${valveTop.toFixed(4)} 超过 valve_top_max=${value.valve_top_max}`);
  }
  if (handsetRestHeight - handsetLength / 2 < railBottom - EPS || handsetRestHeight + handsetLength / 2 > railTop + EPS) {
    throw new Error(`花洒 ${host.id}: 手持停靠包络必须落在 preview rail_bottom–rail_top 内`);
  }

  const hasPlatformWidth = value.platform_width !== undefined;
  const hasPlatformHeight = value.platform_height !== undefined;
  if (hasPlatformWidth !== hasPlatformHeight) throw new Error(`花洒 ${host.id}: platform_width/platform_height 必须成对声明或同时省略`);
  const platformWidth = hasPlatformWidth ? positive(value.platform_width!, 'platform_width') : null;
  const platformHeight = hasPlatformHeight ? positive(value.platform_height!, 'platform_height') : null;
  if (platformWidth !== null && platformWidth < value.valve_max_width - EPS) {
    throw new Error(`花洒 ${host.id}: 置物台宽 ${platformWidth} < 开关宽 ${value.valve_max_width}，会留下开关顶进壁龛的空档`);
  }

  const midpoint = resolveShowerColdHotMidpoint(host.id, plumbing, walls);
  const envelope = showerInterfaceEnvelope(midpoint.along, value);
  if (envelope.valveSouthAlong - envelope.valveNorthAlong > value.valve_max_width + EPS) {
    throw new Error(`花洒 ${host.id}: 预览开关宽度超过 valve_max_width`);
  }
  const cardinal: Record<WallSide, PlanPoint> = {
    north: { x: 0, z: -1 },
    south: { x: 0, z: 1 },
    east: { x: 1, z: 0 },
    west: { x: -1, z: 0 },
  };
  const side = cardinal[value.handset_side];
  const localX: PlanPoint = { x: midpoint.normal.z, z: -midpoint.normal.x };
  const alongSign = Math.sign(localX.x * midpoint.tangent.x + localX.z * midpoint.tangent.z);
  if (alongSign === 0) throw new Error(`花洒 ${host.id}: 宿主墙切向与预览局部轴不正交，无法解算杆位`);
  const railLocalOffset = value.rail_offset * alongSign;
  const handsetLocalSign = Math.sign(side.x * localX.x + side.z * localX.z);
  if (handsetLocalSign === 0) {
    throw new Error(`花洒 ${host.id}: handset_side=${value.handset_side} 不沿宿主墙切向，无法解算停靠位置`);
  }
  const handsetLocalOffset = railLocalOffset + handsetLocalSign * value.handset_reach_max;
  const rotationY = Math.atan2(midpoint.normal.x, midpoint.normal.z);
  const mountFace = {
    x: midpoint.x + midpoint.normal.x * mountStandoff,
    z: midpoint.z + midpoint.normal.z * mountStandoff,
  };
  const group = new THREE.Group();
  group.name = `shower-preview:${host.id}`;

  const valve = partMesh(
    new THREE.BoxGeometry(value.valve_max_width, valveHeight, valveDepth),
    metalMaterial(0xb9bec2),
    'valve-body',
    [0, valveBottom + valveHeight / 2, valveDepth / 2],
  );
  valve.userData.previewDimensions = { width: value.valve_max_width, height: valveHeight, depth: valveDepth };
  group.add(valve);

  if (platformWidth !== null && platformHeight !== null) {
    const platformTop = valveTop + platformHeight;
    const platform = partMesh(
      new THREE.BoxGeometry(platformWidth, platformHeight, platformDepth),
      metalMaterial(0xb9bec2),
      'platform-shelf',
      [0, valveTop + platformHeight / 2, platformDepth / 2],
    );
    platform.userData.previewDimensions = { width: platformWidth, height: platformHeight, depth: platformDepth, top: platformTop };
    group.add(platform);
  }

  const rail = partMesh(
    new THREE.CylinderGeometry(railDiameter / 2, railDiameter / 2, railTop - railBottom, 16),
    metalMaterial(0xc7cbd0),
    'lift-rail',
    [railLocalOffset, (railBottom + railTop) / 2, railDiameter / 2],
  );
  group.add(rail);

  const bracketMaterial = metalMaterial(0xc7cbd0);
  for (const [part, centerY] of [
    ['rail-bracket-bottom', railBottom + bracketHeight / 2],
    ['rail-bracket-top', railTop - bracketHeight / 2],
  ] as const) {
    const bracket = partMesh(
      new THREE.BoxGeometry(value.rail_max_width, bracketHeight, railDiameter),
      bracketMaterial,
      part,
      [railLocalOffset, centerY, railDiameter / 2],
    );
    group.add(bracket);
  }

  // 手持厚度/弯头曲率未声明：用零厚度竖向剪影表达，不从杆宽反推实体厚度。
  const handsetGeometry = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, -handsetLength / 2, 0),
    new THREE.Vector3(0, handsetLength / 2, 0),
  ]);
  const handset = new THREE.Line(handsetGeometry, new THREE.LineBasicMaterial({ color: 0x9aa0a6 }));
  handset.name = 'handset-silhouette';
  handset.userData = { part: 'handset-silhouette', materialRole: 'fixture_metal' };
  handset.position.set(handsetLocalOffset, handsetRestHeight, railDiameter);
  group.add(handset);

  group.position.set(mountFace.x, 0, mountFace.z);
  group.rotation.y = rotationY;
  return {
    group,
    geometry: {
      wallId: midpoint.wallId,
      wallSide: midpoint.wallSide,
      mountFace,
      normal: midpoint.normal,
      tangent: midpoint.tangent,
      rotationY,
      valve: { width: value.valve_max_width, height: valveHeight, depth: valveDepth, bottom: valveBottom, top: valveTop },
      platform: platformWidth !== null && platformHeight !== null
        ? { width: platformWidth, height: platformHeight, depth: platformDepth, top: valveTop + platformHeight }
        : null,
      rail: {
        centerAlongOffset: value.rail_offset,
        diameter: railDiameter,
        bottom: railBottom,
        top: railTop,
        bracketHeight,
        bracketDepth: railDiameter,
      },
      handset: { centerAlongOffset: handsetLocalOffset / alongSign, length: handsetLength, restHeight: handsetRestHeight },
    },
  };
}
