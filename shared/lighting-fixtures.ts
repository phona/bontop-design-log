import type {
  CeilingZone,
  ElectricalPoint,
  RenderLightingFixture,
  RenderLightingOverride,
  ResolvedRoom,
} from './types.js';
import { ceilingFootprint, ceilingSurfaceY, isSolidCeilingZone, pointInFootprint } from './mep-hvac-lint.js';
import { pointPlacementIndex, resolvePointPlacementInWalls, type PointMountHost, type PointWall } from './point-placement.js';

/**
 * 灯具渲染派生：**唯一实现**。
 *
 * 权威投影 `shared/project-render-facts-projection.ts`（喂 app 页面渲染的
 * `data/project-render-facts.json`）与防穿模/声明层 linter
 * （`shared/penetration/scene.ts` 的 runtime 场景）都调用这里的同一个函数，
 * 因此「渲染看到的灯」与「linter 校验的灯」在定义上就是同一个点位：
 * offset 平移、锚点派生、宿主墙透传、fail-closed 口径只有一份，不可能各自漂移。
 *
 * 派生规则（改这里等于同时改渲染与校验，必须连带更新测试）：
 * - 平面位置 = electrical.x/z + overrides.offsetX/offsetZ（缺省 0，`renderCoordinate` 取 6 位小数）；
 *   mount 定位来源（issue #98 S2 真挂载起夜灯）例外：平面位置 = 解析器宿主脸解果
 *   （宿主脸 + along + face_offset）+ overrides 偏移——宿主柜移动时灯自动跟随，不再手写 x/z；
 *   issue #98 S3 起挂墙灯具同理走解析器墙线解果（调用方传 pointWalls），不再读声明 x/z；
 * - 渲染锚点 y = electrical.height（施工安装完成面，唯一事实源）+ overrides.anchorY_offset；
 * - 缺 override、缺 electrical.height、mount 解析失败（宿主断引用/未放置/越脸）→ throw（fail-closed）；
 * - wall/wallSide/mountAnchor 原样透传，漏传会让靠墙/靠家具的灯在建场期抛错。
 * - 2026-11-07 issue #98 S3：不再透传点位侧 circuit（字段已退役，渲染链无消费者）；
 *   回路归属见 shared/point-circuits.ts 单一派生。
 */

/** 参与渲染/校验的电气灯具类型。与 ElectricalPointSchema 的灯具枚举保持一致。 */
const LIGHT_TYPES = new Set<ElectricalPoint['type']>([
  'night_light',
  'ceiling_light',
  'pendant',
  'dome',
  'wall_lamp',
  'downlight',
  'led_strip',
  'track_light',
]);

/** 是否灯具类型。linter 侧按同一判定取点位，避免两处各写一份类型清单。 */
export function isLightingFixtureType(type: ElectricalPoint['type']): boolean {
  return LIGHT_TYPES.has(type);
}

function renderCoordinate(value: number): number {
  return Number(value.toFixed(6));
}

/**
 * 渲染锚点唯一派生式：electrical.height（施工安装完成面）+ anchorY_offset（渲染侧相对偏移）。
 * overrides.yaml 不再重复书写高度绝对值，从结构上消灭双写。
 */
function deriveAnchorY(height: number, override: RenderLightingOverride): number {
  return height + override.anchorY_offset;
}

/**
 * 由权威配置派生全部灯具的渲染实体。行为与权威投影内的实现逐字节等价
 * （同一份代码被投影调用），fail-closed：配置缺一项就抛，不猜位置、不兜底高度。
 * mount / 挂墙定位来源要求调用方提供家具宿主索引（pointMountHostIndex）与宿主墙索引
 * （pointWallIndexFromElements），缺失即抛——不回落声明 x/z（那是被 S3 删掉的旧机制，
 * 回落就是再造一个事实源）。
 */
export function buildRenderLightingFixtures(
  electrical: ElectricalPoint[],
  overrides: RenderLightingOverride[],
  mountHosts?: ReadonlyMap<string, PointMountHost>,
  /** 沿墙灯具的宿主墙索引（issue #98 S3）：挂墙起夜灯不再声明绝对 x/z，平面位置走单一解算。 */
  pointWalls?: ReadonlyMap<string, PointWall>,
): RenderLightingFixture[] {
  const fixtures = electrical.filter((point) => LIGHT_TYPES.has(point.type));
  const fixtureIds = new Set(fixtures.map((fixture) => fixture.id));
  const overrideById = new Map<string, RenderLightingOverride>();
  // 沿墙派生（along_host）灯具须由同批点位索引解算（PR #260 第五轮，Codex review
  // 5939681715 major）：缺 siblings 时解算器即诊断失败，灯具派生不得回落声明 x/z。
  const siblings = pointPlacementIndex(electrical);

  for (const override of overrides) {
    if (!fixtureIds.has(override.id)) {
      const point = electrical.find((candidate) => candidate.id === override.id);
      throw new Error(point
        ? `Render override ${override.id} does not reference a lighting fixture`
        : `Render override ${override.id} references an unknown electrical id`);
    }
    if (overrideById.has(override.id)) {
      throw new Error(`Duplicate render override for lighting fixture ${override.id}`);
    }
    overrideById.set(override.id, override);
  }

  return fixtures.map((fixture) => {
    const override = overrideById.get(fixture.id);
    if (!override) throw new Error(`Missing render override for lighting fixture ${fixture.id}`);
    if (fixture.height === undefined) {
      throw new Error(`Lighting fixture ${fixture.id} has no electrical.height: render anchor must derive from the single source of truth`);
    }
    // 平面位置（issue #98 S1/S2/S3）：mount 走解析器宿主脸解果（宿主移动灯自动跟随）；
    // 挂墙灯具走解析器墙线解果（与 3D 基础设施/DXF/MEP 同一解算——这 4 盏挂墙起夜灯的
    // face_offset 都是 -0.06，解果恰在墙中心线上，NightLightGeometry 再叠加按墙解算的
    // 完成面距离（wallFaceDistance，shared/wall-faces.ts）+灯体半厚+缝，与 S3 前「声明 x/z +
    // 渲染偏移」逐位相同）；其余灯具（C 组顶面灯位/绝对
    // 基准）仍是「声明 x/z + overrides 偏移」口径，缺 x/z 即 fail-closed，不猜坐标。
    let planeX: number;
    let planeZ: number;
    // 沿墙派生灯具继承的安装朝向（PR #260 第六轮，Codex review 5940396191 major）：
    // 解算器从宿主继承 wallSide，但投影只透传声明的 fixture.wallSide；along_host
    // 允许省略 wall_side（schema refine 只要求 id + offset），丢继承值会让夜灯下游
    // getNightLightMountNormal 抛错。wall 分支不需要它（schema 要求 wall_side 齐备）。
    let resolvedWallSide: RenderLightingFixture['wallSide'];
    // 模型线到完成面的距离（wall/along_host 分支解算产物，挂墙灯具几何消费；见下）。
    let wallFaceDistance: number | undefined;
    if (fixture.mount !== undefined) {
      const { placement, diagnostic } = resolvePointPlacementInWalls(fixture, undefined, mountHosts);
      if (!placement || placement.kind !== 'mount') {
        throw new Error(`Lighting fixture ${fixture.id}: mount 定位解析失败（${diagnostic ?? '解算器未返回结果'}）`);
      }
      planeX = placement.x;
      planeZ = placement.z;
    } else if (fixture.wall !== undefined) {
      const { placement, diagnostic } = resolvePointPlacementInWalls(fixture, pointWalls, mountHosts);
      if (!placement || placement.kind !== 'wall') {
        throw new Error(`Lighting fixture ${fixture.id}: 挂墙灯具定位解析失败（${diagnostic ?? '解算器未返回结果'}；调用方须提供 pointWalls）`);
      }
      planeX = placement.x;
      planeZ = placement.z;
      // 模型线到 wall_side 完成面的距离（2026-11-29 阶段 1 按墙解算，shared/wall-faces.ts）：
      // WallLampGeometry / NightLightGeometry 的 wall 分支在此之上追加灯体半厚 + 安装缝。
      wallFaceDistance = placement.wallFaceDistance;
    } else if (fixture.anchor !== undefined) {
      // 夜灯 + furniture anchor 不支持（issue #98 二阶段 S1 收口）：anchor 只表示相对位置，
      // 不提供安装朝向；夜灯渲染（NightLightGeometry）必需 wallSide 或 furniture_face
      // mountAnchor。夜灯请用 wall（沿墙）或 mount（家具面挂载）定位——此处 fail-closed，
      // 不产出无朝向的投影（下游 getNightLightMountNormal 会抛不透明的错）。
      if (fixture.type === 'night_light' && fixture.anchor.source === 'furniture') {
        throw new Error(`Lighting fixture ${fixture.id}: 夜灯不支持仅凭 furniture anchor 定位（anchor: {source: furniture} 只表示相对位置，不提供安装朝向）；请改用 wall（沿墙）或 mount（家具面挂载）定位`);
      }
      // anchor 灯具（issue #98 二阶段 S1）：平面位置走同一解算（宿主中心 + offset），
      // 不读声明 x/z——anchor 本就不许带 x/z（schema 与解算器双禁令），else 分支的
      // “绝对灯位必须声明坐标”不适用于它。
      const { placement, diagnostic } = resolvePointPlacementInWalls(fixture, pointWalls, mountHosts);
      if (!placement || placement.kind !== 'absolute') {
        throw new Error(`Lighting fixture ${fixture.id}: anchor 定位解析失败（${diagnostic ?? '解算器未返回结果'}；调用方须提供 mountHosts）`);
      }
      planeX = placement.x;
      planeZ = placement.z;
    } else if (fixture.along_host !== undefined) {
      // 沿墙派生灯具（PR #260 第五轮，Codex review 5939681715 major）：宿主沿墙位置
      // 先解出，再按宿主墙 + 派生 along 走同一沿墙分支；调用方须传 pointWalls，缺它即
      // fail-closed，不回落声明 x/z（沿墙派生灯具本就不声明 x/z）。
      const { placement, diagnostic } = resolvePointPlacementInWalls(fixture, pointWalls, mountHosts, siblings);
      if (!placement || placement.kind !== 'wall') {
        throw new Error(`Lighting fixture ${fixture.id}: along_host 定位解析失败（${diagnostic ?? '解算器未返回结果'}；调用方须提供 pointWalls 与同批点位索引）`);
      }
      planeX = placement.x;
      planeZ = placement.z;
      resolvedWallSide = placement.wallSide;
      wallFaceDistance = placement.wallFaceDistance;
    } else {
      if (fixture.x === undefined || fixture.z === undefined) {
        throw new Error(`Lighting fixture ${fixture.id} has no electrical x/z: 绝对灯位必须声明坐标`);
      }
      planeX = fixture.x;
      planeZ = fixture.z;
    }
    if (fixture.mountAnchor && fixture.type !== 'night_light') {
      throw new Error(`Furniture-face mount is only supported for night_light fixtures: ${fixture.id}`);
    }
    // 声明 wallSide 优先，否则取沿墙派生继承的侧别（只 along_host 分支会设置它）。
    const effectiveWallSide = fixture.wallSide ?? resolvedWallSide;
    return {
      id: fixture.id,
      room: fixture.room,
      type: fixture.type,
      position: {
        x: renderCoordinate(planeX + (override.offsetX ?? 0)),
        // 渲染锚点在**此处**派生：electrical.height（施工安装完成面，唯一事实源）
        // + overrides.anchorY_offset（渲染侧相对偏移）。overrides.yaml 不再重复
        // 书写高度绝对值，从结构上消灭双写。
        y: renderCoordinate(deriveAnchorY(fixture.height, override)),
        z: renderCoordinate(planeZ + (override.offsetZ ?? 0)),
      },
      temperatureK: fixture.temp ?? 3000,
      enabled: true,
      ...(fixture.heads !== undefined ? { heads: fixture.heads } : {}),
      ...(fixture.type === 'led_strip' && fixture.length !== undefined ? { length: fixture.length } : {}),
      ...(fixture.type === 'led_strip' && fixture.axis !== undefined ? { axis: fixture.axis } : {}),
      ...(fixture.type === 'ceiling_light' && fixture.width !== undefined && fixture.depth !== undefined
        ? { width: fixture.width, depth: fixture.depth }
        : {}),
      ...(fixture.recessed !== undefined ? { recessed: fixture.recessed } : {}),
      ...(fixture.wall !== undefined ? { wallId: fixture.wall } : {}),
      ...(effectiveWallSide !== undefined ? { wallSide: effectiveWallSide } : {}),
      ...(wallFaceDistance !== undefined ? { wallFaceDistance } : {}),
      ...(fixture.mountAnchor !== undefined ? { mountAnchor: fixture.mountAnchor } : {}),
    };
  });
}

/**
 * 期望锚点高度表（声明层校验用：顶装灯是否落在吊顶完成面/房间竖向包络内）。
 *
 * 与 `buildRenderLightingFixtures` 共用同一条派生式 `deriveAnchorY`，不另写一套算式；
 * 区别只在**入口强度**：这里是声明层体检，缺 `electrical.height` 或未登记 override 的
 * 点位不入表，由调用方按声明兜底（`point.height ?? room.height`）显形为 issue，
 * 绝不静默造一个渲染锚点。渲染/runtime 那条路（`buildRenderLightingFixtures`）是 fail-closed 的。
 */
export function buildRenderLightingFixtureHeights(
  electrical: ElectricalPoint[],
  overrides: RenderLightingOverride[],
): Map<string, number> {
  const byId = new Map(electrical.map((point) => [point.id, point]));
  const heights = new Map<string, number>();
  for (const override of overrides) {
    const point = byId.get(override.id);
    if (!point || point.height === undefined) continue;
    heights.set(override.id, deriveAnchorY(point.height, override));
  }
  return heights;
}

/**
 * 吸顶类灯具（渲染实体顶部应贴宿主吊顶完成面）的类型集。
 * wall_lamp / night_light / led_strip 不在此列——它们不挂顶。
 */
export const CEILING_MOUNTED_LIGHT_TYPES = new Set<ElectricalPoint['type']>([
  'ceiling_light',
  'pendant',
  'dome',
  'downlight',
  'track_light',
]);

/**
 * 吸顶类灯具可见实体顶部相对宿主完成面的允许落差（米）。
 * downlight/track 的渲染器把可见灯体放在电气安装面之下（明装筒灯/轨道灯固有落差），
 * 其余类型（含 dome/ceiling_light）按 DEC-2026-10-17-R12 口径：锚点即安装完成面，
 * 灯体贴顶，只留几何公差。
 */
export function ceilingMountGapTolerance(point: ElectricalPoint): number {
  if (point.type === 'downlight') return point.recessed ? 0.02 : 0.055;
  if (point.type === 'track_light') return 0.05;
  return 0.02;
}

/** 顶装灯的平面宿主面身份：吊顶分区，或上飘窗底板（`type: 'bay_sill'`）。 */
export interface LightingHostSurface {
  id: string;
  type: string;
  room?: string;
}

export interface CeilingHost {
  zone: LightingHostSurface;
  surfaceY: number;
}

/**
 * 上飘窗底板作为顶装灯宿主的最小声明：`sill` = 底面标高（开孔嵌入筒灯的安装完成面），
 * `outline` = 与 3D 同源的平面轮廓（shared/render/BaySillGeometry.buildBaySillGeometry）。
 * 上飘窗是结构面、不是吊顶分区（不进吊顶算量），所以不走 ceilingZones，由调用方另行传入。
 */
export interface BaySillHostSurface {
  id: string;
  sill: number;
  outline: Array<{ x: number; z: number }>;
}

/**
 * 点位平面所落的最低**实心**吊顶完成面（可见宿主面）；无分区覆盖时返回 undefined，
 * 调用方回退房间原顶。吊顶分区可以登记在邻室名下却横跨本点平面位置（门厅跨
 * entry_garden/living_dining 过渡带），所以按与渲染吊顶同一份圆角 footprint 判定，
 * 并取最低覆盖面——那是看得见的宿主面。
 * 传入 `baySills` 时上飘窗底板同样参选（2026-12-05 厨房无主灯：飘窗底开孔嵌灯，
 * 底面 2.201 低于吊顶 2.50，是灯真正贴的那张面），仍取最低覆盖面。
 */
export function selectCeilingHost(
  point: { x: number; z: number },
  ceilingZones: CeilingZone[],
  rooms: ResolvedRoom[],
  baySills: readonly BaySillHostSurface[] = [],
): CeilingHost | undefined {
  const zoneHosts = ceilingZones.flatMap<CeilingHost>((candidate) => {
    if (!isSolidCeilingZone(candidate)) return [];
    const footprint = ceilingFootprint(candidate);
    if (!footprint || !pointInFootprint({ x: point.x, z: point.z }, footprint)) return [];
    const hostRoom = rooms.find((candidateRoom) => candidateRoom.id === candidate.room);
    if (!hostRoom) return [];
    const surfaceY = ceilingSurfaceY(candidate, hostRoom.height);
    return surfaceY === undefined ? [] : [{ zone: candidate, surfaceY }];
  });
  const bayHosts = baySills.flatMap<CeilingHost>((bay) =>
    bay.outline.length >= 3 && pointInFootprint({ x: point.x, z: point.z }, bay.outline)
      ? [{ zone: { id: bay.id, type: 'bay_sill' }, surfaceY: bay.sill }]
      : []);
  return [...zoneHosts, ...bayHosts].reduce<CeilingHost | undefined>(
    (lowest, candidate) => !lowest || candidate.surfaceY < lowest.surfaceY ? candidate : lowest,
    undefined,
  );
}
