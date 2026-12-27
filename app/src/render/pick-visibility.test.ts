import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { filterPickHits, isChainVisible, PICK_RECESS_TOLERANCE } from './pick-visibility.js';

// 2026-12-26 业主裁定：默认只关心吊顶怎么走，空调内机、管线这类腔内构件打开图层再关心；
// 悬停提示要「指着什么就是什么」。场景约定：射线自原点沿 -z 发出。

function mesh(z: number, userData: Record<string, unknown>, material: THREE.MaterialParameters = {}) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 0.02), new THREE.MeshStandardMaterial(material));
  m.position.z = z;
  m.userData = userData;
  return m;
}

const slab = (opacity?: number) => mesh(-1, { objectId: 'ceiling:ceiling_living', type: 'ceiling_zone_solid' },
  opacity === undefined ? {} : { transparent: true, opacity });

/** 对象序列按出现顺序去重（盒体前后两面各中一次）；网格自身没有元数据时取父组的。 */
function idOf(object: THREE.Object3D): string {
  let current: THREE.Object3D | null = object;
  while (current) {
    if (current.userData?.objectId !== undefined) return String(current.userData.objectId);
    current = current.parent;
  }
  return String(object.userData.objectId);
}

function run(scene: THREE.Object3D) {
  scene.updateMatrixWorld(true);
  const raycaster = new THREE.Raycaster(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1));
  const hits = raycaster.intersectObjects(scene.children, true);
  return [...new Set(filterPickHits(hits, raycaster.ray).map((hit) => idOf(hit.object)))];
}

describe('filterPickHits 拾取的可见性与遮挡', () => {
  it('不可见链路上的对象不算命中：协调层没开，挡在吊顶前面的内机包络读不到', () => {
    const scene = new THREE.Scene();
    const coordination = new THREE.Group();
    coordination.visible = false;
    coordination.add(mesh(-0.5, { objectId: 'hvac:A2:unit:ac_living', type: 'hvac_unit_envelope' }, { transparent: true, opacity: 0.6 }));
    scene.add(coordination, slab());
    expect(isChainVisible(coordination.children[0])).toBe(false);
    expect(run(scene)).toEqual(['ceiling:ceiling_living']);
  });

  it('完全不透明的面不算命中：透明隐藏的内机锚点', () => {
    const scene = new THREE.Scene();
    scene.add(mesh(-0.3, { objectId: 'hvac:A2:anchor:indoor_living', type: 'hvac_equipment' }, { transparent: true, opacity: 0 }), slab());
    expect(run(scene)).toEqual(['ceiling:ceiling_living']);
  });

  it('挡在前面的不透明面剔除后面的命中：吊顶腔里的空调插座读不到', () => {
    const scene = new THREE.Scene();
    scene.add(slab(), mesh(-1.05, { objectId: 'electrical:sock_living_ac', type: 'electrical' }));
    expect(run(scene)).toEqual(['ceiling:ceiling_living']);
  });

  it('压在吊顶前面的不透明构件挡掉它后面的吊顶：指着什么就是什么', () => {
    const scene = new THREE.Scene();
    scene.add(slab(), mesh(-0.98, { objectId: 'hvac:A2:terminal:return_living', type: 'hvac_terminal' }));
    expect(run(scene)).toEqual(['hvac:A2:terminal:return_living']);
  });

  it('半透明面不挡：协调层把吊顶降到 0.22 后腔内构件照常可拾取', () => {
    const scene = new THREE.Scene();
    scene.add(slab(0.22), mesh(-1.05, { objectId: 'electrical:sock_living_ac', type: 'electrical' }));
    expect(run(scene)).toEqual(['ceiling:ceiling_living', 'electrical:sock_living_ac']);
  });

  it(`嵌装灯具在 ${PICK_RECESS_TOLERANCE}m 容差内仍可拾取，超过容差被吊顶挡掉`, () => {
    const recessed = new THREE.Scene();
    recessed.add(slab(), mesh(-1 - PICK_RECESS_TOLERANCE + 0.02, { objectId: 'electrical:light_corridor_1', type: 'lighting_fixture' }));
    expect(run(recessed)).toEqual(['ceiling:ceiling_living', 'electrical:light_corridor_1']);
    const tooDeep = new THREE.Scene();
    tooDeep.add(slab(), mesh(-1 - PICK_RECESS_TOLERANCE - 0.02, { objectId: 'electrical:light_corridor_1', type: 'lighting_fixture' }));
    expect(run(tooDeep)).toEqual(['ceiling:ceiling_living']);
  });

  it('灯具的元数据在 unit 组上、网格自身没有时，嵌装容差同样生效', () => {
    // 场景里的灯具就是这种结构：网格 userData 为空，type/objectId 在父组上（合入前实测漏判，容差从未生效）。
    const unit = new THREE.Group();
    unit.userData = { objectId: 'electrical:light_corridor_1', type: 'lighting_fixture' };
    unit.add(mesh(-1 - PICK_RECESS_TOLERANCE + 0.02, {}));
    const scene = new THREE.Scene();
    scene.add(slab(), unit);
    expect(run(scene)).toEqual(['ceiling:ceiling_living', 'electrical:light_corridor_1']);
  });

  it('嵌装容差只对吊顶面：嵌在家具里的灯带被柜体面挡住，读柜体', () => {
    const scene = new THREE.Scene();
    scene.add(
      mesh(-1, { objectId: 'gbath.mirror_cabinet', type: 'furniture' }),
      mesh(-1.08, { objectId: 'electrical:light_gbath_mirror', type: 'lighting_fixture' }),
    );
    expect(run(scene)).toEqual(['gbath.mirror_cabinet']);
  });

  it('线对象只在指针压线时算命中：离指针 0.2m 的风口状态线不算，压在线上的算', () => {
    const line = (x0: number, x1: number) => {
      const l = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(x0, 0, -0.9), new THREE.Vector3(x1, 0, -0.9),
      ]), new THREE.LineBasicMaterial());
      l.userData = { objectId: 'hvac:A2:terminal:supply_living', type: 'hvac_terminal' };
      return l;
    };
    // three 的线求交阈值是世界距离 1m：这条线离指针 0.2m 也会被报成命中。
    const offAxis = new THREE.Scene();
    offAxis.add(slab(), line(0.2, 0.8));
    expect(run(offAxis)).toEqual(['ceiling:ceiling_living']);
    const onAxis = new THREE.Scene();
    onAxis.add(slab(), line(-0.3, 0.3));
    expect(run(onAxis)).toEqual(['hvac:A2:terminal:supply_living', 'ceiling:ceiling_living']);
  });

  it('画在最上层的诊断标记（depthTest=false）不被前面的面遮挡', () => {
    const marker = mesh(-2, { objectId: 'electrical:sock_living_ac', elementStateId: 'electrical:sock_living_ac' }, { depthTest: false });
    const scene = new THREE.Scene();
    scene.add(slab(), marker);
    expect(run(scene)).toEqual(['ceiling:ceiling_living', 'electrical:sock_living_ac']);
  });

  it('缺距离的畸形命中原样保留，不让对象变得点不中', () => {
    const hit = { object: mesh(-1, { objectId: 'x' }), distance: undefined, point: undefined } as unknown as THREE.Intersection;
    expect(filterPickHits([hit], undefined)).toHaveLength(1);
  });
});
