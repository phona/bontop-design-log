# docs/ 文档索引

> 用途：`docs/` 根目录文档 + 3 个现役子目录的角色、状态与权威指向（`decisions/` 已退场）。
> 建立日：2026-10-20。**只登记事实，不派生结论**；状态列写明是文档自述还是本索引推断。
> 同级索引：`docs/design-iterations/INDEX.yaml`（迭代记录索引）。原 `docs/decisions/README.md`（决策日志索引）已于 2026-11-09（issue #98 第六阶段 S3）随档案退场，原文自 git 取回：`git show 8abfbe3b:docs/decisions/README.md`。

## 权威层级（冲突时按序）

完整表述见 `schedule/README.md` §2。压缩版：

| 级 | 内容 | 本目录内的对应 |
|---|---|---|
| 1 | 现场量房、书面审批、签字确认、有效检测记录 | — |
| 2 | 项目专业配置（几何/结构/机电/空调/吊顶/验收） | `config/*.yaml`（不在本目录） |
| 3 | 当前阶段 `control.yaml` | `schedule/phase-*/control.yaml` |
| 4 | 自动生成的 Markdown 视图 | `schedule/phase-1/*.md` |
| 5 | 历史说明、聊天记录、未签字报价 | 本目录大部分分析文档 |

**关键认知：`docs/` 下的文档基本不在权威链上。** 它们的存在意义是留档、可追溯与操作指引，不是事实源。看到数字冲突时，往第 2、3 层查，不要以本目录文档为准。

## 最近变动（AI 落了什么）

> **本仓库全部文件均由 AI 产出，业主不亲手改。** 所以「最近变动」= 「AI 最近写了什么」。
> 按 git 末改时间倒序。末改日期的含义是「该文件最后一次内容变更」，不含纯路径搬迁。

| 末改 | 文件 | 本次改动性质 |
|---|---|---|
| 2026-12-16 | `docs/design-iterations/kitchen-hood-band-oven-20261216/round.yaml` | 新建：厨房 A 方案落盘（烟机吊柜带替代装饰罩、删东墙两段吊柜、烤箱北移第 4 站、东墙烤箱柜改普通柜）；含点位/管线/豁免/测试/生成物与采购/施工指导文档同步，详见轮次文件 |
| 2026-12-15 | `docs/panel-layout.md` | 新建：全屋面板排版图（配置派生，生成命令 `node --import tsx scripts/docs/generate-panel-layout.ts`；2026-12-14 业主裁定 权衡 8 / CROSS-02） |
| 2026-12-09 | `docs/design-iterations/mep-owner-rulings-20261209/round.yaml` | 新建：业主六项裁定落地（强弱电优先走地、六台内机冷凝水改排北平台、删电动晾衣架改折叠架、客厅南墙通长窗帘盒、走廊/玄关四插座、主卫/厨房立管按图纸回填、厨房台面 0.89 通高维持）；含全量测试钉值重钉与生成器组重跑，详见轮次文件 |
| 2026-12-05 | `docs/design-iterations/bay-window-lighting-20261205/` | 厨房/主卧/主卫上飘窗补光：厨房 4 主灯+2 洗切补光，主卧 L 形 4 盏氛围灯，主卫 2 干区+1 西北转角晾晒灯；智能分控与 MEP/回路同步落盘 |
| 2026-12-05 | `docs/design-iterations/render-presentation-upgrade-20261205/round.yaml` | 新建：Web 渲染表现层升级一轮（光照 / 遮蔽 / 轮廓线、正交俯视 1.30 m 剖切、主角家具几何、程序化表面细节）；四路由 step-5-preview 落地、独立验收人复拍复量，全部合入 `feat/render-presentation`（本地分支，未推送、未开 PR）；已知缺口与门禁判定见该文件 |
| 2026-12-05 | `docs/style-guide.md` | 第一节加业主裁定指针：「不追求照片级渲染」对 Web 渲染层不再适用，对设计决策流程的约束不变 |
| 2026-12-04 | `config/model/envelope/ceiling.yaml` | 玄关吊顶补断口拉平到入户脚块柱线 x=10.9855（`ceiling_entry_foyer` 西缘 11.6054→10.9855，净 2.70361→4.0128㎡），连成连续 2.50m 平顶；轮次见 `docs/design-iterations/entry-ceiling-flush-to-column-20261204/` |
| 2026-11-10 | `docs/schedule-coordination-design.md` | 新建：issue #202 切片 A 设计记录（角色协调与动态施工排程——事实归属/四条时间线/最小排程算法/三面板/PR 切片 S0-S4） |
| 2026-11-04 | `docs/self-install-approval-design.md` | 登记 issue #65 落地：点位来源 select.all 展开（残留 P2-6 关闭），PKG-040 得 137 个水电点位 |
| 2026-11-02 | `docs/self-install-approval-design.md` | 自装交互审批设计稿迁入 docs/（v1 口径定稿、v2 新增为提案待拍板） |
| 2026-10-20 | `docs/README.md` | 新建（本索引） |
| 2026-11-09 | ~~pending-site-data.md~~ | **已退场**：未决项全数迁至 config 各对象 status/blocker 字段；叙事决策登记表 D1–D19 迁入 `config/decision-gates.yaml` 的 missing_evidence。墓碑见本文件「退场墓碑」节 |
| 2026-10-20 | `docs/hvac/hvac-ld-condensate-receiver-predesign-20261019.md` | v2 预研稿新建（两轮独立审查修订） |
| 2026-10-19 | `docs/mep-construction-guidance.md` | 机电指导更新 |
| 2026-10-17 | `docs/style-guide.md` | 风格指南更新 |
| 2026-10-17 | `docs/dressing-map.md` | 软装映射更新 |
| 2026-10-15 | `docs/ceiling-scheme-20261008.md` | 10-15 几何修订提示（DEC-2026-10-15-C02） |
| 2026-10-12 | `docs/hvac/hvac-pitfall-audit-20261011.md` | v4.4 实勘排水核对稿 |
| 2026-10-09 | `docs/hvac/hvac-vendor-confirmation-sheet.md` | 厂家上门一页纸 |
| 2026-10-09 | `docs/penetration-lint.md` | 防穿模规则 |
| 2026-10-09 | `docs/visual-change-playbook.md` | 视觉改动流程 |
| 2026-10-07 | `docs/material_selection_log.md` | 选材日志（自述核对日 10-07） |
| 2026-10-07 | `docs/designer_brief.md` | 对外交付件（预算口径待业主裁决） |
| 2026-10-05 | `docs/hvac/hvac-rfq-brief-20261003.md` | 成交口径回写 |
| 2026-10-05 | `docs/hvac/hvac_options_analysis.md` | 定标成交状态更新 |
| 2026-10-05 | `docs/hvac/hvac-deepening-20260907.md` | 「已被 R6 取代」状态注记 |
| 2026-09-02 | `docs/curtain-design.md` | 窗帘设计定稿 |

> 深层的迭代记录见 `design-iterations/INDEX.yaml`；决策变更已随 DEC 体系退场（2026-11-09 S3）——编号可经 `config/decision-knowledge.yaml` 的 `retired` 段定位到原文 commit+文件+行，原文自 git 取回（`git show 8abfbe3b:docs/decisions/<file>.md`）。

## 子目录

| 目录 | 内容 | 性质 |
|---|---|---|
| `decisions/` | 已退场（原 20 文件：18 个主题文件 + 1 个归档分册 + README，292 条 DEC；2026-11-09 S3 整份删除） | **不再存在**。追溯：编号见 `config/decision-knowledge.yaml` 的 `retired` 段；原文 `git show 8abfbe3b:docs/decisions/<file>.md`（墓碑见本文件「退场墓碑」节） |
| `design-iterations/` | 83 个现役目录 + `archive/` 20 个 + `INDEX.yaml` | 迭代证据。机读索引见 `INDEX.yaml`（2026-12-27 master 合并后 82→83：两侧各增一轮 entry-garden-pipe-furring-20261226 / bedroom-louver-reference-20261226，同数各自成立、合并后取和） |
| `standards/` | 1 个 md | 起夜路径照明标准 |
| `hvac/` | 6 个 md | 暖通专题。2026-10-20 从根目录迁出，消除「一眼过去全是 hvac」的平铺噪声 |

> **DEC 总数的三个版本（2026-11-10 订正）**：`292` 是实测口径——`config/decision-knowledge.yaml` 的 `entries` 40 条 + `retired` 252 条（实解析，两段 id 无重号）。旧 `docs/decisions/README.md` 自己最后公布的是 `278`（2026-10-27，`git show 8abfbe3b:docs/decisions/README.md` 第 99 行），该文件是手工逐条统计，正文自述旧总数 264 属长期漂移、此后又经多轮增补与更正才到 278。本索引此前承袭的 `268` 既不是档案公布数、也不是实测数，同属手工表漂移值。**追溯条数以实测口径为准；引用旧公布数时必须带上述出处。**

---

## 根目录 15 个文档

### A. 核心控制与施工指南（3 个根目录文档）

| 文档 | 角色 | 状态 | 引用 |
|---|---|---|---|
| `mep-construction-guidance.md` | 机电施工指导：墙体结构分类、穿墙口径、分层标高 | 现役（末改 10-19） | 24 |
| `CURRENT-VALUES.md` | 现行值速查：预算、暖通、标高、面积与待决口径 | 汇总视图；权威回到各行列出的 config/docs 源，关键值由 verify:facts 对账 | 12 |
| `visual-change-playbook.md` | 视觉反馈类迭代的标准流程 | 现役 | 4 |

### B. 现役业务文档（常驻名，12 个）

| 文档 | 角色 | 状态 | 引用 |
|---|---|---|---|
| `spatial-validation.md` | 空间校验规则 | 现役（末改 10-09） | 30 |
| `dressing-map.md` | 软装/穿搭映射 | 现役（末改 10-17） | 13 |
| `material_selection_log.md` | 选材日志；自述「当前核对日期 2026-10-07」 | 现役日志 | 10 |
| `penetration-lint.md` | 防穿模 linter 规则 | 现役 | 8 |
| `ceiling-scheme-20261008.md` | 吊顶材料与施工方案快照 | 现行优先方案**归档**，DEC-2026-10-08-C08；旧数量不代表当前几何 | 4 |
| `designer_brief.md` | 对设计师简报 | 现役，但是**对外交付件**——预算口径更新需业主裁决（是否已外发、改哪一版），未裁决前不改数据 | 5 |
| `curtain-design.md` | 窗帘设计 | 现役（末改 09-02，近一月未动） | 4 |
| `style-guide.md` | 风格指南 | 现役（末改 10-17） | 3 |
| `ceiling-style-extension-guide.md` | 新增吊顶造型种类的开发步骤与文件清单 | 现役开发指南；新增类型时按其流程修改与验证 | 1 |
| `self-install-approval-design.md` | 自装交互审批设计稿（v1 口径定稿、v2 新增为提案待拍板）：只读联动/流程图/验收写路径的架构、原则、落地偏差与残留 P2 登记 | 现役（2026-11-02 由 tmp/ 迁入；随 PR #47–#50 推进更新，#51 待合入后复核） | 0 |
| `schedule-coordination-design.md` | issue #202 切片 A 设计记录：角色协调与动态施工排程（甘特/角色工作台/协调日历）。事实归属全部落 `control.yaml` 扩容，无第二配置源；协调状态与门禁的隔离有 facts 契约 | 现役（2026-11-10 新建，待业主评审后进 S1 投影层） | 0 |
| `panel-layout.md` | 全屋面板排版图（按房间列出面板点位的安装位置、解算坐标、高度、回路、控制组与采购色值；生成命令 `node --import tsx scripts/docs/generate-panel-layout.ts`） | 现役生成物（2026-12-15 新增；从 config 派生，不手改） | 5 |

### 暖通专题常驻文档（2 个，均在 `docs/hvac/`）

| 文档 | 现行路径 | 角色 | 状态 |
|---|---|---|---|
| `hvac_options_analysis.md` | `docs/hvac/hvac_options_analysis.md` | 701 空调架构级比选（A1–F2 十一方案矩阵） | 现役；§八是渲染审视态契约与梁参考出处，保留正文 |
| `hvac-vendor-confirmation-sheet.md` | `docs/hvac/hvac-vendor-confirmation-sheet.md` | 厂家上门一页纸：A 已定事实 / B 待答问题 / C 不接受答案 / D 必带纸面 | 现役操作工具；`config/facts.yaml` 登记为汇总视图，不是第二份数字真相 |

### C. 带日期的分析快照（5 个）——日期是快照标记，不是临时标记

> **2026-10-20 结构变更**：4 个 hvac-* 文档已迁入 `docs/hvac/`；下表保留其名称、状态与保留理由，路径列指向现址。

这批文件看起来像临时产物，实际每个都有明确的状态行与保留理由。共性是「只登记不改写」纪律的产物：同一主题在新时点需要新分析时新建带日期文件，而非覆盖旧文件。

| 文档 | 现行路径 | 自述状态 | 为什么保留 | 引用 |
|---|---|---|---|---|
| `hvac-ld-condensate-receiver-predesign-20261019.md` | `docs/hvac/hvac-ld-condensate-receiver-predesign-20261019.md` | **预研稿，未裁定**；不改 config；业主拍板后按 AGENTS.md 决策铁律第 2 条落四条落点（对象 intent / 报价卡 / 门禁 / control.yaml audit_log），不再另开 DEC（DEC 体系已于 2026-11-09 S3 退场） | 客餐厅冷凝水受纳系统预研；§10 是业主已裁定的红→绿门禁（量房日+#39 回来后 verify 必须全绿） | 2 |
| `hvac-pitfall-audit-20261011.md` | `docs/hvac/hvac-pitfall-audit-20261011.md` | 方案复核稿 v4.4 | 安装前复核；量房与厂家资料回来后再转施工图 | 2 |
| `hvac-rfq-brief-20261003.md` | `docs/hvac/hvac-rfq-brief-20261003.md` | 已完成询价并成交，本文是**询价要求与合同核对基准** | 合同核对需要「当时提出了什么」；§七 5 条谈判红线含 10-04 触发留档 | 4 |
| `ceiling-scheme-20261008.md` | 根目录 | 现行优先方案**归档**，DEC-2026-10-08-C08 | 吊顶材料与施工方案快照；10-15 已加几何修订提示，旧数量明确标注不代表当前几何 | 4 |
| `hvac-deepening-20260907.md` | `docs/hvac/hvac-deepening-20260907.md` | 设计推演过程**留档**，21.4kW/7HP 等口径已全部作废 | 负荷推演与品牌短名单 A–E 的唯一来源依据 | 8 |

### D. 曾零入链、现已登记（2 个）

| 文档 | 现行路径 | 判定 | 说明 |
|---|---|---|---|
| `hvac-ld-condensate-receiver-predesign-20261019.md` | `docs/hvac/hvac-ld-condensate-receiver-predesign-20261019.md` | **活的、等拍板** | 曾全仓零引用。已在原量房台账 #39（已退场）挂过指针，说明其 §10 红→绿门禁与 #39 ①–⑤ 项的对应关系（①–⑤ 即该门禁的关闭清单） |
| `ceiling-style-extension-guide.md` | 根目录 | **活的开发指南** | 曾零入链。不是过期分析报告——内容是「为 `config/model/envelope/ceiling.yaml` 新增吊顶造型种类的标准步骤」，列明要改 `server/config-loader.ts`、`ProblemDetector.ts`、`AnnotationRenderer.ts` 等 4 处。这是**可复用的操作指引**，零入链意味着下次要加造型时没人知道它存在 |

---


### 退场墓碑（已删除文档，原文自 git 历史取回）

| 文档 | 删除日期 | 删除 commit | 关账结论 / 去向 |
|---|---|---|---|
| `acceptance_checklist.md` | 2026-10-22 | 46e9e0c | 已退役的指针页（自声明）；真正的交付验收清单在 `schedule/phase-1/` 的 render 产物 |
| `render-tech-debt.md` | 2026-10-22 | 46e9e0c | 自声明 PAUSED/HISTORICAL 的技术债台账，已删 |
| pending-site-data.md | 2026-11-09 | 见退役 PR | 量房待填手账 + 叙事决策登记表。未决项全数迁至 config 各对象 `status`/`blocker` 字段（`shared/element-blockers.ts` 门禁守着）；D1–D19 的「缺的证据」迁入 `config/decision-gates.yaml` 各条 `missing_evidence`；人读视图改由 `npm run docs:generate-pending-view` 按需生成进 `tmp/capture/` |
| `decisions/`（20 文件 / 292 条 DEC） | 2026-11-09 | a5f70890 | DEC 体系退役（业主 2026-11-08 裁定），正文即 git 历史。编号解析靶改为 `config/decision-knowledge.yaml` 的 `retired` 段（record 给到 commit+文件+行）；原文自归档基线取回：`git show 8abfbe3b:docs/decisions/<file>.md` |
| `twinmotion-acceptance.md` | 2026-10-22 | 46e9e0c | Twinmotion 线随 Blender 主线一同暂停，已删 |
| `blender-render-architecture.md`（原 `renders` 目录） | 2026-10-22 | 46e9e0c | Blender 渲染管线已冷归档；原文自 git 历史取回——`scripts/archive/blender-pipeline/` 是管线代码的冷归档，不含本文档 |
| `pipeline-acceptance.md`（原 `renders` 目录） | 2026-10-22 | 46e9e0c | 同上 |

## 维护纪律

1. 新增根目录文档时，在本文件对应分区追加一行，四个字段填全（角色/状态/引用/为何保留）。
2. 「引用」列为 `grep -rl` 排除 `node_modules`/`tmp`/`.venv`/`docs/design-iterations` 后的命中文件数，会随引用增减漂移，不设自动校验。
3. **状态列必须区分「自述」与「推断」**：文档自己写了状态行的照抄；没有状态行的，本索引用末改日期+引用数推断，并标注为推断。
4. 文档退场时**直接删文件**（2026-10-22 业主裁定，git 历史即归档），并在下方「退场墓碑」区留一行（文件名、删除日期、理由、收敛去向）；仍在状态列保留注记的做法已废止。
5. 本索引不是第二份真相。文档内容的权威仍在各文件自身；本文件只回答「该读哪个、哪个还活着」。
