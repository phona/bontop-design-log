# 吊顶造型扩展指南 — 新增 style 渲染分支的标准步骤

> 适用范围：为 `config/model/envelope/ceiling.yaml` 新增吊顶造型种类（如 `cove` 灯槽、双眼皮、弧形顶）。
> 前置阅读：2026-08-05 吊顶分区设计 spec（外部 skill 产出，未随本仓库提交，故仓库内无对应路径；设计结论已并入 `config/layout/overlay.yaml` 与 `config/model/envelope/ceiling.yaml`）。
> 铁律：新行为 = 新类型 + 声明式配置；代码只读配置、只执行，禁止推断。

---

## 步骤总览

| # | 位置 | 动作 |
|---|------|------|
| 1 | `server/config-loader.ts` | `CeilingZone.type` 联合类型加新值 |
| 2 | `app/src/render/annotations/ProblemDetector.ts`、`AnnotationRenderer.ts` | 同步镜像类型定义 |
| 3 | `config/model/envelope/ceiling.yaml` | 加新造型条目（声明意图） |
| 4 | `app/src/render/HouseScene.ts` | `renderCeilingZones` 加渲染分支 |
| 5 | 碰撞评估 | 新几何是否进 `extractCollisionWalls`（吊顶一律：否） |
| 6 | `scripts/verify/rules/verify-rules.ts` | 新 type 的字段校验（必填字段、取值范围） |
| 7 | 测试与验证 | 见第 7 节命令清单 |

顺序建议：1→2→3→4→5→6→7。类型先行，配置其次，渲染最后——任何时候配置里有未知 type，渲染层应跳过并告警，不得崩溃。

---

## 1. 服务端类型（server/config-loader.ts）

```ts
export interface CeilingZone {
  // ...
  type: 'drop' | 'integrated' | 'cove' | 'none' | 'ac_indoor' | 'aluminum_buckle' | '<new_style>';
  // 如新造型需要新字段，加可选字段，勿改既有字段含义：
  // cove_width?: number; cove_depth?: number;
}
```

新字段一律 optional（`?`），保证旧配置向后兼容。

## 2. 应用侧镜像类型

`ProblemDetector.ts:23` 与 `AnnotationRenderer.ts:28` 各有一份 `CeilingZone` 镜像定义，**三处必须同步**，否则 typecheck 不过或运行时分支遗漏。

> 若嫌三处重复，可在本次顺手收敛到 `shared/types.ts` 单一来源——属可选重构，不做也能完成扩展。

## 3. 配置声明（config/model/envelope/ceiling.yaml）

```yaml
- id: ceiling_living_cove
  room: living_dining
  type: cove
  thickness: 0.28
  area: [7.20, 4.30, 13.40, 9.80]
  cove_width: 0.15        # 新字段示例
  note: "客厅边吊灯槽（暖白灯带）"
```

规则：
- `id` 全局唯一；`room` 必填（无 room 的区域填相邻 room 作分组，渲染只看 `area`）。
- `area` 使用 model-geometry 同一局部坐标系（米），**禁止独立偏移**。
- 新造型 effect 不满意的调整 = 改配置，不动代码。

### 既有可选字段：圆角与铝扣板分格（2026-10-07 已落地）

```yaml
- id: ceiling_dining_west_band
  type: drop
  corner_radii: { nw: 0.15 }        # 外露阳角逐 R150；其余角保持直角
  concave_fillets: { se: 0.15 }     # 阴角逐 R150 圆弧拐肘（加材料）
- id: ceiling_kitchen
  type: aluminum_buckle
  # 300×300 集成吊顶分格缝（可选 seam_width / seam_color）；color 板面色 + gloss 光泽档 = 饰面
  buckle_panel: { module: 0.30, color: '#f2f2ef', gloss: matte }
```

- `corner_radius: 0.10` = **四个角同半径**（旧语义；现行分区均已改用逐角 `corner_radii`，原用它的主卧门头盒 `ceiling_master_ac` 已于 2026-11-23 随通长假梁裁定删除）。
- `corner_radii: { nw|ne|se|sw }` = **逐角覆盖**。角名是 `area [x1,z1,x2,z2]` 的四个平面角：`nw=(x1,z1)`、`ne=(x2,z1)`、`se=(x2,z2)`、`sw=(x1,z2)`。未列出的角回落到 `corner_radius`，两者都没给就是直角。
- **第一轮口径（DEC-2026-10-07-R01，同日被 R04 改判）**：只给「外露阳角」倒圆，对接/同标高连续/贴墙一律直角——因为四角同半径会把对接/连续处切成凹口，平视俯视都读成"内圆弧"。
- **第二轮口径（DEC-2026-10-07-R04，业主改判）**：餐区要"一圈圆"，统一 R150，且**阴角也要圆**（用 `concave_fillets` 见下）。即：外露阳角逐 R150 + 阴角逐 R150 圆弧拐肘；只有"沿台阶连续 / 贴墙 / 同标高对接"这些 invisible 的角保持直角。走廊↔设备带的 0.35m 错台、门厅 0.1m 折段不在餐区视野内，本轮不动。
- `buckle_panel` 仅对 `type: aluminum_buckle` + 无圆角矩形 footprint 生效；`module` 取值 0.1–1.2m，缝为板面下 1.5–3.5mm 的暗色细条，沿 `area` 最小角起排块（边块不足一皮 = 现场切割板）。UV 已按米制标定，日后要改贴图不必重建几何。
- **铝扣板饰面（2026-12-05）**：`buckle_panel.color`（`#rrggbb`）+ `buckle_panel.gloss`（`matte` 哑光 / `satin` 缎光 / `gloss` 亮光）。`gloss` 是采购口径，`color` 是渲染取证值、**不是色号**（真实色号以门店样板为准，记在分区自己的 `blocker`）。渲染按 gloss 取 PBR 参数（哑光 roughness 0.85 / metalness 0.08），代码层未声明时回退占位色 `#eceff1`——那是渲染默认，不是决定。三条门禁（`verify:rules`）：**铝扣板分区必须声明饰面**（删掉某区的 color/gloss 直接 error——否则它会静默回到占位色）；`color` 与 `gloss` 必须同时声明；**全部分区饰面必须一致**（业主 2026-12-05 裁定厨卫三区统一哑光白，`ceiling_buckle_finish_consistent` 执法——「三区一样」是分区之间的关系，单个分区自己守不住）。
- `concave_fillets: { nw|ne|se|sw: R }` = **阴角圆弧**，和阳角圆角是两种几何：阳角是「在角前 R 停住、以角为圆心切过去」（减材料）；阴角是「沿两条边各越过角 R、绕 `角 + R·(dirIn+dirOut)` 圆弧接回」（**加材料**），把吊带折角改成圆角拐肘。2026-10-07 DEC-2026-10-07-R04（改判 R01）餐厅吊顶环「一圈圆」用它落餐区两个阴角：(7.70,3.00) 与 (7.70,4.30)。
- 约束：单个圆角/阴角 ≤ `min(宽,深)/2`；**同一条边上两个角的处理量之和 ≤ 该边长度**（否则两处圆弧互相吞掉，`verify:rules` 报 error）；同一个角不能同时声明阳角圆角和阴角圆弧；`buckle_panel` 分格缝仍要求四角全正交。
- `verify:spatial` 按 mesh AABB 校净空，阴角加材料会让该分区 AABB 超出 `area`（西带 SE 阴角 R150 → x 到 7.85），这是预期行为，不是越界。

## 4. 渲染分支（app/src/render/HouseScene.ts）

在 `renderCeilingZones` 的 type 分派中加 case：

```ts
switch (zone.type) {
  case 'drop':
  case 'integrated':   this.buildDropSlab(zone); break;
  case 'aluminum_buckle': this.buildBuckleSlab(zone); break;
  case 'cove':         this.buildCoveCeiling(zone); break;  // 新增
  case 'ac_indoor':
  case 'none':         break;  // 不归本层
  default:
    console.warn(`[ceiling] unknown type skipped: ${zone.type} (${zone.id})`);
}
```

约束：
- mesh 必须 `this.ceilingMeshes.push(mesh)`，继承「仅第一人称可见」模式逻辑（`setCeilingVisible`）。
- `userData = { type: 'ceiling_zone', objectId: zone.id, roomId: zone.room }`，接入拾取与 `objectDisplayName`。
- 发光灯带用 **emissive 材质**（MeshStandardMaterial emissive），**禁止**加真实光源（PointLight/RectAreaLight）——多房间性能开销大，且真实照明属电气系统范畴。
- 防 Z-fighting：与自动平顶/其他吊顶共面时 ±2mm 偏移（沿用既有做法）。

## 5. 碰撞评估（铁律，必须留痕）

吊顶几何在头顶上方，第一人称 pitch 限制 ±80°，相机永不相交 → **不加入** `extractCollisionWalls`（app/src/scene/collision-utils.ts）。在 PR 描述或 commit message 中写明此评估结论。

例外：若新造型向下凸出超过 0.5m（如低位装饰构件），重新评估并在此文档记录结论。

## 6. 校验规则（scripts/verify/rules/verify-rules.ts）

- 新 type 加入合法值列表。
- 新字段加必填/范围校验（如 `cove` 必须带 `cove_width` 且 0.05–0.40m）。
- `area` 在声明 room 包围盒 ±0.5m 容差内的既有规则对新 type 同样生效。

## 7. 验证命令（全跑，缺一不可）

```bash
npm run verify:all
npm run test:app        # renderCeilingZones 新分支的单测：几何位置/材质/ceilingMeshes 注册/未知 type 跳过
npm run test:server     # CeilingZone 类型与校验
npm run typecheck
```

人工验收：第一人称走到对应区域抬头看；切轨道/俯视确认吊顶隐藏、户型图无遮挡。

## 8. 完成定义（DoD）

- [ ] 三处类型定义同步，typecheck 通过
- [ ] 配置条目仅声明意图，坐标与既有权威源同系
- [ ] 渲染分支接入 ceilingMeshes 模式可见性
- [ ] 碰撞评估结论已记录（默认：无碰撞）
- [ ] verify 规则覆盖新 type
- [ ] 四条验证命令全绿
- [ ] 此后该造型的日常调整只改 ceiling.yaml
