# 现行值速查表（CURRENT-VALUES）

<!-- 生成物，禁止手改：由 scripts/docs/current-values-render.ts 从权威源渲染（文档精简批 4）。
     重跑：npm run docs:generate-current-values；校验：npm run verify:all -- --only verify-current-values
     inputs-fingerprint: sha256:615a9ae1fbb1f9093c17f3c94041d57cf37cea0be55baa6c8840860aa7b3bca5 -->

> **本表是什么**：一张回答「现在的准数是什么」的表。服务两类读者——AI（grep 到冲突值时第一步查这里，判断哪条现行）和人（不用翻 5 份文档）。
>
> **权威声明**：本表是速查汇总，**权威仍在各 config / docs 原文**。本表与权威冲突时，**以权威为准，并立即修订本表**（连同「权威源」列里的 `file:line`）。本表不创设事实，只转抄；任何情况下不得为了让本表好看而反向改权威源。
>
> **读法**：
> - 「现行值」列是当前生效口径；带 `pending` / `estimated` / `候选` / `封顶` 字样的是未冻结项，引用时必须连同状态一起引。
> - 「权威源」列为 `file:line`，可逐处跳转核对。
> - 「备注」列写口径边界（含/不含、估算/实测、封顶/成交）。**引用本表必须连同边界一起引**，只引数字会丢口径。
> - 标 ※ 的口径已由 `config/facts.yaml` 的 fact / 契约或 `tests/server/` 断言做机器对账；改这些数会先被门禁拦住，改完必须同步本表。
> - **生成口径（批 4 起）**：可机械取值的行由渲染器从权威源现取；编辑判断行保留字面，但其全部权威源已纳入文件头指纹——源文件一变，`verify:current-values` 即报红，须逐行复核后重跑生成。

## 预算与阶段

| 口径 | 现行值 | 权威源（file:line） | 备注 |
|---|---|---|---|
| 一期执行上限 | 210099 元 | schedule/phase-1/control.yaml:17,56 | 已分配额同值、未分配 0；历史基线 208000/190000 已作废 ※ |
| 一期预算池 | 6 池：基础硬装 126000 / 中央空调 36000 / 一期家具 19000 / 必需家电 16099 / 设计与开工准备 8000 / 一期窗帘 5000 | schedule/phase-1/control.yaml:34-52 | 六池合计 = 执行上限；家电 16099 含 GC5 追加 4000 与 JX ¥99 追加（2026-11-04 DEC-2026-11-04-R2） |
| 暖通执行池 | 36000 元 | schedule/phase-1/control.yaml:40 | 与合同成交价同额；原 33000 询价口径作废 |
| 全硬装询价轮次目标 | all_in 204326 元（核心 186326 + 柜体 18000） | schedule/phase-1/control.yaml:203-207 | 业主提供的预算池/封顶/候选价，**不是合同承诺** |
| 墙砖面积（墙 finish.tile_bands 实算） | 23.7617 ㎡ | config/layout/model-geometry.yaml（墙 finish.tile_bands 声明 + 几何）+ config/model/envelope/openings.yaml（bay_sill finish.tile）+ config/tile-comparison.yaml（干湿分区）+ config/model/envelope/ceiling.yaml（净高上限）→ server/budget-calculator.ts loadMasonryTakeoff → shared/masonry-takeoff.ts 实算；tests/server/masonry-takeoff.test.ts | 窗台/防水台 bay_sill finish.tile 另计 22.147 ㎡、包管盒面 pipe_box 另计 3.169 ㎡；合计 49.0774 ㎡由契约 c.masonry_tile_area_parity 三方对账 ※ |

## 暖通

| 口径 | 现行值 | 权威源（file:line） | 备注 |
|---|---|---|---|
| 外机（成交配置） | 美的领航者Ⅳ MJV-200W-E01-LHIV，20kW / 大7匹 / 220V | config/hvac.yaml:23-32 | 成交配置 DEC-2026-10-04-R1；区别于三代 MJV-200W-E01-LHⅢ |
| 内机额定合计 | 25.3kW | config/hvac.yaml:37 | 六台双出风 /P-SS 全带泵；由 tests/server/vrf-config.test.ts 强制 ※ |
| 连接率 | 1.265（约 1.27） | config/hvac.yaml:39 | 25.3÷20.0；行业上限 1.30；同由 vrf-config.test.ts 断言 |
| 合同成交价 | 36000 元 | config/hvac.yaml:12,18 | 含辅材；**不含**复合风管与风口加长（加长 100 元/米另计）、不含税 ※ |
| 逐房内机映射 | 客厅 MJV-71T2/P-SS 7.1kW；餐厅 MJV-42T2/P-SS 4.2kW；主卧 MJV-56T2/P-SS 5.6kW；书房/儿童房/客房各 MJV-28T2/P-SS 2.8kW | config/hvac.yaml:42-72 | 2026-10-05 业主确认；机位/风口/吊顶净空仍待量房与厂家深化 |
| 北平台（外机位） | 1.605×1.14 m（bbox 1.83 ㎡） | config/layout/model-geometry.yaml:platforms.north_platform | 外机 provisional (6.60,−0.8275)；平台 bbox 不等于安装净空，通风/检修/搬运与底座仍待现场复核 |
| 外机外廓 | 0.634×0.400×0.404 m；底面 y=0.05m | config/hvac.yaml:outdoor | north_platform provisional；宽/高按 200 机型手册，depth 0.400m 为 inferred，完整合同机型手册与现场落位仍待核 |

## 电气

| 口径 | 现行值 | 权威源（file:line） | 备注 |
|---|---|---|---|
| 回路总数 | 22 路 | config/electrical-topology.yaml:5 | circuits.length=22；2026-12-05 走地整改新增 dedicated_waterbar_s1 后为 23 路；fact.circuit_count 对账 ※ |
| 空调内机回路 | 2 路：hvac_power_living + hvac_power_bedrooms | config/electrical-topology.yaml:71,82 | 6 台内机暂并口径；厂家正式配电图确认前不冻结供电分组 |
| 空调外机回路 | 1 路 hvac_power_outdoor_a2 | config/electrical-topology.yaml:hvac_power_outdoor_a2 | GB 55038 7.4.4 单独成路；220V 单相 / C40A+漏保 / 3×10mm²；通讯 2 芯屏蔽×2.75mm² |
| 电气点位数 | 120 个 | config/electrical-topology.yaml:15 | 即 config/electrical.yaml 条目数；点位增删必须同步此数与 fact.electrical_points_count ※ |
| 强电箱 | 底边离地 1.65m；箱体 419×319×210mm | config/electrical.yaml:702-705 | 20 路 + 2P 进线 + 浪涌需**双排**；单/双排与进线截面待复测（pending-site-data.md #30） |

## 几何与标高

| 口径 | 现行值 | 权威源（file:line） | 备注 |
|---|---|---|---|
| 结构层高/室内净高 | 2.80 m | config/house.yaml:7；survey/701_survey_corrected.yaml room_heights_mm | 业主 2026-11-27 激光实测客厅 2820 / 餐厅 2826（卧室区 2885–2910）佐证；fact.floor_height_net 由 house.yaml 派生 ※ |
| A 区吊顶完成面 | 2.50 m | config/mep-hvac-coordination.yaml:7 | 0.32m 降板（板底 2.82−0.32）；完成面权威为 config/model/envelope/ceiling.yaml（guidance:141 明文）。2026-12-05 修正折算口径：原按全屋层高 2.80 折算显示 2.48，改按分区所在房间的板底（house.yaml rooms[].height，与 SceneBuilder 同源） |
| B 区铝扣板完成面 | 2.50 m | config/mep-hvac-coordination.yaml:12 | 降板厚度随房间板底（厨房 2.91−0.41、主卫 2.882−0.382、客卫 2.907−0.407，完成面均 2.50）；厨房/主卫/客卫三区，空腔 = 板底 − 2.50（410 / 382 / 407mm；2026-11-12 由 0.15m 板厚下调）。2026-12-05 修正折算口径：原按全屋层高 2.80 折算显示 2.39 |
| 厨卫铝扣板饰面 | 哑光 #f2f2ef（kitchen/master_bath/guest_bath 统一） | config/model/envelope/ceiling.yaml（ceiling_kitchen / ceiling_master_bath / ceiling_guest_bath 的 buckle_panel） | 2026-12-05 业主裁定三区统一哑光白；color 是渲染取证值、不是色号——真实色号、表面工艺与厚度待门店样板（决策门 D15 仍 open） |
| 客餐厅面积 | 47.29 ㎡ | config/house.yaml:178；config/hvac.yaml:36 | polygon 实测；bbox 45.88 ㎡含 2.71㎡ 凹口 ※（2026-10-25 DEC-2026-10-25-R01 本体标定重算后客餐厅 44.58→43.1734㎡，凹口 1.30→2.71㎡） |
| 套内面积 | 94.76 ㎡ | config/house.yaml:6 | 合同净口径；与毛口径/赠送/建面三口径未闭合见 pending-site-data.md #40 ※ |
| MEP 路线总数 | 175 条 | config/mep-hvac-coordination.yaml:4 | 走线表 routes 条目数；fact.mep_routes_count ※ |

## 材料选型

| 口径 | 现行值 | 权威源（file:line） | 备注 |
|---|---|---|---|
| 地砖选型基准 | KT 200×1200 木纹长条砖，29 元/片 | config/materials.yaml:748-769；config/tile-comparison.yaml:163-166 | 2026-10-12 业主定的**可推翻工作基准**（非终选）；手写报价 516 片=14964 元；箱规 unknown 前不能下单 |
| 燃气热水器 | 海尔 KL7PRO（静音王，16L 水伺服+增压） | schedule/phase-1/control.yaml:71,181-186 | DEC-2026-10-05-R5 定方向；BLK-WATER-HEATER-SITE 未解且一手核价前不下单 |
| 微蒸烤一体机 | 美的 GC5（TR850E-TSBC00，55L，3200W） | schedule/phase-1/control.yaml:191-193 | DEC-2026-10-05-R4 定标方向；需 16A 专用回路，激活时同步 fact.circuit_count |
| 智能马桶 | 九牧 ZQ6650 ×2，封顶 5598 元 | schedule/phase-1/control.yaml:395-402 | 封顶价不是成交价；坑距 305/400 待核（pending-site-data.md #31） |

## 待决

| 口径 | 现行值 | 权威源（file:line） | 备注 |
|---|---|---|---|
| 未决断构件数 | 32 个构件 | config 各对象 status/blocker 字段（shared/pending-count.ts 派生） | 每个都带 blocker（kind/owner/trigger/reverses_if/rationale）；可读视图跑 npm run docs:generate-pending-view（输出 tmp/capture/）。原量房手账已于 S2-B 退场 |
| #30 强电箱规格 | pending（单/双排、回路数、进线截面） | config/electrical.yaml panel_strong_entry_left 的 blocker | 20 路 + 2P + 浪涌需双排；1.65m 底边仅在双排时合规 |
| #39 暖通待验证项 | pending（北平台 provisional 落位/合同机型完整手册/厂家配电图/风口加长计价/冷负荷计算书） | config/hvac.yaml commercial 块 + plans 的 blocker | 已成交 36000，但上述项闭环前不冻结施工 |

---

## 维护纪律

1. **新增口径**：先定位权威源（config 优先，docs 次之），在本表登记一行并写全 `file:line`；同时确认该数已被 `verify:facts` 的 fact / 契约或 `tests/server/` 覆盖。未被覆盖的高频数，按 `config/facts.yaml` 头部维护铁律补 mirror（必须写 `extract` + `expect_matches`，命中数不符即失败，不许静默跳过）。
2. **改数顺序**：改权威源 → 跑 `npm run verify:facts` 与 `npm run test:server` → 重跑 `npm run docs:generate-current-values` 同步本表。本表与权威冲突时，以权威为准并立即修本表；**不许反向改权威来迁就本表**。
3. **引用方纪律**：任何文档引用本表发现冲突，以权威源为准，并回来修本表；不得把本表当作第二权威，也不得因「本表已登记」就跳过权威源核对。
4. **汇总视图身份**：本表已按汇总视图整文件登记进 `config/facts.yaml` 的 `scan.exempt_occurrences`（数值均为已登记权威值的转抄），关键行另由 fact mirror 逐条对账。该豁免只免 T1 发现层的重复报警，**不免权威源侧的对账**；不得以本表已豁免为由在权威源里放松登记。
5. **生成纪律（批 4 起）**：本表禁止手改。新增/修改行请改 `scripts/docs/current-values-render.ts` 的行规约（取值器或字面行）后重跑生成；`verify:current-values` 以「渲染结果与文件逐字节一致」为契约，源文件变动而本表未复核重生成时必然报红。
