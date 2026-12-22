import * as THREE from 'three';
import { createFixtureGeometry, type FixtureGeometryPart } from './fixture-geometry.js';

/**
 * 源氏木语成品家具试摆配方（2026-12-19 并行预备线）。
 *
 * 卧室/书房类成品件的参数化色块建模：选型尺寸回来后，集成线只在
 * config/house.yaml 摆位行填 width/depth/cabinetHeight（+ drawer_rows /
 * mirror_shape / seat_style），不改配方。全部零件收在声明包络
 * width × depth × cabinetHeight 内（梳妆台镜高超出台面，见该 builder 注）。
 *
 * 局部系约定与既有柜类一致：正面朝局部 -z（柜门/抽屉面在 -z 脸），
 * 椅子靠背在 -z、座面朝 +z（同 dining_chair）。颜色与现有深胡桃成品柜
 * （low_chest_closed_105）同族：柜身 #4a382a / 门面 #5a4632 / 台面 #654b37。
 *
 * 成品衣柜不加顶封板/填缝板：柜顶到吊顶的空隙如实呈现，
 * 这是成品替代通顶定制的真实代价，试摆截图不许美化掉。
 */

export const YUANSHI_ROOM_FURNITURE_TYPES = [
  'yuanshi_wardrobe_swing',
  'yuanshi_wardrobe_sliding',
  'yuanshi_desk',
  'yuanshi_desk_lift',
  'yuanshi_dressing_set',
  'yuanshi_chair_generic',
] as const;

export type YuanshiRoomFurnitureType = (typeof YUANSHI_ROOM_FURNITURE_TYPES)[number];

export interface YuanshiRoomFurnitureSpec {
  /** 外宽（局部 x，m）。缺省走各 type 目录值（FURNITURE_DIMS 同值）。 */
  width?: number;
  /** 外深（局部 z，m，含门板/把手）。 */
  depth?: number;
  /** 总高（m）：衣柜=柜顶、书桌/梳妆台=台面顶、椅=靠背顶。 */
  cabinetHeight?: number;
  /** yuanshi_desk 抽屉层数：缺省/0 = 无抽屉四腿款，≥1 = 右侧抽屉柜款。 */
  drawer_rows?: number;
  /** yuanshi_dressing_set 镜形：缺省 round。 */
  mirror_shape?: 'round' | 'rect';
  /** yuanshi_chair_generic 坐面：缺省 walnut 深胡桃，light = 浅色软包坐面。 */
  seat_style?: 'walnut' | 'light';
}

const WALNUT = {
  carcass: '#4a382a',
  door: '#5a4632',
  top: '#654b37',
  seam: '#382b22',
  leg: '#3a2f26',
  hardware: '#504b46',
  mirror: '#bcd2d8',
  seatLight: '#d8cbb8',
} as const;

interface Part extends FixtureGeometryPart {
  position: [number, number, number];
  rotation?: [number, number, number];
  color: string;
  metalness?: number;
  roughness?: number;
  part: string;
  materialRole: string;
}

function addPart(group: THREE.Group, type: string, index: number, part: Part): void {
  const material = new THREE.MeshStandardMaterial({
    color: part.color,
    metalness: part.metalness ?? 0.1,
    roughness: part.roughness ?? 0.55,
    polygonOffset: part.materialRole === 'door_front' || part.materialRole === 'drawer_front',
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const mesh = new THREE.Mesh(createFixtureGeometry(part), material);
  mesh.position.set(...part.position);
  if (part.rotation) mesh.rotation.set(...part.rotation);
  mesh.name = `${type}:part:${index}:part=${part.part}:role=${part.materialRole}`;
  mesh.userData.part = part.part;
  mesh.userData.materialRole = part.materialRole;
  group.add(mesh);
}

class PartBuilder {
  private index = 0;
  readonly group = new THREE.Group();
  constructor(private readonly type: string) {
    this.group.userData.fixtureType = type;
  }
  box(size: [number, number, number], position: [number, number, number], color: string, part: string, materialRole: string, extra: Partial<Part> = {}): this {
    addPart(this.group, this.type, this.index++, { shape: 'box', size, position, color, part, materialRole, ...extra });
    return this;
  }
  part(part: Part): this {
    addPart(this.group, this.type, this.index++, part);
    return this;
  }
}

function requireDims(type: string, width: number, depth: number, height: number): void {
  if (![width, depth, height].every((value) => Number.isFinite(value) && value > 0)) {
    throw new RangeError(`${type} width/depth/cabinetHeight 必须为有限正数（收到 ${width}/${depth}/${height}）`);
  }
}

/**
 * 成品衣柜（平开/推拉共用柜身）：带腿 0.10m、侧/顶/底/背板、柜门收在包络内。
 * 不生成 top-filler——柜顶空隙如实留给试摆截图。
 * 平开门数按宽派生（约 0.45m/扇，2–4 扇）；推拉固定双扇错轨。
 */
function buildWardrobe(type: 'yuanshi_wardrobe_swing' | 'yuanshi_wardrobe_sliding', spec: YuanshiRoomFurnitureSpec): THREE.Group {
  const width = spec.width ?? (type === 'yuanshi_wardrobe_sliding' ? 1.8 : 1.5);
  const depth = spec.depth ?? 0.6;
  const height = spec.cabinetHeight ?? 2.1;
  requireDims(type, width, depth, height);
  if (width < 0.8 || depth < 0.45 || height < 1.6) {
    throw new RangeError(`${type} 尺寸过小不像成品衣柜（收到 ${width}×${depth}×${height}，下限 0.8×0.45×1.6）`);
  }
  const b = new PartBuilder(type);
  const legH = 0.10;
  const panel = 0.018;
  const bodyH = height - legH;
  const bodyY = legH + bodyH / 2;
  // 四腿（内收 40mm）
  for (const x of [-width / 2 + 0.06, width / 2 - 0.06]) {
    for (const z of [-depth / 2 + 0.06, depth / 2 - 0.06]) {
      b.box([0.04, legH, 0.04], [x, legH / 2, z], WALNUT.leg, `leg-${x < 0 ? 'l' : 'r'}-${z < 0 ? 'front' : 'back'}`, 'cabinet_foot');
    }
  }
  // 柜身：两侧板 + 顶板 + 底板 + 背板（背板在 +z 脸内侧）
  b.box([panel, bodyH, depth], [-width / 2 + panel / 2, bodyY, 0], WALNUT.carcass, 'side-left', 'cabinet_body');
  b.box([panel, bodyH, depth], [width / 2 - panel / 2, bodyY, 0], WALNUT.carcass, 'side-right', 'cabinet_body');
  b.box([width, panel, depth], [0, height - panel / 2, 0], WALNUT.top, 'top-panel', 'cabinet_body');
  b.box([width - 2 * panel, panel, depth - panel], [0, legH + panel / 2, -panel / 2], WALNUT.carcass, 'bottom-panel', 'cabinet_body');
  b.box([width - 2 * panel, bodyH - 2 * panel, 0.012], [0, bodyY, depth / 2 - 0.012], WALNUT.seam, 'back-panel', 'back_panel');
  // 内部分隔示意：中竖板 + 一层层板 + 挂衣杆（关门态不可见，防开门/半透视图露空腔）
  b.box([panel, bodyH - 2 * panel, depth - 0.08], [0, bodyY, 0.02], WALNUT.carcass, 'divider', 'cabinet_body');
  b.box([width - 2 * panel, panel, depth - 0.10], [0, legH + bodyH * 0.72, 0.03], WALNUT.door, 'interior-shelf', 'shelf');
  b.part({
    shape: 'cylinder', size: [0.014, width - 0.16, 0.014],
    position: [0, Math.min(height - 0.28, 1.78), 0.02], rotation: [0, 0, Math.PI / 2],
    color: WALNUT.hardware, metalness: 0.7, roughness: 0.35, part: 'hanging-rod', materialRole: 'hardware',
  });

  const doorTop = height - panel - 0.004;
  const doorBottom = legH + panel + 0.004;
  const doorH = doorTop - doorBottom;
  const doorY = (doorTop + doorBottom) / 2;
  if (type === 'yuanshi_wardrobe_swing') {
    const doorCount = Math.min(4, Math.max(2, Math.round(width / 0.45)));
    const doorW = (width - 2 * panel - 0.006 * (doorCount + 1)) / doorCount;
    for (let index = 0; index < doorCount; index++) {
      const x = -width / 2 + panel + 0.006 + doorW / 2 + index * (doorW + 0.006);
      b.box([doorW, doorH, 0.02], [x, doorY, -depth / 2 + 0.01], WALNUT.door, `door-panel-${index + 1}`, 'door_front');
      // 拉手靠中缝：偶数扇在右缘、奇数扇在左缘，两两对开读感
      const handleX = x + (index % 2 === 0 ? doorW / 2 - 0.035 : -doorW / 2 + 0.035);
      b.box([0.014, 0.28, 0.014], [handleX, Math.min(1.05, doorY), -depth / 2 + 0.007], WALNUT.hardware, `door-handle-${index + 1}`, 'hardware', { metalness: 0.65, roughness: 0.35 });
    }
  } else {
    // 推拉双扇错轨：前扇贴 -z 脸、后扇内退 24mm，中缝重叠 40mm，嵌拉手不外凸（通道不吃净宽）
    const panelW = (width - 2 * panel) / 2 + 0.02;
    b.box([panelW, doorH, 0.02], [-width / 4 + panel / 2, doorY, -depth / 2 + 0.034], WALNUT.door, 'sliding-panel-back', 'door_front');
    b.box([panelW, doorH, 0.02], [width / 4 - panel / 2, doorY, -depth / 2 + 0.01], WALNUT.door, 'sliding-panel-front', 'door_front');
    b.box([0.02, 0.22, 0.006], [-0.035, Math.min(1.05, doorY), -depth / 2 + 0.003], WALNUT.seam, 'sliding-pull-left', 'hardware');
    b.box([0.02, 0.22, 0.006], [0.035, Math.min(1.05, doorY), -depth / 2 + 0.027], WALNUT.seam, 'sliding-pull-right', 'hardware');
    // 上下轨道槽（正面可见的细线，读出推拉结构）
    b.box([width - 2 * panel, 0.018, 0.05], [0, doorTop + 0.002, -depth / 2 + 0.025], WALNUT.seam, 'sliding-track-top', 'door_seam');
    b.box([width - 2 * panel, 0.018, 0.05], [0, doorBottom - 0.002, -depth / 2 + 0.025], WALNUT.seam, 'sliding-track-bottom', 'door_seam');
  }
  return b.group;
}

/** 固定实木书桌：drawer_rows 缺省/0 四腿无抽屉；≥1 右侧抽屉柜（宽 0.42m）+ 左双腿。 */
function buildDesk(spec: YuanshiRoomFurnitureSpec): THREE.Group {
  const type = 'yuanshi_desk';
  const width = spec.width ?? 1.4;
  const depth = spec.depth ?? 0.7;
  const height = spec.cabinetHeight ?? 0.75;
  requireDims(type, width, depth, height);
  const drawerRows = spec.drawer_rows ?? 0;
  if (!Number.isInteger(drawerRows) || drawerRows < 0 || drawerRows > 4) {
    throw new RangeError(`${type} drawer_rows 必须为 0–4 整数（收到 ${String(spec.drawer_rows)}）`);
  }
  if (drawerRows > 0 && width < 1.0) {
    throw new RangeError(`${type} 带抽屉柜款宽须 ≥1.0m（收到 ${width}）`);
  }
  const b = new PartBuilder(type);
  const topT = 0.03;
  b.box([width, topT, depth], [0, height - topT / 2, 0], WALNUT.top, 'desktop', 'countertop', { roughness: 0.45 });
  const legH = height - topT;
  const legX = width / 2 - 0.05;
  const legZ = depth / 2 - 0.05;
  const leg = (x: number, z: number, name: string) =>
    b.box([0.045, legH, 0.045], [x, legH / 2, z], WALNUT.leg, name, 'cabinet_foot');
  leg(-legX, -legZ, 'leg-front-left');
  leg(-legX, legZ, 'leg-back-left');
  if (drawerRows === 0) {
    leg(legX, -legZ, 'leg-front-right');
    leg(legX, legZ, 'leg-back-right');
    // 前后围板（膝盖位净高 = legH − 0.10）
    b.box([width - 0.14, 0.10, 0.02], [0, legH - 0.05, -depth / 2 + 0.06], WALNUT.door, 'apron-front', 'cabinet_body');
    b.box([width - 0.14, 0.10, 0.02], [0, legH - 0.05, depth / 2 - 0.06], WALNUT.door, 'apron-back', 'cabinet_body');
  } else {
    const pedestalW = 0.42;
    const pedestalX = width / 2 - pedestalW / 2 - 0.02;
    const pedestalH = legH - 0.02;
    b.box([pedestalW, pedestalH, depth - 0.06], [pedestalX, pedestalH / 2 + 0.02, 0], WALNUT.carcass, 'drawer-pedestal', 'cabinet_body');
    const rowH = (pedestalH - 0.04 - 0.006 * (drawerRows - 1)) / drawerRows;
    for (let row = 0; row < drawerRows; row++) {
      const top = 0.02 + pedestalH - 0.02 - row * (rowH + 0.006);
      b.box([pedestalW - 0.03, rowH, 0.018], [pedestalX, top - rowH / 2, -depth / 2 + 0.039], WALNUT.door, `drawer-front-${row + 1}`, 'drawer_front');
      b.box([0.12, 0.012, 0.012], [pedestalX, top - 0.035, -depth / 2 + 0.032], WALNUT.hardware, `drawer-handle-${row + 1}`, 'hardware', { metalness: 0.65, roughness: 0.35 });
    }
    b.box([width - pedestalW - 0.16, 0.10, 0.02], [-(pedestalW + 0.02) / 2, legH - 0.05, depth / 2 - 0.06], WALNUT.door, 'apron-back', 'cabinet_body');
  }
  return b.group;
}

/** 电动升降桌：双升降柱（两段伸缩示意）+ 脚条 + 横梁 + 控制盒；cabinetHeight=台面顶高。 */
function buildDeskLift(spec: YuanshiRoomFurnitureSpec): THREE.Group {
  const type = 'yuanshi_desk_lift';
  const width = spec.width ?? 1.4;
  const depth = spec.depth ?? 0.7;
  const height = spec.cabinetHeight ?? 0.75;
  requireDims(type, width, depth, height);
  if (height < 0.6 || height > 1.3) {
    throw new RangeError(`${type} cabinetHeight（台面高）须在 0.6–1.3m 升降行程内（收到 ${height}）`);
  }
  const b = new PartBuilder(type);
  const topT = 0.025;
  b.box([width, topT, depth], [0, height - topT / 2, 0], WALNUT.top, 'desktop', 'countertop', { roughness: 0.45 });
  const columnTop = height - topT - 0.04;
  const footH = 0.03;
  for (const side of [-1, 1] as const) {
    const x = side * (width / 2 - 0.12);
    const name = side < 0 ? 'left' : 'right';
    b.box([0.07, footH, depth - 0.08], [x, footH / 2, 0], WALNUT.leg, `foot-${name}`, 'cabinet_foot', { metalness: 0.4, roughness: 0.45 });
    // 下段柱（粗）+ 上段柱（细，伸缩示意）：分界在柱高 55%
    const lowerH = (columnTop - footH) * 0.55;
    b.box([0.075, lowerH, 0.075], [x, footH + lowerH / 2, 0], WALNUT.leg, `lift-column-lower-${name}`, 'hardware', { metalness: 0.5, roughness: 0.4 });
    b.box([0.06, columnTop - footH - lowerH, 0.06], [x, footH + lowerH + (columnTop - footH - lowerH) / 2, 0], WALNUT.hardware, `lift-column-upper-${name}`, 'hardware', { metalness: 0.5, roughness: 0.4 });
    b.box([0.16, 0.04, depth - 0.16], [x, columnTop + 0.02, 0], WALNUT.leg, `side-bracket-${name}`, 'hardware', { metalness: 0.4, roughness: 0.45 });
  }
  b.box([width - 0.31, 0.05, 0.04], [0, columnTop - 0.06, depth / 2 - 0.12], WALNUT.leg, 'crossbar', 'hardware', { metalness: 0.4, roughness: 0.45 });
  b.box([0.16, 0.035, 0.09], [width / 2 - 0.28, height - topT - 0.0175, -depth / 2 + 0.10], WALNUT.seam, 'control-box', 'hardware');
  return b.group;
}

/**
 * 梳妆台套装：台面 + 左抽屉柜 + 镜（圆/方）+ 凳（收在台下）。
 * 包络宽×深 = 台面尺寸（整组 ≤1.25m 宽由摆位行保证）；cabinetHeight=台面顶高，
 * 镜顶高出台面约 0.60m，总高 ≈ cabinetHeight + 0.60，报告/截图按此读。
 */
function buildDressingSet(spec: YuanshiRoomFurnitureSpec): THREE.Group {
  const type = 'yuanshi_dressing_set';
  const width = spec.width ?? 1.2;
  const depth = spec.depth ?? 0.45;
  const height = spec.cabinetHeight ?? 0.75;
  requireDims(type, width, depth, height);
  const mirrorShape = spec.mirror_shape ?? 'round';
  if (mirrorShape !== 'round' && mirrorShape !== 'rect') {
    throw new RangeError(`${type} mirror_shape 必须为 round/rect（收到 ${String(spec.mirror_shape)}）`);
  }
  const b = new PartBuilder(type);
  const topT = 0.03;
  b.box([width, topT, depth], [0, height - topT / 2, 0], WALNUT.top, 'tabletop', 'countertop', { roughness: 0.45 });
  // 左侧两抽柜（宽 0.40m 或整宽 40% 取小）
  const pedestalW = Math.min(0.40, width * 0.4);
  const pedestalX = -width / 2 + pedestalW / 2 + 0.02;
  const pedestalH = height - topT - 0.10;
  b.box([pedestalW, pedestalH, depth - 0.05], [pedestalX, 0.10 + pedestalH / 2, 0], WALNUT.carcass, 'drawer-pedestal', 'cabinet_body');
  for (let row = 0; row < 2; row++) {
    const rowH = (pedestalH - 0.03) / 2;
    const top = 0.10 + pedestalH - 0.01 - row * (rowH + 0.01);
    b.box([pedestalW - 0.03, rowH, 0.018], [pedestalX, top - rowH / 2, -depth / 2 + 0.034], WALNUT.door, `drawer-front-${row + 1}`, 'drawer_front');
    b.box([0.10, 0.012, 0.012], [pedestalX, top - 0.032, -depth / 2 + 0.027], WALNUT.hardware, `drawer-handle-${row + 1}`, 'hardware', { metalness: 0.65, roughness: 0.35 });
  }
  for (const x of [-width / 2 + 0.05, width / 2 - 0.05]) {
    for (const z of [-depth / 2 + 0.05, depth / 2 - 0.05]) {
      if (x < 0 && Math.abs(z) < depth / 2) continue; // 左侧由抽屉柜承托，只补右双腿与左前腿位由柜体覆盖
      b.box([0.04, height - topT, 0.04], [x, (height - topT) / 2, z], WALNUT.leg, `leg-${x < 0 ? 'l' : 'r'}-${z < 0 ? 'front' : 'back'}`, 'cabinet_foot');
    }
  }
  // 镜：立在台面后沿（+z 侧为靠墙侧时镜在 +z；正面 -z 朝座位）
  const mirrorX = width * 0.12;
  const mirrorZ = depth / 2 - 0.07;
  b.box([0.22, 0.03, 0.12], [mirrorX, height + 0.015, mirrorZ], WALNUT.leg, 'mirror-stand', 'cabinet_body');
  if (mirrorShape === 'round') {
    b.part({
      shape: 'cylinder', size: [0.27, 0.025, 0.27], position: [mirrorX, height + 0.33, mirrorZ],
      rotation: [Math.PI / 2, 0, 0], segments: 48, color: WALNUT.door, roughness: 0.5,
      part: 'mirror-frame-round', materialRole: 'cabinet_body',
    });
    b.part({
      shape: 'cylinder', size: [0.25, 0.012, 0.25], position: [mirrorX, height + 0.33, mirrorZ - 0.012],
      rotation: [Math.PI / 2, 0, 0], segments: 48, color: WALNUT.mirror, metalness: 0.55, roughness: 0.1,
      part: 'mirror-round', materialRole: 'mirror',
    });
  } else {
    b.box([0.52, 0.62, 0.025], [mirrorX, height + 0.34, mirrorZ], WALNUT.door, 'mirror-frame-rect', 'cabinet_body');
    b.box([0.47, 0.57, 0.012], [mirrorX, height + 0.34, mirrorZ - 0.012], WALNUT.mirror, 'mirror-rect', 'mirror', { metalness: 0.55, roughness: 0.1 });
  }
  // 凳：收在台下中右，坐面高 0.45m，浅色软包（与 dressing_stool 同口径）
  const stoolX = width * 0.18;
  b.part({
    shape: 'rounded_box', size: [0.42, 0.07, 0.36], cornerRadius: 0.03,
    position: [stoolX, 0.415, -0.01], color: '#d8c7b8', roughness: 0.8,
    part: 'stool-seat', materialRole: 'upholstery',
  });
  for (const dx of [-0.17, 0.17]) {
    for (const dz of [-0.14, 0.14]) {
      b.box([0.035, 0.38, 0.035], [stoolX + dx, 0.19, -0.01 + dz], WALNUT.leg, `stool-leg-${dx < 0 ? 'l' : 'r'}-${dz < 0 ? 'front' : 'back'}`, 'cabinet_foot');
    }
  }
  return b.group;
}

/** 实木椅（书房/餐椅共用）：窄靠背双柱+顶横档+中横档，坐面胡桃/浅色可选。 */
function buildChair(spec: YuanshiRoomFurnitureSpec): THREE.Group {
  const type = 'yuanshi_chair_generic';
  const width = spec.width ?? 0.45;
  const depth = spec.depth ?? 0.48;
  const height = spec.cabinetHeight ?? 0.82;
  requireDims(type, width, depth, height);
  const seatStyle = spec.seat_style ?? 'walnut';
  if (seatStyle !== 'walnut' && seatStyle !== 'light') {
    throw new RangeError(`${type} seat_style 必须为 walnut/light（收到 ${String(spec.seat_style)}）`);
  }
  const b = new PartBuilder(type);
  const seatH = Math.min(0.46, height * 0.55);
  const legX = width / 2 - 0.035;
  // 前腿/靠背柱外脸与声明包络齐平：建模外廓 = DIMS 包络，摆位 AABB 不漂移
  const frontZ = depth / 2 - 0.0175;
  const backZ = -depth / 2 + 0.0175;
  for (const x of [-legX, legX]) {
    b.box([0.035, seatH, 0.035], [x, seatH / 2, frontZ], WALNUT.leg, `leg-front-${x < 0 ? 'l' : 'r'}`, 'cabinet_foot');
    // 后腿通高成靠背柱
    b.box([0.035, height, 0.035], [x, height / 2, backZ], WALNUT.door, `back-post-${x < 0 ? 'l' : 'r'}`, 'cabinet_body');
    b.box([0.025, 0.025, depth - 0.09], [x, 0.16, 0], WALNUT.leg, `stretcher-side-${x < 0 ? 'l' : 'r'}`, 'cabinet_foot');
  }
  b.part({
    shape: 'rounded_box', size: [width, 0.045, depth], cornerRadius: 0.018,
    position: [0, seatH + 0.0225, 0],
    color: seatStyle === 'light' ? WALNUT.seatLight : WALNUT.top,
    roughness: seatStyle === 'light' ? 0.85 : 0.5,
    part: 'seat', materialRole: seatStyle === 'light' ? 'upholstery' : 'countertop',
  });
  const backTop = height - 0.055;
  b.box([width - 0.04, 0.09, 0.025], [0, backTop, backZ], WALNUT.door, 'back-top-rail', 'cabinet_body');
  b.box([width - 0.04, 0.07, 0.022], [0, seatH + (height - seatH) * 0.45, backZ], WALNUT.door, 'back-mid-rail', 'cabinet_body');
  b.box([width - 0.10, 0.025, 0.025], [0, 0.16, frontZ], WALNUT.leg, 'stretcher-front', 'cabinet_foot');
  return b.group;
}

export function isYuanshiRoomFurnitureType(type: string): type is YuanshiRoomFurnitureType {
  return (YUANSHI_ROOM_FURNITURE_TYPES as readonly string[]).includes(type);
}

/** 按 type + 参数建模；未知 type 返回 null（调用方按无模型处理，不静默发明）。 */
export function buildYuanshiRoomFurniture(type: string, spec: YuanshiRoomFurnitureSpec = {}): THREE.Group | null {
  switch (type) {
    case 'yuanshi_wardrobe_swing':
    case 'yuanshi_wardrobe_sliding':
      return buildWardrobe(type, spec);
    case 'yuanshi_desk':
      return buildDesk(spec);
    case 'yuanshi_desk_lift':
      return buildDeskLift(spec);
    case 'yuanshi_dressing_set':
      return buildDressingSet(spec);
    case 'yuanshi_chair_generic':
      return buildChair(spec);
    default:
      return null;
  }
}
