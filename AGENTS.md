# 项目铁律（AI 会话必读）

## 当前施工状态

- **当前状态：尚未交房，硬装、吊顶和空调均未施工。墙面开关插座已开槽（业主 2026-12-23 口述）：已开槽的点位按设计原位保留，不得迁位；厨房西墙仅余低位插座 1 位（离地约 0.30）与电控面板。**
- 设计预演允许比较需要拆改天花或迁改 HVAC/冷凝水的方案；评估时不得以“已施工、拆改成本高”作为否决理由。
- 历史记录中的“已施工/拆改成本”判断仅作为历史背景，不自动作为当前方案约束。
- 若后续状态变化（交房、量房、墙体/机电/窗帘施工、入住），由业主更新本节；更新前的状态是设计讨论和验证的唯一当前口径。

## 页面只读铁律（2026-11-04 起）

> 由来：审批流引入页面直写配置后，导出等多副本消费方把不同新鲜度的缓存副本拼进同一交付物（DXF 导出 PR #61/#63 的"新鲜性"主题审查了 7 轮）。2026-11-04 业主拍板架构收口。

- **页面只用于取证与体验**（渲染、预演、导出、验收取证），**不是配置编辑器**。
- **模型配置（model-geometry / overlay / house / electrical / plumbing / ceiling / hvac）的唯一写手是 AI 会话**：改配置 → 跑 lint/verify:all 过闸 → git 提交。
- 服务端模型配置路由只读：`routes-furnishings/electrical/plumbing.ts` 仅保留 GET，mutation 端点已移除，不得恢复。
- **体验层呈现状态保留页面写**（`data/presentation-state.json`、`data/current-scheme.json`、材质/灯光预演）——它们不是施工配置，只是"上次看到的状态"。
- 页面拖动/摆位一律本地预演（刷新即回原位），须向业主提示「落配置请通过 AI 会话」；不得新增任何直写模型配置的路由或 UI。

## 写操作 token 认证（2026-11-04 起，issue #64）

- **一律认证，不豁免**：服务端 `server/write-token.ts` 的守卫对全部 POST/PUT/PATCH/DELETE 校验 `x-bontop-token` 头（含跑卡点、dry_run 预演、view-context / visual-commands 状态同步），GET 一律不校验；本机回环同样不免 token（`--host 0.0.0.0` 手机联调不再静默 403）。守卫挂在 `express.json()` 之前，被拒的写不解析 body。
- **token 固定**：加载优先级 `BONTOP_WRITE_TOKEN` 环境变量 > 仓库根 `.bontop-write-token`（不存在则生成 24 字节 hex、权限 600 落盘，重启复用；轮换 = 手动删文件）。启动日志打印一次 token 来源与值。
- 浏览器侧写 fetch 一律走 `app/src/api-write.ts` 的 `apiWrite()`：token 存 `localStorage['bontop.write-token']`，无 token 弹页面内嵌对话框输入后自动重发，401 清栈重输。禁止在 `app/src` 新写绕过 helper 的写 fetch。

## CAD / 3D 渲染架构

> Blender 主线已暂停并冷归档到 `scripts/archive/blender-pipeline/`；本文件中的 Blender-specific 约束仅在明确恢复冷归档时适用。几何、坐标、电气、家具、碰撞与数据一致性铁律始终有效。
>
> `config/layout/model-geometry.yaml` 是户型几何的唯一权威源；`config/model/envelope/{openings,floor-zones,finish-defaults}.yaml`（S1 起替代原 `config/layout/overlay.yaml`，合并入口 `server/overlay-merge.ts` 的 `parseOverlayFiles()`）出一切意图。代码只读、只执行，禁止推断。
>
> **视觉反馈类迭代**（业主看图说话 → 改模型 → 再看）开工前读 `docs/visual-change-playbook.md`，并跑 `npm run gate:visual` 确认客户端渲染的就是当前 config（config watch 曾因单文件监听挂 inode、原子替换写后静默断线而不可靠，2026-10-24 已改目录级监听修复；gate 对 schema 拒绝类 STALE 仍是保险丝）。
>
> `parse_cad.py` 仅用于从 CAD 初始化或参考导出，默认不覆盖 `model-geometry.yaml`。需要新行为 → 新增 element type + 声明式配置。
>
> **CAD 出图（2026-11-03 起）**：施工 DXF 导出双入口——web「导出 DXF」按钮与 `npm run export:dxf`（产物写 `tmp/capture/`，过程物不进 git），共用唯一装配实现 `shared/dxf/project-dxf.ts`。**定位失败即导出失败（fail-closed，issue #98）**：家具摆位解析失败与电气/给排水点位定位解算失败一律进 `errors`，两个入口非空即抛错/非零退出，禁止降级为告警后交付缺点位图纸。口径：独立新图、1:1 毫米、北朝上、原点归零（不对齐开发商原图坐标），坐标换算只许 `toDxf()` 一处（`dxf_x = local_x*1000, dxf_y = -local_z*1000`）；点位圈心口径 = 墙线 datum + `THIN_PLATE_FACE_OFFSET`（0.075m = 半墙厚 0.06 + 墙缝 0.005 + 半件厚 0.01），与 3D 投影同构造（该偏移在 3D 侧早于迁移就已存在，不是几何改动）；2026-11-29 起按墙解算（shared/wall-faces.ts 单一实现，每道墙声明 thickness + line_datum）：点位圈心 = 模型线到该面的距离 + 墙缝 0.005 + 半件厚 0.01；完成面偏移 = 模型线到该面的距离 + 0.008。相对 2026-11-07 之前的图纸，79 个沿墙点位有 +75/−25/−75mm 三值位移（幅值 25mm 与 75mm 两档，沿墙方向零位移），绝对点位与柜面挂载点坐标不变，量距时以新口径为准；单文件多图层（A-WALL（含 wall_run 实体墙；非剪力墙或未标注 structure 的墙）/A-WALL-SHEAR（structure=shear 的剪力墙，平面渲染粗实心）/A-WALL-DEMO（demolish=true 的待拆除墙，虚线+「拆」标注，拆除优先于结构分层）/A-WALL-INFILL（门洞回填，DASHED；= 毛坯洞口 − 成品门框外沿）/A-OPENING/A-DOOR（画带成品门字段的普通门：门扇 / 开启弧 / 门框外沿）/A-ROOM（非矩形房间优先 points 轮廓）/E-*/C-CEIL/F-FLOOR/M-HVAC/M-ROUTE/M-CAND/D-LEGEND 等，图层清单即 `DXF_LAYERS`）；**2026-11-30 可读性改版（DXF 导出审计）**：①文件格式 R12→**DXF 2007（AC1021，规范上即 UTF-8，`$DWGCODEPAGE` 置 ANSI_1252 占位）**——`ezdxf.readfile` 不传 encoding 中文即正确（旧 R12 是 UTF-8 字节 + ANSI_936 声明，按标准读法乱码）。**决策轨迹**：2026-11-04 至 11-29 的口径是「R12 + UTF-8 字节 + `$DWGCODEPAGE ANSI_936` 声明，乱码时 `labels:'ascii'` 退路」（业主 2026-11-04 在会话里认可接受现状，仓内无书面裁定）；2026-11-30 DXF 导出审计（P8）实测「按标准读法中文乱码」后改为 AC1021，**推翻该口径**，理由是声明与字节一致、严格按代码页读的软件不再乱码，且 `labels:'ascii'` 退路保留不变；②**管线按专业拆子图层**：候选 `M-CAND-E` 强电 / `-W` 弱电 / `-S` 给水 / `-D` 排水 / `-C` 冷凝水 / `-R` 冷媒 / `-SA` 送风 / `-RA` 回风 / `-EX` 排油烟 / `-G` 燃气 / `-F` 热水器排烟，正式同理 `M-ROUTE-E…F`（映射表 `ROUTE_DISCIPLINES`；专业不在表里 → errors 点名路线 id，不归默认层）；排水、冷凝水、燃气、热水器排烟 DASHED 虚线（LTYPE 表真实定义）；候选/正式的设备点（anchor/terminal/junction）仍留 `M-CAND`/`M-ROUTE`；实体拆改孔 `alteration_penetrations` 随 canonical route 的专业图层导出，定位失败同样进 errors；③路线文字只写「编号 + 规格/管径 + 标高」（上限 `ROUTE_TEXT_MAX_CHARS`），「候选-非放线依据」由图层名 + 图例表达，不再逐条拖后缀；文字经 `TextLayout` 错开（行距 1.6 倍字高）、垂直偏移不压线，**点位圈心不动只错文字**；④竖直段（平面同点、高度不同）不画零长度 LINE（writer 一律拒写），改画升降符号（半径 60 圆 + 起终标高）；点位文字带房间名前缀（2026-12-15，`shared/dxf/project-dxf.ts` 同步，图例同步）；⑤墙按自己的 `thickness`/`line_datum`（`wallFaces`）画双面线，洞口断开复用 `splitSegmentByOpenings`，封头跨墙厚；剪力墙加实体填充 + 线宽 60；`A-WALL-DEMO` 真虚线；⑥重力管流向箭头只对 method 以 `gravity_` 开头的排水/冷凝水画（方向 = 解算器点序 from→to），泵排/未明示的不画；⑦左上角 D-NOTES 之上、紧贴加中文图例 + 图名（自上而下：图名 → 图例说明 → 每专业一行 → 「候选图层非放线依据」；2026-11-30 验收裁定：任务书「D-NOTES 下面」与图面几何冲突——那下面就是平面图——改回之上，图例包围盒不得与任何 A-* 几何相交）（`D-LEGEND`：色号/线型/中文专业名/正式或候选 +「候选图层非放线依据」）；平面示意图走 `npm run export:plan`（DXF 导出 + 薄渲染器 DXF→SVG/PNG 只读渲染，只按层绘图、不解算摆位；墙结构与拆除一律读 DXF 图层，不在渲染器里硬编码）；水电/MEP 交底图走 `npm run export:mep-briefing`（2026-12-16 入仓，`scripts/render/briefing/`：复用 export:dxf 导出后薄渲染 DXF 实体出分区域+分系统中文交底图 PNG/PDF 到 `tmp/capture/mep-briefing/`，全中文标注、按区域分图，候选线横幅注明非施工放线依据；每张区域/分系统图页脚带图例框（粗实线=干线、细实线=支线、虚线圈=待核、圈色=专业、标注格式，2026-12-16 业主「图上怎么没有说明」），支线 1.25pt/alpha0.92、干线 3.2pt（同日「细线十分不够明显」，A3 缩 A4 仍可辨，虚线只留待核/底图待拆回填吊顶语义）；区域图默认 `--style points` 纯点位口径（2026-12-16 业主两轮否定后定版：区域图零走线，干线脊柱也不画，只画点位中文名+高度+位数+墙体/房间名，交底只核点位；走线只出现在分系统图，端到端总览干线粗支线细实线（v2 视觉语言：实线、粗细分级、留白，候选身份靠横幅声明不用虚线），斜段渲染层正交化、孤立短桩不画（尖刺清理，不改几何真相）；DXF 标注引线与管线同图层（TextLayout.placeLabel），渲染器分组时按引线实体特征剔除、不当管线画（2026-12-16 实测 480/1130 条专业层 LINE 是引线，画出来即悬空断头），真实自由端（内联串联节点等）补节点圆点给落点；退役/不施工点位（判据 `retired_reason` 窄短语：不接入一期不施工/本点退场不施工/只预留不装，防旧位作废误伤）不进区域/分系统图、进第五章待核点位图灰圈打叉标不施工勿开槽，status=pending 待核点位虚线圈+标注「待核」后缀（inferred 带 blocker 的参数待核不标，防标密）；`--style full` 保留旧全线区域图；线段归属靠 DXF 逐路线实体顺序分组，改 DXF 导出顺序须同步 `group_route_entities`）；区域点位图家具外廓可辨灰线、大件/固定家具中心标中文名+长×深mm（2026-12-17 业主「家具尺寸一起弄上去」：尺寸取 DXF A-FURN 外框包络、椅凳软装小件不标防密麻，区域图右侧对照栏加分区域家具尺寸表，分系统全屋图不标）；章节重组（2026-12-18 业主裁定删附录：目录+第一章插座与电点位集中不再与水路穿插、第二章回路与控制、第三章水与空调点位、第四章分系统走线、第五章待核与开槽确认；点位/家具尺寸表拆进各区域图右侧对照栏同页对照翻阅，坐标读 DXF 点位圈心不另算摆位；对照栏每行配位置（2026-12-18 业主「附录上配上位置，光名称没用」：点位行=编号+房间墙面方位段+距墙角/门边+高度，家具行=F编号+靠哪面墙段+尺寸+关联点位，图面标注同号前缀对照翻阅）；回路表源自 electrical-topology 缺失显形「待定」；`--no-construction` 关闭对照栏与表格章；槽路仍按走线总则现场排、候选线非放线依据；同墙面关系表达（2026-12-19 业主问厨房西南角同一垂直面、同日裁定「不要错开」）：插座沿位南移与开关上下对齐同垂线（开关进门位不动），平面图两点不连线防冒充走线，对照表两行互注「同西墙东脸（同一垂直面），上下对齐同垂线」+ 区域1电点位图并入西墙东脸正立面小图（开关实线台面上方、插座虚线柜后、灰色点划中心线标同垂线非走线），编号由对照行派生、同墙同脸且 along 不等校验失败报错）；跨分支渲染已有 DXF（`--dxf`）必须加 `--config-root <DXF 所属分支仓路径>` 对齐中文标注所读 config，高度/位数以 DXF 点位文字 H/x 为准、不一致告警；与 export:plan 的分工是交底图看管线点位、平面图看布置，禁止再仓外手搓出图脚本）；墙洞切分与 along 插值复用 `shared/wall-segments.ts`、家具摆位复用 `shared/furniture-placement.ts`、圆角折线采样复用 `shared/arc-polyline.ts`（均自 SceneBuilder/CurtainGeometry 抽出，3D 与 DXF 同口径）；MEP 折线复用 `resolveMepRoutes/mepRoutePoints`，**候选/需求示意/待复核路线本体隔离 M-CAND-<专业> 子图层（见下「2026-11-30 可读性改版」②），其设备点（junction/anchor/terminal）留 M-CAND 图层（均非放线依据，禁止混入 M-ROUTE* 交付）**，内机 anchor 经 `resolveMepEndpoint` 解析 ref 引用；P-POINTS 中抽象服务点（note「抽象服务点/不得开槽」或 inferred/pending 态）必须带「禁止开槽待SKU」标注 + 告警。饰面标注顶标高直接用声明 `height`（height 是顶标高不是带高）。中文 TEXT 为 UTF-8 字节，与 AC1021 的声明一致（2026-11-30 前为 R12 + `$DWGCODEPAGE ANSI_936` 的字节/声明不符），乱码时 `labels:'ascii'` 一行退路。改图层/口径必须同步本行与 `shared/dxf/project-dxf.ts` 头注。**带尺寸平面图导出（2026-11-29）**：`npm run export:plan:dims`（`scripts/render/plan/export-plan.ts` → `tmp/capture/plan-export/floor-plan.svg`，SVG 带尺寸标注的墙体定位图；与前句 1:50 示意图的 `npm run export:plan` 是两条命令、两个产物）与 DXF **几何同源**——同一份 `ProjectCatalog` + `mergeSceneElements`，坐标换算只认 `shared/dxf/project-dxf.ts` 的 `toDxf()`（唯一实现），墙段切分走 `shared/wall-segments.ts` 的 `wallSolidPieces`、洞口端点走 `shared/door-swing.ts` 的 `openingEnds`（装配在 `shared/plan/floor-plan.ts`），定位 / 解析失败同样 fail-closed 非零退出；门扇开向与 3D 同走 `shared/door-swing.ts`。同日幕墙橱柜构造页为文字节点说明（后退空腔/前拆背板/双阶段水电/密封防虫，口径 docs/mep-construction-guidance.md §2.7，业主参考图不入仓）；
>
> **检视态叠加层（inspection-only）现役清单**：`wall_region`（贴砖，层标签 `wall-tile`）、`paint_region`（涂漆，层标签 `wall-paint`）、`floor_region`/吊顶分区、`pipe-chase`（管井）、HVAC 协调态、MEP 总览、电气回路归属。它们必须**平级且互不引用**：每个 `set*InspectionVisible` 只遍历自己的层标签、按 `userData.inspectionInitial` 快照可逆恢复，禁止互相调用、禁止抽共享材质 helper（pipe-chase 的关闭分支硬编码默认值，会丢掉其他层的初始态）。`paint_region` 额外要求平面朝声明的 `room` 侧外偏移，否则同墙的贴砖面与另一侧涂漆面共面 z-fighting。叠加层的点位坐标同样只认单一解算（2026-11-07 issue #98 S3，含「电气回路归属」层）：`ElectricalTopologyRenderer` 的节点/marker 坐标走 `resolvePointPlacementInWalls`（HouseScene 注入墙段/家具宿主索引），解算失败记诊断显形并计入 summary 的 skipped 计数——**不许直读点位声明 x/z 后静默 continue**（S3 删 x/z 时该层曾因此静默跳掉 45/74 个成员 marker 与 2 块面板节点，review B1）。

## 坐标系约定

- 采用 Three.js 默认右手坐标系：Y 轴向上（高度）。
- 水平面：`x` 为东西向，`z` 为南北向。
- 方向约定：
  - `+x` = 东，`-x` = 西
  - `+z` = 南，`-z` = 北
- 俯视图约定：北朝上（`-z` 方向），南朝下（`+z` 方向）。
- `model-geometry.yaml` 使用 DXF 原值（局部坐标），允许 `z < 0`（如入户花园向北凸出）。
- envelope 意图文件（openings/floor-zones/finish-defaults，原 `overlay.yaml`）必须与 `model-geometry.yaml` 使用同一坐标系，不得保留独立偏移。
- 全局坐标与局部坐标换算：
  - `DXF_mm = (local_m + origin) / scale`
  - `local_m = DXF_mm * scale - origin`

## 坐标系补充约定

- `model-geometry.yaml` 的 `rooms` 使用**中心坐标**：
  - `x` 和 `z` 是房间中心点。
  - `width` 和 `depth` 是房间总尺寸。
  - 西边缘 = `x - width / 2`，东边缘 = `x + width / 2`。
  - 北边缘 = `z - depth / 2`，南边缘 = `z + depth / 2`。
- `model-geometry.yaml` 的 `walls` 使用**角点坐标**：
  - `x1, z1` 和 `x2, z2` 是墙体线段的两个端点。
- 修改房间时，先确定对应的墙体边界，再计算中心点：
  - `x = (west_edge + east_edge) / 2`
  - `z = (north_edge + south_edge) / 2`
- 任何几何修改后，必须运行：
  ```bash
  npm run verify:all
  npm run test:server
  npm run typecheck
  ```
- 修改 `config/house.yaml` 的 `furnishings`（家具摆位）后，必须运行：
  ```bash
  npm run verify:furniture
  ```
  furnishings 条目带 `x/z/rotation` 或 `room/room_dx/room_dz` 的为 placed 实例（3D 渲染 + ProjectCatalog/API 暴露位置）；两者皆无的为 count-only（只喂预算/库存）。坐标使用 model-geometry 同一局部坐标系（米），预算 counts 由列表 derive（`ProjectCatalog.getFurnishingCounts`），禁止双写。
- `model-geometry.yaml` 采用 v2.0 vertex 格式：rooms 使用中心坐标 (x, z, width, depth)，walls 使用角点坐标 (x1, z1, x2, z2)。几何修改须同时更新拓扑一致性。使用 `scripts/verify/layout/verify-topology.ts` 替代旧的 `validate-room-wall-alignment.ts`。`scripts/archive/` 保留旧脚本供参考。
- `house.yaml` rooms 的 width/length/area 是 `model-geometry.yaml` 的**镜像字段**（预算算量走 layout-resolver，不读这些字段）；gift_areas 的 expected_centroid 同理。几何修改后 `verify-data-consistency`（已含在 verify:all）会列出漂移项，须同步镜像字段。量房修正只改 model-geometry.yaml，再按脚本输出同步。

## 计划阶段采购预研铁律

本项目尚未交房不等于不能做商品决策。采购研究必须先于采购推荐；量房、接口和本地报价用于验证或反转推荐，**不得**成为把具体候选退化为泛称、只给施工原则或停止竞品研究的理由。

- 涉及商品、品牌、型号、供应商或价格比较时，必须使用 `shopping-research`：先写项目需求 brief，再真实探索、搜索和详情核验候选，并按信息增益继续扩展至收敛或明确阻塞。禁止以配置文件、历史模型、搜索摘要或常识直接伪造“专业买手推荐”。
- 每个一期采购组的交付必须区分三层：
  1. **项目硬约束**：来自当前控制源的预算、数量、接口、阶段与现场前提；
  2. **研究支持的首选/备选**：具体品牌/系列/型号或 SKU、候选链接、已观察的规格与价格口径、为何胜出/淘汰；
  3. **现场反转条件**：哪些复尺、燃气、水电、结构、安装或报价事实会改选。
- “SKU 未选”“展示价不可比”“尚未交房”只能降低推荐强度，并要求写明下一步核验；不能删除具体首选、竞品、取舍或把未证实的推断写成事实。
- 采购推荐必须比较同口径的版本、数量、地区与全安装成本。设备裸价、券价、国补、运费、安装、辅材、增项、税费、交期和保修责任必须分列；不同口径必须明确“不可直接比较”。不得把默认 SKU、起价、套餐价、MOQ 或营销文案当成成交结论。
- 质量、耐用、售后和“官方/授权”只有在本次可追溯证据支持时才能写为事实；没有 reviews 能力时必须标为未验证。允许基于结构/规格做推断，但必须标注为推断和理由。
- `schedule/procurement.md` 是唯一的业主采购入口，不得拆出多份面向业主的矩阵、状态表或排障日志。每个采购组内应以可扫读小标题保留简洁证据摘要（平台/链接、观察时间、状态、规格、价格类型/口径），而非删除证据后只剩泛称。浏览器/CDP 排障只保留为该采购组的一句阻塞说明或在会话中处理。
- 任何声称“可支持购买决策”的采购文件，至少要能回答：买什么具体候选、为何优于关键竞品、预计总成本及其未知边界、品质/性能/维护/视觉取舍、什么事实会反转推荐，以及下一步由谁核验。做不到时只能称为范围/询价计划，不能称为商品采购决策。
- 在重写、压缩或美化采购文档前，先检查是否保留以上三层和竞品原因；禁止为了减少文件、避免表格或增强可读性而丢失已研究的具体候选、证据口径或淘汰理由。

## 决策与调研工作流铁律

> 2026-10-11 增补。由来：六台内机全带泵这一配置从 `DEC-2026-10-03-R6` 到 `DEC-2026-10-04-R1` 从未被论证——R6 只判了主卧一间，R1 以"升级项 / 可省 3D 面板费"覆盖其余五间，无任何一节说明那五间的重力路线为何不成立；同期 `docs/hvac/hvac-pitfall-audit-20261011.md` v4.2 删掉三条已研究证据（容量退化对比、17dB 噪音依据、主卧玻璃负荷核算），而 `test:app` / `typecheck` / `gate:visual` 全绿。以下六条堵这两类失效。
>
> 2026-11-08 业主裁定（issue #98 第六阶段）：**DEC 体系退役**，`docs/decisions/` 与 `config/decision-registry.yaml` 均已退场，本文出现的 `DEC-…` 编号一律指 git 历史里的旧记录（可经 `config/decision-knowledge.yaml` 的 `retired` 段定位到原文 commit+文件+行），**不再是任何写入通道**。新的落点只有四条，见第 2 条。

> 2026-11-09 业主裁定（issue #98 第六阶段 S4，**element-state 与 round 强制的去留**）：
> ① **构件级工程状态机制整体保留**——数据层（对象 `status`/`blocker` + `shared/element-blockers.ts` 门禁）、
> 投影（`npm run state:project` / `GET /api/element-state`）、3D 状态叠加层与 agent 查询出口全部留用。
> 理由：它已是纯对象式（只读 config、不查任何表），且 census 申报缺口校验是全仓**唯一**的
> 「构件没申报状态」机器拦截，无替代；3D 叠加层是 DEC-2026-10-09-E01 W3/W4 的验收交付。
> ② **round 强制保留 round.yaml 一件套**（`verify-iteration-metadata` 的 `round_yaml_missing` 契约 +
> `docs:generate-index` 的 INDEX.yaml 数据源），只清 DEC 相关文字。理由：round.yaml 是设计轮次记录，
> 独立于 DEC；删了它设计迭代无结构化档案。**从来不存在「每轮必须产 DEC」的机器校验**——
> 机器只校验 round.yaml 存在且可解析，DEC 纯粹是纪律文字，随档案退役即可。

1. **"我们选了 X"必须同时生成一组"X 不工作时"的问题。** 配置/选型落笔时，对每个新引入的部件问：待机、停机、故障三种态下它在做什么、留下什么、谁清理、多久一次、要不要拆顶。答案进该条对象自己的 `blocker` 字段（`kind` / `owner` / `trigger` / `reverses_if` / `rationale`，由 `shared/element-blockers.ts` 的 checkBlockers 门禁强制非空），禁止留空。无属主的开放项进 `config/open-items.yaml`（仅收真的无对象可挂的少数几条）。（例：六台带泵 → 每台残余水量、接水盘可否不拆吊顶清洗、能否旁通当重力用、有无防滞水设计、残水与回风路径距离。）

2. **禁止写"供后续复盘"。** 发现要么带 owner 与触发条件落到位，要么不写——没有 owner 的技术意见等于没写（`DEC-2026-10-04-R1` 的"我的技术意见"已指出直吹、除湿、同开总量三个问题和"装修期内换机只补差价"这个窗口，无 owner 无日期，七天无人接；该反例连同 36,000 成交语义已由 `config/decision-knowledge.yaml` 的 entries 段与 `config/hvac.yaml` 的 `commercial.evidence` 承接）。**四个落点，按内容性质选，不建中央决策账**：
   - **对象 intent**（首选）：为什么这个值是这样、失效/反转条件 → 写进对象自己的 `note` / `blocker` / 结构化字段。数据全上对象，代码只剩「读对象 + 断言」。
   - **报价卡 / 合同块**：价格、型号、竞品淘汰理由、合同成交语义 → `shared/quote-cards.ts` 的卡片与对应 trade 报价 YAML（L2 价层），合同事实走 `schedule/phase-*/control.yaml` 的 `contract` 结构化块（含 `archive_paths` 逐条 sha256）。
   - **门禁**：能写成断言的失效条件 → 变成 verifier / 契约（`config/facts.yaml` 的 `contracts`、各 `verify:*`）。**最好的归档形式**：变成断言后不需要任何人维护。
   - **`schedule/phase-*/control.yaml` 的 `audit_log`**：授权链、范围裁定、口径修正记录（owner + 日期 + 改动摘要 + 同步文件）。
   不可再生的知识（竞品为何淘汰、合同语义、业主原话/口头规格、静默失效分析）→ `config/decision-knowledge.yaml` 的 `entries` 段，并同时落到上面四个位置之一。

3. **新决策进来先查它推翻了什么。** 改动一项既有结论前，先列出被它推翻的旧结论并逐条说明为何可推翻。禁止以商务理由（"升级项""可省 X 费用"）覆盖未经重新论证的工程结论。

4. **量不到的数标"待实测"，推得出的结论照讲。** "尚未交房"降低的是精度，不是禁止结论。当阻塞项是测量类未知（梁底、立管位、平台净空）时，结构性判断（重力路线有无可能、某部件是否必需）仍必须给出并附证据链。不得因整体未核实就把整个话题 hedge 成"待确认"。

5. **任何文档改写必须 diff 出删了什么。** 本条是「计划阶段采购预研铁律」末条的推广——原仅覆盖采购文档，现推广到全部 `docs/` 与 `config/`。重写、压缩或美化前先比对新旧差异；被删除的具体候选、证据口径、数值依据或淘汰理由必须在改动说明里逐条列出并给理由。禁止以减少文件、避免表格或增强可读性为由静默删除。

6. **review 的 verdict 必须有"实质内容"这一格。** `config_status` / `geometry_status` / `consistency_status` / 渲染与美学 PASS 均不覆盖"这次改动丢了什么"。任何 review 结论必须显式回答三问：删了什么、推翻了什么、新增部分在什么条件下会静默失效。

7. **写 YAML 时值内含 `#` 必须加引号。** `#` 在 YAML 里是注释起始符，写在未加引号的标量后面会把这行剩余内容整段吞成注释——文件仍然合法、解析器不报错、门禁全绿，但数据已经少了一半。已实测：`docs/design-iterations/mb-bedshift-stripcabinet-20260902/` 一轮的 `material: 浅色柜体 #c9c1b5、门板 #e7e0d6、按压无把手`（原 object-manifest.yaml 未加引号时解析出来只有 `浅色柜体`，三个色值与做法全丢；五件套已并入 round.yaml，现行 quote 落在该轮 round.yaml 的 objects 段、已按本条加引号）；`status: revoked # 2026-09-02 业主回滚（…）` 则是有意注释。**同一形态两种意图，任何 YAML 解析器和 schema 都区分不了**（js-yaml 5.2.1 六种模式实测全部丢弃 `#` 后内容），所以只能在写入端防：凡值内含 `#`（十六进制色值 `#c9c1b5`、编号 `#41` 等）一律加引号；`status:` 等枚举字段后面跟 `# 说明` 属既有约定，是有意注释，不受此限。

## 模型约束与 verifier 的分工（2026-11-16 业主裁定）

> 由来：可移动件（餐桌 + 4 椅、低柜、1.5m 床）只剩字面量坐标，约束只能靠事后校验；讨论中确认其它对象的位置都是从关系派生（锚墙、挂载、轴线），约束在定义里。以下划清两者的分工。

1. **DDD 是本，verifier 是补充。** 能进模型的约束一律进模型；模型够不到、或代价大的，才用 verifier。
2. **分界线：属于一个对象，还是属于组合。** 一个对象能自己守住的，进模型——位置由锚点/挂载/轴线派生，尺寸必填、支撑声明同属此类；写不出的状态解算时直接拒绝。属于组合的，只能 verifier：两件家具重叠、通道够不够 0.50m、多处量对不对得上、管线穿过家具——没有单个对象能“拥有”这些关系。
3. **enforcement 点只有两处。** 仓里唯一的写手是 AI 会话，页面只读：模型内约束靠 schema + 解算器 fail-closed；聚合级、跨域的不变量靠 verifier 执法。verifier 不是二等公民，是这些规则唯一能住的地方。
4. **回路：verifier 反复抓到同一类错，就是把它提进模型的信号。** 缺 DIMS 只报 warning 就跳过重叠检查是反例——“家具实体必须有尺寸”本该是模型要求，掉在 verifier 里还只是 warning，洞就从这儿来。
5. **AI-first 的理由。** 约束规则不能少、必须做实，否则没法快速发现问题、快速调整。这是本仓的目标（2026-11-16 业主定调）：不是绝对正确的系统，而是能快速发现错误、快速调整的系统。
6. **可移动件的当前分工（应用例）。** 支撑声明、尺寸必填、相对房间的位置关系进模型；重叠留在 verifier。支撑声明与房间锚点定义尚未落地，落时按本条走，不另起口径。

> **量房事实与模型的对账（2026-11-30，阶段 1b）**：`survey/701_plan_reference.yaml` 是「房子实测是什么样」（量房事实），不是设计决定；`survey/701_plan_reference_map.yaml` 登记参照 id ↔ 模型 id，对不上的写 `null`、不猜。`npm run verify:plan-reference` 两层：第一层参照文件自检（必须 0 error），第二层拿模型回头对它（几何重标完成前是红的，差异表即重标清单；**暂不并入 `verify:all`**）。改任何墙位、厚度、洞口前先确认参照文件；现场复尺变了先改参照文件，再动模型。

## 门洞口径（2026-12-06/07 业主裁定）

> 由来：成品门（800×2000）小于毛坯洞口，此前 3D 用独立回填块补差、门框箍毛坯洞口。业主 2026-12-06/07 看图裁定「正常的模型表达的是完成的状态，而不是原始状态。拆改图层能表达原始状态就好了」，2026-12-07 批准施工图标注、按完成状态判断的检查与涂料算量跟进。

- **正常模型 = 完成状态；毛坯状态只在「拆改」检视层表达。** 普通视图不得再用线或回填块描毛坯洞口。
- **毛坯洞口是量房事实**：洞口的 `width` / `height`（与 x/z 中心）永远是毛坯洞口，不随渲染口径改；成品门扇写在 `door_leaf_width` / `door_leaf_height`，解析层 `assertDoorLeafSize` fail-closed。
- **完成状态洞口是派生**：`shared/door-swing.ts` 的 `finishedDoorCut`（门扇沿墙范围两侧各扩一道框厚 `DOOR_FRAME_THICK`、顶加一道框厚，裁进毛坯洞口）是唯一实现；`finishedDoorOpenings(wall)` 把它换算成与声明同形的洞口列表。`openingsAlongWall` / `splitSegmentByOpenings` / `openingEnds` / `wallSolidPieces` 的默认行为仍是毛坯——要完成状态，先把墙换成 `finishedDoorOpenings` 的结果（或 `finishedStateWall(wall)`）再调。禁止第二处写合页三元式或切口公式。
- **消费方按性质选口径（三条，不是两条）**：
  - **成品门扇**（`doorLeafSpan` / `doorLeafSize`，只取 `door_leaf_*`、不扩框厚）：门扇本体与门扇包络，第一人称碰撞缺口，平面图 / DXF 的门扇线与开启弧，家具挡门的门扇开启范围。碰撞缺口按完成切口扩会连门框一起让开、按毛坯放行会走进回填，都不对。
  - **完成状态洞口**：3D 墙体 / 涂料区 / 踢脚 / 门框，施工图里的门框外沿与回填区标注层（DXF `A-DOOR` 的门框外沿 / `A-WALL-INFILL`，带尺寸平面图 `door` 的门框外沿 / `wall-infill`），踢脚线出图，家具挡门的清宽矩形，点位落入洞口与距洞口边缘，水电校验的门洞区间（`door_opening_collision` / `penetration_door_clearance` / 沿墙支撑判断——墙线穿越判定不变，穿回填区仍算穿墙、仍须声明 `penetration`），涂料算量扣洞。
  - **毛坯**：施工图的墙线 / 洞口封头 / W 标签 / 放线尺寸链，量房对账（`verify:plan-reference`），拆改层回填幽灵体，瓷砖盖洞校验（F07a）。
- **新增任何「按洞口切」的消费方，先问它属于成品门扇、完成状态还是毛坯状态**，并把结论写进它的头注。
- **洞口找不到所在的墙段就报错**：`openingSourceSegment` 不兜底（2026-12-07 独立评审前会静默取第一段，偏离的洞口被悄悄投影到别的段上，下游各消费方毫无诊断）。

## 电气/家具修改铁律

- 移动任何电气点位或家具前，必须确认目标墙面是**实体墙**（不在 envelope/openings.yaml 的 `suppress` 列表中）。
- 玻璃幕墙（`curtain_run` / 被 suppress 的墙）**不能挂载**：电视、插座、挂件、柜体。
- 家具布局与电气点位必须**交叉验证**：插座位置 ≈ 电器实际位置（偏差 > 1.5m 需报警）。
- 修改前先问："这面墙是什么材质？能打孔/挂重物吗？"
- 修改电气/家具后，必须运行：
  ```bash
  npm run verify:all
  ```
- 挂墙点位（electrical/plumbing）的定位来源是 `wall + wall_side + along`（`shared/point-placement.ts` 单一解算，2026-11-07 issue #98 S1）：**S3（2026-11-07）起沿墙/挂载点位的 `x/z` 声明已删**（79 沿墙 + 2 柜面挂载；S1/S2 断言期证明解析结果 == 声明值后移除），平面位置只有解算器一个来源；`x/z` 现在只属于绝对点位（`absolute: true`，C/D/E/F 组：顶面灯位/建筑服务基准/地面排水口/器具邻接点）。`wall_side` 必填——安装面决定侧别法线，缺它渲染默认取墙段左侧，可能渲到房间背面；`verify-data-consistency` 的点位专项会以 error 拦截"渲染面与所属房间异侧"（along 直接对 `openingsAlongWall` 的洞口 span 判定，不再靠投影反推）。`face_offset` 基准 = 口径 A 纯完成面（墙线 ± `WALL_THICKNESS`/2 = ±0.06，2026-11-07 S2 起；不再叠加 `wallFaceOffset` 里 0.008 的漆面渲染缝——那是渲染概念，折进坐标会让意图值全错 8mm）。2026-11-29 起按墙解算（shared/wall-faces.ts 单一实现，每道墙声明 thickness + line_datum）：点位圈心 = 模型线到该面的距离 + 墙缝 0.005 + 半件厚 0.01；完成面偏移 = 模型线到该面的距离 + 0.008。柜面挂载点位（起夜灯）的定位来源是 `mount: {furniture_id, face, along, surface_gap, face_offset?}`（2026-11-07 S2 真挂载，原 `mount_anchor` 注记 + 手写 x/z 机制已废）：位置由宿主家具脸 + along（沿脸位置，东西脸自 minZ 向北、南北脸自 minX 向东）解出，宿主移动灯自动跟随，调用方必须传 `pointMountHostIndex`（house.yaml furnishings 构造）；沿墙/挂载点位越界（超出墙段/宿主脸）一律诊断显形，禁止钳位。3D/DXF 落位 = 墙线 datum + 薄板惯例 0.075m（业主口径：DXF 迁就 3D 投影），MEP 端点取完成面基点。**回路成员关系单一源（2026-11-07 S3）**：点位侧 `circuit` 字段与 topology 的 `source_circuit_id` 间接层已废，成员关系只住 `config/electrical-topology.yaml` 的 `member_point_ids`；「点位 → 回路」的唯一解算是 `shared/point-circuits.ts` 的 `derivePointCircuits`（member_point_ids + controls 反推开关回路，lint/mep-takeoff/DXF 标注/派生文档同源），交叉校验由成员完整性 error（悬空/重复/类型不符）、无条件 `point_uncovered` 与 `control_target_circuit_unresolved`（受控灯不在任何回路即报）接续，退役点位的成员关系在 `tests/server/electrical-lint.test.ts` 钉断。
- `model-geometry.yaml` 的 wall 条目可带 `structure`（`shear`/`fill`/`curtain`/`new_partition`）+ `structure_status`（`confirmed`/`inferred`），由 `resolveWall` 透传给 lint。`verify:mep` 据此检查非法凿墙/穿梁：穿剪力墙报 `shear_wall_penetration`（双 confirmed 升 error）；`hvac.yaml` 的 `reference_constraints` 转 `confirmed` 且带 `reference_beam_bottom_y` 后，高于梁底的走线报 `beam_collision` error；穿越实体墙必须逐墙声明 `penetration` 且穿点与实际交点偏差 ≤0.25m。墙体结构分类依据与施工口径见 `docs/mep-construction-guidance.md`。

## 碰撞/相机修改铁律

- 新增任何 `SceneElement` 类型时，必须评估是否需要碰撞：
  - 需要碰撞：`wall`, `curtain_run`
  - 不需要碰撞：`floor_region`, `bay_sill`, `railing_run`, `shower_screen`
  - `pipe_box`（2026-12-08 客卫正常视图实体化）：贴墙角盒不占通道，仍不进 first-person 碰撞；无墙锚盒继续只出检视幽灵体。专用花洒是墙挂预览件，不新增 2D 碰撞代理。
  - `multi_panel_sliding_door_run.wet_floor_step`（2026-12-08 客卫门口小台阶）：是可走地面，不加 2D 碰撞代理；门组继续 `noBatch`，门碰撞只消费既有平面解算。
  - （`glass_infill` 已随 issue #98 第三阶段 S1 删除：0 元素死类型，schema 与消费分支同步退场）
  - 家具条目可声明 `collisionRole: structural`（土建管井/新砌体）：穿透层跳过家具—墙与家具—吊顶，但家具—家具、玻璃和门洞规则仍生效；该字段由 SceneBuilder → penetration 采集层透传，禁止用 mepTypes 或墙/吊顶 waiver 替代。`ceilingContact: finish` 只对声明对象跳过吊顶完成面/装饰缝接触误报，普通家具与吊顶装饰条仍照常检查。
- 碰撞数据提取逻辑在 `app/src/scene/collision-utils.ts`（`extractCollisionWalls`）。
- 修改 `FirstPersonController` 旋转逻辑后，必须跑 `npm run test:app`。
- 修改 `CollisionDetector`、`extractCollisionWalls` 或 `CameraAnimator` 后，必须跑：
  ```bash
  npm run test:app
  npm run verify:all
  ```
- 第一人称 pitch 限制 ±80°，旋转带平滑阻尼。禁止移除 clamp 或改为无平滑直接赋值。
- `CameraAnimator.interrupt()` 必须停在当前位置，禁止跳到动画终点。

## 预算计算三层架构（2026-10-14 建立）

> 由来：2026-10-13 两个扫描代理共报 55+ 项「拍脑袋数据」，其中 11 项直接算错钱。逐条 patch 是错的——它们是 3 个根因的产物：① 同一个量有多处算法、互不对账；② 取不到值时静默发明（`?? default`）；③ 估算和事实没有门控。
>
> **最该记住的一条**：masonry 池曾同时背着方向相反的两个 ±¥3,000 大错（墙砖 +3,113 / 瓦工 −3,356），**净差只 ¥129**。所以「总额看起来合理」被当成了口径正确的证据——这正是全绿还错那么多的机制。

**三层，每层单一实现：**

- **L1 量** —— 每一类量在 `shared/` 只有一个 `*_takeoff.ts`：`masonry-takeoff.ts`（墙砖/地面/防水台）、`ceiling-takeoff.ts`、`mep-takeoff.ts`、`paint-scope.ts`。**禁止在 `server/` 写第二套算法。** 已废除的拍系数：`wetWallArea = (宽+深)×2×高×0.7`（算出 65.699㎡，权威是声明实算 30.8105㎡）、`linearKitchen = 深×0.8`（算出 1.92，house.yaml 柜体段实计 4.36m）。
- **L2 价** —— 每个 trade 一张 `shared/quote-cards.ts` 报价卡（`masonry-labor.yaml` / `ceiling-quotes.yaml` / `mep-quotes.yaml`）。`per_unit: null` = 待报价：**数量显形、金额不编**。`comparable: false` 由机制自动判定（缺 `scope_note` / 有待报价行 / 空卡 / `evidence.kind !== 'written_quote'`），不靠人记得。
- **L3 额** —— `planned_cny`（批准额）与算出值分离。`estimated_need_cny` **不是组件和**（是业主询价轮次目标），改成派生会静默关掉 PKG-110 的 ¥2,000 缺口。

**口径（2026-10-14 阶段 5 起）**：`actual` 只计**已取证**材料款 + 人工，不再含 `candidateActual`。`autoActual = verifiedActual + candidateActual`（材料全额）保持不变，这个不变量由测试对全部科目逐条断言。`totalActual` 因此从 157,870 降到 65,174——**不是预算变少，是把 39 条未取证候选价从「已花的钱」挪回「假设」**。

**铁律：**
- 改任何量之前，先确认它是否已有 `shared/*-takeoff.ts`；有就读它，**不许新写公式**。
- `option.price_per_unit` / `coverage_per_unit` / `loss_rate` 缺失一律 throw（`pricingOf()`），不许 `?? 0` / `?? 1` / `?? 1.0`——那会让面积型材料按"片数×单价"计价，量级错 100 倍。
- `0` 是合法声明值（开发商已装 / 尚未定价），「缺字段」与「声明为 0」是两件事，不许混为一谈。
- 「不写 `openings` 键 = 墙上没有洞」是 `model-geometry.yaml` 的既有约定，`PaintWallInput.openings` 已提为类型必填；全仓只保留两处适配器显式落地它。
- 新增 config 文件必须在 `config/facts.yaml` 的 coverage 矩阵登记，并在 `readers` 里点名真实读者——否则 `declared_reader_does_not_read`（error）。

**三道对账契约（防复发，`config/facts.yaml`）**：`c.*_parity`（量在 overlay 实算 / control.yaml `quantity_declared` / 预算 lineItems 三处必须相等）、`c.*_single_source`（费率表全仓只出现一次）、`verify-model-package-links`（死引用——`/api/project` 500 那次，`assertSelector` 早在代码里，只是没人在 verify 时调它）。

**改预算链后必须跑**：
```bash
npm run typecheck
npm run test:server
npm run test:app
npm run verify:all
```

## 渲染性能铁律

- 玻璃材质默认禁用 `transmission`（会触发 three.js 全场景二次渲染，draw call 翻倍），走 `transparent + opacity` 快路径；高保真仅在导出/取证时经工具栏「玻璃质感」开关临时开启。新增玻璃类材质必须走 `BrowserSceneMaterials.registerGlass` 注册，禁止直接写死 `transmission > 0`。
- 静态 unit 经 `SceneBatcher` 跨 unit 合批为 `BatchedMesh`：电气点位（`electrical:*`）、装饰层 plumbing marker、HVAC 实体（`HVAC_CONFIRMED_ENTITIES`）、铰链门。**家具不合批**（碰撞分析需逐 unit 改 emissive）；滑动门、窗帘、灯具等有动态行为的不合批。新增需要动态改材质/显隐/开合的零件不得加入合批 scope，或在 mesh 上标 `userData.noBatch`。
- 专用花洒（`interface.preview_geometry`）是静态墙挂件，随 plumbing scope 合批；包管/壁龛正常实体保持静态逐组渲染，门组（含 `wet_floor_step` 台阶子网格）继续 `noBatch`。2026-12-08 客卫实现未改 `SceneBatcher`。
- 合批后拾取走 `batchId → batchUserData` 桥接（`targetFromIntersects`）；unit 级显隐用 `batcher.setUnitVisible` 桥接；统一换色用 `batcher.updateScopeMaterials` 桥接（见 `setDoorMaterial`）；`hvac-export-check` 已识别批次元数据，统计实体时不要绕过它直接遍历场景。
- 修改 `SceneBatcher`、`SceneMeshMerger` 或玻璃材质链路后，必须跑：
  ```bash
  npm run test:app
  npm run typecheck
  ```

## CI 基线纪律（2026-10-23 增补）

> 由来：PR 评审每轮结尾都是「CI 状态未返回、测试结果未独立重跑」——评审者只能信提交人贴的数字。本仓有存量红，直接「全绿才过」只会让 CI 永远红、没人看，故采用基线对照（`ci/check.mjs`，本地与 Actions 同一入口）。

- **判红条件只有一个**：出现 `ci/baseline/` 之外的新失败。基线内失败照常完整呈现在日志里，红不禁止合并（未设分支保护），合并仍由业主决定。
- **修掉存量红必须在同一个 PR 里删掉对应基线行**；删行是评审可见的战果，不许留着基线装作还在失败。
- **禁止往基线里塞新失败来放行**：基线只许删、不许增；确需新增（既有失败改名、套件拆分等）必须在 PR 描述里逐条说明并经业主评审，不得静默扩基线。
- 本地复现 CI 结论用 `npm run ci:typecheck` / `ci:test-server` / `ci:test-app` / `ci:verify-all`，与 Actions 同一解析口径。

## 证据分级与退场铁律（2026-10-22 增补）

> 由来：`docs/design-iterations` 65 轮攒下约 88MB 截图，95% 是可由 config 重演的过程图；2026-10-22 全仓复扫确认关账后的 evidence 图只有 19/385 还被仓外文件引用，AI 必读清单也从不含 evidence。过程证据只有当轮价值，永久进 git 是把日志当资产。以下四条堵「只生不死」，与「文档改写必须 diff 出删了什么」并行不悖：删除走登记通道即合法，静默删除仍禁止。

- **过程物不进 git**：中间版截图（v1/v2/before 等过程版本）、`*.snapshot.txt`、`*.runtime.json` 等运行转储一律写入 `tmp/capture/` 或当轮删除；抓图/绘图脚本默认输出 `tmp/capture/`，禁止再把任何一轮的 evidence 目录硬编码为默认输出（终稿入仓走关账挑选，不走脚本直写）。
- **进仓的只有终稿与外部原件**：一轮关账时每个视角至多留 1 张终稿图，置于该轮 evidence 的 final 子目录；外部原件（合同、报价、厂家资料、业主提供图，不可再生）正常进仓，并在该轮 brief 登记来源。
- **关账即瘦身**：review_state 转为 delivery_ready、superseded 或移入 archive 时，收尾动作必须包含把本轮 evidence 压缩到终稿集；删了什么逐条写进 commit message。
- **一题一文档，退场不建归档目录**：新认知写入既有主题文档，禁止新开散稿；文档退场 = 直接删除 + 在索引留一行墓碑（名称 + 关账结论 + 删除 commit），git 历史即归档，不另建 legacy/archive 目录。新轮次的结构化文件只写单个 round.yaml 一件套（brief/datum/fact_table/objects/review/index 段），不得另加 work-record、evidence-notes 等附属散件；INDEX.yaml 由 `npm run docs:generate-index` 从各轮 round.yaml 的 index 段生成，禁止手改。豁免两轮保留原文件：hvac-resix 的 fact-table/design-datum（facts error 级读者）、mep-lint-governance 的 review-manifest.json（治理基线读者），其余段仍并入 round.yaml 并在 index.exempt_files 注明。**机器可读的条目级墓碑是唯一例外形态**（2026-11-09 issue #98 S2）：当被删的是「约 1,900 处编号引用的解析靶」时（DEC 档案即此），必须有一个机器可读的墓碑段承接编号可解析性，否则引用方当天集体悬空——见 `config/decision-knowledge.yaml` 的 `retired` 段与 `config/facts.yaml` 的 `c.dec_unique` / `c.dec_ref_resolvable`。该段只许留 id / subject / superseded_by / record / landing（**墓碑不带 status**，业主 2026-11-10 裁定：只留编号/标题/原文位置，追溯交给 git），不搬正文。

## 回应 Grok 审查的铁律（2026-11-03 增补）

> 2026-11-19：审查器由 Codex 换成 Grok Build CLI（Codex 订阅到期未续费）。本节约束不变，只换执行方；下文「Codex review」出现处均指 2026-11-19 之前的历史审查记录。

> 由来：PR #60（`feat/approval-route-page`）在 2026-11-03 收到 16 次 Codex review，修复提交从一审跟到十六审。Codex 的 `blocking` 大多成立。失效在修复端：同一条草稿 load/save 状态机上的异步交错被逐洞补上，版本计数器从 `draftSeq` 加到 `saveSeqByPkg`、`draftVersion`、`editVersion`、`lastServerDraft`；中间一次「写路径状态结构性根治」（`pkgRuns`）之后，八审到十六审仍是同一主题的旧响应、脏标记和合并缺口。审查 workflow 继续跑。断环在修复代理。开工前读 `.github/prompts/grok-fix.md`。本段只增加修复端约束，不删除、不放宽上面任一铁律，也不改 `.github/workflows/grok-pr-review.yml`。

1. **只修 `blocking`（P0/P1）。** 编码代理接到 Grok 审查后，只为 `severity: blocking` 提交修复。`major` / `minor` / `nit` 留在审查评论里，给人看或以后再做。`blocking` 在本仓就是修复端的 P0/P1。业主在对话里点名要修的非 blocking 项，按业主的要求做，不算自动跟审。

2. **同一主题不打补丁。** 异步交错、竞态或过期响应类的 `blocking`，用重做或升级作答，不加版本计数器或局部补丁。只许二选一：（a）把状态机重做一次——写清 loading→ready，ready 之前阻塞或排队写，只留一条合并规则；（b）停止改代码，在 PR 上留短评：接受的已知风险、如何验证、升级给人。本 PR 上该模块已经为同一主题打过补丁时，同样不得再加计数器。同一主题的 Grok `REQUEST_CHANGES` 计满 3 轮之后，该主题只由人处理，代理不再为它提交。

3. **Grok 审查保持原样。** `.github/workflows/grok-pr-review.yml` 继续在有 `blocking` 时发 `REQUEST_CHANGES` 并把检查标红；没有 `blocking` 时发 `COMMENT`，不自动 `APPROVE`。`render-review.mjs` 的 `decideEvent` 保持不动。Grok 是探测器。修复端政策见 `.github/grok/README.md` 的「修复端政策」。
