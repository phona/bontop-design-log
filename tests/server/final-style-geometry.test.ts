import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { load as parseYaml } from 'js-yaml';
import * as THREE from 'three';
import { resolveLayout } from '../../server/layout-resolver.js';
import { resolveFurniturePlacements } from '../../shared/furniture-placement.js';
import { wallSegmentsFromElements } from '../../shared/placement-indexes.js';
import { buildFurnishingModel } from '../../shared/render/FixtureFactory.js';
import type { FurnishingItem, FurnishingsYaml, VertexLayoutYaml } from '../../shared/types.js';

// 2026-12-24 业主原则「几何跟基础样式数据得修正好，不应该通过提示词去修正效果」：
// 本文件钉住效果图暴露的模型实体与定版的一致性（尺寸/通顶/扇数/颜色/对位），
// 防试摆类型与定版再次漂移。断言规则与定版值，不钉无关计数。
const load = <T,>(path: string): T => parseYaml(readFileSync(path, 'utf8')) as T;
const layout = resolveLayout(load<VertexLayoutYaml>('config/layout/model-geometry.yaml'));
const house = load<{ furnishings: FurnishingsYaml }>('config/house.yaml');
const items = Object.values(house.furnishings).flat() as FurnishingItem[];
const { placements } = resolveFurniturePlacements(
  items,
  wallSegmentsFromElements(layout.walls),
  { rooms: new Map(layout.rooms.map((room) => [room.id, room])) },
);
const hosts = new Map(items.filter((i) => i.id).map((i) => [i.id!, i]));

function item(id: string): FurnishingItem {
  const found = items.find((c) => c.id === id);
  assert.ok(found, `${id} 必须存在`);
  return found;
}
function model(id: string): THREE.Group {
  const it = item(id);
  const placement = placements.get(id);
  assert.ok(placement, `${id} 必须可定位`);
  const built = buildFurnishingModel(it, hosts);
  assert.ok(built, `${id} 必须可建模`);
  built.position.set(placement.x, built.position.y, placement.z);
  built.rotation.y = THREE.MathUtils.degToRad(it.rotation ?? 0);
  built.updateMatrixWorld(true);
  return built;
}
function box(id: string): THREE.Box3 {
  return new THREE.Box3().setFromObject(model(id));
}
function parts(id: string): Array<{ part: string; color: string }> {
  const out: Array<{ part: string; color: string }> = [];
  model(id).traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh || typeof mesh.userData.part !== 'string') return;
    const material = mesh.material as THREE.MeshStandardMaterial;
    out.push({ part: mesh.userData.part, color: `#${material.color.getHexString()}` });
  });
  return out;
}
const near = (actual: number, expected: number, label: string) =>
  assert.ok(Math.abs(actual - expected) < 1e-6, `${label}: ${actual} != ${expected}`);

test('三间衣柜为通顶定制实体：尺寸/扇数/奶油白/顶封板与定版一致', () => {
  const cases = [
    // id, x范围, z范围, 扇数
    ['bnw.wardrobe_180', [2.9255, 4.4255], [3.41, 4.01], 4],
    ['bese.wardrobe_180', [14.6205, 16.2305], [4.3195, 4.9795], 3], // 2026-12-26 Gemini评审修正客房主柜1.61（西脸与底面板东缘14.6204齐平）+西侧150浅柜深285（前脸z4.6645距面板北缘净空17.5mm）、总面宽1.76、推拉三扇表达
    ['mb.wardrobe_mbath_east', [2.0505, 2.6505], [2.603, 4.052], 3],
  ] as const;
  for (const [id, [minX, maxX], [minZ, maxZ], doors] of cases) {
    assert.equal(item(id).type, 'wardrobe_180', `${id} 不得再用源氏试摆类型`);
    const b = box(id);
    near(b.min.x, minX, `${id} minX`); near(b.max.x, maxX, `${id} maxX`);
    near(b.min.z, minZ, `${id} minZ`); near(b.max.z, maxZ, `${id} maxZ`);
    near(b.max.y, 2.50, `${id} 通顶2.50`);
    const ps = parts(id);
    assert.equal(ps.filter((p) => p.part.startsWith('door-panel-')).length, doors, `${id} 扇数`);
    assert.ok(ps.some((p) => p.part === 'top-filler'), `${id} 顶封板实体`);
    assert.ok(ps.filter((p) => p.part.startsWith('door-panel-')).every((p) => p.color === '#efece4'), `${id} 门扇奶油白`);
    assert.ok(!ps.some((p) => p.part.startsWith('door-handle-')), `${id} 无明拉手`);
  }
  // 镂空段与主柜同高通顶、奶油白，开关带无背板（结构由 recipe 保证，此处钉高与色）
  const shallow = box('bese.wardrobe_shallow_west');
  near(shallow.min.x, 14.4705, '客房浅柜 minX'); near(shallow.max.x, 14.6205, '客房浅柜东脸与主柜西脸拼齐');
  near(shallow.max.z, 4.6645, '客房浅柜前脸（深285，距面板北缘4.682净空17.5mm）');
  const niche = box('bnw.wardrobe_niche');
  near(niche.max.y, 2.50, 'niche 通顶');
  assert.ok(parts('bnw.wardrobe_niche').every((p) => !['#8b7355', '#967b5a'].includes(p.color)), 'niche 不得棕色');
});

test('儿童房书架原生矮书架 1.10 浅色，不挡东墙插座', () => {
  const b = box('bnw.shelf');
  near(b.max.y, 1.10, 'shelf 高1.10');
  near(b.min.x, 5.2855, 'shelf minX'); near(b.max.x, 5.6855, 'shelf 背贴东墙');
  near(b.max.z, 0.98, 'shelf 南缘距插座z2.15为1.17m');
  assert.ok(parts('bnw.shelf').every((p) => p.color !== '#8b7355'), 'shelf 不得深棕高柜色');
  assert.equal(item('bnw.shelf').rotation, 270, 'shelf 背板贴东墙、开口朝西（rotation 90开口朝墙读成实心柜）');
});

test('书房北柜通顶 2.909、2.50 分缝、开关龛镂空（2026-12-26 局部盒+通顶柜）', () => {
  const b = box('study.seasonal_wardrobe_wall');
  near(b.max.y, 2.909, 'study 北柜通顶');
  const ps = parts('study.seasonal_wardrobe_wall');
  assert.ok(ps.some((p) => p.part.endsWith('top-filler')), 'study 窄顶封板实体');
  assert.ok(ps.some((p) => p.part === 'west-seam-250'), 'study 西段2.50分缝');
  assert.ok(ps.some((p) => p.part === 'niche-countertop'), 'study 开关龛台面0.90');
  assert.ok(!ps.some((p) => p.part.startsWith('niche-shelf')), 'study 开关龛无层板挡开关');
  assert.ok(!ps.some((p) => p.color === '#6b6660'), 'study 无竖条明拉手色');
});

test('餐边矮柜+悬浮板+两机对位插座排', () => {
  assert.equal(item('ld.waterbar_cabinet').type, 'yuanshi_sideboard_150', '高柜版已推翻');
  const cab = box('ld.waterbar_cabinet');
  near(cab.max.y, 0.90, '矮柜高0.90');
  const ps = parts('ld.waterbar_cabinet');
  assert.equal(ps.filter((p) => p.part.startsWith('drawer-front-')).length, 3, '右三抽');
  assert.ok(ps.some((p) => p.part.startsWith('fluted-glass-door-')), '左长虹移门');
  assert.ok(!ps.some((p) => p.part.includes('pegboard')), '无洞洞板上架');
  const shelf = box('ld.waterbar_shelf');
  near(shelf.min.y, 1.40, '悬浮板支架下缘1.40');
  near(shelf.max.y, 1.54, '悬浮板顶1.54（板底1.50+厚0.04）');
  near(shelf.min.z, 2.85, '悬浮板北端'); near(shelf.max.z, 4.05, '悬浮板南端');
  // 两机机身盖插座排 z[3.578,3.922]（S1 z3.621 + 通用 z3.707/3.793/3.879，面板86宽）
  const dispenser = box('ld.dispenser_s1');
  const coffee = box('ld.coffee_machine');
  assert.ok(dispenser.min.z <= 3.621 && dispenser.max.z >= 3.621, '饮水机对 S1 位');
  assert.ok(coffee.min.z <= 3.707 && coffee.max.z >= 3.879, '咖啡机对通用位');
  near(dispenser.min.y, 0.90, '饮水机台面0.90'); near(coffee.min.y, 0.90, '咖啡机台面0.90');
});

test('烟机黑玻璃薄机身与奶白装饰罩可区分', () => {
  const hood = box('kitchen.range_hood');
  near(hood.min.y, 1.625, 'MJ12 底1.625'); near(hood.max.y, 2.288, 'MJ12 顶2.288');
  near(hood.max.z - hood.min.z, 0.896, 'MJ12 宽0.896');
  near(hood.max.x - hood.min.x, 0.375, 'MJ12 深0.375');
  const hoodColors = parts('kitchen.range_hood').map((p) => p.color);
  assert.ok(!hoodColors.includes('#c7c9c8'), '烟机不得银灰大板');
  assert.ok(hoodColors.includes('#0d0f10'), '烟机黑玻璃面');
  const band = parts('kitchen.cabinet_hood_band');
  assert.ok(band.some((p) => p.part === 'plain-cover-panel' && p.color === '#e8e4dc'), '装饰罩奶白平板');
  assert.ok(!band.some((p) => p.part.includes('handle') || p.part.includes('seam')), '装饰罩无拉手无门缝');
  // 北/东地柜全胡桃定版（2026-12-24）：不得残留旧 tan 色，台面奶油白石英。
  for (const id of ['kitchen.cabinet_run_east', 'kitchen.cabinet_run_north_west']) {
    const cols = parts(id).map((p) => p.color);
    assert.ok(!cols.some((c) => ['#b79e7c', '#c3a986', '#b18f68'].includes(c)), `${id} 不得旧tan色`);
    assert.ok(cols.includes('#6b4a32') && cols.includes('#75543a'), `${id} 胡桃柜体/门面`);
    assert.ok(cols.includes('#e8e6e0'), `${id} 奶油白台面`);
  }
});

test('岛台三段胡桃饰面：西段北侧开放、东段北侧封闭、双凳在西段前', () => {
  for (const id of ['ld.island_cabinet_w', 'ld.island_cabinet_w_filler', 'ld.island_cabinet_e']) {
    assert.equal(item(id).finish, 'walnut', `${id} 胡桃饰面`);
  }
  const west = parts('ld.island_cabinet_w');
  assert.ok(west.some((p) => p.part.startsWith('open-back-shelf-')), '西段北侧开放层板');
  assert.ok(west.some((p) => p.part.startsWith('fixed-panel-')), '西段南侧固定门板');
  const east = parts('ld.island_cabinet_e');
  assert.ok(!east.some((p) => p.part.startsWith('open-back-')), '东段北侧封闭不开放');
  assert.equal(east.filter((p) => p.part.startsWith('drawer-front-')).length, 3, '东段南侧三抽');
  const filler = parts('ld.island_cabinet_w_filler');
  assert.ok(!filler.some((p) => p.part.startsWith('open-back-')), '填板双面固定不开放');
  for (const [id, cx] of [['ld.island_stool_w', 9.62], ['ld.island_stool_e', 10.04]] as const) {
    const b = box(id);
    near((b.min.x + b.max.x) / 2, cx, `${id} 中心x`);
    near((b.min.z + b.max.z) / 2, 2.4175, `${id} 中心z`);
    near(b.max.y, 0.66, `${id} 座高0.66`);
  }
});

test('烟道包管西脸洞洞板 D软肩定点孔：420×800贴西脸、R160/R20、12孔三排、3铲勺钩无围裙、外伸不进门洞', () => {
  const b = box('kitchen.flue_pegboard');
  near(b.min.x, 10.2955, '挂钩/层板最西端（外伸60mm）');
  near(b.max.x, 10.3705, '板背贴包管西脸');
  near(b.min.z, 0.89, '板北缘（距灶台南缘0.7955净94.5mm）');
  near(b.max.z, 1.31, '板南缘（距岛台北缘1.55净240mm（2026-12-24 岛台北移贴墙））');
  near(b.min.y, 0.95, '板底h0.95'); near(b.max.y, 1.75, '板顶h1.75');
  assert.ok(b.min.x > 10.2855, '最西端仍在门洞东边缘x10.2855以东，不进洞口');
  const ps = parts('kitchen.flue_pegboard');
  assert.ok(ps.some((p) => p.part === 'pegboard-board' && p.color === '#efece4'), '奶油白板无边框（B胡桃框已弃）');
  // 软肩轮廓是真实几何不是登记文字：板件几何带上R160/下R20，且顶角被切掉
  // （顶边中段仍到 h1.75、板宽中段仍 420，包络不变）。
  let boardGeo: THREE.BufferGeometry | undefined;
  model('kitchen.flue_pegboard').traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (mesh.isMesh && mesh.userData.part === 'pegboard-board') boardGeo = mesh.geometry;
  });
  assert.ok(boardGeo, 'pegboard-board 几何存在');
  near(boardGeo!.userData.topCornerRadius, 0.16, '上两角R160收肩');
  near(boardGeo!.userData.bottomCornerRadius, 0.02, '下两角R20');
  const pos = boardGeo!.attributes.position;
  let topCornerVerts = 0;
  for (let i = 0; i < pos.count; i++) {
    if (Math.abs(pos.getX(i)) > 0.20 && pos.getY(i) > 0.39) topCornerVerts++;
  }
  assert.equal(topCornerVerts, 0, '顶角已按R160切除，不是矩形板');
  const holes = ps.filter((p) => p.part.startsWith('peg-hole-'));
  assert.equal(holes.length, 12, '定点开孔12个，不做满版密孔');
  for (const row of [1, 2, 3]) {
    assert.equal(holes.filter((p) => p.part.startsWith(`peg-hole-r${row}-`)).length, 4, `第${row}排4孔（上调料架/中铲勺钩/下备用）`);
  }
  assert.ok(ps.some((p) => p.part === 'spice-shelf'), '带盖调料架小层板');
  assert.equal(ps.filter((p) => p.part.startsWith('spice-jar-lid-')).length, 3, '带盖调料罐3只');
  for (const hook of ['utensil-hook-1', 'utensil-hook-2', 'utensil-hook-3']) {
    assert.ok(ps.some((p) => p.part === hook && p.color === '#1c1c1e'), `${hook} 哑黑挂钩（锅铲/汤勺/漏勺）`);
  }
  assert.ok(!ps.some((p) => p.part.includes('apron')), '围裙不上板（改挂冰箱侧/门后），无围裙钩空钩');
});
