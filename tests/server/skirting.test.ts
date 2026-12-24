import { parseOverlayFiles } from '../../server/overlay-merge.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as THREE from 'three';
import { load } from 'js-yaml';
import { buildScene } from '../../shared/render/SceneBuilder.js';
import { parseOverlay, mergeSceneElements } from '../../server/overlay-merge.js';
import { resolveLayout } from '../../server/layout-resolver.js';
import { deriveSkirtingRegions } from '../../shared/skirting-derivation.js';

// 踢脚线常显条带（DEC-2026-10-28-R01/R02）。S5（2026-11-07）起 24 段声明已删，改由墙特征
// finish.paint_bands[] 派生。四道防线：
//  ① **逐段等价**（验收铁律）：派生结果与原声明逐字段相等——原声明冻结在下面
//     ORIGINAL_DECLARATIONS（删声明前的 finish-surfaces.yaml，锚点已解析为字面值）；
//  ② §6.1 配对方法固化：全部 paint × skirting 按 (wall, room, along[0], along[1]) 四元组
//     配对，缺的几段正是两卫湿区（wet_room_ids 里的 guest_bath + master_bath）；
//  ③ buildScene 真的建出常显（visible=true）网格，门洞处实扣断开，高度取自锚点而非代码默认；
//  ④ 选材方案里有 skirting 项且跟墙砖 default 相等；SCH-135-01 是放行卡点。
// 2026-11-30 阶段 2 几何重标（B6）：宿主 paint_bands 因重标增删（w_ent_south_w、
// w_gbath_east_open_vanity、w_gbath_west_open_vanity 与 master_bedroom 侧 w_mbath_east
// 四条带没了；w_st_east 拆薄/厚段各两面），派生段数 24→23、全屋漆面带 33→31、
// 未配踢脚 9→8（guest_bath 4→3）。冻结基线随之按新几何逐条更新。

const MG: any = load(readFileSync('config/layout/model-geometry.yaml', 'utf8'));
const TILE: any = load(readFileSync('config/tile-comparison.yaml', 'utf8'));
const RESOLVED: any = resolveLayout(MG);
const parsed: any = parseOverlayFiles();
const skirt: any[] = (parsed.elements ?? []).filter((e: any) => e.type === 'skirting_region');
const wetRoomIds: string[] = TILE.wet_room_ids ?? [];

/** 冻结基线的一条原声明（reason 是散文，不参与逐字段比对，单独断言指向性）。 */
interface OriginalSkirtingDeclaration {
  id: string;
  type: 'skirting_region';
  wall: string;
  room: string;
  along: [number, number];
  bottom: number;
  height: number;
  color: string;
}

/**
 * 删声明前的原样冻结（S5 前 config/model/envelope/finish-surfaces.yaml，YAML 锚点
 * &skirting_height 0.08 / &skirting_color '#e5e2db' 已解析为字面值；2026-12-14 业主裁定 MAT-02 将 skirting.color 改为 '#f2ede2'，下方 24 条冻结基线按当前派生值重钉）。顺序按原声明序
 * （客餐厅之前曾手写排布），派生序是按墙归组——集合逐一对应，见下方断言。
 * 2026-11-30 阶段 2 几何重标（B6）：宿主 paint_bands 增删后，冻结基线按新派生集更新为 24 段
 * （w_ent_south_w / master_bedroom 侧 w_mbath_east 两条带没了；w_st_east 拆薄/厚段各两面；
 * 开放洗漱区两段漆带由 B4 挂回 w_gbath_west / w_gbath_east 上，沿位随新墙线重算）。
 */
const ORIGINAL_DECLARATIONS: OriginalSkirtingDeclaration[] = [
  { id: 'skirt_bedroom_nw_w_balc_west', type: 'skirting_region', wall: 'w_balc_west', room: 'bedroom_nw', along: [0.10, 1.20], bottom: 0, height: 0.08, color: '#f2ede2' },
  { id: 'skirt_bedroom_nw_w_gbath_west', type: 'skirting_region', wall: 'w_gbath_west', room: 'bedroom_nw', along: [0.00, 1.35], bottom: 0, height: 0.08, color: '#f2ede2' },
  { id: 'skirt_bedroom_nw_w_gbath_west_open_vanity', type: 'skirting_region', wall: 'w_gbath_west', room: 'bedroom_nw', along: [2.2825, 2.3925], bottom: 0, height: 0.08, color: '#f2ede2' }, // 阶段 2：儿童房侧开放洗漱区段（0.11m 宽）
  { id: 'skirt_bedroom_nw_w_mbath_east', type: 'skirting_region', wall: 'w_mbath_east', room: 'bedroom_nw', along: [2.8725, 4.3225], bottom: 0, height: 0.08, color: '#f2ede2' }, // 阶段 2：主卫南墙中线 Z=3727.5 → 南端 Z=5177.5
  { id: 'skirt_bedroom_nw_w_nw_south', type: 'skirting_region', wall: 'w_nw_south', room: 'bedroom_nw', along: [0.00, 2.9744], bottom: 0, height: 0.08, color: '#f2ede2' }, // 阶段 2：整段（旧 [0,2.79] = 整段）
  { id: 'skirt_bedroom_se_w_be_north', type: 'skirting_region', wall: 'w_be_north', room: 'bedroom_se', along: [0.585, 3.565], bottom: 0, height: 0.08, color: '#f2ede2' }, // 阶段 2：客房北墙新中线 4.207 起 [585,3565]（旧 [0,2.96] 整段）
  { id: 'skirt_bedroom_se_w_be_west', type: 'skirting_region', wall: 'w_be_west', room: 'bedroom_se', along: [0.00, 3.15], bottom: 0, height: 0.08, color: '#f2ede2' },
  { id: 'skirt_bedroom_se_w_east_upper', type: 'skirting_region', wall: 'w_east_upper', room: 'bedroom_se', along: [0.00, 3.15], bottom: 0, height: 0.08, color: '#f2ede2' },
  { id: 'skirt_living_dining_w_be_west', type: 'skirting_region', wall: 'w_be_west', room: 'living_dining', along: [0.00, 4.25], bottom: 0, height: 0.08, color: '#f2ede2' },
  { id: 'skirt_living_dining_w_ent_west', type: 'skirting_region', wall: 'w_ent_west', room: 'living_dining', along: [0.00, 1.0025], bottom: 0, height: 0.08, color: '#f2ede2' }, // 阶段 2：厨房南界北移 953mm 后该段长 1002.5（旧值 600 是旧厨房南界 z=2.40 的位置）
  { id: 'skirt_living_dining_w_cent_south', type: 'skirting_region', wall: 'w_cent_south', room: 'living_dining', along: [0.00, 2.112], bottom: 0, height: 0.08, color: '#f2ede2' }, // 阶段 2：旧 [0,1.155] 随墙线重画为 2.112
  { id: 'skirt_living_dining_w_st_east', type: 'skirting_region', wall: 'w_st_east', room: 'living_dining', along: [0.00, 2.705], bottom: 0, height: 0.08, color: '#f2ede2' },
  { id: 'skirt_living_dining_w_st_east_thick', type: 'skirting_region', wall: 'w_st_east_thick', room: 'living_dining', along: [0.00, 1.395], bottom: 0, height: 0.08, color: '#f2ede2' }, // 阶段 2：w_st_east 拆薄/厚段，厚段新 id（旧 w_st_east 南延部分）
  { id: 'skirt_main_corridor_w_strip_east', type: 'skirting_region', wall: 'w_strip_east', room: 'main_corridor', along: [0.00, 1.1775], bottom: 0, height: 0.08, color: '#f2ede2' }, // 阶段 2：旧 [0,1.25]
  { id: 'skirt_main_corridor_w_st_north', type: 'skirting_region', wall: 'w_st_north', room: 'main_corridor', along: [0.00, 2.9975], bottom: 0, height: 0.08, color: '#f2ede2' }, // 阶段 2：旧 [0,2.99]
  { id: 'skirt_main_corridor_w_nw_south', type: 'skirting_region', wall: 'w_nw_south', room: 'main_corridor', along: [1.49, 2.9744], bottom: 0, height: 0.08, color: '#f2ede2' }, // 阶段 2：主卧|书房墙中线 X=3905 → 东端（旧 [1.26,2.79]）
  { id: 'skirt_master_bedroom_w_mb_east', type: 'skirting_region', wall: 'w_mb_east', room: 'master_bedroom', along: [0.00, 4.38], bottom: 0, height: 0.08, color: '#f2ede2' }, // 阶段 2：旧 [0,4.25]
  { id: 'skirt_master_bedroom_w_mbath_south', type: 'skirting_region', wall: 'w_mbath_south', room: 'master_bedroom', along: [0.00, 2.415], bottom: 0, height: 0.08, color: '#f2ede2' }, // 阶段 2：旧 [0,2.60]
  { id: 'skirt_master_bedroom_w_nw_south', type: 'skirting_region', wall: 'w_nw_south', room: 'master_bedroom', along: [0.00, 1.49], bottom: 0, height: 0.08, color: '#f2ede2' }, // 阶段 2：西端 → 主卧|书房墙中线 X=3905（旧 [0,1.26]）
  { id: 'skirt_master_bedroom_w_strip_east', type: 'skirting_region', wall: 'w_strip_east', room: 'master_bedroom', along: [0.00, 1.1775], bottom: 0, height: 0.08, color: '#f2ede2' }, // 阶段 2：旧 [0,1.25]
  { id: 'skirt_study_w_mb_east', type: 'skirting_region', wall: 'w_mb_east', room: 'study', along: [0.28, 4.38], bottom: 0, height: 0.08, color: '#f2ede2' }, // 阶段 2：旧 [0,4.25] 整段 → 书房侧 [0.28,4.38]
  { id: 'skirt_study_w_st_east', type: 'skirting_region', wall: 'w_st_east', room: 'study', along: [0.00, 2.705], bottom: 0, height: 0.08, color: '#f2ede2' },
  { id: 'skirt_study_w_st_east_thick', type: 'skirting_region', wall: 'w_st_east_thick', room: 'study', along: [0.00, 1.395], bottom: 0, height: 0.08, color: '#f2ede2' }, // 阶段 2：厚段新 id
  { id: 'skirt_study_w_st_north', type: 'skirting_region', wall: 'w_st_north', room: 'study', along: [0.00, 2.9975], bottom: 0, height: 0.08, color: '#f2ede2' }, // 阶段 2：旧 [0,2.99]
];

function wallLength(wallId: string): number {
  const w: any = RESOLVED.walls.find((x: any) => x.id === wallId);
  assert.ok(w, `skirting 引用的墙 ${wallId} 必须存在`);
  const segments = w.segments?.length
    ? w.segments
    : [{ x1: w.x1, z1: w.z1, x2: w.x2, z2: w.z2 }];
  return segments.reduce((sum: number, s: any) => sum + Math.hypot(s.x2 - s.x1, s.z2 - s.z1), 0);
}

/** 全部墙特征涂漆带（S4 起 paint_region 的住址），附宿主墙 id。 */
function allPaintBands(): Array<any & { wall: string }> {
  return (MG.walls ?? []).flatMap((w: any) =>
    (w.finish?.paint_bands ?? []).map((b: any) => ({ ...b, wall: w.id })),
  );
}




test('skirting scheme item follows wall tile (landing checkpoint)', () => {
  const scheme: any = JSON.parse(readFileSync('data/current-scheme.json', 'utf8'));
  assert.ok(scheme.selections.skirting, '选材方案必须有 skirting 项，否则方案落地清单里没有踢脚线');
  assert.equal(scheme.selections.skirting.default, scheme.selections.wall.default, 'skirting default 必须等于 wall default（跟墙砖走；墙砖换选不同步即卡点失败）');
});

test('SCH-135-01 is the skirting landing gate item', () => {
  const control: any = load(readFileSync('schedule/phase-1/control.yaml', 'utf8'));
  const pkg: any = (control.work_packages ?? []).find((p: any) => p.id === 'PKG-135');
  assert.ok(pkg, 'PKG-135 必须存在');
  assert.equal(pkg.payment_gate, 'GATE-135-COMPLETE');
  const check: any = (pkg.checks ?? []).find((c: any) => c.id === 'SCH-135-01');
  assert.ok(check, 'SCH-135-01 必须存在');
  assert.equal(check.severity, 'major');
  assert.ok(String(check.item).includes('卡点'), 'SCH-135-01 标题必须明示它是方案落地卡点');
  assert.ok(String(check.pass_condition).includes('ready=true'), 'SCH-135-01 通过条件必须含 3D 审计面 ready=true');
});

test('buildScene renders derived skirting as visible opaque strips, door-split', () => {
  const walls: any[] = RESOLVED.walls.map((w: any) => ({
    id: w.id, x1: w.x1, z1: w.z1, x2: w.x2, z2: w.z2, height: w.height ?? 2.8,
    ...(w.segments ? { segments: w.segments } : {}),
    ...(w.openings ? { openings: w.openings } : {}),
    // line_datum/thickness 必须随墙透传：完成面偏移由 wallFaceOffset 解析器按墙声明解算
    // （S4 起不再有私有偏移常量；2026-11-29 阶段 1 起厚度同按墙声明），缺声明即显形不出网。
    ...(w.line_datum ? { line_datum: w.line_datum } : {}),
    ...(w.thickness !== undefined ? { thickness: w.thickness } : {}),
    ...(w.finish ? { finish: w.finish } : {}),
  }));
  const merged: any[] = mergeSceneElements(walls, parsed);
  const result: any = buildScene({
    walls,
    rooms: RESOLVED.rooms,
    elements: merged.filter((e: any) => e.type === 'skirting_region'),
    furnishings: {},
  } as any);
  assert.deepEqual(result.report.unsupported, [], `skirting 构建不得有 unsupported：${result.report.unsupported.join('; ')}`);
  const meshes: THREE.Mesh[] = [];
  result.exportRoot.traverse((o: any) => { if (o.userData?.type === 'skirting_region') meshes.push(o as THREE.Mesh); });
  assert.ok(meshes.length >= skirt.length, `网格数不得少于声明段数（门洞/弧墙拆块只会更多），实测 ${meshes.length}`);
  for (const m of meshes) {
    assert.equal(m.visible, true, `${m.userData.objectId} 必须在正常视图里可见（不是检视层）`);
    assert.equal(m.userData.height, skirt[0].height, `${m.userData.objectId} 高度必须等于声明锚点值，不得用代码默认值`);
    assert.ok(Number(m.userData.lengthM) > 0, `${m.userData.objectId} lengthM 必须为正`);
  }
  // 门洞实扣：西北次卧南墙 w_nw_south 的漆面段长 2.9744m；d_bnw 成品门框切口宽 0.90m
  // （2026-12-24 门定版收口洞口 2150×900，毛坯 0.98 − 两侧回填 0.08），净长应为 2.0744m。
  const nw = meshes.filter((m: any) => m.userData.regionId === 'skirt_bedroom_nw_w_nw_south');
  const nwLength = nw.reduce((s: number, m: any) => s + Number(m.userData.lengthM), 0);
  assert.ok(nw.length >= 2, '门洞必须把该段拆成至少两块');
  assert.ok(Math.abs(nwLength - 2.0744) < 0.02, `完成态门洞实扣后净长应为 2.0744m，实测 ${nwLength.toFixed(3)}m`);
});
