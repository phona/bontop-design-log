<!-- schedule-input-snapshot:{"config/acceptance.yaml":"b29f90098e40a6d67f4ee1522ee072d44ba8c60bb9cad4d81eea8ff17626bb0c","config/decision-gates.yaml":"4ad568bafeacc3811fe261608171b759f21585bdfe841c05a92d902c453051bb","config/electrical-topology.yaml":"ed2761a1ac6e1b8066b668cc1ae9aa4091d7e9869012b2599f8ef9c1324a0dd4","config/electrical.yaml":"195b73ce8248cdb70348cee0c669be64c9476eb05a41a146dd5a0f2a3fe3c867","config/house.yaml":"5c6190fdf94ef9f20ae7ed00a4fc13d2690b4a2f1a87bc0faaec87f7e86b687f","config/hvac.yaml":"24343f138f41008ee9e222d666743a11c557e3881a7bbc99b80a672bcb3e5ce5","config/layout/model-geometry.yaml":"3b46740b35070f9edd058dfd7602b163f465b581a3f0837ca144f1d234c0d51f","config/mep-hvac-coordination.yaml":"edebed68df99bac0bf12c0f6330ed116460a0b3ec675570063dcdf3f81cafab4","config/model-package-links.yaml":"af27c56c4757aca11dd0bb1da6d51d02dc0aabe3e304b6e638479f9bf6490655","config/model/envelope/ceiling.yaml":"1080a654fb7bdf335565ad433ccfab64d44f9947b83534627e11c949bd6b219a","config/model/envelope/finish-defaults.yaml":"622ce6580a6db367557f915aaccd1ab0a951aa266dc8ab9bd77d33f3bb8123ef","config/model/envelope/floor-zones.yaml":"4f1bba582886827880f20c9f034a45c059f73b074eb9ac028c7fa97b8f1da243","config/model/envelope/openings.yaml":"57a8f5d264dc47c4f13f0b7239554cbe3dc5e97cba362e3a3eb0030b66b44f87","config/plumbing.yaml":"f4c963b3bbbe42b61ca8ee83fa02bf9dc732083c9c740f24de30311839865618","schedule/phase-1/control.yaml":"17d2901f93da83a3d02560dee4d03660a08c7ee84fb969925ac57b459d505294","schedule/phase-scope.yaml":"ec567a3a74a49ae37a07b9c97a3a76bccaa08cf77bd3e7b166e4104408ce838f","schedule/roadmap.yaml":"e0203255eae42123aa20e2faa8354636b889274cfd8d06e11858ac0674827409"} -->
# 一期施工、预算与验收统一审计清单

> 自动生成：请勿直接编辑。维护源：`schedule/phase-1/control.yaml`  
> 项目数据指纹：`sha256:8c0393b1ae649061628827946a3e8c8ca9d6b8dd22c9582b84ed29286ff6a8c2`（17 个输入文件；验证时会检查本页是否过期）
> 控制源声明更新日期：2026-12-22  
> 当前阶段：in_construction；总体状态：in_progress

## 当前推进位置

- **当前工作包**：PKG-000｜设计、量房与开工准备（执行：`not_started`；就绪：`blocked`）。
- **本包要做什么**：交房前可先做有据可查的初版设计预演和现场资料准备；交房后再量房、回填配置、冻结专业图纸、同范围报价并签约。预演检查通过不代表具备施工放线或采购条件。
- **开工前先关闭**：
  - `BLK-STRUCTURE` 墙体结构、梁底及允许打孔或穿墙条件未确认；解除条件：结构资料与现场复核结果完成会签
  - `BLK-HVAC-DEEPENING` 中央空调管线、冷凝水、风口和检修口尚未完成厂家深化及三方会审；解除条件：空调、设计和施工三方签认深化图
  - `BLK-GAS-DOOR` 燃气厨房门的现场验收要求未确认；解除条件：燃气单位或物业书面确认厨房分隔要求
  - `BLK-SURVEY-DATA-FREEZE` 影响水电与中央空调施工的现场数据尚未全部实测、显式豁免或登记为阻塞；当前清单和数据状态见 原量房台账（已退场）；解除条件：影响水电与中央空调的条目逐项转为实测值或显式豁免，并回填 config 与 原量房台账（已退场）
- **当前可推进的预交房检查点**：SCH-000-PRE-01｜建立交房前初版设计基线（仅预演，不作施工图）（pre_handover_design）；按下表方法检查，通过标准是：初版基线写清目标、优先级、采用的事实及来源、未决现场变量、备选路径、什么实测结果会反转当前方案；明确标注“不可施工/不可放线/不可下单”。
- **施工状态保持 blocked**：此项只推进初版设计或现场准备；通过它不会解除量房、专业会审、放线、采购或施工阻塞。
- **参与责任角色**：业主、拆改师傅、水电师傅、空调商。
- **通过后进入**：PKG-005｜物业装修手续与物业收费；仍须满足其依赖、阻塞项与开工门槛。

### 工作包进度导航

| 顺序 | 工作包 | 执行状态 | 开工条件 | 未通过检查数 | 付款/放行门槛 |
|---:|---|---|---|---:|---|
| 0 | [PKG-000｜设计、量房与开工准备](#pkg-000) | in_progress（实际进度） | blocked | 12 | pending |
| 5 | [PKG-005｜物业装修手续与物业收费](#pkg-005) | in_progress（实际进度） | blocked | 2 | pending |
| 10 | [PKG-010｜施工现场保护与施工位置标记](#pkg-010) | substantially_complete（实际进度） | blocked | 2 | pending |
| 20 | [PKG-020｜拆改、墙体新建与清运](#pkg-020) | substantially_complete（实际进度） | blocked | 4 | pending |
| 30 | [PKG-030｜中央空调第一次安装](#pkg-030) | not_started | blocked | 17 | pending |
| 40 | [PKG-040｜水电改造](#pkg-040) | in_progress（实际进度） | blocked | 37 | pending |
| 50 | [PKG-050｜防水及闭水](#pkg-050) | not_started | blocked | 11 | pending |
| 60 | [PKG-060｜泥瓦与铺贴](#pkg-060) | not_started | blocked | 8 | pending |
| 65 | [PKG-065｜卫生间美缝（先行）](#pkg-065) | not_started | blocked | 5 | pending |
| 70 | [PKG-070｜吊顶龙骨、隐蔽复验与封板](#pkg-070) | not_started | blocked | 5 | pending |
| 80 | [PKG-080｜墙顶面基层与涂装](#pkg-080) | not_started | blocked | 4 | pending |
| 90 | [PKG-090｜室内门及厨房门](#pkg-090) | not_started | blocked | 4 | pending |
| 100 | [PKG-100｜两个卫生间的洁具与五金](#pkg-100) | not_started | blocked | 3 | pending |
| 110 | [PKG-110｜橱柜及台面](#pkg-110) | not_started | blocked | 6 | pending |
| 120 | [PKG-120｜一期基础灯具安装与照明测试](#pkg-120) | not_started | blocked | 4 | pending |
| 125 | [PKG-125｜开关插座面板与一期基础智能设备](#pkg-125) | not_started | blocked | 5 | pending |
| 130 | [PKG-130｜瓷砖美缝（其余区域）](#pkg-130) | not_started | blocked | 3 | pending |
| 135 | [PKG-135｜踢脚线、明确收边项目与竣工深度清洁](#pkg-135) | not_started | blocked | 2 | pending |
| 140 | [PKG-140｜中央空调第二次安装与调试](#pkg-140) | not_started | blocked | 6 | pending |
| 142 | [PKG-142｜基础硬装后的临时入住放行](#pkg-142) | not_started | blocked | 3 | pending |
| 145 | [PKG-145｜一期窗帘、纱帘与手动轨道](#pkg-145) | not_started | blocked | 2 | pending |
| 150 | [PKG-150｜一期家具与定制收纳](#pkg-150) | not_started | blocked | 3 | pending |
| 160 | [PKG-160｜必需家电安装与接口测试](#pkg-160) | not_started | blocked | 3 | pending |
| 170 | [PKG-170｜竣工联合验收、整改与资料移交](#pkg-170) | not_started | blocked | 4 | pending |

## 使用规则与数据联动

- 按“当前推进位置”找到工作包；被阻塞时先关闭列出的阻塞项，不跳过前置门槛。
- 若检查项标注“可在 blocked 中推进，仅预演不放施工”，可继续做可逆设计和资料准备；该项通过不会解除施工 readiness。
- 每项通过后记录检查人、时间、证据、`check_spec_sha256` 和 `project_data_sha256`；整改复验追加新记录并用 `supersedes` 指向旧记录。
- 关联的项目配置变化后，旧 PASS 自动显示 stale、对应验收/放行/付款门槛回到 pending；重新验收后追加新记录。
- 清单中标注「决策门禁」的检查项被 config/decision-gates.yaml 里未拍板的决策阻塞：拍板前不得判 passed；拍板后须在登记表补 decided_value、decided_by、decided_at 与 decision_evidence，旧口径复验追加新记录。
- 手写纸本只是现场记录；回填到 `control.yaml.audit_log.records` 后运行 `npm run schedule:render` 更新视图。

## 项目总控

- [ ] 一期已分配金额为 ¥210,099，未分配 ¥0，总上限 ¥210,099。
- [ ] 基础硬装与中央空调合计 ¥162,000，均属于一期固定工程。
- [ ] 已量化但尚未分配的预算缺口为 ¥36,380；未取得业主批准前保持待处理。
- [ ] 97个待报价/待算量费用项已经逐项取得金额，并与父工作包控制额完成对账。
- [ ] 所有现场未知项保持 blocked/site_pending，未以推测替代确认。

## 家电型号、公开报价与适配核对

- [ ] 每台一期家电都取得含安装、辅材、送货、拆旧、发票和质保边界的书面报价；公开参考价不得直接当作合同价。
- [ ] 冰箱完成面净开口、深度、净高、开门余量和散热缝已复测后，才允许下单。
- [ ] 燃气热水器的安装墙面、燃气表、排烟、冷凝水、给排水、专用电路和物业要求均有现场记录；类别确认不等于安装条件确认。
- [ ] 热水器类别已确认为燃气热水器；主选候选为KL7PRO（静音王），预算备选为JSQ30-HWF Pro，但现场条件确认前不得把候选型号当成最终下单型号。
- [ ] 热水器下单前完成：安装墙面、燃气表与气源、排烟路径、冷凝水排放、冷热水接口、专用电路、物业和燃气单位审批、含辅材安装报价。
| 勾选 | 费用ID | 类别 | 品牌/型号 | 关键规格 | 公开参考价 | 当前状态 | 来源 |
|---|---|---|---|---|---:|---|---|
| [ ] | COST-160-01 | 冰箱 | 美的 BCD-501WSPM(Q) | 501升，一级能效，风冷变频；官方页面尺寸长600×宽833×高1910毫米 | ¥2,599 | public_reference_page_unavailable_width_833mm_vs_slot_700mm | [品牌页面](https://www.midea.cn/1/1000000000400692992139.html) |
| [ ] | COST-160-01 | 冰箱 | 海尔 BCD-500WGHTDC4LMU1 | 500升，风冷变频，官方宣传为594毫米超薄机身；完整宽深高和开门余量仍需向门店索取 | ¥5,299 | dimension_verification_required | [品牌页面](https://www.haier.com/newmarketing/story/20260114_285100.shtml) |
| [ ] | COST-160-02 | 洗衣机 | 海尔 EG100MATE29S | 10千克，一级能效，超薄变频；595×850×602毫米 | ¥1,599 | pending_balcony_measurement | [品牌页面](https://www.haier.com/laundry/20240726_248196.shtml) |
| [ ] | COST-160-02 | 洗衣机 | 海尔 EG100HMATE29S | 10千克洗烘一体，一级能效，595×850×602毫米；烘干功能与二期烘干边界仍需确认 | ¥1,999 | phase_boundary_check_required | [品牌页面](https://www.haier.com/laundry/20240726_248192.shtml) |
| [ ] | COST-160-03 | 燃气灶 | 美的 JZT-Q523L-M | 官方商城标称5.0/5.2千瓦台嵌两用；最终天然气版本、开孔尺寸和烟灶联动须按订单规格复核 | ¥1,099 | public_reference_page_unavailable_gas_type_and_cutout_verification_required | [品牌页面](https://www.midea.cn/14/1000000000400693541206.html) |
| [ ] | COST-160-03 | 燃气灶 | 美的 JZT-Q217B-M | 4.8千瓦天然气嵌入式；低于本项目约5.0千瓦目标，仅作预算下探备选 | ¥699 | target_power_exception_requires_owner_approval | [品牌页面](https://www.midea.cn/detail/index?itemid=1000000000400693352810) |
| [ ] | COST-160-04 | 吸油烟机 | 美的 CXW-280-J25S PRO | 侧吸，约22/23立方米每分钟，500帕最大静压，安装宽度约895毫米 | ¥1,599 | public_reference_page_unavailable_kitchen_hood_route_and_900mm_opening_check_required | [品牌页面](https://m.midea.cn/detail/index?itemid=1000000000400693641015) |
| [ ] | COST-160-04 | 吸油烟机 | 美的 CXW-280-CC22 | 侧吸，22立方米每分钟，540帕最大静压 | ¥2,499 | public_reference_page_unavailable_kitchen_hood_route_and_900mm_opening_check_required | [品牌页面](https://www.midea.cn/18/1000000000400693804631.html) |
| [ ] | COST-160-05 | 燃气热水器 | 美的 JSQ30-HWF Pro | 天然气12T、16升，变频恒温，强制排气和安全防冻；官方参数标注适用一厨一卫，产品尺寸约530×335×163毫米，未含现场燃气、烟管和额外辅材安装核价 | ¥929 | user_category_confirmed_site_and_route_pending | [品牌页面](https://www.midea.cn/64/10000000004006931264823.html) |
| [ ] | COST-160-05 | 燃气热水器 | 美的 JSQ30-MK6 | 天然气12T、16升，增压水伺服，变频恒温；官方参数标注适用一厨二卫，产品尺寸约530×335×176毫米 | ¥1,399 | user_category_confirmed_site_and_route_pending | [品牌页面](https://www.midea.cn/64/1000000000400693406861.html) |
| [ ] | COST-160-05 | 燃气热水器 | 海尔 KL7PRO（静音王） | 天然气12T、16升，水伺服恒温+增压+静音；京东活动页观察区间约 2,444–2,612（业主侧检索转述，下单前须一手复核南宁到手价与安装边界）；业主价格线：≤2,500 直接买 / 2,500–2,800 正常 / >3,000 换 JM6S/JM6C | ¥2,600 | owner_selected_site_pending_price_recheck | [品牌页面](https://pro.m.jd.com/mall/active/3ZbAE5pGUJmYNgfwdtDfspEfdLqR/index.html) |
| [ ] | COST-160-08 | 微蒸烤一体机 | 美的 GC5（TR850E-TSBC00） | 55L 嵌入式，微波+蒸+烤+空气炸四合一；变频微波、双孔直喷蒸汽、上下管+热风；额定功率 3200W；机身 595×565×454mm（嵌位须 600 宽高柜段并预留散热缝，电气 16A 专用回路） | ¥4,199 | owner_selected_niche_circuit_and_competitive_quote_pending | [品牌页面](https://www.midea.cn/22/1000000000400742548405.html) |

- [ ] 按目标规格筛选的家电候选公开参考价下限 ¥10,924 已与一期家电预算 ¥16,099 对账，安装和辅材缺口未被隐藏。


## 硬装询价轮次核对

- [ ] 轮次价格已按价格类型分列，quoted_sheet 之外的 owner_budget_pool / cap / candidate 未被当作合同承诺价。
- [ ] 轮次目标超过父包计划额的工作包已取得资金来源或业主书面批准；未批准前不得动用硬装预备金。
- [ ] 轮次记录与 COST 组件一一对应；瓦工与防水辅材、浴霸凉霸归属、通用五金等重复计费项已去重。
- [ ] 轮次记录进入锁定时已补 locked_cny、contract_ref 与 evidence_path，历史轮次只追加不覆盖。

| 勾选 | 轮次记录 | 项目 | 归属工作包 | 轮次目标 | 轮次当前价 | 价格类型 | 状态 |
|---|---|---|---|---:|---:|---|---|
| [ ] | QR-2026-10-03-01 | 拆改、砌墙、修补 | PKG-020 | ¥3,000 | 待报价/待算量 | candidate | pending_quote |
| [ ] | QR-2026-10-03-02 | 水电改造（强弱电+给排水+墙排） | PKG-040 | ¥12,000 | 待报价/待算量 | candidate | pending_quote |
| [ ] | QR-2026-10-03-03 | 两卫/阳台防水+闭水 | PKG-050 | ¥3,000 | 待报价/待算量 | candidate | pending_quote |
| [ ] | QR-2026-10-03-04 | 全屋瓷砖主材（诺贝尔方向） | PKG-060 | ¥20,000 | ¥20,000 | cap | pending_store_quote |
| [ ] | QR-2026-10-03-05 | 瓦工人工/复杂铺贴/增项预算池 | PKG-060 | ¥18,500 | ¥18,500 | owner_budget_pool | budget_pool_confirmed_quote_pending |
| [ ] | QR-2026-10-03-06 | 水泥砂/瓷砖胶/背胶等辅材 | PKG-060 | ¥4,000 | 待报价/待算量 | candidate | pending_quote |
| [ ] | QR-2026-10-03-07 | 瓷砖美缝 | PKG-130 | ¥4,500 | 待报价/待算量 | candidate | pending_quote |
| [ ] | QR-2026-10-03-08 | 厨卫铝扣板+收边+2浴霸+凉霸+灯 | PKG-070 | ¥9,100 | ¥9,537 | quoted_sheet | quoted_pending_optimization |
| [ ] | QR-2026-10-03-09 | 石膏板吊顶+空调边吊+窗帘盒 | PKG-070 | ¥13,500 | 待报价/待算量 | candidate | pending_quote |
| [ ] | QR-2026-10-03-10 | 墙顶面基层+腻子+底漆+面漆 | PKG-080 | ¥11,000 | 待报价/待算量 | candidate | pending_quote |
| [ ] | QR-2026-10-03-11 | 卫生间门×2（极窄框+长虹/油砂） | PKG-090 | ¥2,800 | 待报价/待算量 | candidate | pending_quote |
| [ ] | QR-2026-10-03-12 | 室内木门×4 | PKG-090 | ¥6,000 | 待报价/待算量 | candidate | pending_quote |
| [ ] | QR-2026-10-03-13 | 踢脚线/门口/零星收口 | PKG-135 | ¥2,000 | 待报价/待算量 | candidate | pending_decision |
| [ ] | QR-2026-10-03-14 | 九牧智能马桶 ZS690P ×2 | PKG-100 | ¥4,826 | ¥4,826 | candidate | owner_selected_pending_verification |
| [ ] | QR-2026-10-03-15 | 恒温花洒×2 | PKG-100 | ¥2,600 | 待报价/待算量 | candidate | pending_quote |
| [ ] | QR-2026-10-03-16 | 浴室柜台盆/镜柜×2 | PKG-100 | ¥6,000 | ¥6,000 | candidate | pending_quote |
| [ ] | QR-2026-10-03-17 | 浴室柜龙头+下水器+角阀软管 | PKG-100 | ¥1,200 | 待报价/待算量 | candidate | pending_quote |
| [ ] | QR-2026-10-03-18 | 主卫固定淋浴玻璃1处 + 客卫三联动门1樘 | PKG-100 | ¥1,800 | 待报价/待算量 | candidate | pending_quote |
| [ ] | QR-2026-10-03-19 | 地漏/角阀/毛巾架等通用五金 | PKG-100 | ¥1,500 | 待报价/待算量 | candidate | pending_quote |
| [ ] | QR-2026-10-03-20 | 橱柜+PET柜门+20mm浅色石英石 | PKG-110 | ¥12,000 | 待报价/待算量 | candidate | pending_quote |
| [ ] | QR-2026-10-03-21 | 水槽+厨房龙头 | PKG-110 | ¥1,500 | 待报价/待算量 | candidate | pending_quote |
| [ ] | QR-2026-10-03-22 | 开关插座 | PKG-125 | ¥2,500 | 待报价/待算量 | candidate | pending_quote |
| [ ] | QR-2026-10-03-23 | 基础灯具 | PKG-120 | ¥3,000 | 待报价/待算量 | candidate | pending_quote |
| [ ] | QR-2026-10-03-24 | 美的领航者四代 一拖六 200外机 | PKG-030 | ¥36,000 | ¥36,000 | candidate | locked |
| [ ] | QR-2026-10-03-25 | 成品保护/垃圾清运/零星孔洞修补 | PKG-010 | ¥2,500 | 待报价/待算量 | candidate | pending_breakdown |
| [ ] | QR-2026-10-03-26 | 衣柜/玄关柜/其他固定柜体（扩展硬装） | PKG-150 | ¥18,000 | 待报价/待算量 | candidate | pending_decision |
| [ ] | QR-2026-10-05-01 | 米家智能浴霸P1人感版×2（MJZNYBN02AZM，2026-12-18晚业主定版；原奥普S2-Air作废） | PKG-100 | ¥1,959 | ¥1,958.4 | candidate | pending_decision |

<a id="pkg-000"></a>
## PKG-000｜设计、量房与开工准备

- 通俗说明：交房前可先做有据可查的初版设计预演和现场资料准备；交房后再量房、回填配置、冻结专业图纸、同范围报价并签约。预演检查通过不代表具备施工放线或采购条件。
- 预算：¥8,000；合同：—；已付：¥0；预测：—
- 依赖：无；就绪：`blocked`；执行：`not_started`
- 责任角色：业主、拆改师傅、水电师傅、空调商；付款门槛：`GATE-000-COMPLETE`
- 当前付款门槛状态：`pending`
- 阻塞项：BLK-HANDOVER、BLK-STRUCTURE、BLK-HVAC-DEEPENING、BLK-GAS-DOOR、BLK-SURVEY-DATA-FREEZE

### 关联项目数据

| 数据文件 | 本工作包引用范围 | 映射状态 |
|---|---|---|
| [config/layout/model-geometry.yaml](../../config/layout/model-geometry.yaml) | all=true | project_scope |
| 现场待测数据：跑 `npm run docs:generate-pending-view` 生成待决视图；权威在 config 各对象自己的 `status`/`blocker` 字段与 `config/open-items.yaml`（原量房手账已于 S2-B 退场） | 按各项影响、状态和触发条件闭环 | site ledger |

当前项目数据指纹：`sha256:5698d43834cdd29d4301b19e5e5d1a4f4a52984cfa641afad5550055a9661f2e`。记录检查通过时，将此指纹与检查标准指纹写入审计记录；任何输入变化都会把旧通过记录标为 stale。


### 预算拆分核对

| 勾选 | 优先级 | 费用ID | 独立费用项 | 包含内容 | 数量或计价依据 | 当前金额 | 状态 |
|---|---|---|---|---|---|---:|---|
| [ ] | — | COST-000-01 | 交房查验与现场量房 | 检查交付问题并测量房间、梁柱、门窗和设备位置 | 服务范围待报价 | 待报价/待算量 | quote_pending |
| [ ] | — | COST-000-02 | 全套施工图设计 | 平面、拆改、地面、吊顶、灯位、水电、给排水、立面和节点图 | 图纸目录待确认 | 待报价/待算量 | quote_pending |
| [ ] | — | COST-000-03 | 空调橱柜柜体等专业协调 | 核对专业厂家图纸并关闭相互冲突 | 服务次数待确认 | 待报价/待算量 | quote_pending |
| [ ] | — | COST-000-04 | 报价比较合同审核和现场交底 | 统一报价范围、检查合同并参加开工交底 | 服务次数待确认 | 待报价/待算量 | quote_pending |

- [ ] 每个费用项均有数量、单价、品牌型号或服务边界；“待报价/待算量”没有被当作0元。
- [ ] 各项报价合计与父工作包合同额一致；重复费用和排除项已标明。

| 勾选 | ID | 级别/节点/执行窗口 | 验收项 | 方法 | 通过标准 | 必需证据 | 检查标准指纹 | 结果/签名/日期 |
|---|---|---|---|---|---|---|---|---|
| [ ] | check_window_paper_per_window | major/引用 | 每扇窗纸片法：A4 纸夹缝关窗后抽，抽不动过、很容易抽出来不过 | 1. 每扇窗逐扇做：把 A4 纸夹在窗扇与框的缝里，关窗锁紧后抽纸。<br>2. 抽不动为过；很容易抽出来为不过，记下哪扇窗、哪个边不过。<br>3. 手感冷风、纸巾飘动、关窗听风声、夜里看缝隙透光只能作辅助感觉，不能单独判过或不过。<br> | 每扇窗 A4 纸夹缝关窗后抽不动；很容易抽出来者记为不过并书面报修 | 每扇窗纸片法照片（纸夹缝位置可辨）、不过的窗扇与边位清单 | `0c785730ba5fb26f88fe1efd004e4e0636aa28a9b80cdbe7f2eae34bf086b8b3` | pending |
| [ ] | check_window_gasket_sealant | major/引用 | 胶条与密封胶：胶条整根连续无断开卷边脱落发硬，框墙缝与框接缝密封胶打满连续无断点开裂 | 1. 目视加手摸逐扇查胶条：整根连续、无断开、无卷边、无脱落、无发硬。<br>2. 查框墙缝与框接缝密封胶：打满、连续、无断点、无开裂；发泡胶填满。<br>3. 推玻璃不晃、开关顺畅、锁点顺畅扣合；锁点没压紧、胶条老化、合页轻微松动是漏风先查的三点，先清灰再慢关窗，手柄明显变紧不要硬掰。<br> | 胶条整根连续无断开卷边脱落发硬；密封胶打满连续无断点开裂；推玻璃不晃、开关与锁点顺畅 | 胶条与密封胶特写照片（断点、卷边、开裂处可辨）、推玻璃与开关锁点检查记录 | `0bbf278794d165fffbfec0d6eef2e6b6677d3d3efaf7554a34457e93c4bc97d8` | pending |
| [ ] | check_window_drain_hole | major/引用 | 排水孔：室内轨道倒少量水看排水孔是否顺畅排出、不往室内漫 | 1. 只在室内轨道倒少量水，看排水孔是否顺畅排出、不往室内漫。<br>2. 不往窗外倒水，不探身窗外。<br> | 室内轨道少量水经排水孔顺畅排出，不往室内漫 | 排水孔排水照片（轨道水位与排水口可辨） | `ff3b6623afb318ee612717a8e01b21a002a6fb3edcc3052b87622e4c5dc8225d` | pending |
| [ ] | check_window_lowe_doc | major/引用 | Low-E 验收：看纸 + 打火机法 + 外观密封 + 安装 | 1. 看纸：型号、厚度、中空层、单双银、U 值、SHGC 与检测报告、钢化 3C 对得上；型号、单双银、膜面位置、检测报告等细节未核实前不得记为已证实。<br>2. 打火机法：4 个倒影中异色者为膜面；南方第 2 个对，第 1、第 4 个为膜外露错；打火机须远离窗帘等易燃物。<br>3. 外观密封与安装：外观无破损、密封完好、安装牢固。<br> | 纸面参数与检测报告、钢化 3C 对得上；膜面在第 2 面；外观密封与安装无缺陷 | Low-E 检测报告与钢化 3C 照片、打火机法倒影照片（异色倒影位置可辨） | `9302e0e9ca1cd9e064cfc653f9713b98da53c9447d6c06f8d96f4e7e1f1c2ea6` | pending |
| [ ] | check_window_rain_recheck | major/引用 | 雨后复查：雨天绕窗看渗漏、水渍 | 1. 雨后绕每扇窗看渗漏、水渍，记下哪扇窗、哪个部位。<br>2. 有渗漏先拍照留证，再走书面报修，不自行探身窗外补胶。<br> | 雨后每扇窗无渗漏、无水渍；有渗漏者拍照留证并书面报修 | 雨后绕窗复查照片（渗漏与水渍部位可辨） | `24b562f3a3c40da73ed6916fe481ddf7ae5369909d951d69b45fd7a09366f601` | pending |
| [ ] | check_window_external_issue_report | major/引用 | 外侧问题书面报开发商或物业，不探身窗外 | 1. 外侧项（外侧防水胶打满、隔热条标记等）只作记录，不得探身窗外补胶、不得往窗外倒水。<br>2. 外侧问题书面报开发商或物业，留书面回复；口头承诺不算证据。<br>3. 隔热条 PA66GF25 标记只作单篇记录，不能当所有窗通用要求。<br> | 外侧问题均有书面报修记录与书面回复；无探身窗外作业 | 外侧问题书面报修单与书面回复 | `9bb012cc1e6b047d1007e9b2afce395dcdcf95592e3a758ba420e82f26263fb9` | pending |
| [ ] | SCH-000-PRE-01 | major/pre_handover_design/可在 blocked 中推进，仅预演不放施工 | 建立交房前初版设计基线（仅预演，不作施工图） | 只使用当前权威配置、已有DEC和可追溯证据；逐项标记 confirmed、inferred、site_pending 或 user_decision。可并行比较平面、家具、吊顶/HVAC、照明和机电方案；尺寸依赖梁位、立管或现场净空的部分保留选项，不猜坐标或最终接口。 | 初版基线写清目标、优先级、采用的事实及来源、未决现场变量、备选路径、什么实测结果会反转当前方案；明确标注“不可施工/不可放线/不可下单”。 | preliminary_design_baseline、fact_and_decision_register、reversal_conditions | `1e5d47e5584b647bf74d02611bd43da01c914158be199fe9ad90b115d1212d9e` | pending |
| [ ] | SCH-000-PRE-02 | major/pre_handover_site_prep/可在 blocked 中推进，仅预演不放施工 | 整理交房量房路线和现场资料责任表 | 按 原量房台账（已退场） 的编号把任务分为量房当日实测、深化冻结前关闭、下单前核验、供应商资料待补和业主决策；每项标出负责人、输入工具/资料、照片/记录方式、影响工作包与触发点。 | 影响下一步水电、空调、结构和柜体接口的项目能按房间和现场路线执行；不能当日解决的项目有 owner、触发条件和保持 blocked 的工作包；本检查通过不关闭任何 site_pending blocker。 | survey_route、survey_record_template、site_data_owner_trigger_register | `55698bdc279c5cc100e929ad41f37b2b830bfce096f942fae99ca94a21b65c67` | pending |
| [ ] | SCH-000-01 | critical/handover_survey/阻塞解除后 | 交房查验和现场量房完成 | 按 原量房台账（已退场） 逐房走查并按顺序记录：①交房缺陷和现场保护边界；②房间净长宽、对角线、墙厚、门窗及开启方向；③梁柱、梁底、结构墙和可打孔边界；④强弱电箱、给排水、燃气表、排烟道、沉箱和外机平台；⑤家具家电接口、吊顶净空和检修条件。每条记录对应稳定编号、实测值/单位、测量人、日期、照片编号与精度；邻户或模型推断值不得写成实测。 | 形成逐房测量记录和可定位照片索引；交房缺陷有责任方与处理状态；未能实测的项目保留原状态并登记负责人和触发条件。 | handover_defect_record、measurement_record、site_photo_index | `6c5f7997780bfdbeb203e52352b1888abca33659146b8ede598684422a124765` | pending |
| [ ] | SCH-000-04 | critical/data_backfill/阻塞解除后 | 量房结果回填到项目权威配置并完成一致性复核 | 先更新几何、结构、家具和机电权威配置，再同步 house.yaml 镜像字段与 pending-site-data.md 状态；运行适用的 layout、MEP、家具、facts 与 schedule 检查。任何影响吊顶、空调或水电放位的数据未解决时，维持对应 blocker。 | 实测事实有来源和照片索引，模型推断没有被误标为 measured；影响当前施工的数据已实测或显式豁免；其他待决项有 owner、触发条件和下一步。 | updated_authority_config_refs、verification_report、updated_site_data_ledger、open_issue_register | `3c224678409bc46e7537ea6f62b4fb2b6e580fabe4ebf48a460c8ff15bbabfa4` | pending |
| [ ] | SCH-000-02 | critical/design_freeze/阻塞解除后 | 施工图与专业深化完成会审 | 业主、设计、施工、水电、空调和橱柜方逐版核对拆改、吊顶标高、灯位、回路、给排水、冷凝水、风口/检修口、柜体和家电接口；记录设计图编号、版本、日期及逐项冲突责任人。 | 施工图和专业深化图有一致的冻结版本；影响近期工序的冲突已关闭；剩余 site_pending 项有负责人、触发节点和停工边界。 | signed_drawing_set、coordination_record、closed_conflict_register | `bc16446084e9983ec1712c72e293da433329aca2f050f5eb236698a631053d2c` | pending |
| [ ] | SCH-000-03 | critical/payment/阻塞解除后 | 报价和合同口径完整 | 比较至少三份同口径报价并核对数量、单价、辅材、安装、损耗、增项和付款节点 | 一期承诺额不超过总控且预备金未打包给任何一包师傅/供应商 | quote_comparison、signed_contract、owner_budget_approval_if_overrun | `7f8b28897b87e6c6f6858ec964909b732b00ce39f2b9c6a6d936408cccd77f8c` | pending |

- [ ] 决策门禁：1 项检查被 1 个未拍板决策阻塞（D16 Low-E 膜面表述 → check_window_lowe_doc）；阻塞期间不得判 passed，付款门槛保持 pending，登记表见 config/decision-gates.yaml。

- [ ] 所有 critical 检查通过；失败项已有整改和复验记录。
- [ ] 必需证据路径已登记且文件可打开。
- [ ] 付款门槛 `GATE-000-COMPLETE` 已由责任人确认。

<a id="pkg-005"></a>
## PKG-005｜物业装修手续与物业收费

- 通俗说明：向物业提交装修申请，确认施工时间、人员进出、公区使用、垃圾清运和禁止施工事项；所有收费按物业票据记录，可退押金与实际消费分开记账。
- 预算：¥3,000；合同：—；已付：¥5,863.03；预测：—
- 依赖：PKG-000；就绪：`blocked`；执行：`not_started`
- 责任角色：业主、物业；付款门槛：`GATE-005-PROPERTY-APPROVED`
- 当前付款门槛状态：`pending`
- 阻塞项：BLK-HANDOVER

### 关联项目数据

| 数据文件 | 本工作包引用范围 | 映射状态 |
|---|---|---|
| [config/layout/model-geometry.yaml](../../config/layout/model-geometry.yaml) | all=true | project_scope |
| 现场待测数据：跑 `npm run docs:generate-pending-view` 生成待决视图；权威在 config 各对象自己的 `status`/`blocker` 字段与 `config/open-items.yaml`（原量房手账已于 S2-B 退场） | 按各项影响、状态和触发条件闭环 | site ledger |

当前项目数据指纹：`sha256:5698d43834cdd29d4301b19e5e5d1a4f4a52984cfa641afad5550055a9661f2e`。记录检查通过时，将此指纹与检查标准指纹写入审计记录；任何输入变化都会把旧通过记录标为 stale。


### 预算拆分核对

| 勾选 | 优先级 | 费用ID | 独立费用项 | 包含内容 | 数量或计价依据 | 当前金额 | 状态 |
|---|---|---|---|---|---|---:|---|
| [ ] | — | COST-005-01 | 物业实际收取且不退还的费用 | 装修管理、垃圾清运、人员证件等费用按物业正式通知逐项登记；2026-12-22 业主明示已付物业垃圾清运费 596.9 元（后续各项目建筑垃圾统一拉到物业堆放点，与拆项内含清运为两笔不同收款方费用，后续师傅不得重复收外运费），计入 PKG-005 paid_cny；2026-12-22 深夜业主补报交房时预交 13 个月物业费 5266.13 元（约 405.09 元每月，房屋持有成本、非硬装），清运费业主一度说 594 元随即更正 596.9 元以 596.9 元为准不重复，其他物业费用暂时没有，PKG-005 paid_cny 合计 5863.03 元已超 planned_cny 3000 元共 2863.03 元显形待业主裁定资金来源 | 以物业收费通知和票据为准 | 待报价/待算量 | notice_pending |
| [ ] | — | COST-005-02 | 可退装修押金的临时现金占用 | 押金不是最终装修成本；2026-12-22 深夜业主明示装修押金 2000 元已交、可退，单列押金占用不计入 PKG-005 paid_cny，退款条件和日期待物业票据补登 | 以物业收费通知为准 | 待报价/待算量 | notice_pending |

- [ ] 每个费用项均有数量、单价、品牌型号或服务边界；“待报价/待算量”没有被当作0元。
- [ ] 各项报价合计与父工作包合同额一致；重复费用和排除项已标明。

| 勾选 | ID | 级别/节点/执行窗口 | 验收项 | 方法 | 通过标准 | 必需证据 | 检查标准指纹 | 结果/签名/日期 |
|---|---|---|---|---|---|---|---|---|
| [ ] | SCH-005-01 | critical/before_start/阻塞解除后 | 物业允许装修施工 | 提交物业要求的装修申请、施工图、施工单位和人员资料，核对允许施工时间及禁止事项 | 已取得物业允许进场施工的书面或系统记录 | property_approval | `f466d55dbb93a7afd8bf6853d659d7d9307bcc9a034eb8a80484762236e357c9` | pending |
| [ ] | SCH-005-02 | major/payment/阻塞解除后 | 物业收费和可退押金分开登记 | 逐张核对装修管理费、垃圾清运费、出入证费用和装修押金票据 | 每笔费用有票据；可退押金单独标记退款条件和预计退款时间 | fee_receipts、refundable_deposit_register | `196edcd23b08fa16e263e3f7dc3e13b114646b257b967ed1167061200967a134` | pending |

- [ ] 所有 critical 检查通过；失败项已有整改和复验记录。
- [ ] 必需证据路径已登记且文件可打开。
- [ ] 付款门槛 `GATE-005-PROPERTY-APPROVED` 已由责任人确认。

<a id="pkg-010"></a>
## PKG-010｜施工现场保护与施工位置标记

- 通俗说明：拆改师傅进场后先保护电梯、公区、入户门、窗户和已有成品——其中全屋玻璃在拆改前贴PE保护膜防切门洞水泥浆溅射划伤、智能锁包覆——再把图纸上的墙体、门洞、柜体、水电、空调和吊顶位置标到现场；各方核对无误后才开始拆改。该项暂列0元，优先要求包含在施工合同中。
- 预算：¥0；合同：¥1,600；已付：¥1,600；预测：—
- 依赖：PKG-005；就绪：`blocked`；执行：`not_started`
- 责任角色：拆改师傅、业主；付款门槛：`GATE-010-SITE-READY`
- 当前付款门槛状态：`pending`
- 阻塞项：BLK-HANDOVER

### 关联项目数据

| 数据文件 | 本工作包引用范围 | 映射状态 |
|---|---|---|
| [config/layout/model-geometry.yaml](../../config/layout/model-geometry.yaml) | all=true | project_scope |
| 现场待测数据：跑 `npm run docs:generate-pending-view` 生成待决视图；权威在 config 各对象自己的 `status`/`blocker` 字段与 `config/open-items.yaml`（原量房手账已于 S2-B 退场） | 按各项影响、状态和触发条件闭环 | site ledger |

当前项目数据指纹：`sha256:5698d43834cdd29d4301b19e5e5d1a4f4a52984cfa641afad5550055a9661f2e`。记录检查通过时，将此指纹与检查标准指纹写入审计记录；任何输入变化都会把旧通过记录标为 stale。


| 勾选 | ID | 级别/节点/执行窗口 | 验收项 | 方法 | 通过标准 | 必需证据 | 检查标准指纹 | 结果/签名/日期 |
|---|---|---|---|---|---|---|---|---|
| [ ] | SCH-010-01 | critical/before_start/阻塞解除后 | 公区、入户门、窗户和已有成品完成保护 | 逐处检查保护膜、保护板和护角是否连续、牢固，搬运通道和易碰位置是否覆盖；全屋玻璃PE保护膜（防水泥浆溅射划伤的临时保护膜，非隔热膜）与智能锁包覆逐处核对 | 施工及搬运可能接触的位置均已保护，无明显裸露、松脱或影响消防通行的情况；全屋玻璃PE保护膜与智能锁包覆完整、无裸露 | site_protection_photos | `b8eeb55815165b7f6689405ef81ea8766b5936a29ead5faa818510ca339dc3b0` | pending |
| [ ] | SCH-010-02 | major/before_start/阻塞解除后 | 图纸上的施工位置已经标到现场并共同核对 | 逐房核对新墙、门洞、柜体、水电点位、空调内机、送回风口、检修口和吊顶边界的现场标记 | 关键位置和尺寸与确认图纸一致，业主和拆改师傅完成现场交底签认 | setting_out_photos、signed_site_brief | `9fb2926d2d7b729aaa9db7a923b86d0cf7c08c101ea000af8caf369c85ac802c` | pending |

- [ ] 所有 critical 检查通过；失败项已有整改和复验记录。
- [ ] 必需证据路径已登记且文件可打开。
- [ ] 付款门槛 `GATE-010-SITE-READY` 已由责任人确认。

<a id="pkg-020"></a>
## PKG-020｜拆改、墙体新建与清运

- 通俗说明：按确认图纸拆除允许拆除的墙体或构件，新建隔墙和门洞，并把施工垃圾运走；任何墙体性质未确认时都不能先拆再说。2026-12-15 起热水器迁生活阳台西墙，本包含其 2 个穿墙孔（热水共段 φ40 @h0.18、回水 φ32 @h0.35，均 w_balc_south 东段）的开孔、套管、封堵与修补，须先完成结构会签；排烟/冷水/燃气均不穿墙（排烟出北平台上方、冷水与插座专线走阳台门洞地面过线）。参考同户型半包实付（拆砌人工6,000元+物业垃圾清运1,059元），本包由5,000元上调至7,000元，差额2,000元经业主批准从未分配额度划拨。
- 预算：¥7,000；合同：¥9,274；已付：¥8,874；预测：—
- 依赖：PKG-010；就绪：`blocked`；执行：`not_started`
- 责任角色：拆改师傅、业主；付款门槛：`GATE-020-COMPLETE`
- 当前付款门槛状态：`pending`
- 阻塞项：BLK-STRUCTURE

### 关联项目数据

| 数据文件 | 本工作包引用范围 | 映射状态 |
|---|---|---|
| [config/layout/model-geometry.yaml](../../config/layout/model-geometry.yaml) | collections=walls,openings | mapped |

当前项目数据指纹：`sha256:6941aa8f8e66a896d87b1fc3af78ad4d6589edd963da1c2a16c244eb750b077d`。记录检查通过时，将此指纹与检查标准指纹写入审计记录；任何输入变化都会把旧通过记录标为 stale。


### 预算拆分核对

| 勾选 | 优先级 | 费用ID | 独立费用项 | 包含内容 | 数量或计价依据 | 当前金额 | 状态 |
|---|---|---|---|---|---|---:|---|
| [ ] | — | COST-020-01 | 拆除施工人工 | 只拆除图纸允许拆除的墙体或构件 | 按拆改图工程量报价 | 待报价/待算量 | quote_pending |
| [ ] | — | COST-020-02 | 新建墙体和门洞处理 | 包含砌墙材料人工、需要的门洞顶部加固构件（2026-12-10 软装/西墙不做回填：客厅西墙100mm厚度台阶填平已取消，不再报价）；含客卫淋浴区 0.455×0.20×2.50 到顶砌体柱（柱内壁龛空腔，2026-12-14） | 按长度面积和门洞数量报价；客卫砌体柱多砌段约 0.2275m³（未扣空腔）单独列项 | 待报价/待算量 | quote_pending |
| [ ] | — | COST-020-03 | 室内装袋搬运和建渣外运 | 从室内装袋搬至物业指定点并按规定清运 | 按车次或合同包干报价 | 待报价/待算量 | quote_pending |
| [ ] | — | COST-020-04 | 物业垃圾清运费核重 | 如果物业3000元收费中已含垃圾费，本项不得重复支付 | 以物业票据和施工合同核对 | 待报价/待算量 | duplication_check_required |
| [ ] | — | COST-020-05 | 热水器穿墙开孔、套管封堵与洞口修补 | 生活阳台南墙 w_balc_south 东段上 2 个物理孔（热水共段 φ40 @h0.18、回水 φ32 @h0.35，穿点 (7.20,1.3575)）；排烟/冷水/燃气均不穿墙（排烟出北平台上方、冷水与插座专线走阳台门洞地面过线），不开拆改孔；含机械开孔、套管、防火/防水密封、两侧洞口修补与垃圾清运。燃气管改造本身仍由燃气公司按 COST-040-09 结算。 | 2 孔，数量由 config/mep-hvac-coordination.yaml alteration_penetrations 派生（takeoff.devices.alterationPenetrations）；现场有可用预留孔时逐孔核减 | 待报价/待算量 | quote_pending |

- [ ] 每个费用项均有数量、单价、品牌型号或服务边界；“待报价/待算量”没有被当作0元。
- [ ] 各项报价合计与父工作包合同额一致；重复费用和排除项已标明。

| 勾选 | ID | 级别/节点/执行窗口 | 验收项 | 方法 | 通过标准 | 必需证据 | 检查标准指纹 | 结果/签名/日期 |
|---|---|---|---|---|---|---|---|---|
| [ ] | check_demo_wall | critical/引用 | 拆除范围核对 | 对照拆墙图，用卷尺量拆除边界。<br>重点检查：是否多拆了不该拆的墙，尤其是承重墙。<br> | 拆除范围与图纸一致，误差 < 5cm | 照片或检测记录 | `b71fdf1561c666134a0d7bdfb529bcbffe91e78beaf7cb5ecd3cfaa4e1844b3c` | pending |
| [ ] | check_demo_structure | critical/引用 | 梁柱状况检查 | 拆完后检查裸露的梁、柱、楼板是否有裂缝或损伤 | 无结构性裂缝，钢筋无锈蚀 | 照片或检测记录 | `9bb920c5325dba0844b044690db91c7445ae829172e01ab097c030d0296c7e7f` | pending |
| [ ] | SCH-020-01 | major/completion/阻塞解除后 | 新建墙体、门洞和现场清运完成 | 对照拆改图检查墙体位置、垂直平整、门洞尺寸、过梁及建渣清运 | 尺寸满足确认图纸且现场无遗留建渣 | measurement_record、completion_photos | `28b94a362410f6e1228509511d92ac3ae10182bbb26c0933d2eee4062eb0a119` | pending |
| [ ] | SCH-020-03 | critical/before_covering/阻塞解除后 | 热水器 2 个穿墙孔、套管与封堵完成 | 对照 3D/孔位登记核对 w_balc_south 东段热水共段 φ40 @h0.18 与回水 φ32 @h0.35 两个套管孔的位置、标高、孔径；检查套管固定、防火/防水密封和两侧洞口修补。燃气管延长路由与是否穿墙、排烟出口方案待燃气公司/厂家书面方案，交底补验（不穿墙项不按拆改孔验收） | 2 个物理孔均与会签位置一致，热水共段孔未按两条路线重复开凿；套管与封堵连续可靠，洞口恢复完成，无外露钢筋/开裂/渗水隐患；排烟出口方案（厂家/物业书面）与燃气管延长方案（燃气公司书面）到手后补验 | structure_approval、setting_out_photos、sleeve_and_seal_photos、repair_completion_photos、gas_company_confirmation | `46361cc2f4af9070aa9af06b50149076fd7b790225f70c422fc1a6a8e8d6dfbf` | pending |

- [ ] 所有 critical 检查通过；失败项已有整改和复验记录。
- [ ] 必需证据路径已登记且文件可打开。
- [ ] 付款门槛 `GATE-020-COMPLETE` 已由责任人确认。

<a id="pkg-030"></a>
## PKG-030｜中央空调第一次安装

- 通俗说明：在吊顶封闭前安装空调室内机、铜管、保温层、冷凝水排水管、风管和控制线，并完成压力保持、排水和检修空间检查。
- 预算：¥36,000；合同：¥36,000；已付：¥25,914；预测：—
- 依赖：PKG-020；就绪：`blocked`；执行：`not_started`
- 责任角色：空调商、业主、水电师傅；付款门槛：`GATE-030-FIRST-FIX`
- 当前付款门槛状态：`pending`
- 阻塞项：BLK-STRUCTURE、BLK-HVAC-DEEPENING、BLK-MEP-INTERFACE-FREEZE、BLK-SURVEY-DATA-FREEZE

### 关联项目数据

| 数据文件 | 本工作包引用范围 | 映射状态 |
|---|---|---|
| [config/hvac.yaml](../../config/hvac.yaml) | plan_ids=A2 | partial |
| [config/mep-hvac-coordination.yaml](../../config/mep-hvac-coordination.yaml) | layers=refrigerant,condensate,supply_air,return_air | partial |
| [config/electrical.yaml](../../config/electrical.yaml) | ids=sock_living_ac,sock_dining_ac,sock_master_ac,sock_parent_ac,sock_child_ac,sock_study_ac,sock_vrf_outdoor_a2,ac_panel_living,ac_panel_dining,ac_panel_master,ac_panel_parent,ac_panel_child,ac_panel_study | partial |
| 现场待测数据：跑 `npm run docs:generate-pending-view` 生成待决视图；权威在 config 各对象自己的 `status`/`blocker` 字段与 `config/open-items.yaml`（原量房手账已于 S2-B 退场） | 按各项影响、状态和触发条件闭环 | site ledger |

当前项目数据指纹：`sha256:b9c96212dcca13ee91c11444172f0aa6fd7d976e4f4b400764c70a577afb1ec0`。记录检查通过时，将此指纹与检查标准指纹写入审计记录；任何输入变化都会把旧通过记录标为 stale。


### 预算拆分核对

| 勾选 | 优先级 | 费用ID | 独立费用项 | 包含内容 | 数量或计价依据 | 当前金额 | 状态 |
|---|---|---|---|---|---|---:|---|
| [ ] | — | COST-030-01 | 室外机和六台室内机 | 逐台写明品牌型号制冷量和保修 | 室外机1台加室内机6台 | 待报价/待算量 | contract_scope_pending |
| [ ] | — | COST-030-02 | 铜管保温冷凝水管和风管 | 写明基础包含长度和超长部分单价。‖ DEC-2026-10-04-R1/R2 核清：合同附件确认 **风口加长 100 元/米、复合风管、税均不含于 36,000**；冷媒管免费额度按同小区口径主铜管 ≤10m / 支管 ≤7m，本户实测主铜管 ≈9.8m 在内、仅书房支管 7.70m 超 0.7m（可忽略）。风管长度取决于餐区出风口是否西移避人——该措施已降为条件性（加长费 ≤1~2 百元才做），故本项金额须按最终风口布置图核定 | 按现场深化图实测与最终风口布置图 | 待报价/待算量 | site_measurement_pending |
| [ ] | — | COST-030-03 | 支架打孔风口和控制器 | 写明数量材质规格以及是否含安装 | 按深化图统计 | 待报价/待算量 | quote_pending |
| [ ] | — | COST-030-04 | 第一次安装人工 | 吊顶封闭前安装内机和全部隐藏管线并完成测试 | 1次 | 待报价/待算量 | quote_pending |
| [ ] | — | COST-030-05 | 第二次安装和系统调试 | 安装风口控制器并完成抽真空开机和整体调试，不是免费项目 | 1次 | 待报价/待算量 | quote_pending |
| [ ] | — | COST-030-06 | 运输高空或超长管等可能增加费用 | 必须在合同中写明触发条件和单价 | 待现场确认 | 待报价/待算量 | risk_pending |
| [ ] | — | COST-030-07 | 六台空调线控器本体（型号/芯数/对码责任） | 业主 2026-10-12 口述「中央空调包含线控器」→路径 A（含在 36,000 内、增量 ¥0），路径 B 门店单买 ¥1,350–2,700 / C 业主自购 ¥900–1,800 退为后备。口述只闭「谁付钱」，四项仍开：① 型号必须 KJRF-90RT/MW（双出风专用彩屏）——90F1 是三代款、90E4 是二代玲珑/GC 款、KJR-90W/BK 是电商专供风管机款，错配驱动不了 /P-SS 双出风摆风与泵相关功能；② 数量 6 只（电商套装规律「线控器数=内机数」，但本户是经销商合同非电商一价全包含套装，不能直接套用）；③ 安装对码责任与是否另收费；④ 控制线芯数（同族 2/4/5 芯三种）——封槽后不可逆的唯一一项，config 已按「86 底盒+信号线管」预留但未定芯数。闭环句：「¥36,000 含 KJRF-90RT/MW ×6，控制线 × 芯，安装对码不再收费」，须合同附件或微信文字。3D 面板正式关闭（RFQ 第 53 行已把 /P-SS 与 3D 面板列为互斥可选项且已选 /P-SS，尺寸分级证据自相矛盾，客厅 71/餐厅 42 无明确型号）；第三方 86 盒面板/VRF 网关排除（无美的官方协议开放证据，结构性丢双出风与水泵控制、责任拆三方） | 6 只；型号与芯数待门店书面确认 | 待报价/待算量 | vendor_written_confirmation_pending |

- [ ] 每个费用项均有数量、单价、品牌型号或服务边界；“待报价/待算量”没有被当作0元。
- [ ] 各项报价合计与父工作包合同额一致；重复费用和排除项已标明。

| 勾选 | ID | 级别/节点/执行窗口 | 验收项 | 方法 | 通过标准 | 必需证据 | 检查标准指纹 | 结果/签名/日期 |
|---|---|---|---|---|---|---|---|---|
| [ ] | check_hvac_weld | critical/引用 | 铜管焊接质量 | 检查焊接处有无氧化、砂眼 | 充氮焊接，无氧化皮 | 照片或检测记录 | `a79e99f99c6a177228d80945633116ab4877bc1434b3c960706f0a1e6bb7c355` | pending |
| [ ] | check_hvac_pipe_size | critical/引用 | 分歧器至内机铜管管径核对 | 1. 厂家深化图须列出每台内机（客厅 71T2、餐厅 42T2、主卧 56T2、书房/儿童房/客房 28T2）的气管/液管管径与分歧器型号对应表；无表不得开工。<br>2. 安装时按表逐台核对分歧器出口到六台内机的气管、液管外径（卡尺实测或管体标识），与表不符不得焊接。<br>3. 分歧器方向按厂家图核对，以厂家要求为准；图未标明方向则本项保持 pending，不得凭管径记录勾过。<br> | 六台内机气管/液管外径与厂家配管表逐台一致；分歧器方向符合厂家要求 | 厂家配管表照片或截图（每台内机气管/液管管径可辨）、逐台管径核对记录（气管/液管外径可辨）、厂家图中分歧器方向要求可辨（以厂家图为准；图未标明方向则本项保持 pending，不得凭管径记录勾过） | `564aff606046ddfbd7b8971dbef2ed50ce646b5c7046bc03f12b0b19848e17b5` | pending |
| [ ] | check_hvac_pressure_hold | critical/引用 | 冷媒管氮气保压检漏 | 1. 按厂家安装手册的保压压力与保压时长，向冷媒管路充氮保压；保压前记录压力表读数与环境温度。<br>2. 保压结束复核压力（须按温度修正读数），压降超过厂家允许值或发现泄漏点，不得抽真空，查漏修复后重新保压。<br>3. 保压记录须写明起止时间、压力、温度，由安装方、业主、美的厂家代表三方签认。<br> | 保压压力与时长符合厂家手册；修正后压降在厂家允许范围内，无泄漏 | 保压记录照片（压力表读数、起止时间可辨）、由安装方、业主、美的厂家代表三方签认的保压记录、厂家安装手册保压页照片或截图（保压压力、时长、允许压降可辨） | `af35ad3efc9db3df246dfcd04527b2a6785e41568837459e9bd9795e83bbe826` | pending |
| [ ] | check_hvac_insulation | major/引用 | 冷媒铜管保温 | 1. 按厂家/合同约定的保温厚度与做法逐段核查：气管、液管分别保温，不得共用一根保温套管。<br>2. 接头、弯头、阀门、分歧管处包严，无裸露铜管；保温层无破损、无脱落、无缝隙。<br>3. 保温厚度以合同 p2 转录厚度为准（铜管保温膜 φ6.4~19.1mm ≥15mm、φ19.1~31.8mm ≥10mm，转录级，#39 ⑥ 待原件核验），厂家/经销商书面确认有更严要求时从严；无厚度依据不得封板。<br> | 气管、液管分别保温；接头处包严无裸露；保温层完整无破损；保温厚度符合合同 p2（φ6.4~19.1mm ≥15mm、φ19.1~31.8mm ≥10mm，转录级） | 封板前保温照片（接头、分歧管处可辨）、保温厚度实测记录或合同 p2 对照记录 | `04151cd3df2a052384643663d1159fa54ac63d775f8d7b9eaee9525b90863e81` | pending |
| [ ] | check_hvac_wall_thickness | critical/引用 | 冷媒铜管壁厚核对 | 1. 先按合同 p2 辅材表核对，厂家配管表有更严要求时从严；两者缺一不可、无表不得开工。<br>2. 到货与安装时抽查：卡尺实测管端壁厚，或查管材厂家证明/管体标识；低于合同 p2 或厂家要求（取严者）不得使用。<br> | 各管径壁厚符合合同 p2 辅材表（转录级，#39 ⑥ 待原件核验），厂家配管表有更严要求时从严；管材证明或管体标识可查 | 壁厚抽查记录（管径与壁厚实测值可辨）、管材厂家证明或管体标识照片、合同 p2 辅材表对照记录（转录级） | `b168ef670b2432d4cf535b24524604cea97669b946ad73218b9f1fb1348820bf` | pending |
| [ ] | check_hvac_drain | critical/引用 | 冷凝水排水 | 内机注水测试 | 排水通畅无积水 | 照片或检测记录 | `961ae5b708a542ef526c812526f32cd54738825057765acfa2de991dbffb6e2b` | pending |
| [ ] | check_hvac_condensate_before_ceiling | critical/引用 | 封板前冷凝水测试：满水或通水 + 关机回流观察 + 接水盘不积水 | 1. 封板前做冷凝水满水或通水测试：倒水看坡度方向对不对、排气口通不通、倒水后排不排。<br>2. 关机静置后观察是否回流、接水盘是否积水；回流或积水，不得封板。<br>3. 没过先整改坡度或加装单向阀，再复测；不得先封吊顶、后补冷凝水。<br> | 倒水顺畅排出；关机静置后不回流；接水盘不积水 | 封板前冷凝水测试照片（倒水与排水可辨）、关机静置后接水盘照片 | `5839e7ecc412f3961bd706ea20487957b6e74dc47aa72c788b0f6634171ee7a9` | pending |
| [ ] | check_hvac_level | major/引用 | 内机水平度 | 水平尺测量四角 | 误差 < 2mm | 照片或检测记录 | `32369afd8aa62b11910df5c921b705a74a81d67b2578b641398659f9a98ea311` | pending |
| [ ] | check_hvac_outdoor | major/引用 | 外机散热 | 测量外机位通风尺寸 | 百叶通风面积 ≥ 80% | 照片或检测记录 | `14e5f9cfd6a6b470fb56bbac7eb509d8aaca2e85d36ab834d319a12b65c4e94b` | pending |
| [ ] | check_hvac_exhaust_outlet | major/引用 | 两卫浴霸排风管出外墙 φ100 防火止回阀，禁接公共烟道与排水立管 | 1. 两卫浴霸换气模块排风管各自由最短路径出外墙，外墙孔处装 φ100 防火止回阀（带逆止叶片）。<br>2. 排风管严禁接入公共烟道与排水立管：接排水立管会返臭串气，接公共烟道会倒灌并与油烟互相串味。<br>3. 外墙开孔须留物业/外立面审批记录（孔位、孔径、恢复与配色方案），未取得审批不得开孔。<br>4. 管路过墙处套管、坡度向外；软管与阀体连接处抱箍锁紧，不得折扁，不得在内墙折 90° 死弯。<br> | 两处 φ100 防火止回阀安装到位；无接入公共烟道与排水立管；外墙开孔有审批记录 | 排风管路径照片（吊顶内段 + 出墙段）、外墙防火止回阀安装照片（含外立面）、物业/外立面审批记录扫描件 | `1918b9c1d40b632a1979be7b3a1391337c741bbac077abf0c9917f2cdce55923` | pending |
| [ ] | check_bath_heater_p1_install | major/引用 | 两卫米家P1浴霸安装验收（2026-12-18晚定版+通用预留） | 1. 300×600标准开孔，龙骨避让浴霸位、加吊筋承重，主机靠吊筋不靠面板卡扣吊挂。<br>2. 排气管不压机身（人感雷达误触发根源），Φ100/120标准件、止回阀见 check_hvac_exhaust_outlet。<br>3. 面板深盒+面板盒到主机位可抽换穿线管留牵引线贴标签；P1面板220V零火按说明书穿线、强弱电分隔，不预埋带电线头同盒同管；干区备用漫射灯点封盖、门外开关一键可达。<br>4. 封吊顶前逐项拍照：接线端子压紧无松股无裸铜、吊筋、排气管不压机身、面板扣合轻拉验牢；发票/保修登记/安装完成照归档。<br>5. 照明APP设3000K作干区主光（镜柜面光3000K不变）、三挡亮度验通；人感默认关闭，入住先配网再APP开启。<br> | 吊筋承重、排气管不压机身、端子与面板扣合拍照留档、备用灯点封盖、3000K主光验通 | 封顶前端子/吊筋/排气管/面板扣合照片、发票与保修登记 | `83c90c20b1d74104f3d1425fe345c97b579c15b679509df4683a84f0be80a911` | pending |
| [ ] | check_elec_ac_service_access | major/引用 | 六台内机供电硬接线或下引带盖 86 盒（回风检修格栅旁）+ 检修断电位 | 1. 六台内机供电改为硬接线，或从接线位下引至吊顶完成面以下 0.3–0.5m，装带盖 86 盒。<br>2. 86 盒紧邻回风检修格栅，不得在吊顶空腔内盲插，不得被出风口、灯带或柜体遮挡。<br>3. 每台内机就近设检修断电位（与 86 盒同区或与线控面板同侧），断电后能从格栅处伸手触及。<br>4. 吊顶封板前逐台拍照，记录盒位与回风格栅的相对位置；逐台回路编号写入配电箱回路标签。<br> | 六台内机无吊顶空腔内盲插；86 盒在完成面下 0.3–0.5m 且带盖；每台有可及的检修断电位 | 每台内机供电 86 盒与回风格栅相对位置照片（逐台六张）、检修断电位照片、配电箱回路标签与点位对照照片 | `31754e8ee81d3dde0875f10044fab7d02bd0479eaa86894df14a0135a2d1ae37` | pending |
| [ ] | SCH-030-01 | critical/before_covering/阻塞解除后 | 冷媒管保压和记录完整 | 按设备厂家书面工艺进行保压并记录压力、开始时间、结束时间和环境条件 | 厂家工艺要求满足且无可见泄漏；记录经空调商和业主确认 | pressure_test_record、gauge_photos | `27cc5e3ddd9de3d385ff40d3f68ea9166655fd64571db93432f9f37ef029601a` | pending |
| [ ] | SCH-030-02 | critical/before_covering/阻塞解除后 | 冷凝水排放测试完成 | 逐台内机注水，观察坡向、接头、排放点和末端出水 | 排水连续通畅、无倒坡、无积水、无渗漏 | drainage_test_video、concealed_work_photos | `ea5f583626cde43a34237746b9bb9eec6773b6466314bb1d56c7bdb13f40d15a` | pending |
| [ ] | SCH-030-03 | critical/before_covering/阻塞解除后 | 风口、回风路径和检修空间确认 | 现场核对吊顶完成面、风口尺寸、回风路径、检修口及与灯具柜体的关系 | 所有内机可检修，风口与灯具柜门无冲突，相关方签认 | coordination_record、dimensioned_photos | `6ebaaf3bed8ec14495fd7f995343e5157a58f699a14d098fd2b51df784f43f87` | pending |
| [ ] | SCH-030-05 | critical/before_covering/阻塞解除后 | 配电图到手后重划空调内机分组 | 空调商+电工；厂家正式配电图到手后：四间卧室空调内机现合用一路（C16A+漏保，4 点）不拆，<br>按正式配电图按 2+2 或「主卧单独一路」重划供电分组；确认额定负荷、端子与线径要求；<br>厂家图到手前不冻结分组与线径（2026-12-14 业主裁定 ARCH-04：安全隔离考虑，不是省箱位）。<br> | 厂家正式配电图归档；四间卧室分组按 2+2 或主卧单路书面确认；新分组的回路/断路器/点位与配置同步 | circuit_schedule、signed_interface_sheet | `86cd736a5d3c78884efb948e01a0d9d7238bab7cafba59b8e8dba0a73ad7c835` | pending |
| [ ] | SCH-030-06 | critical/before_order/阻塞解除后 | 空调外机出墙点 | 空调商+电工+业主；外机下单/安装前：厂家正式配电图与现场量房确认外机平台侧最终出墙点、<br>硬接线与防水可切断方式（sock_vrf_outdoor_a2 现暂挂厨房侧脸，沿位 0.95、z=-0.365；<br>pending_parameters 第 14 条）；本出墙点确定后回排厨房西墙面板群（AES-Z2-03），<br>按剩余点位统一高度、并成整齐一组，冻结前标「待定，出墙点定了再排」；若厂家最大电流、端子制式或安装方式不同，<br>按正式图升级并重新定义点位 type 与回路口径。<br> | 出墙点、硬接线与防水切断方式书面确认并与模型一致；如需升级回路/点位 type 已同步配置与门禁 | signed_interface_sheet、dimensioned_photos、verification_report | `fea812860350ac2eabeea857ec8e9fd3d0f749b0ccd884eac1c43c2da7bd6db1` | pending |

- [ ] 所有 critical 检查通过；失败项已有整改和复验记录。
- [ ] 必需证据路径已登记且文件可打开。
- [ ] 付款门槛 `GATE-030-FIRST-FIX` 已由责任人确认。

<a id="pkg-040"></a>
## PKG-040｜水电改造

- 通俗说明：根据家具和设备位置铺设电线、网线、给水管、排水管和热水回水管，设置插座、开关及专用电路；封墙封地前必须测试并拍照定位。
- 预算：¥15,000；合同：—；已付：¥0；预测：—
- 依赖：PKG-020；就绪：`blocked`；执行：`not_started`
- 责任角色：水电师傅、空调商、业主；付款门槛：`GATE-040-HIDDEN-WORK`
- 当前付款门槛状态：`pending`
- 阻塞项：BLK-HVAC-DEEPENING、BLK-MEP-INTERFACE-FREEZE、BLK-CABINET-FREEZE-FOR-MEP、BLK-SURVEY-DATA-FREEZE

### 关联项目数据

| 数据文件 | 本工作包引用范围 | 映射状态 |
|---|---|---|
| [config/electrical.yaml](../../config/electrical.yaml) | ids=sock_living_tv,sock_living_tv_east,net_living_east,net_living,sock_living_water,sock_fridge_living,sock_waterbar,sock_living_curtain,sock_living_ac,sock_dining_ac,switch_living_entrance,ac_panel_living,ac_panel_dining,switch_living_corridor,sock_master_bed_l,switch_master_bed_north,switch_master_bed_l,switch_master_door,sock_master_bed_r_head,ac_panel_master,sock_master_ac,net_master,switch_parent_door,ac_panel_parent,sock_parent_desk_south,net_parent,sock_study_desk,sock_study_extra,switch_study,ac_panel_study,sock_child_bed,switch_child_bed,sock_child_desk,switch_child,ac_panel_child,sock_child_ac,sock_child_east,sock_kitchen_counter_east,sock_kitchen_hood,sock_kitchen_purifier,sock_kitchen_island_floor,sock_kitchen_appliance_cabinet,sock_kitchen_gas,sock_kitchen_oven,switch_kitchen,sock_mbath_vanity,switch_mbath_ambient,heater_panel_mbath,heater_panel_gbath,sock_mbath_toilet,sock_mbath_batheheater,sock_gbath_vanity,sock_gbath_vanity_2,sock_gbath_batheheater,sock_balcony_washer,sock_balcony_dryer,sock_balcony_waterheater,sock_vrf_outdoor_a2,panel_strong_entry_left,panel_weak_entry_left,sock_weakbox,sock_kitchen_dishwasher,sock_kitchen_disposer,sock_master_curtain,sock_parent_curtain,sock_study_curtain,sock_study_ac,sock_parent_ac,sock_gbath_toilet,light_balcony_dome,sock_gateway,net_gateway,sock_living_west_north,sock_living_west_south,light_dining_pendant,light_living_dome,light_living_west_down_1,light_living_west_down_2,light_living_west_down_3,light_living_east_down_1,light_living_east_down_2,light_living_east_down_3,light_master_dome,light_parent_dome,light_child_dome,light_study_dome,light_corridor_1,light_corridor_2,light_dining_west_down_1,light_dining_west_down_2,light_dining_west_down_3,light_entry_foyer,light_kitchen_soffit_1,light_kitchen_soffit_2,light_kitchen_soffit_3,light_kitchen_panel_1,light_kitchen_panel_2,light_gbath_mirror,light_mbath_mirror,light_mbath_spare_dome,light_gbath_spare_dome,switch_gbath_light,sock_gbath_robot,sock_guest_bed_l,sock_guest_bed_r,switch_guest_bed,night_guest_bed_side,night_guest_head,night_living_north,sock_guest_door,sock_corridor_sensor_night,sock_foyer_sensor_night,sock_master_bath_exit_west,sock_master_north_spare,net_master_west,sock_parent_spare_north,sock_master_sw_lamp | partial |
| [config/plumbing.yaml](../../config/plumbing.yaml) | all=true | partial |
| [config/electrical-topology.yaml](../../config/electrical-topology.yaml) | all=true | partial |
| [config/mep-hvac-coordination.yaml](../../config/mep-hvac-coordination.yaml) | layers=strong_power,weak_power,water_supply,drainage | partial |
| 现场待测数据：跑 `npm run docs:generate-pending-view` 生成待决视图；权威在 config 各对象自己的 `status`/`blocker` 字段与 `config/open-items.yaml`（原量房手账已于 S2-B 退场） | 按各项影响、状态和触发条件闭环 | site ledger |

当前项目数据指纹：`sha256:e628d7ba2f1501bdb49e8e5164258165ac01ce9e9aa779b56c0918ace99bff1d`。记录检查通过时，将此指纹与检查标准指纹写入审计记录；任何输入变化都会把旧通过记录标为 stale。


### 预算拆分核对

| 勾选 | 优先级 | 费用ID | 独立费用项 | 包含内容 | 数量或计价依据 | 当前金额 | 状态 |
|---|---|---|---|---|---|---:|---|
| [ ] | — | COST-040-01 | 给水管改造 | 冷水和热水管材接头阀门以及安装人工 | 按管长和接口数量报价 | 待报价/待算量 | quote_pending |
| [ ] | — | COST-040-02 | 排水管改造 | 厨房卫生间和设备排水管及防臭连接 | 按管长管径和排水点报价 | 待报价/待算量 | quote_pending |
| [ ] | — | COST-040-03 | 热水回水管预埋 | 只包含循环管路预埋，不默认包含热水器或循环设备 | 按管长和接口报价 | 待报价/待算量 | quote_pending |
| [ ] | — | COST-040-04 | 普通照明和插座线路 | 电线线管底盒和安装人工，不含最终灯具及开关插座面板 | 按回路点位和线长报价 | 待报价/待算量 | quote_pending |
| [ ] | — | COST-040-05 | 大功率设备专用线路 | 中央空调厨房设备热水器等独立线路 | 按设备功率和回路数量报价 | 待报价/待算量 | equipment_parameters_pending |
| [ ] | — | COST-040-06 | 网络和电视信号线路 | 网线信息面板弱电箱整理和必要测试 | 按信息点和线长报价 | 待报价/待算量 | quote_pending |
| [ ] | — | COST-040-07 | 智能开关零线窗帘电源和传感器预留 | 只做线路和安装位置预留，不含二期窗帘电机和复杂智能设备 | 按确认点位报价 | 待报价/待算量 | quote_pending |
| [ ] | — | COST-040-08 | 开槽封槽打孔及测试人工 | 明确是否已含在各线路单价内，避免重复收费 | 按合同说明 | 待报价/待算量 | duplication_check_required |
| [ ] | — | COST-040-09 | 燃气管道改造或移位费 | 燃气管道改动按规定须由燃气公司或其授权单位施工，单独报价单独结算，不得并入水电人工 | 以燃气公司书面报价为准（参考同类实付约570元） | 待报价/待算量 | quote_pending |
| [ ] | — | COST-040-10 | 强电箱更换或上移（双排） | 现状390mm箱体单排约20位、扣2P进线开关与浪涌后约16位可用，23路确定装不下：必须双排或换箱，且双排箱底边不低于1.60米、单排不低于1.80米（GB 55038 7.4.3-2）。本项是本包最容易在结算时才冒出来的增项 | 模数由 npm run takeoff:mep 派生（当前32模数=23回路+2P进线+SPD再留20%余量）；箱体单双排以量房开箱复测为准（pending-site-data 第30）。2026-12-14 电工现场确认现有强电箱位数不够、需换箱、规格待电工给型号；模数账仍按 takeoff:mep 实算（当前 32 模数）。 | 待报价/待算量 | quantity_pending |
| [ ] | — | COST-040-11 | 局部等电位端子箱与联结线 | 两卫各设LEB端子箱；联结干线BV-6mm²黄绿线、逐件联结BVR-2.5~4mm²沿墙脚暗敷，联结点去漆压接；须联结给水管角阀与软管金属段、金属地漏篦子与排水口、花洒金属杆与软管、龙头、毛巾架、浴霸金属外壳、金属镜柜。防水层施工前/贴砖前完成、不可补埋 | 2套，数量由 config/mep-takeoff.yaml declared_devices 声明（依据 config/acceptance.yaml check_elec_leb 与 check_elec_leb_bonding_list）；端子箱位置见 config/open-items.yaml OI-107（owner 业主+电工，trigger 水电交底前）；交底写贴砖前完成并拍照 | 待报价/待算量 | quantity_pending |
| [ ] | — | COST-040-12 | 燃气报警器与电磁切断阀 | 厨房设可燃气体报警并与电磁切断阀联动；型号、安装位与燃气公司验收要求须先确认 | 1套，型号与位见 pending-site-data 第32，数量由 declared_devices 声明（依据 config/acceptance.yaml check_elec_gas_alarm） | 待报价/待算量 | quantity_pending |
| [ ] | — | COST-040-13 | 入户阀件三件套 | 入户总阀DN20全径通径、可调减压阀设定0.25兆帕并锁紧调节螺母、反冲洗前置过滤器位带专用排污口与旁通三通；即使本期不装前置机，三通与排污管也必须埋到位以保证后期可在线拆洗不断全屋水。前置过滤器本体属设备不在本项 | 1套，数量由 declared_devices 声明（依据 config/acceptance.yaml check_plumb_prefilter_and_prv） | 待报价/待算量 | quote_pending |
| [ ] | — | COST-040-14 | PPR热水管保温套管 | 热水管与回水管保温；冷凝水管保温归中央空调合同（COST-030-02），本项不重复计取 | 米数由 takeoff 给水冷热水桶派生（当前mixed/20与hot桶合计约23.7米，含1.08损耗） | 待报价/待算量 | quote_pending |
| [ ] | — | COST-040-15 | 封槽料与阴阳角网格布 | 开槽回填水泥或石膏、阴阳角PVC角条与接缝网格布；属水电开槽后的收口，与PKG-080基层修补的边界须书面划清，防止两边都说含 | 按开槽米数包干（开槽长度由水电师傅按放线图报，业主以隐蔽照片核） | 待报价/待算量 | interface_pending |
| [ ] | — | COST-040-16 | 穿墙套管与防火封堵 | 新建隔墙砌筑时预埋线管与套管（不后剔）、穿越外墙与结构墙的套管、穿墙孔防火封堵泥；new_partition 预埋属本项目铁律 | 来源标签与实算口径（2026-12-15 实算）：`npm run takeoff:mep` 打印的是 **穿墙声明数 110 条**（`底盒 78 个 · 配电箱 32 模数 · 断路器 23 · 穿墙声明 110 个 · 实体拆改孔 2 个`，2026-12-15 热水器迁生活阳台西墙后按实算重钉），只数 physical 路线、不含 requirement/deferred 路线；全表声明 140 条、去重孔位 73 个（2026-12-14 洗烘并排：干线穿点 z 0.94→1.30、烘干机支线穿点 z 1.08→1.30，两回路同穿 w_balc_west@(5.8005,1.30)（标高 1.20 / 2.70），按「墙+x+z」键并为一孔，74→73，实际钻孔仍是不同标高的两处；`tests/server/penetration-derivation.test.ts` 契约，与 `docs/mep-construction-guidance.md` 的穿墙清点句同值）。套管与防火封堵按**去重孔位**逐孔核减，不得直接拿声明条数当钻孔数；热水器 2 个实体拆改孔已单列 COST-020-05，本项不得重复计取；新建隔墙预埋按拆改图（PKG-020）界面划分 | 待报价/待算量 | interface_pending |
| [ ] | — | COST-040-17 | 浴霸排风管与外墙防火止回阀 | 两卫浴霸排风管出外墙、φ100防火止回阀与套管、外立面开孔（需物业核定）；验收项check_hvac_exhaust_outlet目前只挂在PKG-030，施工与材料由本项承接 | 2套，数量由 declared_devices 声明（依据 config/acceptance.yaml check_hvac_exhaust_outlet） | 待报价/待算量 | quantity_pending |
| [ ] | — | COST-040-18 | 辅材与耗材包干 | 接线端子、管卡、胀塞、PVC胶水、绝缘胶带、生料带、黄腊管、穿线钢丝；须明确水电师傅含还是业主另购，禁止与各主材项重复计取 | 包干；若水电师傅口径为辅材另计，须在报价单逐项列并同类项合并 | 待报价/待算量 | duplication_check_required |
| [ ] | — | COST-040-19 | 二级浪涌保护器 | 强电箱内二级SPD；23路加2P进线开关加浪涌对390mm箱体需双排，SPD与换箱决策联动。2026-10-12 分层复核：¥120/只 对正泰口径偏上但在合理上限（NXU-Ⅱ 20kA/275V 2P 京东比价最低 ¥78.68、NXU-ⅡG-40kA 到手 ¥74.91 → ¥75–120），对施耐德口径严重偏低（R9L01050 划线 ¥508.53/到手 ¥346 → ¥346–509），须分层写。另：该行未含 SPD 前级过电流保护器（GB 18802.1/GB 50057 要求），若单设 2P 32A 则 +1 只/+2 模数；正泰 NXU-Ⅱ 2P = 18mm = 1 模数，已验证 mep-takeoff.yaml 的 spd_modules: 1 假设成立 | 1只；若开发商原有箱体已带SPD则本项核减，须拍照存证 | 待报价/待算量 | site_measurement_pending |
| [ ] | — | COST-040-20 | 家用断路器与漏电保护器（23 回路） | 此前无成本行（COST-040-10 只覆盖箱体）。按 config/electrical-topology.yaml 23 条回路实算：23 路 18mm 窄型 1P+N 一体式漏保（2026-12-17 写死采购：C10×4/C16×16/C20×2/C40×1，C40 为中央空调外机；常规 36mm 宽严禁采购）+ 1×2P 63A 进线 + 1×SPD。正泰中档 ¥700–1,000（NXBLE-40 1P+N ¥29.42–47.13、NXB-63 1P C16 ¥8.5–18.9、NB3-63 2P 63A ¥34.9–46.61、NXU-Ⅱ SPD ¥74.91–78.68）；施耐德/ABB 上位 ¥1,800–3,000（iC65N 1P ¥21.91–38.99、Acti9 iDPNa Vigi+ 1P+N ¥74.27–129、R9L01050 SPD ¥346–508.53）；差 ¥1,100–2,000 须业主裁定档位。三条合同硬边界：① 必须写明「1P+N 一体式漏保（18mm）」而非「空开+漏保附件拼配」——32 模数只在前者成立，拼配则 23×2+2+1 = 49 位，双排也未必够；② 必须写清「含/不含空开」（config/mep-labor.yaml 已警告市面「元/米」报价多含配件/空开，与自购材料不可相加），最稳为混合——师傅供 1P 微断、漏保业主自购（差价最大、假货风险最高，要求逐只防伪码首次查询通过）；③ 甲方自购器件时乙方不得以配件费/空开费/总闸费/箱内器件费等任何名目重复计取。规格反转：进线 27.9kW 与 ≥10mm² 单相约 11kW 无法自洽，若三相进户则总开/SPD 极数/双排结论全部重算（pending-site-data #45）；空调外机按合同 LHIV 现行 proposed 口径 C40A+3×10mm²；2026-12-09 业主裁定入户花园用电点位全删，ordinary_power_garden 回路删除，23→22 路（C16A+漏保 1 只随之去掉）；2026-12-14 业主裁定照明按湿区/卧室拆并为 3 路、新增客房普通插座 ordinary_power_guest 一路（22→23），三路照明全部带漏保、微蒸烤断路器改 C20A+漏保；若厂家正式配电图、铭牌最大电流或端子制式不同，按正式图升级并回改模型 | 23 只回路断路器；2P 进线与 SPD 前级另计 | 待报价/待算量 | quantity_pending |

- [ ] 每个费用项均有数量、单价、品牌型号或服务边界；“待报价/待算量”没有被当作0元。
- [ ] 各项报价合计与父工作包合同额一致；重复费用和排除项已标明。

| 勾选 | ID | 级别/节点/执行窗口 | 验收项 | 方法 | 通过标准 | 必需证据 | 检查标准指纹 | 结果/签名/日期 |
|---|---|---|---|---|---|---|---|---|
| [ ] | check_plumb_pressure | critical/引用 | 水管打压试验 | 1. 堵住所有出水口，接打压泵<br>2. 加压至 0.8MPa<br>3. 保压 30 分钟，观察压力表<br> | 0.8MPa 保压 30min，压降 ≤ 0.05MPa，接头无渗漏 | 照片或检测记录 | `a68a1fc8657c8817e4e7e6a7b5c1bce2b1a0738875a24068b91bfedbb74879be` | pending |
| [ ] | check_plumb_pressure_gate | critical/引用 | 打压封槽门禁：合同写明档位 + 冷热水串联全屋 + 热熔满 24 小时 + 接头纸巾擦 | 1. 封槽前先核对合同已写明打压压力与保压时长档位；合同未写明档位，不得封槽。<br>2. 冷热水管必须串联，用软管把冷热水管连通、整体加压验收；只打一路、只打厨卫主管道、跳过阳台与备用管路，等于一半管路没验收。<br>3. 热熔完满 24 小时再打压；刚熔的接头没完全固化就打压，会损伤熔接层、测不准真实质量。<br>4. 保压过程中用纸巾擦一遍所有接头、弯头、阀门、冷热水口，看有没有水印；只看压力表不查接头，不算通过。<br> | 合同已写明打压档位；冷热水串联全屋加压；热熔满 24 小时；接头纸巾擦无水印 | 合同打压档位页照片或截图、冷热水串联加压照片、接头纸巾擦查记录照片 | `cdf052cd4de94979cd94e376e3c72c9a423bd891c1331f8d4fb5e4b3ff4cc0fe` | pending |
| [ ] | check_plumb_drain | critical/引用 | 排水坡度与存水弯 | 1. 检查排水管坡度、地漏/下水存水弯。<br>2. 按 docs/mep-construction-guidance.md 地漏防臭落地方案逐点核对密封类型：湿区淋浴地漏为深水封（双水封核查优先：管下已有存水弯时改用仅机械密封），干区地漏与生活阳台地面泄水地漏为机械自封为主，洗衣机专用墙排不共用地面泄水地漏。<br>3. 逐支路核查不得双水封：管下已有存水弯的支路，地漏不得再加深水封。<br>4. 干区机械封做干态闭合试验（芯子到货后、贴砖前）：注水排空后检查密封件回位闭合（翻板回位 / 磁吸吸合 / T 型弹簧回位）、无可见缝隙；芯子须可拆洗。<br> | 排水坡度 ≥ 1%；用水封的点位水封 ≥ 50mm；干区机械封干态闭合；同一支路无双水封；芯子可拆洗 | 逐点密封类型照片（湿区深水封 / 干区机械自封）、干区机械封干态闭合照片、芯子可拆洗照片 | `6b5eb6ed843e0412a7d08ffa3715a601ebcfb507cc3ad76237c84b8a455de8bc` | pending |
| [ ] | check_elec_continuity | critical/引用 | 通断测试 | 用测电笔逐个插座测试 | 全部通电，零火线正确 | 照片或检测记录 | `32376eabd2738cc92eac7aa7b55ac0dd29884ac379751901ae5d47f95e478613` | pending |
| [ ] | check_elec_switch | major/引用 | 开关功能 | 1. 逐个开关测试。<br>2. 走廊口面板组逐块核对贴标：客卫门外开关 switch_gbath_light 面板正面须贴标「客卫灯」<br>   （控客卫镜柜面光 light_gbath_mirror），与同组空调线控/走廊灯/客厅灯/餐灯区分；<br>   按压贴标面板须只亮/灭客卫镜柜面光，不串控同组其他灯。<br> | 双控/单控功能正常；「客卫灯」贴标在 switch_gbath_light 面板上且只控客卫镜柜面光 | 照片或检测记录 | `042b8c683762bee763e6921e6b8e0c440646a0e83bff0ded905ea109218560aa` | pending |
| [ ] | check_elec_pe_polarity | critical/引用 | PE 接地连续性与相/零/地极性 | 1. 用验电插座或万用表逐个点位核对 L/N/PE 极性（左零右火上地）。<br>2. 抽查 PE 干线连续性：配电箱 PE 汇流排 → 各插座 PE 端子，应导通。<br>3. 重点抽测五处：电视墙高位、厨房台面两个取电区、主卫/客卫智能马桶位、阳台洗烘位。<br> | 极性全部正确；PE 连续性导通，无断零、无 PE 借用 | 照片或检测记录 | `bfa420ee93adc11e4af5fd181c0a0e23847ac64bea57df11e3c2a634c86a4f6e` | pending |
| [ ] | check_elec_insulation | critical/引用 | 绝缘电阻测试 | 1. 断电，拆下灯具/电器负载，兆欧表 500V 档逐回路测 L-L、L-PE、N-PE。<br>2. 记录每条回路的读数并贴回路编号。<br>3. 发现读数偏低的回路分段排查接头与破损点。<br> | 各回路绝缘电阻 ≥ 0.5MΩ（潮湿区域不应明显低于此值），记录留档 | 照片或检测记录 | `17ab49462d543df319b6eaf8427a84cb6227071342af8f411a433c8637c5d152` | pending |
| [ ] | check_elec_rcd_30ma | critical/引用 | 30mA 漏电保护动作测试 | 1. 用剩余电流动作测试仪（或漏电保护测试仪）逐回路测试，不只看箱内"试验按钮"。<br>2. 记录 IΔn（额定动作电流）与实际动作值/时间。<br>3. 逐回路按"该回路任一插座动作、其余回路不受影响"验证选择性与分区。<br> | 每个电源插座回路动作电流 ≤ 30mA，动作可靠、能正确复位 | 照片或检测记录 | `d26029be18dc9d6d366d71f4840aae8510b44d321991ac710a14e06d6643927f` | pending |
| [ ] | check_elec_leb | critical/引用 | 卫生间局部等电位联结 | 1. 检查两卫是否设局部等电位端子箱（LEB）。<br>2. 抽查联结：花洒、龙头、毛巾架、洗衣机金属外壳、给排水金属件与 LEB 端子用 6mm² 黄绿线联通。<br>3. 测导通电阻并拍照。<br>4. 全部联结与导通测试在贴砖前完成并拍照；封墙、贴砖后不得补埋（2026-12-14 业主裁定 SYS-12）。<br> | 端子箱存在；抽查点全部导通；标识清晰；贴砖前完成并拍照 | 照片或检测记录 | `c5ede9bca971c85fabcf42c0edda635e0d5b1e8f2eefba8e82817a136eeaa249` | pending |
| [ ] | check_elec_strong_weak_separation | major/引用 | 强弱电分管、间距与管内填充率 | 1. 检查强电与弱电（网线/电视线）是否分管敷设，交叉是否成直角。<br>2. 检查管内导线总截面不超过管内截面 40%（同回路导线同管）。<br>3. 抽查电视墙高位到电视柜的独立穿线管是否单独一管。<br> | 强弱电分管；平行间距按交底口径执行；填充率 ≤40% | 照片或检测记录 | `7928b4e883dcce6e91db44987fe83b9b199ec953e4b94953e3805b19434c02fc` | pending |
| [ ] | check_elec_panel_labeling | major/引用 | 配电箱标识、进线开关与安装高度 | 1. 开箱核对箱内每条断路器与回路标签一一对应，贴回路图（须含中央空调外机专用回路）。<br>2. 确认有能同时断开相线和中性线、具隔离功能的进线开关，以及短路/过负荷保护。<br>3. 复量箱体安装高度与单/双排布置。<br>4. 核对进线铜芯截面。<br> | 标签与图纸一致；有进线开关与保护；单排布置底边 ≥1.80m、双排 ≥1.60m；进线 ≥10mm² 铜芯（本户 23 路，含中央空调外机专用回路） | 照片或检测记录 | `73f3f9774de44de151c92f3312301cd107a3f78062e8a0eb7c8a6ab1f23d4fad` | pending |
| [ ] | check_elec_circuit_separation | major/引用 | 分路合规核对（GB 55038 7.4.4） | 按配电箱回路标签逐条核对五类回路是否分别设置：照明 / 空调电源插座 / 电热水器等 2kW 及以上<br>用电设备 / 厨房内电源插座 / 其他功能用房电源插座。本户 23 路重点核对：中央空调外机专用回路<br>（hvac_power_outdoor_a2）是否单独成路、洗碗机/冰洗/卫浴是否各自独立、厨房与客餐厅/卧室是否<br>未跨类混接、以及每条回路标签是否与 config/electrical-topology.yaml 一致。<br>水吧两只相邻插座专项核对：sock_waterbar_s1 面板/底盒须贴标「S1专线·勿插其他电器」，<br>通用排 sock_waterbar 无此标；断开 dedicated_waterbar_s1 时 S1 专线插座无电、通用排仍有电，<br>反之断开 ordinary_power_living 时通用排无电、S1 专线仍有电，证明专线独立未混接。<br> | 五类回路分别设置、无跨类混接；回路标签与 config/electrical-topology.yaml（23 路）一致；水吧 S1 专线插座贴标「S1专线·勿插其他电器」且断电验证与通用排互不影响 | 照片或检测记录 | `6ee2c41f0f2b0f95952b3a47f001912d067e53ae6631355a0b344ce86d317c68` | pending |
| [ ] | check_elec_gas_alarm | major/引用 | 燃气报警器位置与联动切断 | 1. 复量探测器安装高度与水平位置。<br>2. 联动测试：触发报警，确认紧急切断阀动作。<br>3. 与燃气公司验收记录比对。<br> | 天然气近顶安装（顶棚或距顶棚 ≤0.3m）；距灶具与排风口 >0.5m；不在灶具正上方；联动切断可靠 | 照片或检测记录 | `3265e937b6e56b91dc7abf8bb451b160827081019bf79b066e2829c0a955f7b6` | pending |
| [ ] | check_plumb_prefilter_and_prv | major/引用 | 入户总阀 DN20 + 可调减压阀 0.25MPa + 反冲洗前置过滤器位（带排污与旁通三通） | 1. 给水入户点之后按「总阀 → 减压阀 → 前置过滤器位」顺序安装；总阀通径 DN20 全径，不得缩径。<br>2. 减压阀设定 0.25MPa 后锁紧调节螺母，拍照记录表盘读数。<br>3. 前置过滤器位带专用排污口与旁通三通：即使本期不装机，三通与排污管也必须埋到位，保证后期可在线拆洗、不必断全屋水。<br>4. 卷尺复量阀件间距与柜内/管井检修净空，确认拆芯、换滤芯不必拆相邻设备。<br> | DN20 全径总阀；减压阀可调并设定 0.25MPa；前置位有排污与旁通三通，具备在线拆洗条件 | 入户阀件安装位全景照片（阀件顺序可辨）、减压阀设定值表盘照片、前置位旁通三通与排污口特写照片 | `9db98a57aa2c48901278d68473022ed6f69ab464c405479f30fda9f7bc57aad1` | pending |
| [ ] | check_plumb_softener_reserved | major/引用 | 软水机柜格预留：≥400×500mm + 排污管 + 旁通三通（不装机也埋三通） | 1. 在前置过滤器位邻侧留一个 ≥400×500mm（宽×深）的软水机柜格，柜内预埋进出水三通并带旁通三通。<br>2. 柜内同时预埋一根排污管，接下水或专用排水点，不得用盆接。<br>3. 按"本期不装机也埋到位"验收：后期加装软水机不得破柜、破墙、破台面。<br>4. 卷尺复量柜格净空，须扣掉柜门开度、踢脚线、后背板与相邻阀件占用后的净尺寸。<br> | 柜格净空 ≥400×500mm；旁通三通与排污管预埋到位；后期加装不破坏柜体与墙地面 | 柜格净空测量照片（卷尺入镜，含净尺寸读数）、三通与排污管预埋特写照片 | `79b84edaed4f2ddb93f28aae6a66a08adb2d3a941a6f86407105c91bea91fc0c` | pending |
| [ ] | check_plumb_valve_per_point | major/引用 | 每个用水点一只全铜角阀（含洗衣机快接、洗碗机/净水器三通）+ 硬接编织管 | 1. 按用水点清单逐个核对：每个冷/热出水点配一只全铜角阀，一处不许缺。<br>2. 洗衣机位用专用快接角阀；洗碗机、净水器进水用三通角阀；智能马桶位角阀与同柱插座按既定分层口径错开。<br>3. 角阀到龙头/设备一律硬接编织管（螺纹加橡胶垫压紧）；严禁普通软管直接插接进水口。<br>4. 手扳每处接头检查螺纹扣数，查看编织管端口金属丝未被剪断、管身无折扁。<br> | 用水点角阀一只不少且为全铜；洗衣机/洗碗机/净水器用对应专用角阀；连接为硬接编织管，无软管直插 | 按房间编号的每个用水点角阀特写照片、编织管接头特写照片（可见压紧螺纹） | `830a7e3ca90f64779b6baedb285981f8336374ed67d2141b361bdbb2d934e487` | pending |
| [ ] | check_elec_zero_line_all_switches | major/引用 | 全盒零线：每个开关底盒 3 根 1.5mm²（L/N/灯控） | 1. 封槽前逐个开关底盒开盖核线：全屋每一个开关底盒内穿 3 根 1.5mm²（L / N / 灯控），缺零线的底盒当场补穿，不得封墙后再说。<br>2. 筒灯、灯带、浴霸线控面板同样留零线（线控面板从 N 取电，不借用灯具线）。<br>3. 万用表复测：盒内 N 与同回路 N 导通，L-N 间不短路，并核对线色与线径。<br>4. 按 DEC-2026-10-06-R2 登记的开关/面板点位清单逐点勾选，漏一处即不合格。<br> | 全部开关底盒与灯控面板含零线；零线导通、无借用、无短路 | 逐个底盒开盖照片（可见 3 根线）、万用表导通/不短路读数照片、开关与面板点位清单逐点勾选记录（水电交底单） | `af65d3d7e2c602e240a11dd18082da02f2071841e1663f1e15205c679f360d21` | pending |
| [ ] | check_elec_leb_bonding_list | critical/引用 | 两卫 LEB 端子箱 + BV-6mm² 黄绿联结干线 + 待联结金属构件清单（防水层施工前/贴砖前完成） | 1. 两卫各设局部等电位端子箱（LEB），位置避开柜门开启区与贴砖完成面，位置口径见 config/open-items.yaml OI-107（owner=业主+电工，trigger=水电交底前；贴砖前完成并拍照）。<br>2. 联结干线用 BV-6mm² 黄绿线；逐件联结用 BVR-2.5~4mm² 沿墙脚暗敷，联结点去漆压接。<br>3. 按清单逐件核：给水管角阀与软管金属段、金属地漏篦子与排水口、花洒金属杆与软管、龙头、毛巾架、浴霸金属外壳、金属镜柜。<br>4. 入户给水管/燃气管若为金属材质，须与接地装置联结（GB 55038-2025 7.4.7）。<br>5. 全部联结与导通测试在防水层施工前/贴砖前完成并拍照；封墙、贴砖后不得补埋。<br> | 端子箱存在；清单内金属构件全部联结；导通合格；防水层施工前/贴砖前完成并有工序交接照片 | LEB 端子箱位置照片（两卫各一张）、联结干线沿墙脚敷设照片、清单内每一类金属构件的联结点特写、导通测试读数记录、防水施工前后工序交接照片 | `2d658ad8a98281c7543cb4ec2485da9266e001aa8c0d26e29914fed30b3d51b9` | pending |
| [ ] | check_child_socket_safety | critical/引用 | 儿童房插座安全（插座全留·低位防护） | 1. 低位4个插孔逐孔装安全盖：西墙低插座3位（sock_child_desk h0.3）+东墙通用1位<br>   （sock_child_east h0.3），安全盖须儿童不易徒手拔出、成人可取下，逐孔拍照。<br>2. 儿童房全部插座逐点核保护门：双侧床头双联插座、门口双联、西墙低插座3位、<br>   东墙通用1位，逐点用插头试插确认保护门开闭正常、无卡滞无破损，逐点拍照留证。<br>3. 窗帘盒预留线头（sock_child_curtain，盒内不装面板）：线头压线帽绝缘封端、<br>   标签写明回路与用途、盒盖封闭，封盒前拍照；不得裸线头、不得胶布缠绕代替压线帽。<br>4. 床头理线：双侧双联至床头柜台面的充电线沿墙/柜背收口固定，不垂落床边、<br>   不横跨通道、不被柜体挤压，插头与线缆无破损。<br>5. 漏保实测与极性接地：儿童房插座回路逐点验电核L/N/PE极性（左零右火上地）、<br>   PE导通，漏保按测试按钮+仪器实测动作电流/时间并记录数值（与<br>   check_elec_pe_polarity / check_elec_rcd_30ma 同源，本条留儿童房专项记录）。<br> | 低位4孔安全盖齐全；全部插座保护门正常逐点拍照；窗帘线头压线帽绝缘+标签+盒盖；床头线缆收口不垂落不挤压；极性接地正确、漏保实测动作并记录 | 低位4孔安全盖逐孔照片、全部插座保护门逐点照片、窗帘盒线头压线帽+标签封盒前照片、床头理线照片（双侧）、漏保实测与极性接地记录（数值） | `9b3d2b7f917aceeb0c63efaa45b2c3ea3fd55ad2fc47d0633ef9d7227e2e3262` | pending |
| [ ] | check_carp_curtain_cabinet | major/引用 | 玻璃幕墙内侧橱柜构造（厨房北墙整排：后退空腔/前拆背板/双阶段水电/密封防虫） | 1. 水电阶段：逐点核 sock_kitchen_disposer / sock_kitchen_dishwasher / sock_kitchen_oven / sock_kitchen_purifier 的硬 PVC 管止步防水台角部、管口微抬、预留线头 60–80cm 包好贴标签，未立硬管、未装底盒；封槽前拍照。sock_gbath_robot 为西墙实体墙墙插不在此列。<br>2. 橱柜阶段：卷尺量柜背到北墙完成面空腔 5–8cm（模型 6cm），柜体未砌墙、未在幕墙/铝框打孔挂载；前拆纯白防潮背板（铝蜂窝/PVC）手拧螺丝+L 角码，现场徒手拆装一遍能向柜内抽出。<br>3. 收尾阶段：阻燃波纹软管接至柜内固定立板/侧板，明装 86 防溅盒木螺丝固定、不在活动背板上；四盒高度与点位登记一致（侧板盒 h=0.50、RO 盒 h=0.55，保留理由见 electrical.yaml），原装插头直插可插拔，禁排插/延长线。<br>4. 密封防虫：穿柜孔密封泥/护圈封严，阴角与柜脚已点蟑螂胶饵，卡扣踢脚软胶条紧贴地面且可拆；台面后沿 3–5mm 伸缩缝中性防霉耐候胶柔性收口、不顶玻璃，后挡水条齐全。<br> | 空腔 5–8cm 且可巡检；背板可前拆；双阶段线头/软管/明装盒做法与 docs/mep-construction-guidance.md §2.7 一致；密封防虫与台面柔性收口齐全；幕墙/铝框零打孔挂载 | 水电阶段管口止步与线头长度照片（逐点）、柜后空腔宽度卷尺照片与背板拆装照片、明装防溅盒固定立板与插拔演练照片、穿孔密封、胶饵、踢脚软胶条与台面后沿打胶照片 | `8cffdc7c43250c6c5b3eb2d192bd09ce8e2ee598110d2b5e7ba3c2839f377e05` | pending |
| [ ] | check_kitchen_spare_wire_heads | major/引用 | 橱柜备用线头预留（每柜段一备用+标签拍照，2026-12-18业主批准） | 1. 预留范围：厨房北墙每柜段、东墙灶下、岛台各留一备用线头，挂厨房普通回路；橱柜挡住看不见，日后用时接柜内明装插座，不开槽不动线。<br>2. 每根线头绝缘包好（绝缘胶布/压线帽封端，无裸铜外露），贴标签写清所属回路与预留用途。<br>3. 封柜前逐根拍照存档（线头位置+标签特写），照片与标签一一对应归档。<br>4. 验收时逐个核对标签与照片：无标签、标签与回路对不上、或无封柜前照片的预留判不合格，须补标补拍后复验。<br> | 北墙每柜段/东墙灶下/岛台各一备用线头齐全；绝缘封端无裸铜；标签写明回路与用途；封柜前照片逐根可核对；无标签预留为不合格 | 封柜前备用线头逐根照片（位置全景+标签特写）、备用线头清单（位置/回路/用途，与标签一致） | `fb749b321d8ff07daca458954c44778de21c6d0cb2a56e721650036539dcf411` | pending |
| [ ] | SCH-030-04 | critical/before_covering/阻塞解除后 | 空调与水电联合交底记录归档 | 空调商提供内机与接管清单（机身尺寸、供电取电方式、检修口、冷凝水接点），与水电点位表和吊顶分层标高逐项核对并四方签认 | 签认记录覆盖全部六台内机与外机，供电回路、控制线、冷凝水接入点与分层标高无冲突 | coordination_record、circuit_schedule、signed_interface_sheet | `2aec31d0c72fca2fb6fdca596e5e21290d8130a4101d5f4582cd7d4c20bbc2ab` | pending |
| [ ] | SCH-040-01 | critical/before_covering/阻塞解除后 | 点位和回路与家具、家电及空调匹配 | 按空间逐点核对位置、用途、回路、线径、控制关系和设备功率资料 | 不存在无用途点位、缺失点位或与固定设施冲突的点位 | point_schedule、circuit_schedule、marked_site_photos | `deb5d9dfbcc6dd9d7241fed24cadb27d1827bc2bb1b1164d5ab93f06cebd0976` | pending |
| [ ] | SCH-040-02 | critical/before_covering/阻塞解除后 | 隐蔽管线影像归档 | 每面墙和地面拍摄全景、局部及带尺寸定位照片 | 照片可定位每条管线且文件路径已登记 | concealed_work_photos | `c9fe40223890a92fb688b7daa558429e813b7e67ce7e3dc42570a17b32d0fe89` | pending |
| [ ] | SCH-040-03 | critical/before_covering/阻塞解除后 | 水电与空调、橱柜接口冻结完成 | 核对 BLK-MEP-INTERFACE-FREEZE 与 BLK-CABINET-FREEZE-FOR-MEP 的解除证据：联合交底签认记录、橱柜深化图与点位表双向核对结论 | 两项阻断均有书面解除证据，微蒸烤预留点位、分层标高、穿墙孔位高度与冷凝水接点已落实到交底单 | signed_interface_sheet、cabinet_drawing_reference、briefing_sheet | `3a562dc5edde4963c038a51ea472b512c9098a3385b7813329cfbb1f5ad36c7a` | pending |
| [ ] | SCH-040-04 | critical/before_order/阻塞解除后 | 强电箱位数与 1P+N 一体式漏保（含 SPD 前级） | 业主+电工；箱体与断路器下单前（现场开箱数十位/量排数后）：按 config/electrical-topology.yaml 23 回路实算的断路器分布<br>（C16A+漏保×9 / C20A+漏保×13 / C40A+漏保×1，全部 1P+N 带漏保）核对位数账：机器口径<br>modules = 回路数 + main_switch_poles(2) + spd_modules(1)，再按 spare_ratio 0.2 向上取整 = (23+2+1)×1.2 → 32 模数<br>（口径见 config/mep-takeoff.yaml）；COST-040-19 已声明该行未含 SPD 前级过电流保护器，若单设 2P 32A 另计 +1 只/+2 模数，<br>含前级为 ≥34 位。同时核对 419×319×210 洞口能否容纳双排、断路器是否全部为 1P+N 一体式 18mm。<br> | 双排 ≥34 位（含 SPD 前级 +2；不含前级的机器口径为 32 模数）；断路器全部 1P+N 一体式 18mm；箱体洞口可容纳双排；实际位数与排数书面回填 | circuit_schedule、dimensioned_photos、signed_interface_sheet | `70fcf63da168cfee760f2cb807e52c5b88b2129e18f8ec1baaf9be2474faee81` | pending |
| [ ] | SCH-040-05 | major/before_order/阻塞解除后 | 微蒸烤 20A 断路器（插座 16A 不变） | 电工+业主；断路器下单前：核对 dedicated_kitchen_oven 为 C20A+漏保 / 2.5mm²(φ16)，sock_kitchen_oven 仍为 16A 直插插座，<br>配电箱回路标签与该口径逐字一致（2026-12-14 业主裁定断路器 16A→20A，插座与线径不变）。<br> | dedicated_kitchen_oven 标注 C20A+漏保 / 2.5mm²；sock_kitchen_oven 仍 16A；箱标签、交底单与 config/electrical-topology.yaml 三者一致 | circuit_schedule、marked_site_photos | `20cf35618c77e42361ecf8b6cb078db22b1a720b391d7a71481f58a73e4116ad` | pending |
| [ ] | SCH-040-06 | critical/before_start/阻塞解除后 | 进线容量校核（交底附件） | 业主+电工（必要时加物业/供电方）；水电交底前：记录电表容量、进线开关规格，按 23 回路取住宅常用需用系数与最大同时负荷，<br>判断单相进线截面是否足够（GB 55038 7.4.3-3 只规定进线 ≥10mm²，未规定需用系数）。只产出交底附件，不新增实体。<br> | 交底单附电表容量、进线开关规格、需用系数与最大同时负荷的校核页；校核结论与进线截面处置（保持/加大/改三相）书面记录 | circuit_schedule、briefing_sheet、verification_report | `eb0849fa4b82a31a50d6e0b2c7323c1836076d976cff883f2d6b66cc722791ee` | pending |
| [ ] | SCH-040-07 | critical/before_covering/阻塞解除后 | 走地时水电上下顺序 | 工长+水电师傅；封槽前：实测地面找平与垫层厚度，核查强弱电垫层过桥（y=0.065）能否埋住，并写明水/电同层时的上下顺序——<br>电在上，或强电加套管/错层；结论写入水电交底单（对应 docs/design-iterations/wiring-floor-20261205 的 OI-WF-06）。<br> | 水电交底单写明地面构造实测厚度、电在上或套管/错层的具体做法；过桥段埋深满足实测垫层厚度 | signed_interface_sheet、concealed_work_photos | `0f4b8051da6d0f4d903b108482c03de6c36c26b94344356bd0b3782f5641717a` | pending |
| [ ] | SCH-040-08 | major/completion/阻塞解除后 | 强电箱挂画操作面 | 业主+工长；面板与遮挡画安装前：核对 panel_strong_entry_left 前的遮挡物可整体移开、箱前留出操作面，<br>不影响箱门开启与断路器操作（panel_strong_entry_left 的 note 记有业主以挂画遮挡箱体的意图）。<br> | 遮挡物可整体移开；箱门可全开、断路器可正常操作与检修 | dimensioned_photos、completion_photos | `fca1a0c8cab4fa9b8dd462ab35d192e99c58941756657cc7331a1ce6e0f0f0a7` | pending |
| [ ] | SCH-040-09 | major/before_start/阻塞解除后 | 待定参数分档闭合核对 | 业主；水电交底前：核对 config/electrical-topology.yaml 的 pending_parameters 已按「交底前必须闭合 / 施工中后置」分档，<br>且「交底前必须闭合」档每条都有结论或书面顺延记录（owner 与窗口已写在各条前缀内）。<br> | 交底前必须闭合档全部有结论或书面顺延；施工中后置档已登记解锁条件；分档核对记录归档 | open_issue_register、owner_approval | `aa58070746cf6a2dd2578b9a8a3697e65f7bbb2e84f45c1328dc71e4a5a046b9` | pending |
| [ ] | SCH-040-10 | critical/before_order/阻塞解除后 | 强电箱换箱（规格待电工） | 业主+电工；箱体与断路器下单前：电工现场确认现有强电箱位数不够需换箱，给出书面型号、单/双排、<br>位数与箱体洞口尺寸；换箱后仍须满足 SCH-040-04 的 ≥34 位（含 SPD 前级；机器口径 32 模数）；<br>安装高度按 GB 55038 7.4.3-2（单排底边 ≥1.80m、双排 ≥1.60m；现 panel_strong_entry_left h=1.65 仅双排合规）。<br> | 电工书面给出换箱型号/排数/位数；满足 ≥34 位与安装高度；洞口可容纳双排；书面回填 | circuit_schedule、dimensioned_photos、signed_interface_sheet | `42afd469127a3d73df453087f12ae298712090e26b54eec402e38bafa8b971f3` | pending |
| [ ] | SCH-040-11 | critical/before_start/阻塞解除后 | 总开开箱拍照 | 电工+物业；配电箱开箱量位时：开箱拍照进线总开关，确认是否带剩余电流保护、是否具备同时断开相线与中性线的隔离功能；<br>带漏保按隔离型总开处理，具体型号随换箱一并定；照片与判断书面归档。<br> | 开箱照片可辨总开型号/极数/漏保标识；电工书面判断与换箱型号一并回填 | dimensioned_photos、signed_interface_sheet | `96542f0e6f878fe5a836ecca14673a900b5616b37661b93cd88633b3b697dbc0` | pending |
| [ ] | SCH-040-12 | critical/before_covering/阻塞解除后 | 等电位贴砖前完成 | 业主+电工；防水层施工/贴砖前：两卫局部等电位联结端子箱与待联结金属构件清单按 config/open-items.yaml OI-107 完成；<br>联结干线 BV-6mm² 黄绿线、分支 BVR-2.5~4mm²，逐件联结、导通测试并拍照；<br>贴砖后不得补埋（2026-12-14 业主裁定 SYS-12）。<br> | 两卫 LEB 端子箱在位、逐件联结清单完成、导通测试合格、贴砖前拍照归档 | concealed_work_photos、verification_report | `8b1f86b625a13ecdd849f3f203fd55461b39136d72ece1477c044320d54a2864` | pending |
| [ ] | SCH-040-13 | major/before_covering/阻塞解除后 | 智能多控预留条件 | 业主+电工+智能设备供应商；封墙前：核对 4 组多控保留物理多控——主卧三控（中途 switch_master_bed_north、<br>两端 switch_master_door / switch_master_bed_l）、书房/客房三控（中途/两端见 config/electrical.yaml 各开关 note）、<br>客厅双键双控（switch_living_entrance / switch_living_corridor）、儿童房双控（switch_child / switch_child_bed）；<br>每盒预留可换零火智能开关条件（底盒已预埋 L/N/灯控 3×1.5mm²，DEC-2026-10-06-R2）；中途开关采购补齐；<br>智能开关是否支持「开关转无线」/多控组合/最小负载按米家生态开关官方说明书实查，不凭印象；<br>若需额外控制线/零线，交底前改预留并同步配置。<br> | 4 组多控角色逐盒与 config/electrical-topology.yaml 控制组一致；每盒零火线预留与实查结论书面归档；中途开关已列采购 | circuit_schedule、dimensioned_photos、signed_interface_sheet | `250caa9d7c73be0cc4c2f8ad2faed5a932a99f1acde6c916c5bac84992b7b0f5` | pending |
| [ ] | SCH-040-14 | major/before_start/阻塞解除后 | 面板排版图 | 业主+电工+工长；水电交底前：按 docs/panel-layout.md（node --import tsx scripts/docs/generate-panel-layout.ts 生成，配置派生，不手改）<br>逐房间核对面板点位位置、解算坐标、h、回路、控制角色与所在墙材质；<br>面板色值对齐门扇奶白 #f2ede2（config/materials.yaml 室内门外观色，交底前实物比色）；<br>厨房西墙面板群（AES-Z2-03）：热水器迁走后按剩余点位统一高度、并成整齐一组；<br>空调外机出墙点未冻结前标「待定，出墙点定了再排」（出墙点确定后再排版）；<br>现场与排版图不符时先改 config/electrical.yaml 再重跑生成器。<br> | 交底单附排版图核对记录；逐房间面板位置/高度/色值与排版图一致；实物比色结论书面记录 | circuit_schedule、dimensioned_photos、signed_interface_sheet | `4fb664fa3b629ad8a5638ad65831a4ed37b0d650ffa5d55dec3dd1edaf151c27` | pending |
| [ ] | SCH-040-15 | major/before_order/阻塞解除后 | RO 插座落位（柜商确认） | 业主+柜商；柜体深化/水电放位前：sock_kitchen_purifier（现墙锚候选北墙南脸 along 2.79、h 0.55，pending）<br>落位以东北柜隔仓深化图确认，须在 RO 机身所在段（机身位置不动，2026-12-14/15 业主裁定 PUB-08）；<br>确认后同步点位/路线并重跑门禁；深化图未到前不按候选位开孔。<br> | 柜商深化图确认 RO 隔仓与插座落位；点位声明、路线与图一致；未确认前保持 pending | cabinet_drawing_reference、signed_interface_sheet、dimensioned_photos | `a83c5fc6d60ebfb7978eb69a8c20a9e95351d12fd923e65f6738a95eb00f026d` | pending |

- [ ] 决策门禁：4 项检查被 3 个未拍板决策阻塞（D5 打压档位与闭水档位 → check_plumb_pressure、check_plumb_pressure_gate；D2 二次排水接法与干区地漏水封写法 → check_plumb_drain；D6 强弱电间距对象划分 → check_elec_strong_weak_separation）；阻塞期间不得判 passed，付款门槛保持 pending，登记表见 config/decision-gates.yaml。

- [ ] 所有 critical 检查通过；失败项已有整改和复验记录。
- [ ] 必需证据路径已登记且文件可打开。
- [ ] 付款门槛 `GATE-040-HIDDEN-WORK` 已由责任人确认。

<a id="pkg-050"></a>
## PKG-050｜防水及闭水

- 通俗说明：在卫生间、厨房和北阳台等需要防水的位置处理基层、涂刷防水材料并蓄水检查，确认本层和楼下都不渗漏后才能覆盖。
- 预算：¥5,000；合同：—；已付：¥0；预测：—
- 依赖：PKG-040；就绪：`blocked`；执行：`not_started`
- 责任角色：防水师傅、业主；付款门槛：`GATE-050-FLOOD-TEST`
- 当前付款门槛状态：`pending`

### 关联项目数据

| 数据文件 | 本工作包引用范围 | 映射状态 |
|---|---|---|
| [config/layout/model-geometry.yaml](../../config/layout/model-geometry.yaml) | ids=master_bath,guest_bath,kitchen,balcony | partial |
| [config/plumbing.yaml](../../config/plumbing.yaml) | ids=shower_mbath,toilet_mbath,drain_mbath_toilet,drain_mbath_shower,drain_mbath_floor,faucet_gbath_vanity,drain_gbath_vanity,shower_gbath,toilet_gbath,drain_gbath_shower,drain_gbath_floor,faucet_kitchen_sink,faucet_kitchen_purifier,faucet_kitchen_dishwasher,drain_kitchen_sink,faucet_balcony_washer,drain_balcony_floor,drain_kitchen_dishwasher,drain_balcony_washer,drain_riser_master_bath,drain_riser_guest_bath,drain_riser_kitchen,gas_meter_kitchen,duct_kitchen_exhaust,duct_kitchen_hood_outlet,duct_mbath_exhaust,duct_gbath_exhaust,water_entry,drain_riser_balcony,water_heater | partial |
| [config/model/envelope/openings.yaml](../../config/model/envelope/openings.yaml) | ids=entry_garden_floor,entry_foyer_floor,corridor_floor,main_corridor_floor,guest_bath_open_vanity_floor,north_platform_floor | partial |
| [config/model/envelope/floor-zones.yaml](../../config/model/envelope/floor-zones.yaml) | ids=entry_garden_floor,entry_foyer_floor,corridor_floor,main_corridor_floor,guest_bath_open_vanity_floor,north_platform_floor | partial |
| [config/model/envelope/finish-defaults.yaml](../../config/model/envelope/finish-defaults.yaml) | ids=entry_garden_floor,entry_foyer_floor,corridor_floor,main_corridor_floor,guest_bath_open_vanity_floor,north_platform_floor | partial |
| [config/layout/model-geometry.yaml](../../config/layout/model-geometry.yaml) | ids=w_balc_south,w_balc_west,w_ent_west,w_gbath_east,w_gbath_south_entry,w_gbath_west,w_kit_south,w_kit_west,w_vrv_east,w_mbath_east,w_mbath_south | partial |
| [config/model/envelope/openings.yaml](../../config/model/envelope/openings.yaml) | ids=kitchen_north_bay,mbath_north_waterproof_ledge,mbath_west_lower_waterproof_ledge | partial |
| [config/model/envelope/floor-zones.yaml](../../config/model/envelope/floor-zones.yaml) | ids=kitchen_north_bay,mbath_north_waterproof_ledge,mbath_west_lower_waterproof_ledge | partial |
| [config/model/envelope/finish-defaults.yaml](../../config/model/envelope/finish-defaults.yaml) | ids=kitchen_north_bay,mbath_north_waterproof_ledge,mbath_west_lower_waterproof_ledge | partial |
| [config/house.yaml](../../config/house.yaml) | ids=gbath.vanity,mb.washbasin_cabinet | partial |

当前项目数据指纹：`sha256:5ec699df0e3acc4020281c0c884d304c5be0404e68d74f8d3daf6ba668d10a2c`。记录检查通过时，将此指纹与检查标准指纹写入审计记录；任何输入变化都会把旧通过记录标为 stale。


### 预算拆分核对

| 勾选 | 优先级 | 费用ID | 独立费用项 | 包含内容 | 数量或计价依据 | 当前金额 | 状态 |
|---|---|---|---|---|---|---:|---|
| [ ] | — | COST-050-01 | 两个卫生间防水 | 地面墙面管根门槛和墙地交界处理 | 待量房后按面积高度和涂刷遍数报价 | 待报价/待算量 | site_measurement_pending |
| [ ] | — | COST-050-02 | 厨房和北阳台防水 | 按确认范围处理地面墙脚和设备接口 | 待量房和范围确认 | 待报价/待算量 | site_measurement_pending |
| [ ] | — | COST-050-03 | 闭水试验及问题重做责任 | 写清测试时长、楼下检查和不合格后的返工责任 | 包含在防水合同中 | 待报价/待算量 | contract_scope_pending |

- [ ] 每个费用项均有数量、单价、品牌型号或服务边界；“待报价/待算量”没有被当作0元。
- [ ] 各项报价合计与父工作包合同额一致；重复费用和排除项已标明。

| 勾选 | ID | 级别/节点/执行窗口 | 验收项 | 方法 | 通过标准 | 必需证据 | 检查标准指纹 | 结果/签名/日期 |
|---|---|---|---|---|---|---|---|---|
| [ ] | check_wp_base_clean | critical/引用 | 防水前基层清理检查 | 1. 防水范围（两卫、厨房、北阳台）地面与墙面基层先清扫、再用工业吸尘器吸净浮灰浮沙，不得只扫一遍；松散水泥、起砂层、油污、脱模剂须铲除或清理干净，裂缝与孔洞先修补。<br>2. 管根、阴阳角、门槛、墙地交界、地漏周边重点清理，不得留灰堆、渣子。<br>3. 清理后手摸或白手套擦拭无明显浮灰；基层按所用防水产品说明处理湿度，不得带明水、不得带浮灰刷防水。<br>4. 清理完成到涂刷防水之间不得再落灰、踩脏；涂刷前复核一次，返灰返脏须重清并重新拍照。<br> | 基层坚实、无浮灰、无松散层、无油污；管根、阴阳角、门槛、墙地交界清理到位；手摸无明显浮灰；无明水、无积水 | 基层清理后照片（两卫、厨房、北阳台各一套：全景 + 管根、阴阳角、门槛特写）、清理日期与涂刷日期记录（清理后、涂刷前） | `74fe3841e1107a975814914f6efc179021e1245d3967b065568ec85dd98357a3` | pending |
| [ ] | check_wp_coats | critical/引用 | 涂刷遍数检查 | 墙面防水：淋浴区刷到不低于 2.00m、且不低于喷淋口高度，地面满刷。<br>每一遍干透后再刷下一遍，至少 2 遍。<br> | 涂刷均匀，无漏刷、无堆积；淋浴区墙面防水高度 ≥2.00m 且不低于喷淋口高度 | 照片或检测记录 | `41a01b3040021fb198486d33f5ad9072690badf75c2b3716a5fb13b24bb5e744` | pending |
| [ ] | check_wp_flood | critical/引用 | 闭水试验 | 1. 堵住所有地漏，放水 3~5cm 深<br>2. 标记水位线<br>3. 等待 48 小时<br>4. 去楼下邻居家看天花板有无渗水<br> | 48h 后水位无明显下降，楼下无渗水 | 照片或检测记录 | `55850d2a6f2a85772ed6e73be041a7bfdabda1caeb8c06d572f86ab085d52f67` | pending |
| [ ] | check_wp_dry_gate | critical/引用 | 闭水前干透门禁 + 淋浴区防水宽度 + 楼下复查 | 1. 防水刷完先干透再闭水：常温通风至少 24-48 小时，阴雨天和冬天延长到 48-72 小时，手摸干爽不粘手才算干透；未干透就放水属于无效测试，不得闭水。<br>2. 淋浴区防水宽度：从花洒往两边各扩 80cm，不得只做 1 米宽；宽度未做足，闭水合格也不算该项通过。<br>3. 闭水后去楼下看对应天花无渗水、无湿痕，并留照片；楼下复查未做，不得进入下一工序。<br> | 防水干透（手摸干爽不粘手）；淋浴区从花洒往两边各扩 80cm；楼下天花无渗水、无湿痕 | 防水干透确认记录（刷完日期与闭水日期）、淋浴区防水宽度照片（花洒两边各扩 80cm 可辨）、楼下天花无渗漏照片 | `a29aaef1e31bbca01ef29b7bc165f4c3e940858c138325e9cb57a5008aa8a7c1` | pending |
| [ ] | check_plumb_master_bath_secondary_drain | critical/引用 | 主卫沉箱二次排水 DN50（最低处）+ 1% 找坡 + 轻质回填 + 回填前通球 | 1. 同层排水沉箱内最低处设 DN50 二次排水口，与马桶排污口、地漏支管各自独立，不得并入地漏或马桶排污。<br>2. 沉箱底向二次排水口找坡 1%：泼水试验水应全部流向二次排水口，不得积在角落。<br>3. 回填前做通球试验（球能顺利通过支管进入立管）。<br>4. 回填只用轻质材料（陶粒/泡沫混凝土等），严禁建筑垃圾、砖渣回填。<br>5. 坡度/通球/回填材料三类工序证据齐了、且沉箱蓄水试验（下条）通过后才能回填；回填后本项不得补做。<br> | 二次排水口在沉箱最低处；坡度 ≥1%；通球顺畅；轻质回填、无建渣 | 泼水找坡照片（含二次排水口位置）、通球过程照片、回填材料照片（可见轻质材料） | `60e8aeaeac1860e09c224737f9bf1e6b45faeeae1523bb9dfa66616d8ffe3ef4` | pending |
| [ ] | check_plumb_master_bath_box_flood | critical/引用 | 主卫沉箱蓄水试验（回填前 24h） | 1. 蓄水前先封堵沉箱内全部排水口——含二次排水口、地漏支管口与马桶排污预留口，逐口查封堵严密；二次排水口不封堵，蓄水会经二次排水支管流失，试验无效。<br>2. 向沉箱注水做 24h 蓄水试验，标记起始水位线。<br>3. 24h 后查水位无明显下降，并到楼下看对应天花无渗漏、无湿痕。<br>4. 试后放水，拆除全部封堵、恢复二次排水口，向二次排水口注水复核其畅通（顺畅流入、无返溢）；封堵未拆净或复核不畅通，不得回填。<br>5. 不合格先查漏整改，复验重新计时；记录追加，不覆盖前次结果。<br>本条与上一条的通球/找坡（排水通畅性）分开记录、分开留证，不得互相替代。<br> | 蓄水 24h 水位无明显下降；楼下天花无渗漏、无湿痕；试后封堵全拆、二次排水口恢复畅通 | 封堵口全景/逐口照片（二次排水口、地漏支管口、马桶排污预留口全部封堵口可见）、起始水位线照片、24h 水位线照片、楼下天花无渗漏照片、试后拆堵恢复与二次排水畅通复核照片 | `c3effb1f86c25a576e63374615efec211af28eebf3b54b110f6e0d6a5c17479c` | pending |
| [ ] | check_plumb_guest_bath_secondary_drain | critical/引用 | 客卫沉箱二次排水 DN50（最低处）+ 1% 找坡 + 轻质回填 + 回填前通球 | 1. 同层排水沉箱内最低处设 DN50 二次排水口，与马桶排污口、地漏支管各自独立，不得并入地漏或马桶排污。<br>2. 沉箱底向二次排水口找坡 1%：泼水试验水应全部流向二次排水口，不得积在角落。<br>3. 回填前做通球试验（球能顺利通过支管进入立管）。<br>4. 回填只用轻质材料（陶粒/泡沫混凝土等），严禁建筑垃圾、砖渣回填。<br>5. 坡度/通球/回填材料三类工序证据齐了、且沉箱蓄水试验（下条）通过后才能回填；回填后本项不得补做。<br> | 二次排水口在沉箱最低处；坡度 ≥1%；通球顺畅；轻质回填、无建渣 | 泼水找坡照片（含二次排水口位置）、通球过程照片、回填材料照片（可见轻质材料） | `c08100848aac355337be203799d1bcc20e4cdb0dd54b6baaf25515c229f112cf` | pending |
| [ ] | check_plumb_guest_bath_box_flood | critical/引用 | 客卫沉箱蓄水试验（回填前 24h） | 1. 蓄水前先封堵沉箱内全部排水口——含二次排水口、地漏支管口与马桶排污预留口，逐口查封堵严密；二次排水口不封堵，蓄水会经二次排水支管流失，试验无效。<br>2. 向沉箱注水做 24h 蓄水试验，标记起始水位线。<br>3. 24h 后查水位无明显下降，并到楼下看对应天花无渗漏、无湿痕。<br>4. 试后放水，拆除全部封堵、恢复二次排水口，向二次排水口注水复核其畅通（顺畅流入、无返溢）；封堵未拆净或复核不畅通，不得回填。<br>5. 不合格先查漏整改，复验重新计时；记录追加，不覆盖前次结果。<br>本条与上一条的通球/找坡（排水通畅性）分开记录、分开留证，不得互相替代。<br> | 蓄水 24h 水位无明显下降；楼下天花无渗漏、无湿痕；试后封堵全拆、二次排水口恢复畅通 | 封堵口全景/逐口照片（二次排水口、地漏支管口、马桶排污预留口全部封堵口可见）、起始水位线照片、24h 水位线照片、楼下天花无渗漏照片、试后拆堵恢复与二次排水畅通复核照片 | `2530e96ec4438f5a93aee09da94d7b522f24729f4c547968af38a2ebfb84d597` | pending |
| [ ] | check_covering_gate_secondary_drain | critical/引用 | 封回填门禁：两卫坡度、通球、回填材料证据齐 + 蓄水通过，缺一不得回填 | 1. 封回填前逐卫核对三类证据齐了：泼水找坡照片、通球过程照片、回填材料照片；缺一类，不得回填。<br>2. 同卫沉箱蓄水试验通过后才能回填；回填后本项不得补做，失效只能打凿返工。<br>3. 客卫构造核实（pending #74 剩余项）未完成前，不得照搬主卫坐标施工；本条不改变客卫口位以量房实测定最低点为准的口径。<br> | 两卫坡度、通球、回填材料三类证据齐；同卫蓄水通过；缺一不得回填 | 两卫封回填前证据清单打勾记录（坡度、通球、回填材料、蓄水四项） | `c129ade7e70fab04ef3b224db4576405d98c824fa859fb5dca3b68c940aa3a11` | pending |
| [ ] | check_plumb_external_vanity_waterproof | critical/引用 | 两卫台盆（mb.washbasin_cabinet / gbath.vanity）后墙面防水连体 + 柜内防漏水托盘（客卫台盆在东墙南段） | 1. 两卫台盆后墙面防水刷到不低于 1.20m 高，其余墙面 0.3–0.5m（含柜体背板与台面以下墙体）；地面做防水挡水坎，与卫内防水连成整体，不得在两套防水之间留施工缝。<br>2. 柜内设不锈钢或 PP 防漏水托盘，托盘带导流嘴，把意外溢水导向可见处或排水点，不是让水泡柜底板。<br>3. 客卫台盆/镜柜挂东墙西脸南段：防水施工前复核墙面平整度、柜体挂载与墙排穿孔；墙排管从柜后接入东墙竖井，不得破坏防水连续收口。<br>4. 防水施工前先拍挡水坎与泛水收头；柜体安装后复核托盘就位、导流嘴可见、墙排穿孔密封完成。<br> | mb.washbasin_cabinet / gbath.vanity 台盆后墙面防水 ≥1.20m、其余墙面 0.3–0.5m；挡水坎与卫内防水连续无断点；托盘带导流嘴且就位；客卫东墙挂载与墙排穿孔收口完成 | 防水施工前的挡水坎与泛水收头照片（两处各一套）、柜内防漏水托盘就位照片（导流嘴可辨）、客卫东墙台盆挂载与墙排穿孔收口照片 | `60e1e98e3b18c98357101dee3fc81a44ab039d990e2ed3be6309eede638989fd` | pending |
| [ ] | SCH-050-01 | critical/before_covering/阻塞解除后 | 防水范围和节点有施工前后记录 | 核对两卫、厨房、北阳台及门槛、管根、墙地交界加强处理 | 范围与确认图纸及产品工艺一致，照片可追溯 | waterproof_before_photos、waterproof_after_photos | `7482e647ee3077617c4a72865416fdfdfa92fdf0a03d82cff924a405167ff285` | pending |

- [ ] 决策门禁：3 项检查被 2 个未拍板决策阻塞（D5 打压档位与闭水档位 → check_wp_flood；D2 二次排水接法与干区地漏水封写法 → check_plumb_master_bath_secondary_drain、check_plumb_guest_bath_secondary_drain）；阻塞期间不得判 passed，付款门槛保持 pending，登记表见 config/decision-gates.yaml。

- [ ] 所有 critical 检查通过；失败项已有整改和复验记录。
- [ ] 必需证据路径已登记且文件可打开。
- [ ] 付款门槛 `GATE-050-FLOOD-TEST` 已由责任人确认。

<a id="pkg-060"></a>
## PKG-060｜泥瓦与铺贴

- 通俗说明：修正墙地面高低差，铺贴地砖、全屋已声明墙砖与窗边防水台砖，处理门槛、地漏坡度、砖缝及边角；重点检查空响、平整和排水积水。
- 预算：¥30,000；合同：—；已付：¥17,000；预测：—
- 依赖：PKG-050；就绪：`blocked`；执行：`not_started`
- 责任角色：瓦工师傅、业主；付款门槛：`GATE-060-COMPLETE`
- 当前付款门槛状态：`pending`
- 阻塞项：BLK-SOUTH-BALCONY、BLK-DOOR-BEFORE-TILE

### 关联项目数据

| 数据文件 | 本工作包引用范围 | 映射状态 |
|---|---|---|
| [config/layout/model-geometry.yaml](../../config/layout/model-geometry.yaml) | collections=rooms | mapped |
| [config/model/envelope/openings.yaml](../../config/model/envelope/openings.yaml) | ids=entry_garden_floor,entry_foyer_floor,corridor_floor,main_corridor_floor,guest_bath_open_vanity_floor,north_platform_floor | mapped |
| [config/model/envelope/floor-zones.yaml](../../config/model/envelope/floor-zones.yaml) | ids=entry_garden_floor,entry_foyer_floor,corridor_floor,main_corridor_floor,guest_bath_open_vanity_floor,north_platform_floor | mapped |
| [config/model/envelope/finish-defaults.yaml](../../config/model/envelope/finish-defaults.yaml) | ids=entry_garden_floor,entry_foyer_floor,corridor_floor,main_corridor_floor,guest_bath_open_vanity_floor,north_platform_floor | mapped |
| [config/layout/model-geometry.yaml](../../config/layout/model-geometry.yaml) | ids=w_balc_south,w_balc_west,w_ent_west,w_gbath_east,w_gbath_south_entry,w_gbath_west,w_kit_south,w_kit_west,w_vrv_east,w_mbath_east,w_mbath_south | mapped |
| [config/model/envelope/openings.yaml](../../config/model/envelope/openings.yaml) | ids=bedroom_nw_north_waterproof_ledge,bedroom_se_south_waterproof_ledge,kitchen_north_bay,living_south_waterproof_ledge,master_bedroom_south_waterproof_ledge,master_bedroom_west_upper_waterproof_ledge,master_bedroom_west_mid_waterproof_ledge,mbath_north_waterproof_ledge,mbath_west_lower_waterproof_ledge,study_south_waterproof_ledge | mapped |
| [config/model/envelope/floor-zones.yaml](../../config/model/envelope/floor-zones.yaml) | ids=bedroom_nw_north_waterproof_ledge,bedroom_se_south_waterproof_ledge,kitchen_north_bay,living_south_waterproof_ledge,master_bedroom_south_waterproof_ledge,master_bedroom_west_upper_waterproof_ledge,master_bedroom_west_mid_waterproof_ledge,mbath_north_waterproof_ledge,mbath_west_lower_waterproof_ledge,study_south_waterproof_ledge | mapped |
| [config/model/envelope/finish-defaults.yaml](../../config/model/envelope/finish-defaults.yaml) | ids=bedroom_nw_north_waterproof_ledge,bedroom_se_south_waterproof_ledge,kitchen_north_bay,living_south_waterproof_ledge,master_bedroom_south_waterproof_ledge,master_bedroom_west_upper_waterproof_ledge,master_bedroom_west_mid_waterproof_ledge,mbath_north_waterproof_ledge,mbath_west_lower_waterproof_ledge,study_south_waterproof_ledge | mapped |
| [config/layout/model-geometry.yaml](../../config/layout/model-geometry.yaml) | ids=d_gbath,d_mbath | mapped |

当前项目数据指纹：`sha256:db9cfa6a60b77d7f32aae44ae6c1884f6dc7febc28049a41de5ae507f5adf29f`。记录检查通过时，将此指纹与检查标准指纹写入审计记录；任何输入变化都会把旧通过记录标为 stale。


### 预算拆分核对

| 勾选 | 优先级 | 费用ID | 独立费用项 | 包含内容 | 数量或计价依据 | 当前金额 | 状态 |
|---|---|---|---|---|---|---:|---|
| [ ] | — | COST-060-01 | 地砖和墙砖主材 | 按房间记录品牌型号规格数量损耗和补货规则；2026-10-03 轮次登记诺贝尔方向封顶20,000元（cap，非成交价），待门店确认型号、同批、损耗、配送与退补。2026-10-07（DEC-2026-10-07-R05）口径澄清：本项名称虽含「墙砖」，但 20,000 cap 的金额来源反推基准是 70–80 元/㎡ × 约121㎡ ≈ 8,500–9,700，当时约121㎡的反推基准为房间干区111.864㎡ + 湿区7.726㎡ = 119.59㎡，不含主走廊；这是2026-10-07的历史地面口径，早于本次客卫内部材质分区。当前地面总量为干区128.3445㎡ + 湿区10.0803㎡ = 138.4248㎡（2026-12-02 主卫南墙北移 600mm：主卫 1.59㎡ 由湿区转入干区主卧，干区 +1.5571、湿区 −1.5930、总量 −0.0359），含主走廊额外区4.4952㎡；客卫东墙洗漱带0.44025625㎡由湿区转入干区，总量不变；2026-10-23 DEC-2026-10-23-R04 几何改判（东南房玻璃线 9.88、客卫东墙 7.20）后干区 +3.54㎡（东南房）、湿区 +0.21㎡（客卫），总量由 123.34 增至 127.09；2026-10-25 DEC-2026-10-25-R01 厨房东南角墙线改判（交付态，z 框架误用尺寸链比例尺）后客餐厅 −3.1316㎡（44.58→41.4484），总量由 127.09 降至 123.9584，湿区不变；同日 R01 本体重算（z 框架修正为平面本体比例尺）：客餐厅 41.4484→43.1734（+1.725）、东南房 12.99→15.18（+2.19），干区 +3.915，总量由 123.9584 增至 127.8734，湿区不变（入户花园/井道非铺贴房间，不计入地面量）。2026-11-26 量房回填：房间多边形实测重算（主卫 4.58→8.8305、厨房 8.64→9.2055、客卫 3.36→5.059、西北次卧 7.95→10.574、东南客房 15.18→13.128、客餐厅 43.1734→42.72），干区 120.8478→122.3576、湿区 6.5964→12.9138、总量 127.4442→135.2714；主走廊 extra 3.75→4.5067（L 形余部，房内条带 0.5913 拆入客卫 footprint 不另计）；客卫开放洗漱区转入量 1.125→0.9322（实测 1.81×0.515）。该cap**不含任何墙面**；厨卫墙砖主材另立 COST-060-08，不得与本项混同或双计 | 业主封顶20,000元（地面主材），型号与排版图待量房后计算 | ¥20,000 | cap_pending_store_quote |
| [ ] | — | COST-060-02 | 水泥砂浆瓷砖胶等辅料 | 写明使用区域品牌用量和是否另计上楼搬运；2026-10-03 轮次约4,000元候选价，先确认瓦工报价是否已含辅材再去重 | 2026-10-03 轮次约4,000元，按铺贴面积报价 | ¥4,000 | quote_pending |
| [ ] | — | COST-060-03 | 墙地面找平 | 修正基层高低差，超厚找平的触发条件和单价另列 | 待现场测量平整度 | 待报价/待算量 | site_measurement_pending |
| [ ] | — | COST-060-04 | 常规铺贴人工 | 区分地砖墙砖和不同砖规格；同楼盘实付单价锚点：地砖65元/㎡、卫生间墙砖65元/㎡、阳台墙砖80元/㎡、厨房大砖混贴90元/㎡；2026-10-03 轮次按业主瓦工预算池18,500元计入（含复杂铺贴与增项），不得再另加复杂砖人工 | 业主预算池18,500元（2026-10-03），按实际铺贴面积报价 | ¥18,500 | budget_pool_confirmed_quote_pending |
| [ ] | — | COST-060-05 | 切割倒角开孔和特殊铺贴人工 | 门槛管孔墙角和复杂排版可能产生的加工费用；同楼盘实付单价锚点：海棠角20元/米、底盒开孔20元/个、反边60元/米、拉毛150元/间、卫生间阳台地砖包干300元/间、下沉地台200元/个。2026-10-07（DEC-2026-10-07-R05）按瓦工费率表补登 7 项既往未登记的 extras 锚点：嵌入式瓷地脚线／窗边台贴小砖条20元/米（本项目有落地窗低反坎需贴砖，飘窗台面贴砖100元/米可能实际发生）、壁龛单层250/双层400元/个、卫生间贴砖灌砂浆包管单管200/双管300元/条、便盆安装150元/个、瓷砖背面双组分背胶墙砖5元/㎡（地砖10元/㎡）、清理瓷砖背面脱模剂10元/㎡、墙面双组分背胶拉毛150元/间（单组分100元/间）。反边已含海棠角，背胶与拉毛、包管/壁龛不同档不得重复相加；辅材由谁供应仍未知。2026-10-07 R11（业主 D4=L 型终裁）：防水台 = 落地窗根部矮台（150 高 × 150 出檐常规口径，量级待量房），竖面与水平台面都要贴。主材已入 COST-060-08（sill_region 两段 1.86㎡）；本科目只挂**特殊工艺人工**——窗边台贴小砖条 20 元/米：低反坎总长度约29.8403m（客厅6.20m+主卫resolved弧墙3.9302m+本轮19.7102m），名义约¥597，本轮增量约¥394；厨房高位飘窗3.60m单独计，不套低反坎¥20/m费率（若瓦工按常规墙地砖人工一并报价则去重，不得双计）；宽飘窗台面贴砖 100 元/米另案核价；本轮150mm低反坎top已按面积计入COST-060-08，不重复套用；验收挂 check_sill_tile，PKG-060 need 暂不含此项。2026-11-17 包管人工：排水立管包管盒 3 条（主卫/客卫/厨房，均为单管，infer——量房 11-27 复核）× 单管 ¥200/条 = ¥600（费率锚点见本行 extras「卫生间贴砖灌砂浆包管」）；待书面报价、未计入 need，且须与瓦工人工预算池（COST-060-04 ¥18,500）及墙砖面积人工去重——¥200/条含贴砖，而盒面 2.644㎡ 已进 totalTileSqm、面积费率（¥50/㎡）已含约 ¥132 盒面贴砖人工，书面报价须确认拆分，不得双计。2026-12-07 客卫定稿：壁龛1个两层，按生效卡锚点400元/个实算400元；包管人工按2条单管×200+客卫双管300=700元；均待书面报价、未计入need，内衬/防水/美缝展开面积因净深/板厚未定另待瓦工展开报价；包管本体盒面3.169㎡；客卫柱面2.6625㎡、三盒合计4.3065㎡（含多砌段），见COST-060-08；板材与砂浆只算包管本体，见COST-060-09。客卫不再发生隔断预埋玻璃卡槽，现行未计该数量，本轮不减金额；主卫是否涉及不在本轮改判。 | 按数量或长度报价 | 待报价/待算量 | quote_pending |
| [ ] | — | COST-060-08 | 全屋墙砖与窗边反坎主材 | 全屋已声明墙砖与窗边防水台贴砖主材，覆盖厨房、两卫、生活阳台、客厅、主卧、书房、西北次卧及东南客房；**不在 COST-060-01 的 20,000 cap 内**（该 cap 反推基准仅覆盖地面面积约 121 平方米）。历史上曾按可见正砖/遮蔽杂砖分档（详DEC-2026-10-07-R05及DEC-2026-10-08-C18）；C18已废止杂砖，当前全量声明按wall_tile_01正砖估算。常规铺贴人工计入COST-060-04池，特殊窗边工艺列COST-060-05并须与常规人工去重；辅材、防水按施工方书面范围核验。**历史审计参考（R11/C18前的墙段复核、候选对比与遮蔽面明细；当前数量/价格以本行quantity_basis和quantity_declared为准）**：**可贴实体墙长（js-yaml 解析 41 段墙 + 8 条 suppress 实算，非正则）**：厨房 4.80m（东墙 w_ent_west 2.40m 与入户门厅共墙 + 西 w_vrv_east 1.00m + w_balc_east 1.20m + w_kit_west 残段 0.20m）；主卫 4.36m（东墙 w_mbath_east 1.76m + 南墙 w_mbath_south 2.60m——北墙 suppress_north_recess、西墙 suppress_west_wall 均为玻璃幕墙，不可贴）；客卫 5.70m（w_balc_south 1.50m + w_gbath_east 系 2.10m + w_gbath_west_open_vanity 0.75m + w_gbath_west 1.35m——南侧 z=4.30 不封横墙）；生活阳台（R11）2.70m（w_balc_west 1.20m 洗衣机背墙 + w_balc_south 阳台侧 1.50m，0.30m 湿区口径；门洞墙 w_balc_east 阳台侧 1.20m 既定不贴）。厨房北墙 w_kit_north 3.60m 已 suppress_kitchen_north 改玻璃幕墙不可贴、z=2.40 的 3.60m 是四联动推拉门开口而非墙，v2 曾误按厨房可贴 8.40m 记账已作废。客餐厅仅 w_ent_west 在 x=10.80 z[2.40,2.90] 的 0.50m 可贴，餐厅按 E2 落地——贴满厨房可贴墙、透过推拉门形成连续砖面，不新增构造。R11（DEC-2026-10-07-R11）补灶台挡水条：东墙 w_ent_west 沿 along[1.27,2.17]（烟机宽 0.90m）自台面 0.90 贴至 1.40（range_hood 底缘 1.35），与下方 0.90m 杂砖带同墙堆叠、竖向不重叠；wall_region 补 room 字段，共墙两侧各贴各的脸，按 (wall, room) 去重。R11 同日 D4=L 型终裁（防水台 = 落地窗根部矮台，竖面 + 水平台面都贴）：构件为 overlay 新增 bay_sill living_south_waterproof_ledge（w_liv_south，150 高 × 150 出檐，业界常规口径、量级待量房），贴砖由新元素类型 sill_region 两段声明（front 竖面 6.20m×0.15m + top 台面 6.20m×0.15m = 1.86㎡），复用 wall-tile 层标签与开关。正砖候选：wall_tile_01 每平方米 66.7 元（300x600 东鹏白釉面）、wall_tile_02 122.2 元、wall_tile_03 100.0 元、wall_tile_kt_600x1200_01 94.4 元，均 status candidate，均无南宁成交价。杂砖单价全库无记录（仅两条人工规则：tile-comparison.yaml:164 与 procurement.md:246），未编数，遮蔽面暂计 0 并显形。遮蔽面精确值 3.87 平方米（厨房 3.42 = 东墙 2.16 + w_balc_east 1.08 + 残段 0.18，客卫 0.45 = 两处悬浮柜后 0.75m×0.30m）。贴砖高度三档（wall_tile_01，主材+人工+辅材，不减门洞）：A 防水高度（厨房 0.9m / 湿区淋浴 1.8m 其余 0.3m，与 budget-pitfalls.yaml 防水口径对齐）2,070–2,300 / B 全通高满铺（union 墙长 17.56m×2.65m = 46.53 平方米）6,284–6,982 / C 按 KT 报量 （38.88 平方米）5,250–5,833。KT 报价单 66 片 4,488 判分房错配：主卫 14.40 平方米超上限 11.55 平方米 25%、客卫 17.28 平方米超 15.11 平方米 14%，厨房反而少报 5.52 平方米——总量接近满铺但分房不可能成立，须回店按房重出，本条不采用其分房数。金意陶「厨房墙砖约 10 平方米」行判不可用。门口按单/双包边决定是否减洞（窗口面积不减），待量房；北墙玻璃幕与砖面收口待定；客厅落地幕墙根部防水台条带（D4）为水平面、不在本 3D 贴砖层，挂 COST-060-05 extras | DEC-2026-10-16-TILE-01现行量（2026-10-23 DEC-2026-10-23-R04 更新；2026-11-07 issue #98 第三阶段 S4 面层配方下沉改按宿主对象表达，数量不变）：墙 finish.tile_bands 19.5510㎡ + bay_sill finish.tile 15.9774㎡ = 35.5284㎡（墙段19、窗台面20；R04 客卫北墙砖段随东墙线拉直 +0.265㎡、阳台南墙砖段 +0.03㎡、东墙淋浴砖段拆二段面积不变、段数 17→18）；其中本轮新增6段低反坎19.7102m，front+top面积5.91305㎡。统一采用wall_tile_01候选价¥12/片、覆盖0.18㎡、损耗1.05，约¥70/㎡；材料估算35.5284×70≈¥2,487，非门店成交价。旧R11 15.33㎡/¥800等历史口径见DEC-2026-10-07-R11和C18，已由当前声明实算替代（原 overlay 平级 wall_region/sill_region，S4 起下沉为墙/构件特征）。2026-11-17 包管盒面：overlay pipe_box 声明 3 条（主卫/客卫各 1.00㎡、厨房 0.644㎡）+2.644㎡，全量 35.9836 → 38.6276㎡；材料估算 38.6276×70≈¥2,704（其中包管盒面 ¥185），仍非门店成交价。2026-11-26 量房回填：墙段 20.5155→19.5510㎡（墙段 18→19）、窗台面 15.4681→15.9774㎡、包管盒面 2.644㎡ 不变，全量 38.6276→38.1724㎡；材料估算 38.1724×70≈¥2,672（其中包管盒面 ¥185），仍非门店成交价。2026-11-27 业主实测回填：飘窗 sill/height 实测重算，窗台面 15.9774→15.9413㎡，全量 38.1724→38.1363㎡；材料估算 38.1363×70≈¥2,670（其中包管盒面 ¥185），仍非门店成交价。2026-11-27 干湿分离放弃：台盆贴砖带移墙（客卫旧带 −0.170㎡ + 新带 +0.228㎡、主卫新带 +0.347㎡），墙段 19.5510→19.9552㎡，全量 38.1363→38.5405㎡；材料估算 38.5405×70≈¥2,698（其中包管盒面 ¥185），仍非门店成交价。2026-11-27 阳台门取消：w_balc_east 待拆隔断上的阳台门 d_kit_balc 并不存在，门段两砖带删除，墙段 19.8862→19.6702㎡（段数 19→18），全量 38.4715→38.2555㎡；材料估算 38.2555×70≈¥2,678（其中包管盒面 ¥185），仍非门店成交价。2026-11-30 阶段 2 几何重标（量房参照回库）：墙 finish.tile_bands 与 bay_sill finish.tile 随宿主墙/构件按参照墙中线重标，全量 38.2555→38.7558㎡；材料估算 38.7558×70≈¥2,713（其中包管盒面 ¥185），仍非门店成交价。2026-12-02 主卫南墙北移 600mm：全量 38.7558→38.5758㎡；材料估算 38.5758×70≈¥2,700（其中包管盒面 ¥185），仍非门店成交价。2026-12-03 冻结布局：w_vrv_east 恢复实体并新增厨房侧贴砖带 0.6825×2.50=1.70625㎡，墙段 18→19、全量 38.5758→40.2821㎡；材料估算 40.2821×70≈¥2,820（其中包管盒面 ¥185），仍非门店成交价。2026-12-03 主卫换位：东墙砖带 1.76→2.2725m、防溅带 1.05→1.15m，墙段 +0.18675㎡；西南两条低反坎合并为一件连续构件，sill 段数 20→18 但面积不变，全量 40.2821→40.46884㎡。2026-12-03 几何对账：弧段改按共享 bay_sill footprint 的前缘长度/水平面积实算，窗台面 14.9970→14.89073㎡，全量 40.46884→40.36258㎡；2026-12-03 客卫台盆移东墙后墙砖 +0.0051㎡，全量 40.36768㎡；2026-12-03 客卫淋浴缩小后墙砖 +0.165㎡，全量 40.53268㎡。2026-12-03 本轮飘窗改动全撤：恢复主卧西上/南墙两条低反坎，窗台面 14.89073→14.99699㎡，全量 40.53268→40.63894㎡。 | ¥800 | owner_decision_pending |
| [ ] | — | COST-060-09 | 包管板材与砂浆主材 | 排水立管包管盒 3 条（主卫/客卫/厨房，主卫/厨房单管、客卫双管——客卫两根立管为业主 2026-12-07 实测，其余 infer的板材与灌砂浆主材：9mm 纤维水泥压力板 3.169㎡（包管本体盒面，不含多砌段砌体）与灌砂浆 0.2828m³。板材与砂浆单价均为市场价 infer/待核实（板材 ¥35/㎡，砂浆 ¥300/m³），非门店成交价；辅材由谁供应仍未知（同 COST-060-05），待供应商确认。 | 板材 3.169㎡ × ¥35/㎡ ≈ ¥111 + 砂浆 0.2828m³ × ¥300/m³ ≈ ¥85，合计约 ¥196；量自 shared/masonry-takeoff.ts 的 pipe_box 声明派生（pipeBoxBoardSqm / pipeBoxMortarCum） | 待报价/待算量 | quote_pending |
| [ ] | — | COST-060-06 | 搬运上楼和材料退补 | 明确电梯搬运上楼费及剩余材料处理 | 按合同说明 | 待报价/待算量 | contract_scope_pending |
| [ ] | — | COST-060-07 | 南阳台铺贴范围 | 南阳台方案未冻结，本项目前不得计入已确定工程量 | 待业主确认 | 待报价/待算量 | alignment_required |

- [ ] 每个费用项均有数量、单价、品牌型号或服务边界；“待报价/待算量”没有被当作0元。
- [ ] 各项报价合计与父工作包合同额一致；重复费用和排除项已标明。

| 勾选 | ID | 级别/节点/执行窗口 | 验收项 | 方法 | 通过标准 | 必需证据 | 检查标准指纹 | 结果/签名/日期 |
|---|---|---|---|---|---|---|---|---|
| [ ] | check_tile_door_gate | critical/引用 | 贴砖前先定门门禁：两卫门洞实测 + 门厚/包套定档 + 干湿接缝落门下，缺一不得贴砖 | 1. 量房实测两卫门洞宽、高与墙厚，逐扇登记实测值；不得用模型推断值或候选门标称尺寸施工。客卫现行模型洞宽 0.865m、高 2.445m，与候选卫生间门 2100×800mm 仍不一致，先核实再定门，不得静默改洞宽或改门宽。<br>2. 定门：门扇尺寸、门套形式（单包/双包）、门套厚度与外凸量，由卖门商家书面确认；视频作者的 4cm 双包套与外凸 0.5–1cm 是他家那扇门的数，不得直接抄，本户按实测门套定。<br>3. 排版：主卫干湿接缝与门套/收口条协调；客卫木纹砖洗漱带沿东墙南段铺贴，接缝按实际分区收口，不强行落在客卫门下。排版图或现场放样记录须标出接缝与门/分区的位置关系。<br> | 两卫门洞实测值已登记；门扇尺寸、门套形式与外凸量已书面定档；两卫地面接缝按实际分区与门套/收口条关系排版 | 两卫门洞宽、高与墙厚实测记录（逐扇）、卖门商家书面确认（门扇尺寸、门套形式、门套厚度与外凸量）、干湿接缝与门位置关系的排版图或现场放样照片 | `8cdfe7c8d78e16739ac4e5c2bc430c9a3b09209317b9562e2adef8aefc1b5a1f` | pending |
| [ ] | check_tile_hollow | critical/引用 | 空鼓检查 | 用空鼓锤轻敲每块砖的四角+中心 | 单片空鼓率 < 15%，整面墙 < 5% | 照片或检测记录 | `14d84fc29412d316aa132b3cf7be84926aca4ffc57bbb1eedf22595466473622` | pending |
| [ ] | check_tile_gap | major/引用 | 缝隙均匀 | 用塞尺测量相邻砖缝 | 2mm ± 0.5mm | 照片或检测记录 | `eaa7b89c54951eee2b875cc9dbcb3da86c67f1e79dc12e0bddff0e838a075053` | pending |
| [ ] | check_tile_flatness | major/引用 | 平整度 | 2m靠尺贴墙面，测量最大空隙 | < 2mm | 照片或检测记录 | `9ccf9e968afa81806aad107a25b96ed6889f3f076c73136734bff5c30572fccc` | pending |
| [ ] | check_tile_slope | critical/引用 | 坡度检查 | 倒水测试是否流向地漏 | 不积水 | 照片或检测记录 | `62cabb42085a6379c45ae6904e26909dddbaebb4bd2cb085a42ee15cbee31ceb` | pending |
| [ ] | check_tile_slope_same_day | critical/引用 | 贴砖当天倒水测坡：半盆水 10 秒内全部流向地漏 | 1. 贴砖当天倒半盆水，看水是不是顺畅流向地漏，10 秒内全部流向地漏、地面没有明显积水才算通过。<br>2. 水积在某一块不走，说明那块地面比地漏高、坡度做反；水流得很慢，说明坡度不够；两种情况都要当天返工重找坡。<br>3. 美缝后再发现坡度问题，返工成本翻倍；不得以“等美缝后再看”为由放过当天项。<br> | 贴砖当天倒半盆水，10 秒内全部流向地漏，地面无明显积水 | 贴砖当天倒水测坡照片或视频截图（水流向地漏可辨） | `360a1d753ab286581d8f0e0816d1fc00c5dda2b13466aa469325375da6a4fbc6` | pending |
| [ ] | check_sill_tile | major/引用 | 窗台/防水台面砖检查 | 逐个落地窗核对防水台 L 型两段——客厅、主卫、主卧、书房、西北次卧、东南客房、厨房的矮台竖面与水平台面是否都贴砖/窗台石、是否出檐收口、打胶是否连续；倒水试验窗框下沿不渗漏 | 声明范围内的防水台竖面与水平台面全段贴砖或窗台石；出檐/打胶收口连续，窗框下沿倒水不渗。客厅/卧室/书房挡水台按 150×150mm 估算（卧室/书房原 100×370mm 矮墙现场已拆，2026-12-20 业主确认，拆后剩余高度待现场复核）；厨房矮墙 100×370mm、主卫 100×470mm 按自家原始结构图 | 客厅/主卫/主卧/书房/西北次卧/东南客房/厨房落地窗根部防水台竖面与台面铺贴照片、窗框下沿倒水试验照片 | `77b7863dbeff568cc6c2e8e7655f98b43a005a1ee0cb3df6ade6910f46d32a62` | pending |
| [ ] | SCH-060-01 | major/before_start/阻塞解除后 | 排版、起铺点和收口方案确认 | 按房间核对铺贴方向、通缝关系、窄条位置、门槛和墙地收口 | 形成确认版排版图或现场放样记录 | tile_layout、signed_mockup_photos | `fb38fad214d1825cbd251ad1e089c2a9d26e8698a95aa34955a2960dc71b2caa` | pending |

- [ ] 决策门禁：2 项检查被 2 个未拍板决策阻塞（D20 卫生间门先定门再贴砖：门厚、包套形式与外凸量 → check_tile_door_gate；D11 空鼓分档与美缝天数 → check_tile_hollow）；阻塞期间不得判 passed，付款门槛保持 pending，登记表见 config/decision-gates.yaml。

- [ ] 所有 critical 检查通过；失败项已有整改和复验记录。
- [ ] 必需证据路径已登记且文件可打开。
- [ ] 付款门槛 `GATE-060-COMPLETE` 已由责任人确认。

<a id="pkg-065"></a>
## PKG-065｜卫生间美缝（先行）

- 通俗说明：两卫及客卫东墙洗漱带的瓷砖美缝，先行于其余区域（DEC-2026-10-22-R03 自 PKG-130 拆出）：清理并填充主卫、客卫确认范围内的墙地砖缝，砖缝干燥确认后施工；完成后做饰面层闭水，通过后放行洁具安装（PKG-100）。其余区域美缝见 PKG-130。
- 预算：¥500；合同：—；已付：¥0；预测：—
- 依赖：PKG-060；就绪：`blocked`；执行：`not_started`
- 责任角色：美缝师傅、业主；付款门槛：`GATE-065-COMPLETE`
- 当前付款门槛状态：`pending`

### 关联项目数据

| 数据文件 | 本工作包引用范围 | 映射状态 |
|---|---|---|
| [config/model/envelope/openings.yaml](../../config/model/envelope/openings.yaml) | ids=entry_garden_floor,entry_foyer_floor,corridor_floor,main_corridor_floor,guest_bath_open_vanity_floor,north_platform_floor | mapped |
| [config/model/envelope/floor-zones.yaml](../../config/model/envelope/floor-zones.yaml) | ids=entry_garden_floor,entry_foyer_floor,corridor_floor,main_corridor_floor,guest_bath_open_vanity_floor,north_platform_floor | mapped |
| [config/model/envelope/finish-defaults.yaml](../../config/model/envelope/finish-defaults.yaml) | ids=entry_garden_floor,entry_foyer_floor,corridor_floor,main_corridor_floor,guest_bath_open_vanity_floor,north_platform_floor | mapped |
| [config/layout/model-geometry.yaml](../../config/layout/model-geometry.yaml) | ids=w_balc_south,w_gbath_east,w_gbath_south_entry,w_gbath_west,w_mbath_east,w_mbath_south | mapped |
| [config/model/envelope/openings.yaml](../../config/model/envelope/openings.yaml) | ids=mbath_north_waterproof_ledge,mbath_west_lower_waterproof_ledge | mapped |
| [config/model/envelope/floor-zones.yaml](../../config/model/envelope/floor-zones.yaml) | ids=mbath_north_waterproof_ledge,mbath_west_lower_waterproof_ledge | mapped |
| [config/model/envelope/finish-defaults.yaml](../../config/model/envelope/finish-defaults.yaml) | ids=mbath_north_waterproof_ledge,mbath_west_lower_waterproof_ledge | mapped |

当前项目数据指纹：`sha256:8bd965da6000e1becad2ca060a8108854de8d0f805ba19ea759b3423e2bbc39c`。记录检查通过时，将此指纹与检查标准指纹写入审计记录；任何输入变化都会把旧通过记录标为 stale。


### 预算拆分核对

| 勾选 | 优先级 | 费用ID | 独立费用项 | 包含内容 | 数量或计价依据 | 当前金额 | 状态 |
|---|---|---|---|---|---|---:|---|
| [ ] | — | COST-065-01 | 美缝材料（卫生间） | 写明品牌、系列、颜色、使用区域和材料数量（湿区用料与干区分开登记） | 全屋美缝定额 4,500 按砖缝长度估算占比拆分（湿区约 56m / 全屋约 750m，DEC-2026-10-22-R03），待铺砖完成后按实测缝长复核 | 待报价/待算量 | quantity_pending |
| [ ] | — | COST-065-02 | 清缝填缝和清理人工（卫生间） | 包含施工前清缝、填充、压缝和完工清理 | 明确按面积、长度或包干计价 | 待报价/待算量 | quote_pending |

- [ ] 每个费用项均有数量、单价、品牌型号或服务边界；“待报价/待算量”没有被当作0元。
- [ ] 各项报价合计与父工作包合同额一致；重复费用和排除项已标明。

| 勾选 | ID | 级别/节点/执行窗口 | 验收项 | 方法 | 通过标准 | 必需证据 | 检查标准指纹 | 结果/签名/日期 |
|---|---|---|---|---|---|---|---|---|
| [ ] | check_tile_grout_dry | major/引用 | 美缝前砖缝干燥确认 | 1. 贴砖完成且粘结层养护期满（按所用粘结材料说明，不早于铺贴后 7 天）后方可确认。<br>2. 逐区查砖缝：缝内干燥、无明水、无返潮发暗；卫生间坡度倒水试验后至少晾置 48h 再复查。<br>3. 确认后至美缝完成期间，卫生间不得淋水、不得用水冲洗地面；其他区域同此口径。<br> | 缝内干燥无明水，粘结层养护期满，有确认日期记录 | 砖缝干燥近照（两卫各一套）、铺贴完成日期与确认日期记录 | `6cf3d43ddaf604a71ff39cc1806ae40dee96442e4dbbbc65bf8bdc4de11701e7` | pending |
| [ ] | check_wp_finish_flood | critical/引用 | 饰面层闭水试验（美缝后、洁具安装前，两卫分别记录） | 1. 美缝完成且养护满后、洁具安装前进行；主卫、客卫分别堵地漏蓄水并分别记录，不得合并成一条。<br>2. 蓄水 3–5cm，标记水位线，等待 48 小时。<br>3. 查水位无明显下降，去楼下看对应天花无渗水、无湿痕。<br>4. 发现渗漏先定位整改（砖缝、地漏周边、管根优先），整改后重新蓄水 48h 复验，记录追加不覆盖。<br> | 48h 后水位无明显下降，楼下无渗水 | 蓄水起始水位线照片（两卫各一套）、48h 水位线照片（两卫各一套）、楼下天花无渗漏照片（两卫各一套） | `66f95204827fe98813caf24e34b54e216ae83c12b31480fc996b071144f92fde` | pending |
| [ ] | SCH-065-01 | major/before_start/阻塞解除后 | 美缝前砖缝干燥确认（卫生间，DEC-2026-10-22-R02/R03） | 按 config/acceptance.yaml 的 check_tile_grout_dry 确认两卫范围：粘结层养护期满、缝内干燥无明水，倒水试验后晾置满 48h 复查 | 两卫砖缝干燥确认记录齐全，确认日期不早于铺贴完成 7 天 | dimensioned_photos、defect_list | `d65549d48265601fb5327dd22192c04e58bf153f8c4feb4922552f6bff784cb8` | pending |
| [ ] | SCH-065-02 | major/completion/阻塞解除后 | 卫生间美缝范围、颜色和成品质量逐段检查 | 按两卫沿每条砖缝检查漏做、断缝、气泡、凹陷、色差和瓷砖污染 | 两卫确认范围内无漏项，填充连续饱满，颜色符合样板，瓷砖表面清洁 | signed_sample_photos、room_completion_photos、defect_list | `c8c662c8f7c83aef694932e0274b775b1db7f04afd64039371f242f58d8a937c` | pending |
| [ ] | SCH-065-03 | critical/completion/阻塞解除后 | 饰面层闭水试验（DEC-2026-10-22-R02，洁具安装前置门禁；原 SCH-130-03 随拆包迁入） | 按 config/acceptance.yaml 的 check_wp_finish_flood 执行：美缝养护满后两卫分别蓄水 3–5cm、48h，查水位与楼下天花；不合格整改后重新计时复验 | 两卫饰面闭水 48h 水位无明显下降、楼下无渗漏，记录齐全 | dimensioned_photos、completion_photos | `8b41ec992cd23ad80268b983fc17eb510e0e42b1011e5b42fd19a03d338589ce` | pending |

- [ ] 决策门禁：2 项检查被 2 个未拍板决策阻塞（D11 空鼓分档与美缝天数 → check_tile_grout_dry；D5 打压档位与闭水档位 → check_wp_finish_flood）；阻塞期间不得判 passed，付款门槛保持 pending，登记表见 config/decision-gates.yaml。

- [ ] 所有 critical 检查通过；失败项已有整改和复验记录。
- [ ] 必需证据路径已登记且文件可打开。
- [ ] 付款门槛 `GATE-065-COMPLETE` 已由责任人确认。

<a id="pkg-070"></a>
## PKG-070｜吊顶龙骨、隐蔽复验与封板

- 通俗说明：先搭建吊顶内部支撑骨架，再联合检查吊顶里面的空调和水电；确认压力、排水、开口和检修条件全部合格后，才用石膏板或吊顶板封闭。
- 预算：¥6,000；合同：—；已付：¥0；预测：—
- 依赖：PKG-030、PKG-040、PKG-050；就绪：`blocked`；执行：`not_started`
- 责任角色：吊顶师傅、空调商、水电师傅、业主；付款门槛：`GATE-070-CEILING-CLOSED`
- 当前付款门槛状态：`pending`
- 阻塞项：BLK-HVAC-DEEPENING

### 关联项目数据

| 数据文件 | 本工作包引用范围 | 映射状态 |
|---|---|---|
| [config/model/envelope/ceiling.yaml](../../config/model/envelope/ceiling.yaml) | all=true | mapped |

当前项目数据指纹：`sha256:7ef5aa15139acd8b5ffb25281f02073e09582fe6bcb776531f36ba7a055a75e4`。记录检查通过时，将此指纹与检查标准指纹写入审计记录；任何输入变化都会把旧通过记录标为 stale。


### 预算拆分核对

| 勾选 | 优先级 | 费用ID | 独立费用项 | 包含内容 | 数量或计价依据 | 当前金额 | 状态 |
|---|---|---|---|---|---|---:|---|
| [ ] | — | COST-070-01 | 轻钢龙骨和固定材料 | 吊顶内部金属支撑骨架、吊杆和连接件 | 按吊顶展开面积和造型统计；数量拟由 2026-10-08-C01 吊顶算量子系统派生（npm run takeoff:ceiling / GET /api/ceiling/takeoff，读 config/model/envelope/ceiling.yaml 逐分区声明），不手抄数字；截至 2026-10-07 尚未发生 | 待报价/待算量 | quantity_pending |
| [ ] | — | COST-070-02 | 石膏板吊顶面层 | 写明板材类型、层数、防潮要求、接缝材料和安装人工 | 按展开面积报价；数量拟由吊顶算量子系统按 trade=gypsum_board 派生（窗帘盒人工拟于 2026-10-08-C02 拆成延长米单列，rate 待报价，数量显形在预算快照 pendingLabor）；截至 2026-10-07 尚未发生 | 待报价/待算量 | quote_pending |
| [ ] | — | COST-070-03 | 厨房卫生间集成吊顶 | 铝制扣板、边条、安装及设备开孔，不含取暖换气设备（DEC-2026-10-05-R3：浴霸划出自购定入 COST-100-06，凉霸不做）；2026-10-03 捆绑手写报价单 9,537 元（含收边、2浴霸、凉霸、灯）保留为设备拆分证据，2026-10-12 原件已归档、分项已可读，裸价重报仍待取得 | 剩余范围已由原件分项直接读出 = 4,540 元（板面 16.37㎡×198=3,241 + 灯 12块×90=1,080 + 未辨识项 219；9,537 − 凉霸 999 − 浴霸 2×1,999），非成交价；面积/板块数按 trade=aluminum_buckle 由算量子系统派生（厨房+两卫，300×300 分格） | ¥4,500 | quoted_pending_optimization |
| [ ] | — | COST-070-04 | 风口检修口灯孔和窗帘盒边缘处理 | 按确认图纸逐个计数，明确开孔和加固是否另收费 | 待空调灯具和窗帘图确认；窗帘盒本体人工拟按 2026-10-08-C02 延长米口径（当前机器实算 17.213m，rate 待报价），本条只含边缘收口与开孔；截至 2026-10-07 尚未发生 | 待报价/待算量 | interface_pending |
| [ ] | — | COST-070-05 | 主卧西南转角弧形窗帘收口板 | 2026-12-15 业主裁定「做弧形收口板」：主卧西南转角两段矩形薄盒（curtain_box_master_bay_south / curtain_box_master_bay_west，见 ceiling.yaml 2026-12-12 验收补充）都是矩形区、表达不了 curtain_master_west 轨道的 SW 圆角弧段（R0.435、圆心 (0.8954,8.885) 四分之一圆弧），模型里转角处轨道外露；做顺弧包住轨道的弧形收口板 1 段（弧长约 0.6833m），材质与工艺同相邻薄窗帘盒，归吊顶木作（PKG-070）；单价待报价，数量显形、金额不编 | 1段（弧长约 0.6833m，声明弧实算，见 quantity_declared.source） | 待报价/待算量 | quote_pending |

- [ ] 每个费用项均有数量、单价、品牌型号或服务边界；“待报价/待算量”没有被当作0元。
- [ ] 各项报价合计与父工作包合同额一致；重复费用和排除项已标明。

| 勾选 | ID | 级别/节点/执行窗口 | 验收项 | 方法 | 通过标准 | 必需证据 | 检查标准指纹 | 结果/签名/日期 |
|---|---|---|---|---|---|---|---|---|
| [ ] | check_carp_keel | critical/引用 | 吊顶龙骨间距 | 测量主龙骨间距，检查吊杆是否牢固 | 龙骨间距 ≤ 400mm，吊杆无松动 | 照片或检测记录 | `4517cc40d4e64bc5bbfe2ea85acd95ee1f91403ec8c5340f32b68bb97f8fa68d` | pending |
| [ ] | check_carp_board | major/引用 | 石膏板拼接 | 检查板间是否留缝、转角是否整板 | 板间留 V 型缝，转角用整板（7字角），背板 ≥ 9mm | 照片或检测记录 | `7bcb39f68a5c311d42a7c35f45d7efe625a18052445dadb190701a8d0969e60e` | pending |
| [ ] | check_hvac_access_coordination_before_ceiling | critical/引用 | 封板前三方对接：检修口对准电控盒、回风密封、风口不被遮挡 | 1. 吊顶、空调、全屋定制三方在封板前对接定位：检修口对准电控盒、能伸头检修，不得被衣柜、灯具、窗帘盒挡住。<br>2. 回风口与吊顶之间缝隙要密封，不得留大缝吸吊顶内灰尘；密封后回风口滤网清洗频率要写进交接记录。<br>3. 送回风口与吊顶风口对齐、无遮挡；对不齐或被挡住，不得封板。<br> | 检修口对准电控盒且不被遮挡；回风缝隙密封；风口对齐无遮挡 | 封板前三方对接定位照片（检修口、电控盒、回风口位置可辨） | `4aa1836e136a0c635c297026bb2b9014626041d2757f4bc259fc44f9947d4e29` | pending |
| [ ] | SCH-070-01 | critical/before_covering/阻塞解除后 | 吊顶封板联合验收 | 复查空调保压、冷凝水、风口、回风、检修口、上部水电和全部隐蔽影像 | PKG-030与PKG-040关键验收全部通过并完成相关方签字 | signed_ceiling_close_permit、concealed_work_photos | `7fb4536cff82b223d25c66e202f15dbba75293d79e1220029f09d0a88045b82a` | pending |
| [ ] | SCH-070-02 | critical/completion/阻塞解除后 | 吊顶完成面和设备开口复核 | 测量标高、平整度、板缝处理、检修口和风口开孔尺寸 | 与确认图纸及厂家尺寸一致，设备可安装和检修 | measurement_record、completion_photos | `488f3b60398bec9a9c19e44a1b9a3eda19e6e29507c4b59ac4e19cadc6c97540` | pending |

- [ ] 决策门禁：2 项检查被 2 个未拍板决策阻塞（D9 龙骨间距档位 → check_carp_keel；D15 石膏板与辅材档位 → check_carp_board）；阻塞期间不得判 passed，付款门槛保持 pending，登记表见 config/decision-gates.yaml。

- [ ] 所有 critical 检查通过；失败项已有整改和复验记录。
- [ ] 必需证据路径已登记且文件可打开。
- [ ] 付款门槛 `GATE-070-CEILING-CLOSED` 已由责任人确认。

<a id="pkg-080"></a>
## PKG-080｜墙顶面基层与涂装

- 通俗说明：修补墙顶面、批刮腻子、打磨并涂刷底漆和面漆；正式大面积施工前先做真实墙面颜色样板，完工后检查裂缝、色差和表面缺陷。
- 预算：¥11,500；合同：—；已付：¥0；预测：—
- 依赖：PKG-060、PKG-070；就绪：`blocked`；执行：`not_started`
- 责任角色：涂装师傅、业主；付款门槛：`GATE-080-COMPLETE`
- 当前付款门槛状态：`pending`

### 关联项目数据

| 数据文件 | 本工作包引用范围 | 映射状态 |
|---|---|---|
| [config/layout/model-geometry.yaml](../../config/layout/model-geometry.yaml) | ids=w_balc_west,w_be_north,w_be_west,w_cent_south,w_east_upper,w_ent_west,w_gbath_east,w_gbath_west,w_mb_east,w_mbath_east,w_mbath_south,w_nw_south,w_st_east,w_st_east_thick,w_st_north,w_strip_east,w_vrv_east | mapped |
| [config/model/envelope/openings.yaml](../../config/model/envelope/openings.yaml) | ids=bedroom_nw_north_bay,bedroom_se_south_bay,master_bath_west_bay,master_bath_west_lower_bay,master_bedroom_south_bay,master_bedroom_west_bay,master_bedroom_west_mid_bay,study_south_bay | mapped |
| [config/model/envelope/floor-zones.yaml](../../config/model/envelope/floor-zones.yaml) | ids=bedroom_nw_north_bay,bedroom_se_south_bay,master_bath_west_bay,master_bath_west_lower_bay,master_bedroom_south_bay,master_bedroom_west_bay,master_bedroom_west_mid_bay,study_south_bay | mapped |
| [config/model/envelope/finish-defaults.yaml](../../config/model/envelope/finish-defaults.yaml) | ids=bedroom_nw_north_bay,bedroom_se_south_bay,master_bath_west_bay,master_bath_west_lower_bay,master_bedroom_south_bay,master_bedroom_west_bay,master_bedroom_west_mid_bay,study_south_bay | mapped |

当前项目数据指纹：`sha256:13e1edeb25d0120e3e0088b4b8b3970d65d3d0d6db3719118d0fa583360e85ff`。记录检查通过时，将此指纹与检查标准指纹写入审计记录；任何输入变化都会把旧通过记录标为 stale。


### 预算拆分核对

| 勾选 | 优先级 | 费用ID | 独立费用项 | 包含内容 | 数量或计价依据 | 当前金额 | 状态 |
|---|---|---|---|---|---|---:|---|
| [ ] | — | COST-080-01 | 墙顶面修补和基层处理 | 处理裂缝、孔洞、松散层和新旧墙交界，特殊问题须单列 | 待交房查验和现场测量 | 待报价/待算量 | site_measurement_pending |
| [ ] | — | COST-080-02 | 找平和批刮腻子 | 写明材料品牌、施工遍数、厚度以及阴阳角处理 | 按实际施工面积报价 | 待报价/待算量 | quote_pending |
| [ ] | — | COST-080-03 | 打磨底漆和面漆 | 写明漆品牌系列、色号、底漆与面漆遍数以及人工 | 按实际施工面积报价 | 待报价/待算量 | quote_pending |
| [ ] | — | COST-080-04 | 颜色样板和成品保护 | 大面积涂刷前制作样板，施工时保护门窗、柜体和地面 | 按合同范围 | 待报价/待算量 | contract_scope_pending |

- [ ] 每个费用项均有数量、单价、品牌型号或服务边界；“待报价/待算量”没有被当作0元。
- [ ] 各项报价合计与父工作包合同额一致；重复费用和排除项已标明。

| 勾选 | ID | 级别/节点/执行窗口 | 验收项 | 方法 | 通过标准 | 必需证据 | 检查标准指纹 | 结果/签名/日期 |
|---|---|---|---|---|---|---|---|---|
| [ ] | check_paint_surface | major/引用 | 漆膜质量检查 | 用侧光（手机手电筒贴墙斜照）检查墙面与顶面。<br>看是否有：刷痕、流挂、起泡、颗粒、色差、斑驳。<br>顶面加查：开上照灯（漫反射灯）复查一遍，灯光斜射会放大漆面不平。<br> | 侧光 45° 下无明显瑕疵，颜色均匀；顶面在上照灯开启下无明显斑驳 | 照片或检测记录 | `3e00bb128672ba598d0c5554030df3f9353ceabf85f7b8d41435371a6f8d99cb` | pending |
| [ ] | check_paint_env | warning/引用 | 施工环境记录 | 刷漆时记录室内温湿度。<br>低于 5°C 或湿度 > 85% 不宜施工。<br> | 施工期间温度 ≥ 5°C，湿度 ≤ 85% | 照片或检测记录 | `3cd0bb0aa93536ad57046e771f32447962a54bd2a0e2bce564292051cb28b24c` | pending |
| [ ] | check_paint_reserve | info/引用 | 留罐记录 | 留半罐调好的漆，用保鲜膜封口盖紧，标注色号和涂刷位置 | 每个颜色留 0.5L 以上，标注色号+房间 | 照片或检测记录 | `f0ac1d0ed081575305b1d02ec0a8a3d96eac97bafe4ce2db72ff05329c996266` | pending |
| [ ] | SCH-080-01 | major/before_start/阻塞解除后 | 颜色和现场样板确认 | 在实际墙面制作样板并在日间、夜间照明条件下观察 | 色号、光泽和使用房间经业主确认 | signed_sample_photos | `fee5ec43ebd37a94cabe72ce77782904467473dd2b7890c9b72560ffb5bb670c` | pending |

- [ ] 所有 critical 检查通过；失败项已有整改和复验记录。
- [ ] 必需证据路径已登记且文件可打开。
- [ ] 付款门槛 `GATE-080-COMPLETE` 已由责任人确认。

<a id="pkg-090"></a>
## PKG-090｜室内门及厨房门

- 通俗说明：在墙面和地面厚度确定后重新测量门洞，生产并安装卧室门、卫生间门及厨房玻璃门；厨房门还要满足燃气单位确认的分隔要求。2026-12-15 起本包另含口袋门南侧固定木饰面挡板（kitchen_pocket_door_south_baffle，厚 18mm×高 2.5m×长 0.63625m，木饰面 #b79e7c，沿叠收区南面留 23.5mm 间隙，单面投影 1.590625㎡），按图施工、报价按项列明。
- 预算：¥9,000；合同：—；已付：¥0；预测：—
- 依赖：PKG-060、PKG-080；就绪：`blocked`；执行：`not_started`
- 责任角色：门供应商、业主；付款门槛：`GATE-090-COMPLETE`
- 当前付款门槛状态：`pending`
- 阻塞项：BLK-GAS-DOOR

### 关联项目数据

| 数据文件 | 本工作包引用范围 | 映射状态 |
|---|---|---|
| [config/layout/model-geometry.yaml](../../config/layout/model-geometry.yaml) | collections=openings | partial |
| [config/model/envelope/openings.yaml](../../config/model/envelope/openings.yaml) | ids=kitchen_dining_sliding_door | partial |
| [config/model/envelope/floor-zones.yaml](../../config/model/envelope/floor-zones.yaml) | ids=kitchen_dining_sliding_door | partial |
| [config/model/envelope/finish-defaults.yaml](../../config/model/envelope/finish-defaults.yaml) | ids=kitchen_dining_sliding_door | partial |
| [config/model/envelope/openings.yaml](../../config/model/envelope/openings.yaml) | ids=kitchen_pocket_door_south_baffle | partial |
| [config/model/envelope/floor-zones.yaml](../../config/model/envelope/floor-zones.yaml) | ids=kitchen_pocket_door_south_baffle | partial |
| [config/model/envelope/finish-defaults.yaml](../../config/model/envelope/finish-defaults.yaml) | ids=kitchen_pocket_door_south_baffle | partial |
| [config/model/envelope/openings.yaml](../../config/model/envelope/openings.yaml) | ids=guest_bath_open_vanity_floor | partial |
| [config/model/envelope/floor-zones.yaml](../../config/model/envelope/floor-zones.yaml) | ids=guest_bath_open_vanity_floor | partial |
| [config/model/envelope/finish-defaults.yaml](../../config/model/envelope/finish-defaults.yaml) | ids=guest_bath_open_vanity_floor | partial |

当前项目数据指纹：`sha256:94f082593647c5e7ca1ac32e0408c85f67b40ec1032377194d07d9048e39f61e`。记录检查通过时，将此指纹与检查标准指纹写入审计记录；任何输入变化都会把旧通过记录标为 stale。


### 预算拆分核对

| 勾选 | 优先级 | 费用ID | 独立费用项 | 包含内容 | 数量或计价依据 | 当前金额 | 状态 |
|---|---|---|---|---|---|---:|---|
| [ ] | — | COST-090-01 | 卧室和书房室内门 | 门扇门套门锁合页门吸运输安装和密封收边均需写明 | 4樘 | 待报价/待算量 | quote_pending |
| [ ] | — | COST-090-02 | 卫生间门 | 主卫单扇实心吊轨口袋门（轨道/主卧侧浅套板/门锁/门套/安装/密封收边全包口径待书面报价），客卫防潮玻璃平开门；共2樘，主卫洞口0.79×2.45m，客卫按实测 | 2樘 | 待报价/待算量 | quote_pending |
| [ ] | — | COST-090-03 | 厨房多扇联动玻璃推拉门 | 推动一扇门时相邻门扇可随动；写明门扇数量、轨道、玻璃、型材、五金、安装收边和燃气验收适用条件。2026-12-03 曾选口袋门外侧完全开放；2026-12-11 南挡板恢复、2026-12-15 业主裁定南挡板进施工图与造价——南挡板为独立 wall_run 对象 kitchen_pocket_door_south_baffle（木饰面 18mm 厚、高 2.5m、长 0.63625m，#b79e7c，沿叠收区南面 +23.5mm 缝，单面投影 0.63625×2.5=1.590625㎡，归本包 COST-090-03，待报价）；门洞两侧仍不加门套或封边。口袋门顶轨、洞口上框和过梁藏入吊顶，正常视角不单独渲染；生活阳台门上框与过梁同步隐藏，两侧门框保留。洞口实测2794×2555mm（2026-11-27业主激光实测，survey/701_survey_corrected.yaml openings_mm.kitchen_dining），面积7.14㎡；E号门窗线上单价旧口径已于2026-12-06收口：原¥568/㎡与按它算出的锚作废（两轮电商核实9页均无此价，该经济款页面无联动选项且规格表写地轨）；线上同门型（四联动吊轨、单层透明、非目标配置）展示价只记参考带，不是报价也不是锚，未含超白长虹8mm、哑光黑、暗拉手与洞口2555高的定制加价，数字与证据见schedule/procurement.md采购组06；锚价待建材市场书面报价；旧锚¥5,214.24（按旧洞口3.6×2.55m=9.18㎡算）同样作废，不得再用。规格定稿：四扇联动吊轨、轨道盒高度不超过50mm、门扇带以墙中线定位且带宽不超过235mm、钢构件受力基层、超白长虹单层8mm钢化带3C且瓦楞面朝餐厅、嵌入式暗拉手；14项问店清单见schedule/procurement.md采购组06 | 1组（厨房四联动门）；口袋门南挡板 0.63625×2.5=1.590625㎡（单面投影，18mm 木饰面 #b79e7c，双面饰面/封边是否另计按报价列明） | 待报价/待算量 | gas_requirement_pending |
| [ ] | — | COST-090-04 | 门洞修正和额外基层 | 只有复尺发现确需处理时才发生，须先报价确认 | 待复尺 | 待报价/待算量 | site_measurement_pending |

- [ ] 每个费用项均有数量、单价、品牌型号或服务边界；“待报价/待算量”没有被当作0元。
- [ ] 各项报价合计与父工作包合同额一致；重复费用和排除项已标明。

| 勾选 | ID | 级别/节点/执行窗口 | 验收项 | 方法 | 通过标准 | 必需证据 | 检查标准指纹 | 结果/签名/日期 |
|---|---|---|---|---|---|---|---|---|
| [ ] | check_dw_swing | major/引用 | 门开关与门框 | 逐个门开关测试，检查门框灌浆 | 开关顺畅无异响，门框灌浆密实，合页螺丝全打 | 照片或检测记录 | `6a0356ca5842d845245e51595442d138b130a5b0758575e6289ff3fbb3e6479a` | pending |
| [ ] | check_dw_seal | major/引用 | 密封胶检查 | 检查门套/窗框密封胶打设 | 密封胶均匀连续无断点，门吸避开踢脚线 | 照片或检测记录 | `2616672efb094cc01e80f864852f4704d67df16d0d0d054bd8e37545221f5d4f` | pending |
| [ ] | check_tile_door_seam_closed | critical/引用 | 门安装后关门复核：干湿接缝不可见 | 1. 门安装完成后逐卫关门检查：干湿接缝落在门扇/门套正下方，关门后不可见，并留照片。<br>2. 复核不通过，返工责任按合同执行，不得以“已贴完”放行；返工涉及重贴时，复核须待重贴后重新做。<br> | 关门后干湿接缝不可见 | 门安装后关门状态接缝不可见照片（两卫各一套） | `3a62fbf4d9306aa9d5d580e51c223a703ec6955fcd43721568635a963d306c2c` | pending |
| [ ] | SCH-090-01 | critical/before_order/阻塞解除后 | 门洞复尺及厨房燃气分隔条件确认 | 逐樘记录完成面洞口尺寸，并核对燃气单位或物业的书面要求 | 复尺单签认且厨房门方案满足确认要求 | door_measurement_sheet、gas_requirement_record | `28be438e46d03f79bfbc43679fad07532fa12716d8dccb0d1049594c6412791e` | pending |

- [ ] 决策门禁：1 项检查被 1 个未拍板决策阻塞（D20 卫生间门先定门再贴砖：门厚、包套形式与外凸量 → check_tile_door_seam_closed）；阻塞期间不得判 passed，付款门槛保持 pending，登记表见 config/decision-gates.yaml。

- [ ] 所有 critical 检查通过；失败项已有整改和复验记录。
- [ ] 必需证据路径已登记且文件可打开。
- [ ] 付款门槛 `GATE-090-COMPLETE` 已由责任人确认。

<a id="pkg-100"></a>
## PKG-100｜两个卫生间的洁具与五金

- 通俗说明：安装马桶、浴室柜、台盆、龙头、花洒、地漏和相关五金，逐件试水、排水并检查接头是否渗漏、安装是否牢固。饰面层闭水通过（PKG-065 卫生间美缝先行包放行，DEC-2026-10-22-R02/R03）后方可安装。
- 预算：¥8,000；合同：—；已付：¥0；预测：—
- 依赖：PKG-060、PKG-080、PKG-040、PKG-065；就绪：`blocked`；执行：`not_started`
- 责任角色：洁具供应商、水电师傅、业主；付款门槛：`GATE-100-COMPLETE`
- 当前付款门槛状态：`pending`
- 阻塞项：BLK-MASTER-VANITY-SKU

### 关联项目数据

| 数据文件 | 本工作包引用范围 | 映射状态 |
|---|---|---|
| [config/house.yaml](../../config/house.yaml) | ids=mb.washbasin_cabinet,mbath.toilet,mbath.exhaust_fan,gbath.toilet,gbath.exhaust_fan,gbath.mirror_cabinet | partial |
| [config/house.yaml](../../config/house.yaml) | ids=gbath.vanity | partial |
| [config/plumbing.yaml](../../config/plumbing.yaml) | ids=faucet_mbath_vanity,drain_mbath_vanity,shower_mbath,toilet_mbath,drain_mbath_toilet,drain_mbath_shower,drain_mbath_floor,faucet_gbath_vanity,drain_gbath_vanity,shower_gbath,toilet_gbath,drain_gbath_shower,drain_gbath_floor,drain_riser_master_bath,drain_riser_guest_bath,duct_mbath_exhaust,duct_gbath_exhaust | partial |
| [config/model/envelope/openings.yaml](../../config/model/envelope/openings.yaml) | ids=shower_screen_mbath,multi_panel_sliding_door_gbath | partial |
| [config/model/envelope/floor-zones.yaml](../../config/model/envelope/floor-zones.yaml) | ids=shower_screen_mbath,multi_panel_sliding_door_gbath | partial |
| [config/model/envelope/finish-defaults.yaml](../../config/model/envelope/finish-defaults.yaml) | ids=shower_screen_mbath,multi_panel_sliding_door_gbath | partial |

当前项目数据指纹：`sha256:dbd56d7e74cc9ffcdd1af9ecd4ae6f1d20d67d1ef1fdc79ee2cbcdc55ca01193`。记录检查通过时，将此指纹与检查标准指纹写入审计记录；任何输入变化都会把旧通过记录标为 stale。


### 预算拆分核对

| 勾选 | 优先级 | 费用ID | 独立费用项 | 包含内容 | 数量或计价依据 | 当前金额 | 状态 |
|---|---|---|---|---|---|---:|---|
| [ ] | — | COST-100-01 | 马桶 | 分别记录主卫生间和客卫生间的型号坑距角阀软管安装及旧孔处理；2026-11-27 自家设计走一轮：主选换为九牧智能马桶 ZS690P ¥2,413.15/台×2=¥4,826.30，计价取整 ¥4,826（京东/天猫实付价，2026-11-27；脚踢感应翻盖+翻圈、坑距无极 280–400mm、铂金除臭）；旧主选 ZS520I-S2-305 ¥1,514.70/台降为备选（无自动翻盖、盖子手掀手合）；2026-10-03 轮次九牧 ZQ6650 两台封顶 5,598 元（cap）作废。须核低水压适配、送装与质保，及自动翻盖三问（能否关掉自动翻盖、误触发、脚感件耐久）；两卫坑距 305/400 未核（pending-site-data #31）前不得定死 | 2台，九牧 ZS690P ¥2,413.15/台（2026-11-27 京东/天猫实付价） | ¥4,826 | owner_selected_pending_verification |
| [ ] | — | COST-100-02 | 浴室柜台盆和镜柜 | 分卫生间记录柜体材质尺寸龙头下水安装和墙体固定条件；2026-10-07（DEC-2026-10-07-R02）业主先入账 1,500 元/主卫，柜型/台盆形式/龙头形式均未定（BLK-MASTER-VANITY-SKU），客卫 2,000 元定制/非标预算保留（0.80×0.48m + 柜背影缝 0.03 悬浮柜，2026-12-16 离墙整改定进深，2026-12-03 移客卫东墙南段；不再含云鲸JX基站仓，机器人已迁厨房西北柜东端。柜体/台盆/龙头 SKU 与东墙挂载条件待同图会审）。三条路径及 MEP 后果：A 买柜体+岩板台面、台上盆与壁挂龙头按 DEC-2026-10-03-R1 单配 → 主卫给排水三点（faucet_mbath_vanity / drain_mbath_vanity / water-master-bath，坐标以 config/plumbing.yaml 为准）全不动、给排水参数与柜体 SKU 解耦（推荐，约1,800~2,400）；B 厂家一体盆成品柜 1,500 全包 → 台上盆意图放弃、上述三点随柜体重定、water-master-bath 退回 pending 重画；C 维持 R12 设计 3,000。**主卫 1,500 只是预算入账，不等于成品一体盆方案**。注意与主卧通顶定制柜 mb.full_height_cabinet（归 wardrobe、二期 P2-100）是两套东西，不得混同或双计。成本对象归属（2026-11-06 issue #98 PR-8）：targets 登记 mb.washbasin_cabinet（主卫过渡洗手柜 1.05m）与 gbath.vanity（客卫定制柜）两件在役柜体；客卫镜柜 gbath.mirror_cabinet 为候选未冻结，未登记、不构成本项归属认定 | 2套：主卫1,500（预算先入账，选型未定）+ 客卫2,000（0.80×0.48m+影缝0.03 定制柜，东墙南段），2026-10-07 目标3,500元 | ¥3,500 | candidate_pending_quote |
| [ ] | — | COST-100-03 | 花洒 | 分卫生间记录混水阀花洒组件安装辅材和水压适配；2026-10-07（DEC-2026-10-07-R02）由 R12 的千元级恒温档2,000下调至1,300：两套均普通明装、阀体与阀芯不降级；显式放弃花洒侧二级恒温，恒温改由海尔 KL7PRO 水伺服（DEC-2026-10-05-R5）在热水器侧承担一级；阀体/阀芯保持墙里件定位，不得按耗材采购；京造/九牧/恒洁同档待选型 | 2套，2026-10-07 目标1,300元 | ¥1,300 | candidate |
| [ ] | — | COST-100-04 | 地漏角阀软管及卫生间小五金 | 按点位逐件列数量品牌型号和安装费用；2026-10-03 轮次的龙头下水角阀约1,200元与通用五金约1,500元同归本项，不得叠加；2026-10-05（DEC-2026-10-05-R12）龙头下水角阀按业主侧拆分口径1,100元（500~600/套×2） | 待点位表确认，2026-10-03 轮次合计约2,700元、2026-10-05 下调至2,600元 | 待报价/待算量 | quantity_pending |
| [ ] | — | COST-100-05 | 淋浴区玻璃隔断 | 2026-10-07（DEC-2026-10-07-R02）归属定案归 PKG-100，ownership_pending 关闭。2026-12-07 业主最终裁定：主卫保留8mm钢化+3C固定玻璃1处约900元；客卫旧固定玻璃1台退场，改三联动吊轨推拉门1樘（东叠、干区框带0.08、门高2.10推定、轨道上结构板或梁、贴砖后复尺），价格待销售报价、金额不编。planned_cny 1800保留为历史批准额，不随本次改型自动调整；客卫门缺口未知，待业主在销售报价后裁定。config/materials.yaml 的 shower_enclosure_01 仅主卫候选1500元，不用于客卫门 | 2处，价格口径不同：主卫固定玻璃1处约900 + 客卫三联动门1樘待报价 | ¥1,800 | pending_quote |
| [ ] | — | COST-100-06 | 卫生间取暖换气设备 | 2026-12-18晚业主定版米家P1人感版MJZNYBN02AZM×2，京东南宁补贴后¥979.2/台（补贴/安装费待确认、未下单）；原注：业主定标自购（DEC-2026-10-05-R3）：奥普 S2-Air 浴霸×2（风暖 2750W+换气 49W+照明 24W 三合一，集成吊顶式、线控面板），京东自营国补价 680.97/台（2026-10-05 页面观察，非成交价），两台 ≈1,362、目标 1,500 含配件余量；换气模块承担原独立排气；收房仍核对开发商场既有设备，若已提供则反转删项 | 2台；下单窗口在量房与扣板开孔方案冻结后 | ¥1,959 | owner_selected_pending_verification |

- [ ] 每个费用项均有数量、单价、品牌型号或服务边界；“待报价/待算量”没有被当作0元。
- [ ] 各项报价合计与父工作包合同额一致；重复费用和排除项已标明。

| 勾选 | ID | 级别/节点/执行窗口 | 验收项 | 方法 | 通过标准 | 必需证据 | 检查标准指纹 | 结果/签名/日期 |
|---|---|---|---|---|---|---|---|---|
| [ ] | check_dw_drain | critical/引用 | 下水通畅 | 各下水口冲水/倒水测试 | 下水通畅无堵塞、无返水 | 照片或检测记录 | `975e612cde0a12451e59921472b1c0780384e5aad79661755af1fb7d5d74eaae` | pending |
| [ ] | check_plumb_drain | critical/引用 | 排水坡度与存水弯 | 1. 检查排水管坡度、地漏/下水存水弯。<br>2. 按 docs/mep-construction-guidance.md 地漏防臭落地方案逐点核对密封类型：湿区淋浴地漏为深水封（双水封核查优先：管下已有存水弯时改用仅机械密封），干区地漏与生活阳台地面泄水地漏为机械自封为主，洗衣机专用墙排不共用地面泄水地漏。<br>3. 逐支路核查不得双水封：管下已有存水弯的支路，地漏不得再加深水封。<br>4. 干区机械封做干态闭合试验（芯子到货后、贴砖前）：注水排空后检查密封件回位闭合（翻板回位 / 磁吸吸合 / T 型弹簧回位）、无可见缝隙；芯子须可拆洗。<br> | 排水坡度 ≥ 1%；用水封的点位水封 ≥ 50mm；干区机械封干态闭合；同一支路无双水封；芯子可拆洗 | 逐点密封类型照片（湿区深水封 / 干区机械自封）、干区机械封干态闭合照片、芯子可拆洗照片 | `4e49924e6b493e457c37e897dc37c256283464d64897a7631415455e958d452b` | pending |
| [ ] | SCH-100-01 | critical/completion/阻塞解除后 | 洁具逐件通水、排水和渗漏检查 | 对马桶、台盆、龙头、花洒和地漏逐件连续试水并检查连接处 | 功能正常、排水通畅、无渗漏、无明显松动 | fixture_test_video、completion_photos | `4a15a426732eec58c1fca1240832378f50077a0fe497e7f930bd88953ac6e012` | pending |

- [ ] 决策门禁：1 项检查被 1 个未拍板决策阻塞（D2 二次排水接法与干区地漏水封写法 → check_plumb_drain）；阻塞期间不得判 passed，付款门槛保持 pending，登记表见 config/decision-gates.yaml。

- [ ] 所有 critical 检查通过；失败项已有整改和复验记录。
- [ ] 必需证据路径已登记且文件可打开。
- [ ] 付款门槛 `GATE-100-COMPLETE` 已由责任人确认。

<a id="pkg-110"></a>
## PKG-110｜橱柜及台面

- 通俗说明：墙地面完成后重新测量厨房，确认烟机、灶具、水槽和预留电器尺寸，再生产安装地柜、吊柜、台面和五金，并检查开合、接缝和维护空间。
- 预算：¥11,500；合同：—；已付：¥0；预测：—
- 依赖：PKG-060、PKG-080；就绪：`blocked`；执行：`not_started`
- 责任角色：橱柜供应商、业主；付款门槛：`GATE-110-COMPLETE`
- 当前付款门槛状态：`pending`

### 关联项目数据

| 数据文件 | 本工作包引用范围 | 映射状态 |
|---|---|---|
| [config/house.yaml](../../config/house.yaml) | ids=kitchen.cabinet_run_north_west,kitchen.countertop_bridge,kitchen.cabinet_run_north_oven,kitchen.cabinet_run_north_east,kitchen.cabinet_run_oven,kitchen.cabinet_run_east,kitchen.west_low_cabinet,kitchen.sink | mapped |
| [config/house.yaml](../../config/house.yaml) | ids=kitchen.gas_stove,kitchen.range_hood,kitchen.flue_box,kitchen.flue_shaft,kitchen.cabinet_hood_band,kitchen.dishwasher | mapped |
| [config/mep-hvac-coordination.yaml](../../config/mep-hvac-coordination.yaml) | ids=duct-hood-to-flue | mapped |
| [config/electrical.yaml](../../config/electrical.yaml) | ids=sock_kitchen_oven | mapped |

当前项目数据指纹：`sha256:c1316080121359ba4f9fa8d576e9969a858bba6a43d81fb505d2f2024a518144`。记录检查通过时，将此指纹与检查标准指纹写入审计记录；任何输入变化都会把旧通过记录标为 stale。


### 预算拆分核对

| 勾选 | 优先级 | 费用ID | 独立费用项 | 包含内容 | 数量或计价依据 | 当前金额 | 状态 |
|---|---|---|---|---|---|---:|---|
| [ ] | — | COST-110-01 | 落地橱柜 | 写明柜体门板层板抽屉和基础五金，不能只报一个模糊的每米价格 | 2026-12-04 厨房重排后按 house.yaml 实体段量取（沿革：北墙2.96 + 东墙灶台0.935 + 东墙烤箱0.60 + 西墙矮柜0.56 = 5.055m）；2026-12-15 业主裁定包管改窄（西脸 x=10.3705）且北面薄抹灰贴砖（北脸 z=0.855）后灶台柜二次让位 0.935→0.900m：北墙2.96m + 东墙灶台0.900m + 东墙烤箱0.60m + 西墙矮柜0.56m = 5.020m（北端仍与烤箱柜相接于 z=-0.075，台面外沿停在 z=0.845、离包管北脸 0.855 留 10mm）；2026-12-16 厨房 A 方案：东墙烤箱柜 0.60m 改北墙第 4 站新烤箱柜 kitchen.cabinet_run_north_oven，东北柜 1.68→1.08m，北墙仍 2.96m，段数 5→6、总长/面积不变（北墙西北1.28+烤箱0.60+东北1.08 + 东墙北端普通柜0.60 + 东墙灶台0.900 + 西墙矮柜0.56 = 5.020m）；实际模块拆分/量房待深化。 | 待报价/待算量 | quantity_pending |
| [ ] | — | COST-110-02 | 墙上吊柜 | 写明长度高度深度柜体门板层板和安装方式 | 待深化图统计 | 待报价/待算量 | quantity_pending |
| [ ] | — | COST-110-03 | 厨房操作台面 | 写明材质厚度挡水边开孔接缝运输和安装 | 2026-12-04 厨房重排后台面长度 parity；书面橱柜报价和最终深化图待提供（2026-12-15 灶台柜二次让位后柜体段 5.055→5.020m） | 待报价/待算量 | quantity_pending |
| [ ] | — | COST-110-04 | 抽屉拉篮铰链轨道和其他五金 | 逐件写明品牌型号数量，不接受统一写成五金升级 | 待业主确认配置 | 待报价/待算量 | selection_pending |
| [ ] | — | COST-110-05 | 烟机灶具水槽及预留电器的柜体处理 | 明确开孔加固封边和安装由谁负责，设备本身不在橱柜费中重复计取 | 按设备清单 | 待报价/待算量 | interface_pending |

- [ ] 每个费用项均有数量、单价、品牌型号或服务边界；“待报价/待算量”没有被当作0元。
- [ ] 各项报价合计与父工作包合同额一致；重复费用和排除项已标明。

| 勾选 | ID | 级别/节点/执行窗口 | 验收项 | 方法 | 通过标准 | 必需证据 | 检查标准指纹 | 结果/签名/日期 |
|---|---|---|---|---|---|---|---|---|
| [ ] | check_carp_cabinet | major/引用 | 柜门开关与缝隙 | 逐个柜门开关测试，测门缝均匀度 | 开关顺畅无异响，门缝均匀 ≤ 2mm，五金阻尼正常 | 照片或检测记录 | `fe22395f76395610c8cbd62341ed97fb989eae834261f9fd2e301e41a3813852` | pending |
| [ ] | check_elec_micro_oven_reserved | major/引用 | 台式烤箱专线回路与 sock_kitchen_oven 东墙墙插直插可及性（2026-12-18删嵌入微蒸烤） | 1. 核对台式烤箱专线为独立 C20A+漏保 / 2.5mm² 回路（纯烤约2200W，4mm²不做），配电箱标签与 config/electrical-topology.yaml 一致。<br>2. 核对 sock_kitchen_oven 为东墙 w_ent_west 西脸 along=3.48、h=1.15 墙插，与东墙通用插座组并排，台式烤箱原装插头直插。<br>3. 不得经过排插、延长线或转接端子；实体墙架位避燃气表净距实测后定，架上烤箱插拔演练不必搬机。600柜已改碗柜三抽、无烤箱开孔。<br>4. 设备到货安装后复核最终 SKU 的功率、插头方向与散热。<br> | 专线独立且标签正确；东墙墙插与通用插座并排；原装插头直插；不经排插/延长线/转接；与橱柜冻结排版图一致 | 专用回路标签与底盒位置照片、点位与橱柜排版图叠合照片、徒手插拔演练照片（封槽前模拟 + 设备到货后复核） | `a80b5cf6eaaefd6b860557b9522625a3f676d4d4cd370806d48b70d5182a077f` | pending |
| [ ] | check_carp_curtain_cabinet | major/引用 | 玻璃幕墙内侧橱柜构造（厨房北墙整排：后退空腔/前拆背板/双阶段水电/密封防虫） | 1. 水电阶段：逐点核 sock_kitchen_disposer / sock_kitchen_dishwasher / sock_kitchen_oven / sock_kitchen_purifier 的硬 PVC 管止步防水台角部、管口微抬、预留线头 60–80cm 包好贴标签，未立硬管、未装底盒；封槽前拍照。sock_gbath_robot 为西墙实体墙墙插不在此列。<br>2. 橱柜阶段：卷尺量柜背到北墙完成面空腔 5–8cm（模型 6cm），柜体未砌墙、未在幕墙/铝框打孔挂载；前拆纯白防潮背板（铝蜂窝/PVC）手拧螺丝+L 角码，现场徒手拆装一遍能向柜内抽出。<br>3. 收尾阶段：阻燃波纹软管接至柜内固定立板/侧板，明装 86 防溅盒木螺丝固定、不在活动背板上；四盒高度与点位登记一致（侧板盒 h=0.50、RO 盒 h=0.55，保留理由见 electrical.yaml），原装插头直插可插拔，禁排插/延长线。<br>4. 密封防虫：穿柜孔密封泥/护圈封严，阴角与柜脚已点蟑螂胶饵，卡扣踢脚软胶条紧贴地面且可拆；台面后沿 3–5mm 伸缩缝中性防霉耐候胶柔性收口、不顶玻璃，后挡水条齐全。<br> | 空腔 5–8cm 且可巡检；背板可前拆；双阶段线头/软管/明装盒做法与 docs/mep-construction-guidance.md §2.7 一致；密封防虫与台面柔性收口齐全；幕墙/铝框零打孔挂载 | 水电阶段管口止步与线头长度照片（逐点）、柜后空腔宽度卷尺照片与背板拆装照片、明装防溅盒固定立板与插拔演练照片、穿孔密封、胶饵、踢脚软胶条与台面后沿打胶照片 | `b4ace92cdfce43e427cbce6f831e56713f48c456bde0e366d1a37c9248556d3f` | pending |
| [ ] | check_kitchen_spare_wire_heads | major/引用 | 橱柜备用线头预留（每柜段一备用+标签拍照，2026-12-18业主批准） | 1. 预留范围：厨房北墙每柜段、东墙灶下、岛台各留一备用线头，挂厨房普通回路；橱柜挡住看不见，日后用时接柜内明装插座，不开槽不动线。<br>2. 每根线头绝缘包好（绝缘胶布/压线帽封端，无裸铜外露），贴标签写清所属回路与预留用途。<br>3. 封柜前逐根拍照存档（线头位置+标签特写），照片与标签一一对应归档。<br>4. 验收时逐个核对标签与照片：无标签、标签与回路对不上、或无封柜前照片的预留判不合格，须补标补拍后复验。<br> | 北墙每柜段/东墙灶下/岛台各一备用线头齐全；绝缘封端无裸铜；标签写明回路与用途；封柜前照片逐根可核对；无标签预留为不合格 | 封柜前备用线头逐根照片（位置全景+标签特写）、备用线头清单（位置/回路/用途，与标签一致） | `8920ed1b47dd01d8154d692befe176b73c506a7109daaeb6224908581a00524e` | pending |
| [ ] | SCH-110-01 | critical/before_order/阻塞解除后 | 完成面复尺和电器接口冻结 | 核对柜体、台面、烟机、灶具、水槽及预留电器的尺寸和水电接口 | 复尺图及设备尺寸表经业主确认后下单 | cabinet_measurement_sheet、approved_shop_drawing | `3e8dcbb83c34ff159f72ac1c40eeb177dee6de35fd0a1fe582d690533d7ef1b4` | pending |
| [ ] | SCH-110-02 | major/completion/阻塞解除后 | 台面、柜体、五金及收口验收 | 检查水平、门缝、开合、固定、台面接缝、防水收口及设备安装空间 | 使用功能正常、无明显缺陷且预留设备可安装维护 | completion_photos、defect_list | `5ebed205e0ef140ff666b911e0596575cfcce5370a5092409a40d97287387845` | pending |

- [ ] 所有 critical 检查通过；失败项已有整改和复验记录。
- [ ] 必需证据路径已登记且文件可打开。
- [ ] 付款门槛 `GATE-110-COMPLETE` 已由责任人确认。

<a id="pkg-120"></a>
## PKG-120｜一期基础灯具安装与照明测试

- 通俗说明：采购并安装一期保证正常照明所需的灯具，逐盏核对安装位置、色温、亮度、开关控制和检修条件；装饰性灯具可留到后续阶段。
- 预算：¥3,000；合同：—；已付：¥0；预测：—
- 依赖：PKG-080；就绪：`blocked`；执行：`not_started`
- 责任角色：水电师傅、灯具供应商、业主；付款门槛：`GATE-120-COMPLETE`
- 当前付款门槛状态：`pending`

### 关联项目数据

| 数据文件 | 本工作包引用范围 | 映射状态 |
|---|---|---|
| [config/electrical.yaml](../../config/electrical.yaml) | ids=light_balcony_dome,light_dining_pendant,light_living_dome,light_living_west_down_1,light_living_west_down_2,light_living_west_down_3,light_living_east_down_1,light_living_east_down_2,light_living_east_down_3,light_master_dome,light_parent_dome,light_child_dome,light_study_dome,light_corridor_1,light_corridor_2,light_dining_west_down_1,light_dining_west_down_2,light_dining_west_down_3,light_entry_foyer,light_kitchen_soffit_1,light_kitchen_soffit_2,light_kitchen_soffit_3,light_kitchen_panel_1,light_kitchen_panel_2,light_mbath_door_corridor,light_gbath_mirror,light_mbath_mirror,light_mbath_spare_dome,light_gbath_spare_dome,night_guest_bed_side,night_guest_head,night_living_north | mapped |

当前项目数据指纹：`sha256:f50099ae63456a99c77e6536ed98e3687328b6cf4f7792690d25abcf9a9ed1a4`。记录检查通过时，将此指纹与检查标准指纹写入审计记录；任何输入变化都会把旧通过记录标为 stale。


### 预算拆分核对

| 勾选 | 优先级 | 费用ID | 独立费用项 | 包含内容 | 数量或计价依据 | 当前金额 | 状态 |
|---|---|---|---|---|---|---:|---|
| [ ] | — | COST-120-01 | 各房间基础照明灯具 | 逐盏记录房间、位置、品牌型号、功率、色温、显色参数和单价；参考同类实付：全屋筒射灯轨道灯约3,684元、装饰灯约900元、安装人工600元，若做全屋筒射灯本包3,000元偏紧，报价时复核 | 31 个灯具对象（含 2026-12-05 新增 13 盏厨房/飘窗补光），按最终 SKU 与安装口径报价 | 待报价/待算量 | quantity_pending |
| [ ] | — | COST-120-02 | 灯具安装和调试人工 | 明确是否包含开孔、组装、安装和故障排查，避免与水电人工重复 | 按灯具数量和类型报价 | 待报价/待算量 | duplication_check_required |

- [ ] 每个费用项均有数量、单价、品牌型号或服务边界；“待报价/待算量”没有被当作0元。
- [ ] 各项报价合计与父工作包合同额一致；重复费用和排除项已标明。

| 勾选 | ID | 级别/节点/执行窗口 | 验收项 | 方法 | 通过标准 | 必需证据 | 检查标准指纹 | 结果/签名/日期 |
|---|---|---|---|---|---|---|---|---|
| [ ] | check_elec_continuity | critical/引用 | 通断测试 | 用测电笔逐个插座测试 | 全部通电，零火线正确 | 照片或检测记录 | `7d9b9991ea9c1c3ac76b41f466d6cacb1d26c27f9e13b91b524176be15b1a147` | pending |
| [ ] | check_elec_switch | major/引用 | 开关功能 | 1. 逐个开关测试。<br>2. 走廊口面板组逐块核对贴标：客卫门外开关 switch_gbath_light 面板正面须贴标「客卫灯」<br>   （控客卫镜柜面光 light_gbath_mirror），与同组空调线控/走廊灯/客厅灯/餐灯区分；<br>   按压贴标面板须只亮/灭客卫镜柜面光，不串控同组其他灯。<br> | 双控/单控功能正常；「客卫灯」贴标在 switch_gbath_light 面板上且只控客卫镜柜面光 | 照片或检测记录 | `0e689ca712c27585062d50a1df190a935ca9d0f5d725f63a9ae7949f7afef3d8` | pending |
| [ ] | SCH-120-01 | major/completion/阻塞解除后 | 基础灯具逐盏通电和控制测试 | 按灯具点位表逐盏测试点亮、色温、亮度、开关和双处控制关系 | 一期照明点位全部可正常使用，控制关系正确，无闪烁、异响或明显色差 | lighting_schedule、commissioning_record | `9f68bf9d61283a3ac2055ffada67e16fbc158a63e9bf0d9737597c5f15bf0452` | pending |
| [ ] | SCH-120-02 | major/before_order/阻塞解除后 | 镜前灯线长 | 业主+灯具供应商；灯具下单前：确认梳妆台圆镜镜前灯为插电款，接主卧南床头双联插座<br>（见 config/electrical.yaml 与 docs/panel-layout.md），采购要求写清线长 ≥1.0m（含余量；<br>现行实算到镜底中心沿墙净距 0.637m、到镜心 0.635m）、带开关、3000K；<br>该双联同时供吹风机与手机；SKU 未定不编价（2026-12-15 业主裁定 AES-Z3-03）。<br> | 选定 SKU 线长 ≥1.0m、带开关、3000K；插头位置与梳妆台/插座无冲突；书面记录归档 | signed_interface_sheet、dimensioned_photos | `b2ee5c1795bdef91c0bc03ad796cfde70440a35cb65ad10377a1355a53e5c4e7` | pending |

- [ ] 所有 critical 检查通过；失败项已有整改和复验记录。
- [ ] 必需证据路径已登记且文件可打开。
- [ ] 付款门槛 `GATE-120-COMPLETE` 已由责任人确认。

<a id="pkg-125"></a>
## PKG-125｜开关插座面板与一期基础智能设备

- 通俗说明：安装墙面最终使用的开关和插座面板，配置一期确需使用的智能开关或网关，逐点测试供电、控制和网络连接；窗帘电机等二期设备只保留接口，不在本项采购。
- 预算：¥2,000；合同：—；已付：¥0；预测：—
- 依赖：PKG-080；就绪：`blocked`；执行：`not_started`
- 责任角色：水电师傅、智能设备供应商、业主；付款门槛：`GATE-125-COMPLETE`
- 当前付款门槛状态：`pending`

### 关联项目数据

| 数据文件 | 本工作包引用范围 | 映射状态 |
|---|---|---|
| [config/electrical.yaml](../../config/electrical.yaml) | ids=sock_living_tv,sock_living_tv_east,net_living_east,net_living,sock_living_water,sock_fridge_living,sock_waterbar,sock_living_curtain,sock_living_ac,sock_dining_ac,switch_living_entrance,switch_living_corridor,sock_master_bed_l,switch_master_bed_north,switch_master_bed_l,switch_master_door,sock_master_bed_r_head,sock_master_ac,net_master,switch_parent_door,sock_parent_desk_south,net_parent,sock_study_desk,sock_study_extra,switch_study,sock_child_bed,switch_child_bed,sock_child_desk,switch_child,sock_child_ac,sock_child_east,sock_kitchen_counter_east,sock_kitchen_hood,sock_kitchen_purifier,sock_kitchen_gas,sock_kitchen_oven,switch_kitchen,sock_mbath_vanity,switch_mbath_ambient,sock_mbath_toilet,sock_mbath_batheheater,sock_gbath_vanity,sock_gbath_vanity_2,sock_gbath_batheheater,sock_balcony_washer,sock_balcony_dryer,sock_balcony_waterheater,sock_vrf_outdoor_a2,sock_weakbox,sock_kitchen_dishwasher,sock_kitchen_island_floor,sock_master_curtain,sock_parent_curtain,sock_study_curtain,sock_study_ac,sock_parent_ac,sock_gbath_toilet,sock_gateway,net_gateway,sock_living_west_north,sock_living_west_south,sock_gbath_robot,sock_guest_bed_l,sock_guest_bed_r,switch_guest_bed,switch_guest_bed_n,sock_master_bath_exit_west,sock_master_north_spare,net_master_west,sock_parent_spare_north,sock_master_sw_lamp | mapped |
| [config/electrical-topology.yaml](../../config/electrical-topology.yaml) | all=true | mapped |

当前项目数据指纹：`sha256:8a865ef6e9b706c1aeb8566eecebdf408a4cc50700f2ce457f971289f54a0e8a`。记录检查通过时，将此指纹与检查标准指纹写入审计记录；任何输入变化都会把旧通过记录标为 stale。


### 预算拆分核对

| 勾选 | 优先级 | 费用ID | 独立费用项 | 包含内容 | 数量或计价依据 | 当前金额 | 状态 |
|---|---|---|---|---|---|---:|---|
| [ ] | — | COST-125-01 | 普通开关和插座面板 | 逐点记录功能类型、品牌系列、数量和单价；电线、线管及底盒已在水电项目中计取。2026-12-16 按 config 实算重核（替代 2026-10-12 口径；2026-11-28 口径 16/56/7/79 已作废）：灯控 17 只点位 = 12 一开双控（switch_2way）+ 5 单控点位（switch；其中厨房 switch_kitchen 为双开面板、按 1 个点位计），键数 20；插座 59 只（普通插座 socket 59 + 地插 floor_socket 0）+ 8 个六类网口面板；合计 84 个面板点（按 config/electrical.yaml 的 type 实数；2026-12-16 业主裁定新增门边餐灯双控开关 switch_dining_entry、餐灯 switch_dining 由单控改双控，灯控 16→17；走地整改后地插 0 只）。主卧三控（control_master_bed_door）的三只点位均已按 switch_2way 计入 17 只灯控内，中途开关接线序现场定（site_pending）。首选正泰 X1M 免喷涂超薄大板（一开双控菱花白 ¥8.58 页面价）/ 替补 6C 无边面板（¥9.46，500,000 评价）/ 全灰升级 NEW6C 幻银灰（¥12.23）；皓呈/公牛 G12 星空灰/罗格朗逸景因 2.4–6.5 倍溢价且违反「不上高价装饰面板」口径淘汰。X1M/6C 是电商专供系列，正泰居家官网无规格页，一开双控灰色可得性、面板外框实际宽高、完整型号表必须向卖家补证（门垛仅 0.15m，双联 172mm 已确认放不下）。2026-11-28 地插方案落地：客厅地插只留 1 只（沙发投影正中心，罗格朗 IP55 650632/650633，见 materials.yaml floor_socket_legrand_ip55_01），价格未核、未锁，不在正泰面板口径内；其余两臂地插与餐桌地插删除。2026-12-10 批 A（业主裁定）：中心地插 sock_living_center 与落地灯一并取消，地插只剩主卧投影位 sock_master_projector 1 只（2026-12-11 业主裁定全屋不装地插，sock_master_projector 已退役，地插 0 只）；沙发区取电改走东墙墙插 sock_living_water 加可移 3m 插线板。2026-12-06 业主裁定品牌换德力西（客户渠道，价格更便宜——业主口述未取证；候选系列 CD295F 初颜 / DE288 悦享 / 290，均接入米家、蓝牙 Mesh 2.0，网关前提同小米智能开关；当日电商价与 SKU 未复核）；上述正泰候选与证据保留作比价参照。2026-12-11 玄关感应器：新增 sensor_entry_foyer 1 只（吸顶 PIR，取常火 L+N、输出与墙控并联），归本包同批采购，SKU 未定、数量显形、不编价格。2026-12-16 室内点位与开关实算重核（替代旧数量）：按 config/electrical.yaml 现算：灯控 17 只点位（switch_2way 12 + switch 5，键数 20；厨房 switch_kitchen 双键、客厅两端各双键；2026-12-16 业主裁定新增门边 switch_dining_entry、switch_dining 单控改双控）；插座 socket 59 只（含待确认的 sock_kitchen_purifier）+ floor_socket 0；网口 network 8 只；控制组 12；另 sensor_entry_foyer 1 只 PIR。中途开关：2 只一开多控 = switch_master_bed_north（主卧三控）、switch_guest_bed_n（书房/客房三控）；10 只一开双控 = 客厅 switch_living_entrance / switch_living_corridor（各双键）、餐厅 switch_dining_entry / switch_dining、儿童房 switch_child / switch_child_bed、主卧 switch_master_door / switch_master_bed_l、客房 switch_study / switch_guest_bed；其余 5 只一开单控。CTRL-09：每盒已留 L/N/灯控 3×1.5mm² 零火线，可换零火版智能开关，具体按米家生态开关官方说明书实查后确认（见采购）。CTRL-17：厨房双开面板键序写死（键 1 任务层 light_kitchen_soffit_1..3 / 键 2 环境层 light_kitchen_panel_1..2），贴标。面板色值 #f2ede2（CROSS-02）；PRIV-14 客卫台盆东位 2 位、PRIV-15 薄型防水盖；PUB-07 厨房矮柜 3 位；CTRL-03/PRIV-04 新增 3 只、CTRL-18 删儿童房书桌射灯 1 盏。 | 17 只灯控点位（键数 20）+ 59 只普通插座（socket，含待确认 sock_kitchen_purifier）+ 0 只地插 + 8 个网口面板 + 1 只 PIR 感应器（sensor_entry_foyer，SKU 未定） | 待报价/待算量 | quantity_pending |
| [ ] | — | COST-125-02 | 一期智能开关或网关 | 2026-12-06 业主裁定品牌换德力西（客户渠道，价格更便宜——业主口述未取证；候选系列 CD295F 初颜 / DE288 悦享 / 290，均接入米家、蓝牙 Mesh 2.0，网关前提同小米智能开关；当日电商价与 SKU 未复核）；以下候选性价比序保留作比价参照：只采购入住即需使用的基础设备，逐件说明用途和兼容平台。2026-10-12 实算：11 个控制组 → 11 个一开智能开关 + 6 个无线开关 = 17 个物理控制点（每个控制组只能一只接灯控线，同一回路两只并接会互相灌流，其余从动位转无线）。候选性价比序：京东京造超薄智能开关零火版双开 ¥49.90/三开 ¥62.89 < 德力西 290 零火单开 ¥57.45（好价已过期）/290 单零火兼容二开 ¥90.50 < 小米智能开关 2（官方 ¥79/89/109、京东页面价 ¥87.70/98.80/121.10，单零火自适应无需拨码）。米家中枢网关 ¥399 是否必需证据不足（买家评价「不需要网关」与「连接小米音箱蓝牙网关」两种说法并存；小米另有「需搭配网关」版 ¥76.60 与「单火零火通用」版 ¥87.70 两个 SKU）；小米智能开关 2 的通信协议（蓝牙 Mesh 2.0 还是 Wi-Fi）、是否支持「开关转无线」、最小负载 W 数均未验证——单筒灯回路（light_corridor_1/light_entry_foyer 可能仅 5–7W）达标性待核 | 11 智能 + 6 无线 + 网关 0–1 | 待报价/待算量 | selection_pending |
| [ ] | — | COST-125-03 | 面板安装标识和调试人工 | 逐点安装测试并给配电箱回路贴明用途，核对是否包含在水电合同中 | 按点位数量和合同边界 | 待报价/待算量 | duplication_check_required |

- [ ] 每个费用项均有数量、单价、品牌型号或服务边界；“待报价/待算量”没有被当作0元。
- [ ] 各项报价合计与父工作包合同额一致；重复费用和排除项已标明。

| 勾选 | ID | 级别/节点/执行窗口 | 验收项 | 方法 | 通过标准 | 必需证据 | 检查标准指纹 | 结果/签名/日期 |
|---|---|---|---|---|---|---|---|---|
| [ ] | check_elec_continuity | critical/引用 | 通断测试 | 用测电笔逐个插座测试 | 全部通电，零火线正确 | 照片或检测记录 | `055fc2eb81106dbdfb1ef967fbbc067fc666beef5048b8d6e79bec46e2ad2333` | pending |
| [ ] | check_elec_switch | major/引用 | 开关功能 | 1. 逐个开关测试。<br>2. 走廊口面板组逐块核对贴标：客卫门外开关 switch_gbath_light 面板正面须贴标「客卫灯」<br>   （控客卫镜柜面光 light_gbath_mirror），与同组空调线控/走廊灯/客厅灯/餐灯区分；<br>   按压贴标面板须只亮/灭客卫镜柜面光，不串控同组其他灯。<br> | 双控/单控功能正常；「客卫灯」贴标在 switch_gbath_light 面板上且只控客卫镜柜面光 | 照片或检测记录 | `13ff666c39418d45537e50c568a3eca341f97ad60dcc34911821ed510f37ad89` | pending |
| [ ] | check_elec_splash_socket | major/引用 | 卫生间/厨房插座防溅与安全型插座 | 逐点检查两卫与厨房台面插座是否防溅盒、面板是否为安全型（带保护门）插座，目视 + 拍照 | 两卫与厨房操作面插座全部带防溅盒；全屋插座采用安全型插座 | 照片或检测记录 | `d16e866a20d604dba7c994b0281209d0c443a436314daecd1af20f022e55a4d7` | pending |
| [ ] | check_elec_point_reachability | major/引用 | 点位可及性抽检（防设备/柜体封死） | 模拟日常：插拔智能马桶、冰箱、油烟机、洗衣机、烘干机、洗碗机、蒸烤箱与 RO 插座，确认不必挪动机器或拆柜体即可操作；厨房大功率电器必须原装插头直插固定插座，柜侧仅开穿线孔，不经排插、延长线或转接端子 | 上述点位全部可徒手插拔，或已有明确检修口/检修位；厨房固定电器无排插/延长线转接 | 照片或检测记录 | `8f0b7918699cb102b68ac94750509f50de0ab57091b50aae6444e6d217ae30a3` | pending |
| [ ] | SCH-125-01 | critical/completion/阻塞解除后 | 开关、插座和基础智能设备逐点测试 | 按最终点位表逐个核对通电、接线极性、控制关系、网络连接和配电箱回路标签 | 点位表逐项通过，标签可理解，故障项已整改并复验 | point_schedule、commissioning_record、panel_label_photos | `33b28e490498ebfbd66f39898c75d5a2d5ff8ebdcceaa967d6b833ecacce4689` | pending |

- [ ] 所有 critical 检查通过；失败项已有整改和复验记录。
- [ ] 必需证据路径已登记且文件可打开。
- [ ] 付款门槛 `GATE-125-COMPLETE` 已由责任人确认。

<a id="pkg-130"></a>
## PKG-130｜瓷砖美缝（其余区域）

- 通俗说明：清理并填充其余区域（不含两卫及客卫东墙洗漱带，该范围先行施工见 PKG-065，DEC-2026-10-22-R03）确认范围内的瓷砖缝，施工前确认材料、颜色、计价长度或面积，完成后逐段检查饱满、平整、颜色一致和污染情况。
- 预算：¥4,000；合同：—；已付：¥0；预测：—
- 依赖：PKG-060、PKG-080；就绪：`blocked`；执行：`not_started`
- 责任角色：美缝师傅、业主；付款门槛：`GATE-130-COMPLETE`
- 当前付款门槛状态：`pending`

### 关联项目数据

| 数据文件 | 本工作包引用范围 | 映射状态 |
|---|---|---|
| [config/model/envelope/openings.yaml](../../config/model/envelope/openings.yaml) | ids=entry_garden_floor,entry_foyer_floor,corridor_floor,main_corridor_floor,guest_bath_open_vanity_floor,north_platform_floor | mapped |
| [config/model/envelope/floor-zones.yaml](../../config/model/envelope/floor-zones.yaml) | ids=entry_garden_floor,entry_foyer_floor,corridor_floor,main_corridor_floor,guest_bath_open_vanity_floor,north_platform_floor | mapped |
| [config/model/envelope/finish-defaults.yaml](../../config/model/envelope/finish-defaults.yaml) | ids=entry_garden_floor,entry_foyer_floor,corridor_floor,main_corridor_floor,guest_bath_open_vanity_floor,north_platform_floor | mapped |
| [config/layout/model-geometry.yaml](../../config/layout/model-geometry.yaml) | ids=w_balc_south,w_balc_west,w_ent_west,w_gbath_east,w_gbath_south_entry,w_gbath_west,w_kit_south,w_kit_west,w_vrv_east,w_mbath_east,w_mbath_south | mapped |
| [config/model/envelope/openings.yaml](../../config/model/envelope/openings.yaml) | ids=bedroom_nw_north_waterproof_ledge,bedroom_se_south_waterproof_ledge,kitchen_north_bay,living_south_waterproof_ledge,master_bedroom_south_waterproof_ledge,master_bedroom_west_upper_waterproof_ledge,master_bedroom_west_mid_waterproof_ledge,mbath_north_waterproof_ledge,mbath_west_lower_waterproof_ledge,study_south_waterproof_ledge | mapped |
| [config/model/envelope/floor-zones.yaml](../../config/model/envelope/floor-zones.yaml) | ids=bedroom_nw_north_waterproof_ledge,bedroom_se_south_waterproof_ledge,kitchen_north_bay,living_south_waterproof_ledge,master_bedroom_south_waterproof_ledge,master_bedroom_west_upper_waterproof_ledge,master_bedroom_west_mid_waterproof_ledge,mbath_north_waterproof_ledge,mbath_west_lower_waterproof_ledge,study_south_waterproof_ledge | mapped |
| [config/model/envelope/finish-defaults.yaml](../../config/model/envelope/finish-defaults.yaml) | ids=bedroom_nw_north_waterproof_ledge,bedroom_se_south_waterproof_ledge,kitchen_north_bay,living_south_waterproof_ledge,master_bedroom_south_waterproof_ledge,master_bedroom_west_upper_waterproof_ledge,master_bedroom_west_mid_waterproof_ledge,mbath_north_waterproof_ledge,mbath_west_lower_waterproof_ledge,study_south_waterproof_ledge | mapped |

当前项目数据指纹：`sha256:41d6f0a733972dcc664f07aaa7e47043a3dfe192a1148b3d79510dab30cfd348`。记录检查通过时，将此指纹与检查标准指纹写入审计记录；任何输入变化都会把旧通过记录标为 stale。


### 预算拆分核对

| 勾选 | 优先级 | 费用ID | 独立费用项 | 包含内容 | 数量或计价依据 | 当前金额 | 状态 |
|---|---|---|---|---|---|---:|---|
| [ ] | — | COST-130-01 | 美缝材料 | 写明品牌、系列、颜色、使用区域和材料数量 | 待铺砖完成后按砖缝长度或面积复核 | 待报价/待算量 | quantity_pending |
| [ ] | — | COST-130-02 | 清缝填缝和清理人工 | 包含施工前清缝、填充、压缝和完工清理 | 明确按面积、长度或包干计价 | 待报价/待算量 | quote_pending |

- [ ] 每个费用项均有数量、单价、品牌型号或服务边界；“待报价/待算量”没有被当作0元。
- [ ] 各项报价合计与父工作包合同额一致；重复费用和排除项已标明。

| 勾选 | ID | 级别/节点/执行窗口 | 验收项 | 方法 | 通过标准 | 必需证据 | 检查标准指纹 | 结果/签名/日期 |
|---|---|---|---|---|---|---|---|---|
| [ ] | check_tile_grout_dry | major/引用 | 美缝前砖缝干燥确认 | 1. 贴砖完成且粘结层养护期满（按所用粘结材料说明，不早于铺贴后 7 天）后方可确认。<br>2. 逐区查砖缝：缝内干燥、无明水、无返潮发暗；卫生间坡度倒水试验后至少晾置 48h 再复查。<br>3. 确认后至美缝完成期间，卫生间不得淋水、不得用水冲洗地面；其他区域同此口径。<br> | 缝内干燥无明水，粘结层养护期满，有确认日期记录 | 砖缝干燥近照（两卫各一套）、铺贴完成日期与确认日期记录 | `503b3096e6aae5815a7a7b0b0f122be97b1a65e00dfdb9033039c3e54f698eab` | pending |
| [ ] | SCH-130-01 | major/completion/阻塞解除后 | 美缝范围、颜色和成品质量逐段检查 | 按房间沿每条砖缝检查漏做、断缝、气泡、凹陷、色差和瓷砖污染 | 确认范围内无漏项，填充连续饱满，颜色符合样板，瓷砖表面清洁 | signed_sample_photos、room_completion_photos、defect_list | `1a7e1af114b51370f5c329370e7bcaf945a74c58d30bfd2befa41241bf6c6f34` | pending |
| [ ] | SCH-130-02 | major/before_start/阻塞解除后 | 美缝前砖缝干燥确认（DEC-2026-10-22-R02） | 按 config/acceptance.yaml 的 check_tile_grout_dry 逐区确认本包范围：粘结层养护期满、缝内干燥无明水 | 本包范围砖缝干燥确认记录齐全，确认日期不早于铺贴完成 7 天 | dimensioned_photos、defect_list | `2dca182f38e4d16892b2c16f3ddfa495aaf3178c275077f83d17764ffbd0394c` | pending |

- [ ] 决策门禁：1 项检查被 1 个未拍板决策阻塞（D11 空鼓分档与美缝天数 → check_tile_grout_dry）；阻塞期间不得判 passed，付款门槛保持 pending，登记表见 config/decision-gates.yaml。

- [ ] 所有 critical 检查通过；失败项已有整改和复验记录。
- [ ] 必需证据路径已登记且文件可打开。
- [ ] 付款门槛 `GATE-130-COMPLETE` 已由责任人确认。

<a id="pkg-135"></a>
## PKG-135｜踢脚线、明确收边项目与竣工深度清洁

- 通俗说明：安装奶白瓷砖踢脚线（DEC-2026-10-28-R01/R02：跟厨卫墙砖同款/同色系暖白，高度现值 80mm、可调锚点、调整区间 80–100mm，首选同系列成品、无成品时现场切；适用漆面落地墙脚，已贴砖到地段与固定柜体/洁具遮挡段不重复贴），按已经列明的位置处理门套、柜体、台面、洁具和墙地面交界，修复清单中记录的表面缺陷，最后逐房进行深度清洁；不得用“零星收口”作为未列项目的收费口袋。
- 预算：¥5,500；合同：—；已付：¥0；预测：—
- 依赖：PKG-090、PKG-100、PKG-110、PKG-120、PKG-125、PKG-130；就绪：`blocked`；执行：`not_started`
- 责任角色：瓦工师傅、踢脚线供应商、保洁、业主；付款门槛：`GATE-135-COMPLETE`
- 当前付款门槛状态：`pending`

### 关联项目数据

| 数据文件 | 本工作包引用范围 | 映射状态 |
|---|---|---|
| [config/layout/model-geometry.yaml](../../config/layout/model-geometry.yaml) | collections=rooms,walls,openings | partial |
| [config/model/envelope/openings.yaml](../../config/model/envelope/openings.yaml) | ids=entry_garden_floor,entry_foyer_floor,corridor_floor,main_corridor_floor,guest_bath_open_vanity_floor,north_platform_floor,skirt_bedroom_se_w_east_upper,skirt_living_dining_w_cent_south,skirt_living_dining_w_ent_west,skirt_bedroom_nw_w_mbath_east,skirt_master_bedroom_w_mbath_south,skirt_bedroom_nw_w_nw_south,skirt_main_corridor_w_nw_south,skirt_master_bedroom_w_nw_south,skirt_main_corridor_w_strip_east,skirt_master_bedroom_w_strip_east,skirt_main_corridor_w_st_north,skirt_study_w_st_north,skirt_living_dining_w_st_east,skirt_living_dining_w_st_east_thick,skirt_study_w_st_east,skirt_study_w_st_east_thick,skirt_master_bedroom_w_mb_east,skirt_study_w_mb_east,skirt_bedroom_nw_w_balc_west,skirt_bedroom_nw_w_gbath_west,skirt_bedroom_se_w_be_west,skirt_living_dining_w_be_west,skirt_bedroom_se_w_be_north | partial |
| [config/model/envelope/floor-zones.yaml](../../config/model/envelope/floor-zones.yaml) | ids=entry_garden_floor,entry_foyer_floor,corridor_floor,main_corridor_floor,guest_bath_open_vanity_floor,north_platform_floor,skirt_bedroom_se_w_east_upper,skirt_living_dining_w_cent_south,skirt_living_dining_w_ent_west,skirt_bedroom_nw_w_mbath_east,skirt_master_bedroom_w_mbath_south,skirt_bedroom_nw_w_nw_south,skirt_main_corridor_w_nw_south,skirt_master_bedroom_w_nw_south,skirt_main_corridor_w_strip_east,skirt_master_bedroom_w_strip_east,skirt_main_corridor_w_st_north,skirt_study_w_st_north,skirt_living_dining_w_st_east,skirt_living_dining_w_st_east_thick,skirt_study_w_st_east,skirt_study_w_st_east_thick,skirt_master_bedroom_w_mb_east,skirt_study_w_mb_east,skirt_bedroom_nw_w_balc_west,skirt_bedroom_nw_w_gbath_west,skirt_bedroom_se_w_be_west,skirt_living_dining_w_be_west,skirt_bedroom_se_w_be_north | partial |
| [config/model/envelope/finish-defaults.yaml](../../config/model/envelope/finish-defaults.yaml) | ids=entry_garden_floor,entry_foyer_floor,corridor_floor,main_corridor_floor,guest_bath_open_vanity_floor,north_platform_floor,skirt_bedroom_se_w_east_upper,skirt_living_dining_w_cent_south,skirt_living_dining_w_ent_west,skirt_bedroom_nw_w_mbath_east,skirt_master_bedroom_w_mbath_south,skirt_bedroom_nw_w_nw_south,skirt_main_corridor_w_nw_south,skirt_master_bedroom_w_nw_south,skirt_main_corridor_w_strip_east,skirt_master_bedroom_w_strip_east,skirt_main_corridor_w_st_north,skirt_study_w_st_north,skirt_living_dining_w_st_east,skirt_living_dining_w_st_east_thick,skirt_study_w_st_east,skirt_study_w_st_east_thick,skirt_master_bedroom_w_mb_east,skirt_study_w_mb_east,skirt_bedroom_nw_w_balc_west,skirt_bedroom_nw_w_gbath_west,skirt_bedroom_se_w_be_west,skirt_living_dining_w_be_west,skirt_bedroom_se_w_be_north | partial |
| [config/layout/model-geometry.yaml](../../config/layout/model-geometry.yaml) | ids=w_balc_south,w_balc_west,w_be_north,w_be_west,w_cent_south,w_east_upper,w_ent_west,w_gbath_east,w_gbath_south_entry,w_gbath_west,w_kit_south,w_kit_west,w_mb_east,w_mbath_east,w_mbath_south,w_nw_south,w_st_east,w_st_east_thick,w_st_north,w_strip_east | partial |
| [config/model/envelope/openings.yaml](../../config/model/envelope/openings.yaml) | ids=bedroom_nw_north_bay,bedroom_nw_north_waterproof_ledge,bedroom_se_south_bay,bedroom_se_south_waterproof_ledge,kitchen_north_bay,living_south_waterproof_ledge,master_bath_west_bay,master_bath_west_lower_bay,master_bedroom_south_bay,master_bedroom_south_waterproof_ledge,master_bedroom_west_upper_waterproof_ledge,master_bedroom_west_bay,master_bedroom_west_mid_bay,master_bedroom_west_mid_waterproof_ledge,mbath_north_waterproof_ledge,mbath_west_lower_waterproof_ledge,study_south_bay,study_south_waterproof_ledge | partial |
| [config/model/envelope/floor-zones.yaml](../../config/model/envelope/floor-zones.yaml) | ids=bedroom_nw_north_bay,bedroom_nw_north_waterproof_ledge,bedroom_se_south_bay,bedroom_se_south_waterproof_ledge,kitchen_north_bay,living_south_waterproof_ledge,master_bath_west_bay,master_bath_west_lower_bay,master_bedroom_south_bay,master_bedroom_south_waterproof_ledge,master_bedroom_west_upper_waterproof_ledge,master_bedroom_west_bay,master_bedroom_west_mid_bay,master_bedroom_west_mid_waterproof_ledge,mbath_north_waterproof_ledge,mbath_west_lower_waterproof_ledge,study_south_bay,study_south_waterproof_ledge | partial |
| [config/model/envelope/finish-defaults.yaml](../../config/model/envelope/finish-defaults.yaml) | ids=bedroom_nw_north_bay,bedroom_nw_north_waterproof_ledge,bedroom_se_south_bay,bedroom_se_south_waterproof_ledge,kitchen_north_bay,living_south_waterproof_ledge,master_bath_west_bay,master_bath_west_lower_bay,master_bedroom_south_bay,master_bedroom_south_waterproof_ledge,master_bedroom_west_upper_waterproof_ledge,master_bedroom_west_bay,master_bedroom_west_mid_bay,master_bedroom_west_mid_waterproof_ledge,mbath_north_waterproof_ledge,mbath_west_lower_waterproof_ledge,study_south_bay,study_south_waterproof_ledge | partial |

当前项目数据指纹：`sha256:9d3132c52c5933c6d533946c1c6a889cf9afc57bb0693783ea235ca3ff59610c`。记录检查通过时，将此指纹与检查标准指纹写入审计记录；任何输入变化都会把旧通过记录标为 stale。


### 预算拆分核对

| 勾选 | 优先级 | 费用ID | 独立费用项 | 包含内容 | 数量或计价依据 | 当前金额 | 状态 |
|---|---|---|---|---|---|---:|---|
| [ ] | — | COST-135-01 | 踢脚线材料和安装 | 奶白瓷砖踢脚线（DEC-2026-10-28-R01/R02：跟厨卫墙砖同款/同色系暖白，高度现值 80mm、可调锚点、调整区间 80–100mm，首选同系列成品、无成品时现场切：原厂边朝上、切口朝下封胶、磨边/倒角，顶边弹性防霉胶）；写明转角配件、固定方式和安装人工 | 待交房量房按实际长度复核（现行精度 ±0.15m 不能算量；切割损耗另算，不用余料赌） | 待报价/待算量 | quantity_pending |
| [ ] | — | COST-135-02 | 已列明交界位置的收边处理 | 按门套、柜体、台面、洁具、风口和墙地交界逐处列数量、材料和责任方 | 待形成收边位置清单 | 待报价/待算量 | scope_schedule_pending |
| [ ] | — | COST-135-03 | 验收缺陷修复 | 只处理缺陷清单中的具体问题；原合同施工质量问题由责任方免费整改 | 按缺陷责任判定 | 待报价/待算量 | responsibility_pending |
| [ ] | — | COST-135-04 | 竣工深度清洁 | 逐房清洁地墙顶、门柜、玻璃、洁具和设备表面并清走施工垃圾 | 按建筑面积和服务范围报价 | 待报价/待算量 | quote_pending |

- [ ] 每个费用项均有数量、单价、品牌型号或服务边界；“待报价/待算量”没有被当作0元。
- [ ] 各项报价合计与父工作包合同额一致；重复费用和排除项已标明。

| 勾选 | ID | 级别/节点/执行窗口 | 验收项 | 方法 | 通过标准 | 必需证据 | 检查标准指纹 | 结果/签名/日期 |
|---|---|---|---|---|---|---|---|---|
| [ ] | SCH-135-01 | major/completion/阻塞解除后 | 踢脚线与清单所列收边逐项检查（方案落地卡点：本项不通过，GATE-135-COMPLETE 不放行） | 按位置清单逐段检查固定、拼缝、转角、交界密封、污染和高低差；核对高度全屋一致且等于当前锁定单值（现值 80mm、可调锚点、调整区间 80–100mm，见 DEC-2026-10-28-R02）、现场切的原厂边朝上且切口不外露、顶边为弹性防霉胶；对照 3D 踢脚线审计面（getSkirtingStatus）核对声明段无缺失 | 每个清单位置均有结果，无漏项、松动、明显缝隙或影响使用的问题；高度等于当前锁定单值，切口无外露胚体，顶边无硬填开裂；3D 审计面 ready=true | finish_location_schedule、completion_photos、defect_list | `6497140cc1535f53089376636b3179e755db8e1b3a3e180497e115e1a161af74` | pending |
| [ ] | SCH-135-02 | major/completion/阻塞解除后 | 深度清洁及成品完好检查 | 逐房检查地墙顶、门柜、玻璃、洁具和设备表面，并核对施工垃圾清运 | 无施工垃圾和明显污染，成品损伤已登记、定责并整改 | room_completion_photos、defect_list | `2c3890263927a5214fdac86f5b6d86b9b78e79f8cd1dadf4b6686bd451029fa7` | pending |

- [ ] 所有 critical 检查通过；失败项已有整改和复验记录。
- [ ] 必需证据路径已登记且文件可打开。
- [ ] 付款门槛 `GATE-135-COMPLETE` 已由责任人确认。

<a id="pkg-140"></a>
## PKG-140｜中央空调第二次安装与调试

- 通俗说明：墙面和吊顶完成后安装空调出风口、回风口及控制器，对整套系统抽真空、开机运行，检查制冷、排水、噪声和控制功能。
- 预算：¥0；合同：—；已付：¥0；预测：—
- 依赖：PKG-080、PKG-120、PKG-125；就绪：`blocked`；执行：`not_started`
- 责任角色：空调商、业主；付款门槛：`GATE-140-COMMISSIONED`
- 当前付款门槛状态：`pending`

### 关联项目数据

| 数据文件 | 本工作包引用范围 | 映射状态 |
|---|---|---|
| [config/hvac.yaml](../../config/hvac.yaml) | plan_ids=A2 | partial |
| [config/mep-hvac-coordination.yaml](../../config/mep-hvac-coordination.yaml) | layers=refrigerant,condensate,supply_air,return_air | partial |
| [config/electrical.yaml](../../config/electrical.yaml) | ids=sock_living_ac,sock_dining_ac,sock_master_ac,sock_parent_ac,sock_child_ac,sock_study_ac,sock_vrf_outdoor_a2,ac_panel_living,ac_panel_dining,ac_panel_master,ac_panel_parent,ac_panel_child,ac_panel_study | partial |

当前项目数据指纹：`sha256:b9c96212dcca13ee91c11444172f0aa6fd7d976e4f4b400764c70a577afb1ec0`。记录检查通过时，将此指纹与检查标准指纹写入审计记录；任何输入变化都会把旧通过记录标为 stale。


| 勾选 | ID | 级别/节点/执行窗口 | 验收项 | 方法 | 通过标准 | 必需证据 | 检查标准指纹 | 结果/签名/日期 |
|---|---|---|---|---|---|---|---|---|
| [ ] | check_hvac_vacuum | critical/引用 | 抽真空时间 | 看真空泵运行记录 | ≥ 15min，保持 -756mmHg | 照片或检测记录 | `540096414aa40444743d5cb7691c23d0daae46e95a03332d125cdd954bc26dd0` | pending |
| [ ] | check_hvac_refrigerant_charge | critical/引用 | 追加冷媒量核对 | 1. 厂家深化须列出每路配管长度与追加冷媒量计算表；无表不得充注。<br>2. 充注时按表追加并称重记录，追加量与计算表一致；降额按厂家曲线确认；能力核对以经销商分房间冷负荷计算书到手后为准，计算书未到前不得用 7.1/2.8kW 估算判通过。<br>3. 充注后开机实测制冷/制热效果，与 check_hvac_cooling 一并验收。<br> | 追加量与厂家计算表一致（称重记录可查）；超长配管降额经厂家曲线确认 | 追加冷媒计算表与称重记录照片、开机实测记录 | `2646ce10219f3449bbccb4df77b23917a78162e94fecd9df16fdd1fda50eb492` | pending |
| [ ] | check_hvac_vent | major/引用 | 风口尺寸 | 测量风口开孔 vs 内机接口 | 对齐无缝隙 | 照片或检测记录 | `3007958e49238db7e39553ba3096eb64e75db0fbfb2c950acdb83ece4cce6bd0` | pending |
| [ ] | check_hvac_cooling | critical/引用 | 制冷测试 | 开机 30min 测出风口温度 | 出风口 6-12°C（与环境温差） | 照片或检测记录 | `0a9bfb8cd16bad271258e9ddd65898d0b4fba0576ac3e45eccef3e273046f42d` | pending |
| [ ] | check_hvac_outdoor | major/引用 | 外机散热 | 测量外机位通风尺寸 | 百叶通风面积 ≥ 80% | 照片或检测记录 | `826f424a2aa36ce4623a0bcfa8f75ee8e3c5b73a2d6a1c7d85d668a43e60003f` | pending |
| [ ] | SCH-140-01 | critical/completion/阻塞解除后 | 全系统运行、排水、噪声和控制测试 | 逐台及联合运行，测试控制器、模式切换、送回风、冷凝水和异常噪声 | 所有内机可控且运行、排水正常，问题完成整改复验 | commissioning_record、operation_video | `704d080e1111549529ab3f086d1382cde7eca639a19b9ce6777078d8af35e497` | pending |

- [ ] 所有 critical 检查通过；失败项已有整改和复验记录。
- [ ] 必需证据路径已登记且文件可打开。
- [ ] 付款门槛 `GATE-140-COMMISSIONED` 已由责任人确认。

<a id="pkg-142"></a>
## PKG-142｜基础硬装后的临时入住放行

- 通俗说明：在墙地顶、固定机电与洁具施工完成并验收后，单独判断是否具备临时入住条件。本关不要求一期家具、完整窗帘或全部家电先入场；业主签认的最低生活功能可以由已验收设备、现有物品或明确的临时替代满足。通过只表示可按已签认的临住清单暂住，不代表一期竣工验收、最终结算完成，也不代表剩余施工可在有人居住时无条件继续。
- 预算：¥0；合同：—；已付：¥0；预测：—
- 依赖：PKG-135、PKG-140；就绪：`blocked`；执行：`not_started`
- 责任角色：业主、水电师傅、空调商；临时入住放行门槛：`GATE-142-OCCUPANCY-RELEASE`
- 当前临时入住放行门槛状态：`pending`

### 关联项目数据

| 数据文件 | 本工作包引用范围 | 映射状态 |
|---|---|---|
| [config/layout/model-geometry.yaml](../../config/layout/model-geometry.yaml) | all=true | project_scope |
| [config/model/envelope/openings.yaml](../../config/model/envelope/openings.yaml) | all=true | project_scope |
| [config/model/envelope/floor-zones.yaml](../../config/model/envelope/floor-zones.yaml) | all=true | project_scope |
| [config/model/envelope/finish-defaults.yaml](../../config/model/envelope/finish-defaults.yaml) | all=true | project_scope |
| [config/house.yaml](../../config/house.yaml) | all=true | project_scope |
| [config/electrical.yaml](../../config/electrical.yaml) | all=true | project_scope |
| [config/plumbing.yaml](../../config/plumbing.yaml) | all=true | project_scope |
| [config/electrical-topology.yaml](../../config/electrical-topology.yaml) | all=true | project_scope |
| [config/mep-hvac-coordination.yaml](../../config/mep-hvac-coordination.yaml) | all=true | project_scope |
| [config/hvac.yaml](../../config/hvac.yaml) | all=true | project_scope |
| [config/model/envelope/ceiling.yaml](../../config/model/envelope/ceiling.yaml) | all=true | project_scope |
| 现场待测数据：跑 `npm run docs:generate-pending-view` 生成待决视图；权威在 config 各对象自己的 `status`/`blocker` 字段与 `config/open-items.yaml`（原量房手账已于 S2-B 退场） | 按各项影响、状态和触发条件闭环 | site ledger |

当前项目数据指纹：`sha256:5698d43834cdd29d4301b19e5e5d1a4f4a52984cfa641afad5550055a9661f2e`。记录检查通过时，将此指纹与检查标准指纹写入审计记录；任何输入变化都会把旧通过记录标为 stale。


| 勾选 | ID | 级别/节点/执行窗口 | 验收项 | 方法 | 通过标准 | 必需证据 | 检查标准指纹 | 结果/签名/日期 |
|---|---|---|---|---|---|---|---|---|
| [ ] | SCH-142-01 | critical/release/阻塞解除后 | 最低生活功能与机电安全核验 | 业主先签认最低生活功能清单，再逐项现场试用：照明与常用插座、供水和排水、厕所、洗浴与热水、通风和季节性温控；烹饪、食物储存、洗衣、睡眠与隐私按业主实际需要列入。每项记明正式设备或临时替代、测试人、结果和证据。由对应专业人员提供电气、燃气、给排水、空调等调试/安全记录；重点查裸露带电部位、漏水返水、燃气设备未验收启用、洁具或构件松动，以及影响逃生和检修的堆放。 | 清单中每一项都已通过现场测试，或有业主签认的安全临时替代/明确不需要；不存在未关闭的 critical 缺陷、未验收即投入使用的燃气/电气设备、漏水返水或裸露带电部位；专业系统记录齐全。 | temporary_occupancy_function_matrix、professional_commissioning_records、critical_defect_register、room_walkthrough_photos | `5446f19d56b858e3537ce79cf5e826c93b017a692553be5a0e1b6cc0e4071679` | pending |
| [ ] | SCH-142-02 | critical/release/阻塞解除后 | 临入住前室内环境检测 | 与施工合同及检测机构确认本项目适用的现行标准、检测污染物、采样点位和采样条件；委托有资格的检测单位检测并归档原始报告。不得以“没有异味”替代检测结果，也不得把现有清单中的固定采样时长或单一限值未经核验直接套用到所有检测方法。 | 检测报告满足本项目合同和适用标准要求，检测范围与当前已完成的装修材料相符；报告缺失或未通过时，不放行入住。 | indoor_air_test_report、applicable_standard_and_sampling_conditions | `9fd448ba561935bf76836af8299d127e0f8a59283f7e5571235ecdd7b2c5e1b3` | pending |
| [ ] | SCH-142-03 | major/release/阻塞解除后 | 未完工程与有人居住期间施工安排签认 | 逐项列出剩余窗帘、家具、家电和其他工程，标注是否产生钻孔切割粉尘、胶黏剂/涂料气味、噪声、动火或占用通道；优先安排入住前完成。确需入住后施工时，写明封闭隔离、清洁、停工时段和住户临时离场安排，并确认不会阻断消防/逃生、卫生间或检修通道。 | 所有未完项目有负责人、日期和施工影响记录；所有有粉尘、挥发物、动火或通道风险的作业已有入住前完成或临时撤离/隔离方案，业主已签认临时入住清单和已知妥协。 | deferred_work_register、occupied_work_risk_plan、owner_temporary_occupancy_signoff | `0b306a6d02dbfcd195a1c416c2e8d285a80008dad35cf3f672003c8f949790e7` | pending |

- [ ] 所有 critical 检查通过；失败项已有整改和复验记录。
- [ ] 必需证据路径已登记且文件可打开。
- [ ] 临时入住放行门槛 `GATE-142-OCCUPANCY-RELEASE` 已由责任人确认。

<a id="pkg-145"></a>
## PKG-145｜一期窗帘、纱帘与手动轨道

- 通俗说明：墙面和窗帘盒完成后逐窗复尺，为需要遮光或隐私的房间安装一期窗帘、纱帘和手动轨道；电动窗帘电机属于二期，水电阶段只预留电源和位置。按当前控制源，一期只做主卧、书房、西北次卧三个房间，客厅和客房窗帘后移二期。
- 预算：¥5,000；合同：—；已付：¥0；预测：—
- 依赖：PKG-080、PKG-120；就绪：`blocked`；执行：`not_started`
- 责任角色：窗帘供应商、业主；付款门槛：`GATE-145-COMPLETE`
- 当前付款门槛状态：`pending`
- 阻塞项：BLK-CURTAIN-SCOPE

### 关联项目数据

| 数据文件 | 本工作包引用范围 | 映射状态 |
|---|---|---|
| [config/model/envelope/openings.yaml](../../config/model/envelope/openings.yaml) | ids=curtain_living_south,curtain_master_west,curtain_parent_south,curtain_study_south,curtain_nw_north,curtain_mbath_corner | partial |
| [config/model/envelope/floor-zones.yaml](../../config/model/envelope/floor-zones.yaml) | ids=curtain_living_south,curtain_master_west,curtain_parent_south,curtain_study_south,curtain_nw_north,curtain_mbath_corner | partial |
| [config/model/envelope/finish-defaults.yaml](../../config/model/envelope/finish-defaults.yaml) | ids=curtain_living_south,curtain_master_west,curtain_parent_south,curtain_study_south,curtain_nw_north,curtain_mbath_corner | partial |
| [config/model/envelope/ceiling.yaml](../../config/model/envelope/ceiling.yaml) | trade=curtain_box | partial |
| [config/electrical.yaml](../../config/electrical.yaml) | ids=sock_living_curtain,sock_master_curtain,sock_parent_curtain,sock_study_curtain,sock_child_curtain | partial |

当前项目数据指纹：`sha256:d34e48ab19c47ff6d7b12928a6122b4f1a7fd2de6ce72da757973f868f5c1a63`。记录检查通过时，将此指纹与检查标准指纹写入审计记录；任何输入变化都会把旧通过记录标为 stale。


### 预算拆分核对

| 勾选 | 优先级 | 费用ID | 独立费用项 | 包含内容 | 数量或计价依据 | 当前金额 | 状态 |
|---|---|---|---|---|---|---:|---|
| [ ] | — | COST-145-01 | 各房间布帘和纱帘 | 逐窗写明是否需要布帘、纱帘、遮光等级、面料型号、褶皱倍数、尺寸和单价 | 待逐窗复尺和需求确认 | 待报价/待算量 | scope_pending |
| [ ] | — | COST-145-02 | 手动轨道及安装 | 逐窗写明直轨或转角轨、长度、承重、配件、安装和保修 | 待窗帘盒完成后复尺 | 待报价/待算量 | site_measurement_pending |

- [ ] 每个费用项均有数量、单价、品牌型号或服务边界；“待报价/待算量”没有被当作0元。
- [ ] 各项报价合计与父工作包合同额一致；重复费用和排除项已标明。

| 勾选 | ID | 级别/节点/执行窗口 | 验收项 | 方法 | 通过标准 | 必需证据 | 检查标准指纹 | 结果/签名/日期 |
|---|---|---|---|---|---|---|---|---|
| [ ] | SCH-145-01 | critical/before_order/阻塞解除后 | 逐窗复尺和一期窗帘配置确认 | 核对窗口完成面尺寸、窗帘盒、轨道长度、开启方向、遮光隐私需求和空调风口关系 | 每个一期窗口都有签认的尺寸、面料、轨道和报价记录 | curtain_measurement_sheet、approved_curtain_schedule | `5d67a7d81d403ac75015137340c17652c9c587ea1407762f58de760bda356368` | pending |
| [ ] | SCH-145-02 | major/completion/阻塞解除后 | 窗帘开合、遮挡和安装牢固检查 | 逐窗往返开合，检查轨道固定、布帘垂顺、遮光覆盖、拖地和与家具风口碰撞 | 开合顺畅、固定牢靠、覆盖满足确认需求且无明显碰撞 | completion_photos、operation_video | `3fa0e94347a1f2f4fb7112d1b9a5d9056ac9f1e5aa589dd417c252d097f2d37c` | pending |

- [ ] 所有 critical 检查通过；失败项已有整改和复验记录。
- [ ] 必需证据路径已登记且文件可打开。
- [ ] 付款门槛 `GATE-145-COMPLETE` 已由责任人确认。

<a id="pkg-150"></a>
## PKG-150｜一期家具与定制收纳

- 通俗说明：按完成后的现场尺寸安装一期冻结家具：主卧床、床垫、两床头柜、过渡斗柜和待选成品衣架，客房床、床垫和成品衣柜（2026-10-05 DEC-2026-10-05-R9 功能互换：原父母房家具随功能迁至东南房客房，衣柜北墙边吊下 ≤2.40m 推拉门款），客餐厅沙发、餐桌椅和玄关收纳组合；检查牢固程度、柜门开合、通行宽度以及与插座和空调检修位置的关系。主卧通顶定制衣柜、主卧梳妆桌凳、书房储物柜体（含由客房平移的 1.70m 季节后台柜）与起夜路径照明、西北次卧家具、客厅低柜/电视/咖啡桌/地灯/绿植和其他大收纳均后移二期；书房柜体与起夜照明在一期水电交底前只留置管/留盒/留零线等预留条件，灯具与柜体本体归二期。
- 预算：¥19,000；合同：—；已付：¥0；预测：—
- 依赖：PKG-135、PKG-140；就绪：`blocked`；执行：`not_started`
- 责任角色：家具供应商、定制供应商、业主；付款门槛：`GATE-150-COMPLETE`
- 当前付款门槛状态：`pending`

### 关联项目数据

| 数据文件 | 本工作包引用范围 | 映射状态 |
|---|---|---|
| [config/house.yaml](../../config/house.yaml) | all=true | partial |

当前项目数据指纹：`sha256:b766449a140f1c1e767021ac9052025b86a9ae556d297005ffcfdbf794900943`。记录检查通过时，将此指纹与检查标准指纹写入审计记录；任何输入变化都会把旧通过记录标为 stale。


### 预算拆分核对

| 勾选 | 优先级 | 费用ID | 独立费用项 | 包含内容 | 数量或计价依据 | 当前金额 | 状态 |
|---|---|---|---|---|---|---:|---|
| [ ] | — | COST-150-01 | 主卧通顶定制衣柜（后移二期） | 通顶定制柜，成品柜无法替代，维持定制但推至二期；逐柜记录位置、宽高深、材质、内部格局、五金、运输安装和墙体固定条件。2026-11-13 issue #116（业主裁定，supersede DEC-045）：悬浮板位改通顶定制柜——2026-12-02 晚更新：北墙两段衣柜已按拆改拆除，现行对象改为主卫东墙西脸单段通顶衣柜 mb.wardrobe_mbath_east（2.049m×0.60m×2.90m，沿墙 z[2.003,4.052]）；原通顶柜 mb.full_height_cabinet（1.38m×0.565m，柜身 2.50m + 顶封 0.30m 至 2.80m）已于 2026-12-02 删除（业主裁定：主卫只留浴室柜/镜柜/马桶后半高柜，收纳改由主卧北墙衣柜承担）；950 衣柜（mb.wardrobe_950）+ 顶封（mb.wardrobe_pelmet）+ 底柜 + 双悬浮板 + 三件 PVC 链件（mb.vanity_pvc_box / mb.vanity_pvc_wardrobe_entry / mb.vanity_pvc_service_chase）已删，冷凝链随之退役——全带泵后冷凝水改走客卫（泵抬 2.70m → 1% 下坡 → 客卫 6.70,3.70），柜顶为干净固定板，不再藏管、不再设托盘/检修口/带子。2026-10-07（DEC-2026-10-07-R02）边界补注原文保留：本项现名仅对应主卧通顶定制衣柜；本段旧文本写作 master_wardrobe_tall_240（2.4m 通顶隔断柜），该对象 2026-09-07 已退出 placed（通用 recipe 与 FURNITURE_DIMS 尺寸保留）。一期过渡态：1.05m 洗手柜可用、无通顶柜收纳，属已知可接受过渡，不得按缺陷整改。与 mb.washbasin_cabinet（mb_washbasin_cabinet，1.05m，design-rules 归 vanity，预算在 COST-100-02）是两套东西，不得混同或双计。2026-11-13 成本对象归属：targets 登记主卫东墙单段通顶衣柜 1 件（内机出口示意 mb.condensate_pipe 随冷凝链退役已删，待全带泵改路由另案落仓），依据是 DEC-2026-10-07-R02 裁定④「整组划归二期，对应 P2-100 / COST-150-01」——对象→成本项关联就此机器可读（MODEL-P2-100 同 PR 改按对象 id 选该 1 件，3D 高亮/反查/按对象算账同源）。开放项显形（不裁定）：通顶柜费用是否含在本项及 P2-100 的 3000-5000 区间内、不含是否新增 P2-101，仍为决策门禁 D19（owner=业主，触发=二期启动前；机器侧 config/decision-gates.yaml，叙事侧 原量房台账（已退场）决策点登记），各对象在 npm run cost:by-object 单对象视图的「关联决策门禁」节继续显形；PR-8「拍板前本项不登记对象级 targets」的口径由本段取代——裁定④已定的对象关联可机器化，金额归属未定即不写任何金额结论、不改 3000-5000 区间、planned_cny 维持 0。待决（现场补）：柜内物品清单 + #105/#116 共用容量表、柜商报价（未定价）、56T2 厂家安装图。 | 二期启动前深化（含通顶柜边界待写清） | ¥0 | deferred_to_phase_2 |
| [ ] | — | COST-150-02 | 一期床架 | 分房间记录尺寸、材质、结构、送货安装和保修；仅保留主卧与客房，书房和西北次卧床具后移二期 | 2张（主卧+客房） | 待报价/待算量 | quantity_pending |
| [ ] | — | COST-150-03 | 一期床垫 | 与床架分开报价，分房间记录尺寸、软硬度、材料和试睡退换条件；仅保留主卧与客房 | 2张（主卧+客房） | 待报价/待算量 | selection_pending |
| [ ] | — | COST-150-04 | 书房与西北次卧家具（后移二期） | 书房书桌椅与西北次卧床具/柜体不列入一期采购；儿童房书桌椅已挪客厅学习锚点当期做（COST-150-17）、双侧床头柜当期做（COST-150-16），西北次卧一期仅窗帘+双柜 | 二期范围 | ¥0 | deferred_to_phase_2 |
| [ ] | — | COST-150-05 | 客厅沙发 | 写明尺寸、材质、座深、送货通道和与插座窗帘的关系；一期保留 | 1组候选 | 待报价/待算量 | selection_pending |
| [ ] | — | COST-150-06 | 餐桌和餐椅 | 2026-12-20业主选定源氏木语H0750胡桃色橡木圆桌Ø1100×750mm+H00S12圆弧餐椅×4（天猫564807334499，一桌四椅套装页面价¥2670平台加补后、优惠前¥2730，仅登记参考未下单；椅宽深高页面未公布、估算包络待客服确认）；一期保留 | 1桌4椅套装 | 待报价/待算量 | selection_pending |
| [ ] | — | COST-150-07 | 玄关收纳组合 | 入户鞋柜与玄关随手收纳组合一期保留；逐件记录尺寸、换鞋功能、五金安装及配电弱电接口避让 | 1组候选 | 待报价/待算量 | design_pending |
| [ ] | — | COST-150-08 | 客房成品衣柜 | 一期保留成品衣柜；记录尺寸、防倾倒固定和与插座、窗帘关系，不通顶、顶部留空为已知妥协 | 1组候选 | 待报价/待算量 | selection_pending |
| [ ] | — | COST-150-09 | 主卧两床头柜 | 一期保留两只床头柜；按床头插座、双控和通道复尺选型，记录尺寸、防倾倒和安装方式 | 2只 | 待报价/待算量 | selection_pending |
| [ ] | — | COST-150-10 | 主卧过渡斗柜 | 一期保留成品斗柜作为定制衣柜后移期间的过渡收纳；记录尺寸、开门方向、通道和防倾倒条件 | 1只 | 待报价/待算量 | selection_pending |
| [ ] | — | COST-150-11 | 主卧过渡衣架 | 待选宜家或其他可复用成品；尺寸未定，不进入 config/house.yaml 建模，采购前现场复尺并核对冷凝水检修关系 | 1件候选 | 待报价/待算量 | selection_pending |
| [ ] | — | COST-150-12 | 客厅低柜、电视、咖啡桌、地灯和绿植（后移二期） | 客厅低柜与电视系统、咖啡桌、地灯、绿植均不列入一期采购；客厅大收纳柜、展示柜和复杂灯光按既有二期范围执行 | 二期范围 | ¥0 | deferred_to_phase_2 |
| [ ] | — | COST-150-13 | 西墙矮柜（微波炉位） | 2026-12-04 业主裁定：西墙通顶电器柜改为矮柜，总外廓约600×350×860mm，贴 w_vrv_east 东脸、面朝东，不向西侧厨房外凸；台面放微波炉，墙插在台面上方。尺寸为 inferred/site_pending，微波炉 SKU 冻结后复核柜深、散热与插头方向。金额待报价，不得把 null 当 0。 | 1件，建议600×350×860mm（inferred/site_pending） | 待报价/待算量 | selection_pending |
| [ ] | — | COST-150-14 | 生活阳台小洗手盆柜（2026-12-12 退场） | 2026-12-05 业主裁定：阳台东南角加小洗手盆，背靠客卫北墙、面朝北，不设镜子。柜体 0.45×0.35×0.80m（复用 vanity 配方，与客卫浴室柜同款小一号）为设计预演值，inferred；东端顶东隔断西完成面，洗衣机前净距约 0.34m。未封闭阳台，须选防潮材质；台盆、龙头、存水弯与防溅背板随柜体一并选型。金额待选型后询价，不得把 null 当 0。**2026-12-12 业主裁定退场**：阳台回归洗烘+地漏+立管，targets 字段删除、status retired，原文留档。 | 已退场（原 1件 450×350×800mm inferred） | 待报价/待算量 | retired |
| [ ] | — | COST-150-15 | 客房双侧落地床头柜（当期做） | 2026-12-18 23:02业主裁定（取代22:56全预留中客房部分）：客房没床头柜老人用很不方便，双侧400×400×500（23:09床南移0.15加宽，原350宽）落地款贴东墙抽屉朝西当期采购/定制，实心内退踢脚不用细腿、圆角R≥10、明拉手易拉（暗拉槽须指尖勾故弃）、单抽放药、台面水杯药眼镜手机；防倾倒带/角码锚东墙（剪力墙inferred扫筋避双联底盒）；双联h0.75柜顶上方不挡，北柜限衣柜东扇约45°东仓低频。planned_cny null=待询价未定价、不得按0计。 | 2只（客房南北双侧） | 待报价/待算量 | quote_pending |
| [ ] | — | COST-150-16 | 儿童房双侧落地床头柜（当期做） | 2026-12-18 23:55业主确认儿童房永远卧室B案（取代23:02不做预留口径）：双侧400×400×500落地款贴西墙抽屉朝东当期采购/定制，与客房同族实心内退踢脚不用细腿、圆角R≥10、明拉手、单抽、台面水杯药眼镜手机；防倾倒锚西墙（剪力墙inferred扫筋避双联底盒）；双联h0.75对中柜心柜顶上方不挡；南柜限衣柜西扇约30-45°西仓低频。planned_cny null=待询价未定价、不得按0计。 | 2只（儿童房南北双侧） | 待报价/待算量 | quote_pending |
| [ ] | — | COST-150-17 | 客厅学习锚点书桌椅+任务灯（当期做） | 2026-12-18 23:55 B案：客厅西墙南段学习锚点，成品桌1.2×0.60m+学习椅当期采购，任务灯桌面北端3000K、封闭限量收纳盒/桌下抽屉、线缆桌背收口至西墙南点插座；不绑电视轴线。planned_cny null=待询价未定价、不得按0计。 | 1桌1椅1灯+收纳 | 待报价/待算量 | quote_pending |

- [ ] 每个费用项均有数量、单价、品牌型号或服务边界；“待报价/待算量”没有被当作0元。
- [ ] 各项报价合计与父工作包合同额一致；重复费用和排除项已标明。

| 勾选 | ID | 级别/节点/执行窗口 | 验收项 | 方法 | 通过标准 | 必需证据 | 检查标准指纹 | 结果/签名/日期 |
|---|---|---|---|---|---|---|---|---|
| [ ] | check_carp_cabinet | major/引用 | 柜门开关与缝隙 | 逐个柜门开关测试，测门缝均匀度 | 开关顺畅无异响，门缝均匀 ≤ 2mm，五金阻尼正常 | 照片或检测记录 | `4a1ff2820d9fc0cfda16c5f700e061307e9c1fc805b058cf922ff0a7d661dfa4` | pending |
| [ ] | SCH-150-01 | critical/before_order/阻塞解除后 | 柜体复尺及与机电、门、窗帘、空调关系确认 | 逐柜核对完成面尺寸、插座开关、风口检修口、门扇和通道 | 深化图经业主确认；主卧定制衣柜、书房和西北次卧家具、客厅低柜及影音小件均后移二期，一期只按已冻结的床具、床头柜、斗柜、待选衣架、客房成品衣柜和客餐厅家具执行 | approved_shop_drawing、measurement_sheet | `ebed7bfe60b2e9d11b34073ee755299956986b627dea0eb1d8daa8f0a3318e07` | pending |
| [ ] | SCH-150-02 | major/completion/阻塞解除后 | 家具安装、稳定性和通行检查 | 逐件检查牢固、水平、开合、边角、床垫匹配和主要通道 | 使用安全顺畅，无碰撞和影响检修的问题 | completion_photos、defect_list | `5c1d89b974392daa18c7965a6877171ca2ca066afd5a135ad805fee32db94f1d` | pending |

- [ ] 所有 critical 检查通过；失败项已有整改和复验记录。
- [ ] 必需证据路径已登记且文件可打开。
- [ ] 付款门槛 `GATE-150-COMPLETE` 已由责任人确认。

<a id="pkg-160"></a>
## PKG-160｜必需家电安装与接口测试

- 通俗说明：安装一期实际需要使用的家电，逐台核对电源、给水、排水、散热和维护空间并试运行；二期设备不在本项重复计费。
- 预算：¥16,099；合同：—；已付：¥0；预测：—
- 依赖：PKG-110、PKG-120、PKG-125、PKG-135；就绪：`blocked`；执行：`not_started`
- 责任角色：家电供应商、水电师傅、业主；付款门槛：`GATE-160-COMPLETE`
- 当前付款门槛状态：`pending`
- 阻塞项：BLK-PHASE1-APPLIANCES、BLK-WATER-HEATER-SITE、BLK-FRIDGE-FIT

### 关联项目数据

| 数据文件 | 本工作包引用范围 | 映射状态 |
|---|---|---|
| [config/house.yaml](../../config/house.yaml) | ids=ld.fridge,kitchen.dishwasher,kitchen.gas_stove,kitchen.range_hood,balcony.water_heater,balcony.washer | partial |
| [config/house.yaml](../../config/house.yaml) | ids=kitchen.cabinet_run_north_west,kitchen.cabinet_run_north_oven,kitchen.cabinet_run_north_east,kitchen.cabinet_run_oven,kitchen.cabinet_run_east,kitchen.west_low_cabinet,kitchen.countertop_bridge,kitchen.sink | partial |
| [config/house.yaml](../../config/house.yaml) | ids=gbath.robot_dock | partial |
| [config/electrical.yaml](../../config/electrical.yaml) | ids=sock_fridge_living,sock_kitchen_hood,sock_kitchen_gas,sock_kitchen_oven,sock_kitchen_dishwasher,sock_balcony_washer,sock_balcony_dryer,sock_balcony_waterheater,sock_gbath_robot | partial |
| [config/plumbing.yaml](../../config/plumbing.yaml) | ids=faucet_balcony_washer,drain_balcony_washer,faucet_gbath_vanity,drain_gbath_vanity,faucet_kitchen_dishwasher,drain_kitchen_dishwasher | partial |

当前项目数据指纹：`sha256:3369b0692ec1dfd34bb972dc4dc1069ffc2dceeaf228ab535b9bbb6f12cd2a34`。记录检查通过时，将此指纹与检查标准指纹写入审计记录；任何输入变化都会把旧通过记录标为 stale。


### 预算拆分核对

采购优先级规则：

- **P0｜入住必需**：冰箱、洗衣机以及实际没有现成设备时的热水器，优先保证基本生活功能
- **P0确认｜防尘与自动清洁**：云鲸JX超薄上下水版（现行候选，2026-11-03业主拍板由J6改JX，非最终锁定）按业主确认的3,099元纳入一期（2026-11-04 DEC-2026-11-04-R2 批准¥99追加批复，家电池与一期上限同步+99），使用客卫台盆下已规划的电源、进水和墙排接口
- **P0接口｜做饭和施工接口必需**：燃气灶和吸油烟机先确认型号和接口，再冻结橱柜开孔、燃气和电路
- **P1｜业主定标生活电器**：洗碗机按 2026-11-02 一二期对调（#152）以 4,000 元纳入一期（占用原 GC5 slot，超 ¥4,000 部分需另批），嵌位与专用回路 dedicated_kitchen_dishwasher 随橱柜方案冻结
- **P2｜二期延后**：干衣机和净水设备继续留在二期，不从一期额度挤占（洗碗机已按 2026-11-02 对调进一期；微蒸烤 GC5 同日退二期）

| 勾选 | 优先级 | 费用ID | 独立费用项 | 包含内容 | 数量或计价依据 | 当前金额 | 状态 |
|---|---|---|---|---|---|---:|---|
| [ ] | P0｜入住必需 | COST-160-01 | 冰箱 | 记录型号、尺寸、开门、散热、插座、送货和安装条件；设计模型冰箱位暂约700毫米宽×700毫米深，当前501升候选有宽约833毫米者，必须复测净开口后再定可购买型号；没有可用旧冰箱时列为一期必买 | 1台候选，待复尺和确认是否一期采购 | 待报价/待算量 | fit_pending |
| [ ] | P0｜入住必需 | COST-160-02 | 洗衣机 | 记录型号、尺寸、进水、排水、插座、防水和阳台通风位置；没有可用旧洗衣机时列为一期必买 | 1台候选，待阳台复尺和确认是否一期采购 | 待报价/待算量 | fit_pending |
| [ ] | P0接口｜做饭和橱柜接口必需 | COST-160-03 | 燃气灶 | 记录型号、开孔尺寸、燃气接口、电源和安装验收责任；必须在橱柜台面开孔前冻结 | 1台候选，待燃气条件确认 | 待报价/待算量 | interface_pending |
| [ ] | P0接口｜做饭和橱柜接口必需 | COST-160-04 | 吸油烟机 | 记录型号、尺寸、烟管、止回阀、插座与橱柜安装边界；必须在吊柜和烟管施工前冻结 | 1台候选，待确认 | 待报价/待算量 | interface_pending |
| [ ] | P0条件｜无现成设备时入住必需 | COST-160-05 | 燃气热水器（一期类别已确认） | 业主已确认一期按燃气热水器推进；2026-12-15 业主裁定迁生活阳台西墙 w_balc_west 东脸（along=0.55、底 1.07m，替换 2026-12-03 冻结的厨房西墙 w_kit_west 东脸 along=0.35 口径），模型已按新锚位实施；插座协调点与最终安装条件仍按 SKU/现场复核，这不是现场安装确认。仍需核对开发商或现有设备是否可用、天然气条件、与燃气管道安全间距、燃气管延长（候选 2.55m）、排烟走向与出口、容量、尺寸、冷凝水、给排水、专用电路和物业要求，现场条件未闭合前不得下单；2026-10-05（DEC-2026-10-05-R5）业主换选型号方向为海尔 KL7PRO（16L 水伺服增压静音，预算 2,600，价格线 ≤2,500 直接买 / >3,000 转 JM6S/JM6C），MK6/HWF Pro 转价值/下探备选，BLK-WATER-HEATER-SITE 未解除前不下单 | 1台候选，类别与型号方向已定、现场待核 | ¥2,600 | selection_confirmed_site_pending |
| [ ] | P0确认｜防尘与自动清洁 | COST-160-06 | 云鲸JX超薄上下水版扫地机器人 | 2026-11-02本PR由J6改JX超薄上下水版YJCC034（京东商品编号100237988935）；2026-11-03业主拍板JX取代J6为现行候选（非最终锁定）；2026-11-04业主拍板改专用机器人仓安装（DEC-2026-11-04-R3，推翻塞柜底+20mm顶余方案，DEC-2026-11-03-R1未闭环条件①②转化为新仓验收条件而非消解——封闭柜底无法开盖换尘袋，新仓须核：开盖可达/移出可断管拆接/清堵可达，对着仓位图与安装手册逐条核过才能关）：仓体与泊位几何以对象 gbath.vanity（vanity_layout：北端机器人仓区+南端抽屉区）及其 robot_bay 槽位挂载的 gbath.robot_dock 为准（DEC-2026-11-05-R5 定案布局并已落模型，取代 DEC-2026-11-04-R4 的居中格几何），本条目不复述任何柜体/仓位尺寸；2026-11-04业主官方核实基站尺寸410×433×280mm（产品规格）；下单前仍未闭环：仓位图一环已被 DEC-2026-11-05-R5 定案布局+官方手册取证取代（不再等图）；sock_gbath_robot 迁仓侧面、带开关后坐标待侧板深化（旧坐标不得用于下单）；J65 官方手册证实尘袋/清洁液在基站前面板后取放、全册无顶部开盖机构，「顶部开盖约25cm」前提已证伪（证伪记录见 materials.yaml 与 procurement.md），改为核验前面板拆装操作空间 + 整台断管后水平前拉路径（DEC-2026-11-05-R5 验收口径，安装现场预演前不得判通过）；订单SKU与上下水配件安装复核（DEC-2026-11-03-R1条件④，含排水接口选型——产品地漏方案 vs 项目墙排方案，机电既有方案不变：进水台盆三通、排水DEC-2026-09-09-R6墙排沉箱，调研报告地漏方案是产品选项、采纳前须核产品支持并登记推翻范围）；99元追加批复已于2026-11-04完成（DEC-2026-11-04-R2，关闭条件③），设备预算按3,099元业主确认、price_per_unit同步（materials.yaml），家电池与一期执行上限同步+99；2026-11-04晚主选：专用仓落台盆下开放格、正面可开启门板遮上半、水电走侧边、插座侧面带开关且基站1.5m内、托盘加溢水报警照留，紧包半嵌入草稿作废，预算3099元不变；2026-11-04晚复审修（PR #92 review）：顶部空高以盆底设计包络为准（几何见 gbath.vanity）、前方空地为保守值且量房实测为准、门板为可开启；门板防潮本批小红书未验证，托盘报警为验收核验项（standard与evidence已同步前面板取袋与整台前拉口径，安装现场预演前不得判通过）。成本对象归属（2026-11-06 issue #98 PR-8）：targets 登记 gbath.robot_dock（挂 gbath.vanity 的 robot_bay 槽位；柜体本体预算在 COST-100-02，不双计）；2026-11-27 干湿分离放弃：gbath.vanity 深 0.50→0.30m，robot_bay 槽位作废，gbath.robot_dock 改为独立墙锚落主走廊北墙（默认位，待业主定夺）；本条目中「仓体与泊位几何以 gbath.vanity 的 robot_bay 槽位为准」与「挂 gbath.vanity 的 robot_bay 槽位」两处口径作废；targets 仍为 gbath.robot_dock（设备本身），柜体本体预算仍在 COST-100-02，不双计 | 1台，现行候选=JX（业主2026-11-03拍板由J6改JX，非最终锁定）；预算3,099元业主2026-11-04确认（含¥99追加批复DEC-2026-11-04-R2）；2026-12-03 泊位冻结厨房西北柜东端并北移使柜门齐平，电位/上下水/官方勘测待核 | ¥3,099 | budget_confirmed_site_pending |
| [ ] | P2｜明确留到二期 | COST-160-07 | 二期家电排除项 | 干衣机和净水设备不从一期16,099元家电额度重复扣款，除非业主书面调整阶段（洗碗机已按 2026-11-02 对调进一期，不再属本排除项） | 排除清单 | ¥0 | excluded_to_phase_2 |
| [ ] | P2｜明确留到二期 | COST-160-08 | 嵌入式微蒸烤一体机 | 2026-11-02 一二期对调退至二期（见 phase-2 P2-170；一期 ¥4,000 slot 由洗碗机 COST-160-09 占用）。原定标方向（DEC-2026-10-05-R4）：美的 GC5（TR850E-TSBC00，55L，微/蒸/烤/空气炸四合一，变频微波+双孔直喷+上下管热风，额定 3200W，机身 595×565×454mm）；官方现价 4,199（2026-10-05 页面观察，非成交价），目标 ≤3,800、封顶 4,200；同档竞品比价未做；电气需 16A/2.5mm² 专用回路（GB 55038 7.4.4），嵌位（600 宽高柜段）与点位随二期橱柜方案冻结后落，台面/高柜开孔前必须定型号；专用回路 dedicated_kitchen_oven 为候选第 21 路（现 20 路），B 路线管预埋时机未定（#152） | 1台，业主定标方向、嵌位待设计 | ¥0 | excluded_to_phase_2 |
| [ ] | P1｜业主定标生活电器 | COST-160-09 | 洗碗机（嵌入式） | 2026-11-02 一二期对调进一期（#152），占用原 GC5 的一期 ¥4,000 slot，超 ¥4,000 部分需另批；2026-12-03 冻结留在 kitchen.countertop_bridge 桥位预留，位于西北水槽柜以东；进水/排水/专电与最终SKU开孔、门板开启包络待橱柜深化 | 1台，待选型 | ¥4,000 | candidate |

- [ ] 每个费用项均有数量、单价、品牌型号或服务边界；“待报价/待算量”没有被当作0元。
- [ ] 各项报价合计与父工作包合同额一致；重复费用和排除项已标明。

| 勾选 | ID | 级别/节点/执行窗口 | 验收项 | 方法 | 通过标准 | 必需证据 | 检查标准指纹 | 结果/签名/日期 |
|---|---|---|---|---|---|---|---|---|
| [ ] | SCH-160-01 | critical/completion/阻塞解除后 | 必需家电逐台安装和接口试运行 | 按设备说明检查电源、给排水、散热、水平和试运行状态 | 设备运行正常，无漏水、异常发热、跳闸或维护空间不足 | commissioning_record、serial_number_photos | `24c7b4a959a017af523554b7b9f6cc0f9ae2f03ca4cf38ea37d8f20f767d37db` | pending |
| [ ] | SCH-160-02 | critical/before_order/阻塞解除后 | 热水器与燃气管道安全间距（燃气公司复核） | 业主+燃气公司+厂家+物业；热水器下单与水电隐蔽验收前：2026-12-15 业主裁定燃气热水器迁生活阳台西墙东脸<br>（balcony.water_heater，along=0.55、底 1.07m）；燃气公司现场书面复核与墙后燃气管道安全间距，<br>并核对开发商/现有设备、燃气表位置、冷凝水排放与物业审批条件（BLK-WATER-HEATER-SITE、COST-160-05）。<br> | 燃气公司书面复核安全间距与现场条件；未闭环不得下单 | signed_interface_sheet、dimensioned_photos | `a37cf565608206072f3dd90918f4479c70244a68bd91f77b22327da6789dd2dc` | pending |
| [ ] | SCH-160-03 | critical/before_order/阻塞解除后 | 燃气管延长与排烟管（厂家/燃气公司复核） | 业主+燃气公司+厂家+物业；热水器下单前：燃气管延长路由（候选 2.55m、不穿墙）与排烟走向/最终出口/管长<br>须燃气公司、厂家与物业书面确认（BLK-WATER-HEATER-SITE、COST-160-05）；若需墙面开孔，<br>按燃气公司书面方案实测孔位登记拆改孔；未闭环不得下单。<br> | 燃气公司/厂家/物业书面确认燃气管路由与排烟出口；需开孔时孔位与模型一致 | signed_interface_sheet、verification_report | `676dee58f7ef490632a1db608de71f6eb7f13497cb6cffcd46c9739bb2cbc8f5` | pending |

- [ ] 所有 critical 检查通过；失败项已有整改和复验记录。
- [ ] 必需证据路径已登记且文件可打开。
- [ ] 付款门槛 `GATE-160-COMPLETE` 已由责任人确认。

<a id="pkg-170"></a>
## PKG-170｜竣工联合验收、整改与资料移交

- 通俗说明：汇总各工种未通过项目并逐条整改复查，核对最终费用，完成清洁、空气质量检测以及图纸、照片、发票、保修和设备资料移交。
- 预算：¥0；合同：—；已付：¥0；预测：—
- 依赖：PKG-135、PKG-140、PKG-145、PKG-150、PKG-160；就绪：`blocked`；执行：`not_started`
- 责任角色：业主、拆改师傅、水电师傅、空调商、瓦工师傅、吊顶师傅、涂装师傅、各供应商；付款门槛：`GATE-170-FINAL`
- 当前付款门槛状态：`pending`

### 关联项目数据

| 数据文件 | 本工作包引用范围 | 映射状态 |
|---|---|---|
| [config/layout/model-geometry.yaml](../../config/layout/model-geometry.yaml) | all=true | project_scope |

当前项目数据指纹：`sha256:5698d43834cdd29d4301b19e5e5d1a4f4a52984cfa641afad5550055a9661f2e`。记录检查通过时，将此指纹与检查标准指纹写入审计记录；任何输入变化都会把旧通过记录标为 stale。


| 勾选 | ID | 级别/节点/执行窗口 | 验收项 | 方法 | 通过标准 | 必需证据 | 检查标准指纹 | 结果/签名/日期 |
|---|---|---|---|---|---|---|---|---|
| [ ] | check_occ_formaldehyde | critical/引用 | 甲醛检测 | 建议找 CMA 资质机构上门检测。<br>检测前封闭门窗 12 小时（关闭新风）。<br>每个房间设一个检测点（中央位置，离地 1m）。<br> | 甲醛 < 0.08mg/m³（国标 GB/T 18883） | 照片或检测记录 | `d540559a0b240b3c0ea876f12dd55551a866f6ef9f05a7887994b49cb0d1c3ab` | pending |
| [ ] | SCH-170-01 | critical/completion/阻塞解除后 | 所有失败项完成整改和复验 | 汇总各施工包缺陷清单，逐项核对整改证据和复验记录 | 无未关闭的critical或major问题 | closed_defect_register、reinspection_records | `4cf1e11892fd75b290a9828c5eecb518960e193a31f3a24952998a2f88462163` | pending |
| [ ] | SCH-170-02 | critical/payment/阻塞解除后 | 竣工资料和保修资料完整移交 | 核对竣工图、隐蔽照片、设备清单、合同发票、保修卡、说明书和联系人 | 移交目录逐项签收，资料路径可访问 | signed_handover_index | `3ce0f3ef58edd681aa4257d64ea579e39277cf24239011f95bd626e75adff846` | pending |
| [ ] | SCH-170-03 | critical/payment/阻塞解除后 | 最终结算不超过批准额度 | 汇总合同、变更、已付、待付和退款，核对各预算池及总上限 | 最终预测不超过¥210,099，或已有业主书面追加批准 | final_account_statement、owner_approval_if_overrun | `22a2ead45d09478302d1cdec7e161e6fa7fdd24f513bad165bf168dc6f89478c` | pending |

- [ ] 所有 critical 检查通过；失败项已有整改和复验记录。
- [ ] 必需证据路径已登记且文件可打开。
- [ ] 付款门槛 `GATE-170-FINAL` 已由责任人确认。

<a id="pkg-900"></a>
## PKG-900｜硬装预备金

- 通俗说明：由业主保留、用于量房误差或确实无法预见事项的备用额度，不是任何一包师傅/供应商可以默认使用的费用；每次动用都要有原因、报价和书面批准。
- 预算：¥5,000；合同：—；已付：¥0；预测：—
- 依赖：无；就绪：`blocked`；执行：`not_started`
- 责任角色：业主；付款门槛：`GATE-900-OWNER-APPROVAL`
- 当前付款门槛状态：`pending`

### 关联项目数据

| 数据文件 | 本工作包引用范围 | 映射状态 |
|---|---|---|
| [config/layout/model-geometry.yaml](../../config/layout/model-geometry.yaml) | all=true | project_scope |

当前项目数据指纹：`sha256:5698d43834cdd29d4301b19e5e5d1a4f4a52984cfa641afad5550055a9661f2e`。记录检查通过时，将此指纹与检查标准指纹写入审计记录；任何输入变化都会把旧通过记录标为 stale。


| 勾选 | ID | 级别/节点/执行窗口 | 验收项 | 方法 | 通过标准 | 必需证据 | 检查标准指纹 | 结果/签名/日期 |
|---|---|---|---|---|---|---|---|---|
| [ ] | SCH-900-01 | critical/payment/阻塞解除后 | 预备金动用经过业主逐笔批准 | 记录原因、关联施工包、报价、批准金额和剩余额度 | 不存在无批准支出，且同一费用未在基础合同中重复计取 | variation_order、owner_approval | `24418d5d93e8aea3658c037cacc75b67f728cf27e54756d9c95de09d7ef12d92` | pending |

- [ ] 所有 critical 检查通过；失败项已有整改和复验记录。
- [ ] 必需证据路径已登记且文件可打开。
- [ ] 付款门槛 `GATE-900-OWNER-APPROVAL` 已由责任人确认。

## 装修术语通俗解释

| 专业说法 | 通俗解释 |
|---|---|
| 工作包 | 为了方便报价、排工期和验收，把整个装修拆成的一项独立工作。例如水电改造就是一个工作包，有自己的预算、前置条件和验收结果。 |
| 预算池 | 把性质相近的费用放在一起控制的金额范围。例如基础硬装预算池包含拆改、水电、防水、铺砖、吊顶等费用。 |
| 阻塞项 | 当前尚未解决、会导致某项工作不能开始或不能完成的事情，例如未交房、墙体性质不明或厂家图纸未确认。 |
| 付款门槛 | 付款前必须完成的检查条件。对应验收和证据未通过时，即使负责该包的师傅或供应商提出申请也不应支付该节点款。 |
| 拆改 | 拆除允许拆除的墙体或构件，并按图新建墙体、调整门洞或空间边界。承重墙、梁柱和楼板不能凭经验拆除。 |
| 水电改造 | 根据最终家具和设备位置重新布置电线、网线、给水管和排水管，并安装对应的开关、插座和接口。 |
| 强电与弱电 | 强电是照明、插座和空调等供电线路；弱电是网络、电视和其他低电压信号线路。两类线路需按施工要求分开布置，减少干扰并保证安全。 |
| 专用电路 | 只给某台或某类大功率设备供电的独立线路，例如中央空调、厨房设备或热水器，通常在配电箱中有独立开关。 |
| 热水回水管 | 为缩短等待热水时间而增加的循环管路，需要在水电阶段预先铺设，并与热水器方案配套。 |
| 物业装修报批 | 开工前向小区物业提交装修资料、人员信息和施工内容，取得允许进场施工的手续。 |
| 进场保护 | 用保护膜、保护板或护角覆盖电梯、公区、入户门、窗户和已有地面，防止搬运及施工造成磕碰、划伤和污染。 |
| 放线 | 按设计图把新墙、门洞、柜体、插座、空调风口和吊顶边界等位置，用墨线、胶带或记号笔标到现场，供各工种共同复核后施工。 |
| 深化图 | 厂家或专业师傅根据现场尺寸，把设计意图细化成可以生产和安装的尺寸图、节点图及接口图。 |
| 图纸会审 | 业主、拆改/水电/空调等各包师傅和设备厂家把各自图纸放在一起核对，提前找出尺寸、管线、柜门、灯具和设备之间的冲突。 |
| 隐蔽工程 | 完工后会被墙面、地面或吊顶遮住，无法直接检查的管线、防水、龙骨和设备安装内容。 |
| 保压试验 | 给水管或空调冷媒管加到规定压力并保持一段时间，通过压力变化判断是否可能漏水或漏冷媒。 |
| 闭水试验 | 封住排水口并在防水区域蓄水，在规定时间后检查本层和楼下是否渗漏。 |
| 复尺 | 在墙地砖、墙面或吊顶等完成面确定后再次测量真实尺寸，定制门柜必须按复尺结果生产。 |
| 完成面 | 地砖、墙漆、吊顶、木饰面等全部施工完成后最终看得到、摸得到的表面位置。 |
| 找平 | 用水泥砂浆、石膏或其他材料修正墙地面的高低差，为后续铺砖、刷漆或安装提供平整基层。 |
| 收口 | 两种材料或两个构件交接处的边缘处理，例如柜体贴墙、门套接地面、台面接墙和风口接吊顶。 |
| 空鼓 | 瓷砖或抹灰层没有和基层充分粘牢，敲击时会发出空响，严重时可能松动或脱落。 |
| 冷凝水 | 空调运行时产生的水，必须通过有坡度的排水管顺利排走，不能倒流、积水或渗漏。 |
| 送风口与回风口 | 送风口把处理后的空气吹入房间；回风口把房间空气吸回空调内机。两者位置不当会影响效果，也必须留出清洁和检修条件。 |
| 检修口 | 吊顶或柜体上可打开的检查入口，用于日后维修空调、水电接头、阀门或驱动设备。 |
| 冷媒管 | 连接中央空调室内机和室外机、输送制冷介质的铜管，焊接、保温和压力测试会直接影响空调可靠性。 |
| 抽真空 | 空调连接完成后，用真空泵排出冷媒管内的空气和水分，再按设备要求进入调试；记录应由空调安装方提供。 |
| 泥瓦施工 | 主要包括墙地面找平、砌墙、铺地砖、贴墙砖、处理门槛和排水坡度等使用水泥砂浆的工作。 |
| 排版与起铺点 | 排版是提前规划每块砖如何排列；起铺点是第一块砖开始铺的位置。两者会决定门口、墙边是否出现难看的窄砖条。 |
| 通缝 | 不同区域或相邻墙地面的砖缝保持连续对齐，使整体更整齐；是否通缝应在铺砖前确认。 |
| 龙骨 | 吊顶内部用于承重和固定面板的金属或木质骨架，封板以后看不到，因此必须在隐蔽验收时检查。 |
| 腻子、底漆和面漆 | 腻子用于修平墙面；底漆用于封闭基层并提高附着力；面漆是最终看到的颜色和表面层。 |
| 地柜与吊柜 | 地柜是落地安装、支撑厨房台面的柜体；吊柜是固定在墙面较高位置的储物柜。 |
| 五金 | 柜门铰链、抽屉轨道、拉手、门锁、角阀、挂件等金属或功能配件的统称，需在报价中写明品牌、型号和数量。 |
| 美缝 | 在瓷砖缝内填入专用材料，使砖缝更易清洁并减少发黑；颜色、材料类型和计价方式应在施工前确认。 |
| 踢脚线 | 安装在墙面最下方与地面交界处的长条材料，用于保护墙脚并遮盖交接缝。 |
| 开关插座面板 | 墙面最终看得到并直接操作的开关、插座外壳和内部功能模块，不等同于水电阶段埋在墙里的底盒、电线和线管。 |
| 窗帘盒 | 吊顶或墙顶处用于隐藏窗帘轨道的凹槽，需要在吊顶施工前确认尺寸；窗帘布和轨道通常在墙面完成后复尺安装。 |
| 辅材 | 配合主要材料施工、完工后通常不显眼的材料，例如水泥砂浆、瓷砖胶、线管、接头、螺钉和密封材料；报价仍应写明种类、品牌、用量和价格，不能只写“辅材一项”。 |
| 包干报价 | 在事先写清的施工范围内按一个总价结算。范围之外是否加价、按什么单价加价必须在合同中说明，否则“包干”不能证明没有增项。 |
| 集成吊顶 | 厨房或卫生间常用的模块化吊顶，通常由金属扣板、边条和内部骨架组成，照明和取暖换气设备会安装在对应模块或开孔中。 |
| 阴阳角 | 墙面转角的两种形态：向房间内凹的是阴角，向外凸的是阳角。施工时需要保证线条顺直，并保护外凸边角不易磕坏。 |
| 色温和显色参数 | 色温描述灯光偏暖黄还是偏冷白；显色参数描述灯光还原物体真实颜色的能力。灯具不能只看瓦数，还应统一或按房间明确这两项。 |
| 接线极性 | 检查插座的火线、零线和保护接地线是否接到正确位置，避免错误接线带来触电或设备故障风险。 |
| 窗帘褶皱倍数 | 窗帘布展开宽度与轨道宽度的比例，会影响褶皱丰满程度、用布量和价格，必须与面料和窗宽一起写进报价。 |
| 马桶坑距 | 墙面完成位置到马桶排污口中心的水平距离，它决定可选马桶型号；购买前必须按完成面复核。 |
| 止回阀 | 安装在厨房排烟通道接口处、用于减少公共烟道气味和油烟倒灌的部件，需要与烟管和烟道接口匹配并密封。 |
| 角阀、软管和混水阀 | 角阀用于单独关闭某个洁具的供水；软管连接固定水口和洁具；混水阀把冷热水混合到所需温度。三者都要明确品牌、数量和安装责任。 |
| 业主 | 自装的项目经理与系统集成。无设计师、无总包：设计由助手经 bontop-design-log 配置落定、业主拍板；业主现场拍照归档、助手审计、业主拍板（通过/整改/放行/付款），无证据判 pending、不判 passed。负责全部包的组织与验收拍板。关键到场：2026-11-26 收房、2026-11-27 亲自牵头量房、2026-12-01 拆改进场。 |
| 拆改师傅 | 负责 PKG-010 施工现场保护与放线、PKG-020 拆改、墙体新建与清运，参与 PKG-000 协调。量房日到场提供放线输入，2026-12-01 进场。承重墙、梁柱和楼板不能凭经验拆，BLK-STRUCTURE 未关闭不得拆改。人选、报价待定。 |
| 水电师傅 | 负责 PKG-040 水电改造（7–12 工作日）、PKG-120 灯具、PKG-125 开关插座与智能设备安装，配合 PKG-100 洁具与 PKG-160 家电安装。与空调一装并行，接口冻结见 BLK-MEP-INTERFACE-FREEZE。须在深化会审前定下。人选、报价待定。 |
| 空调商 | 昊昊（美的），唯一具名方。合同 2026-10-04 已签 ¥36,000，一拖六 20kW 外机 + 6 台双出风内机全带冷凝水提升泵，含辅材，不含复合风管与风口加长（¥100/m 另计）、不含税。方案未最终定，2026-11-27 量房定位后定方案下单。负责 PKG-030 一装（约 2026-12-07~10，拆改后）与 PKG-140 二装（约 2027-02）。主卧 56T2 双出风 1200mm。厂家安装图 #39 与内机出水口实高待确认（仓内 2.52m 为假设）。接口：与水电并行，隐蔽验收过才能封吊顶。 |
| 防水师傅 | 负责 PKG-050 防水及闭水（4–6 工作日）。闭水验收过才能贴砖。两卫沉箱二次排水接口待量房确认。人选、报价待定。 |
| 瓦工师傅 | 负责 PKG-060 泥瓦与铺贴（12–18 工作日），配合 PKG-135 踢脚。瓦工人工预算池 ¥18,500（2026-10-03 轮次，待书面报价），瓷砖主材封顶 ¥20,000。门与接缝落点须在铺贴开工前冻结（BLK-DOOR-BEFORE-TILE，D20）。人选待定。 |
| 吊顶师傅 | 负责 PKG-070 吊顶龙骨、隐蔽复验与封板（8–12 工作日），与泥瓦并行。空调一装与水电隐蔽验收过才能封板。吊顶完成面 2.50m。人选、报价待定。 |
| 涂装师傅 | 负责 PKG-080 墙顶面基层与涂装（12–18 工作日）。待泥瓦与吊顶完。人选、报价待定。 |
| 美缝师傅 | 负责 PKG-065 卫生间美缝先行（1–2 工作日）、PKG-130 其余区域美缝（3–5 工作日）。人选、报价待定。 |
| 门供应商 | 负责 PKG-090 室内门及厨房门。复尺后按复尺单生产，报价含安装等边界待书面确认。具名、报价待定。 |
| 洁具供应商 | 负责 PKG-100 两个卫生间的洁具与五金，配合水电师傅。主卫浴室柜 SKU 未定（BLK-MASTER-VANITY-SKU），冻结前不下单。具名、报价待定。 |
| 橱柜供应商 | 负责 PKG-110 橱柜及台面。复尺后按复尺单与确认版深化图下单。具名、报价待定。 |
| 窗帘供应商 | 负责 PKG-145 一期窗帘、纱帘与手动轨道。电动窗帘暂不装，只预留电源。具名、报价待定。 |
| 家具供应商 | 负责 PKG-150 一期家具。具名、报价待定。 |
| 定制供应商 | 负责 PKG-150 定制收纳。通顶定制柜等按复尺与确认版深化图下单。具名、报价待定。 |
| 家电供应商 | 负责 PKG-160 必需家电安装与接口测试，配合水电师傅。冰箱型号须净开口复测后锁定。公开参考价不是合同价，须逐台书面报价。具名待定。 |
| 灯具供应商 | 负责 PKG-120 一期基础灯具，配合水电师傅。客厅主灯待选（磁吸轨道已砍）。具名、报价待定。 |
| 智能设备供应商 | 负责 PKG-125 开关插座面板与一期基础智能设备，配合水电师傅。小米生态方向、优先 Zigbee、保留传统接线与物理开关 fallback；型号待逐个按 HA 兼容性核对。具名、报价待定。 |
| 踢脚线供应商 | 负责 PKG-135 踢脚线与收边，配合瓦工师傅。全屋漆面墙脚用奶白瓷砖踢脚线、高度 80mm 可调。具名、报价待定。 |
| 燃气单位 | 热水器燃气安装审批与燃气改造验收方。热水器类别已定燃气，现场安装条件待确认（BLK-WATER-HEATER-SITE）。联系方式与报批手续待定。 |
| 物业 | 负责 PKG-005 物业装修手续与收费。报批、进场许可、装修收费与施工时间/清运规则须在开工前确认；PKG-005 须与 PKG-000 尾巴并行跑，否则 2026-12-01 拆改会被卡住。 |
| 保洁 | 负责 PKG-135 竣工深度清洁。人选、报价待定。 |
| 各供应商 | 泛指当包涉及的各供应商，不单独派活；责任按门/洁具/橱柜等各供应商条目分，见 PKG-170 竣工联合验收。 |
