# 机电走线施工指导（水路 / 电路 / 中央空调，燃气除外）

> 状态：**协调级 v1（2026-09-01）**。本文档把 `config/mep-hvac-coordination.yaml`（146 条走线；2026-12-05 新增厨房排烟 duct-hood-to-flue，145→146；2026-09-07 补全普通插座/照明/专用回路实体走线，DEC-2026-09-07-057；2026-10-04 DEC-2026-10-04-R2 补外机供电 strong-ac-outdoor，72→73；2026-10-05 给排水 v1 补 5 条排水路线并改 water-kitchen-requirement 端点，73→78；2026-10-05 DEC-2026-10-05-R18 两台内机方向相反+下出风成组补 2 条送风路线，78→80；2026-10-06 DEC-2026-10-06-R1 给排水缺项兜底补 7 条给排水路线，80→87；2026-10-07 v1 水路估算：6 条给水 + 1 条排水 requirement 按推断锚点提升为 physical（uncertainty ±0.3m、construction_status 恒 pending），并新增 5 条 water-v1-* 正交干管路由（热水器→两卫冷/热/回水），87→133；DEC-2026-10-07-R15 删除 NP-4b 夜灯路线后当前为 132；2026-10-08 DEC-2026-10-08-W01 上下水按最佳实践推断落库：新建 water_entry / drain_riser_balcony 两个推断点位（坐标取自既有候选路线端点，一个数都没新造），15 条给排水路线端点由内联坐标改绑点位 id，新增净水器进水与阳台地漏两条路线——132→134，给排水点位 27→29；全部 status: inferred / construction_status: pending / not_for_construction，量房日升级 measured；2026-10-12~10-17 各批删改以 config 同名头部计数链为准，DEC-2026-10-17-R20 水电 review 落地删除 2 条旧位路线（strong-ded-fridge / strong-power-parent-child-parentbed-l，新位走线专项另画），130→128；同批走线专项为 7 个新点位补 7 条路线（strong-ded-fridge-living / strong-power-waterbar / strong-power-kitchen-east / strong-power-weakbox / weak-ap-master / strong-light-balcony / strong-light-entry-night-mid），128→135；2026-10-23 DEC-2026-10-23-R03 客卫沉箱二次排水补 1 条需求路线，137→138；2026-10-27 DEC-2026-10-27-R01 书房删除床头开关，删 strong-light-bedrooms-parent-bed 路线，138→137；2026-11-27 PR #270 机器人泊位上下水补 2 条路线（water-robot-dock-supply / drain-robot-dock-to-riser），137→139）；2026-11-28 地插方案落地：删 3 条地插路由、加 1 条中心地插路由（139→137）与邻户原始结构图（`survey/neighbor_ys01_original_structure_2025-06.png`）读出的墙体类型合并成一份施工沟通底稿。
> **不是施工放线依据**：所有坐标为协调值，穿墙点、梁位、立管、墙体类型均需交房量房后终核修正。配置驱动，修正只改 yaml，渲染与校验自动跟随。

## 0. 规模口径（与 config/facts.yaml 对账）

| 数据源 | 条目数 | 登记事实 |
|---|---:|---|
| `config/mep-hvac-coordination.yaml` | 共 146 条路由 | `fact.mep_routes_count` |
| `config/mep-hvac-coordination.yaml` | 共 9 层（强电/弱电/给水/排水/冷媒/冷凝水/送风/回风/排油烟） | `fact.mep_layers_count` |
| `config/electrical.yaml` | 共 106 个点位 | `fact.electrical_points_count` |
| `config/plumbing.yaml` | 共 39 个点位 | `fact.plumbing_points_count` |
| `config/model/envelope/ceiling.yaml` | 共 27 个吊顶分区 | `fact.ceiling_zones_count` |
| `config/mep-hvac-coordination.yaml` 路线点位 vs 吊顶完成面 | 低于降板完成面的既有冲突 33 处（2026-12-05 厨房排烟：新增 duct-hood-to-flue 烟机顶 1.923 低位接入 hit 1 处，32→33；2026-12-05 厨房无主灯：ceiling_kitchen 北界收到上飘窗 kitchen_north_bay 前缘，飘窗带内本无 2.50 吊顶，8 条厨房路线在带内的下引段误计消失，实算 40→32；前次 2026-12-04 主卫南墙回退+补主卧北条带平顶 ceiling_master_bedroom_strip，吊顶覆盖变化使实算 31→30；前次 2026-12-04 主卧假梁加宽到与走廊完全同深，梁 footprint 扩大覆盖更多 MEP 点，实算 30→31；前次 2026-12-03 业主裁定边吊贴北墙，DEC-LOG-20261203-AC-CEILING-BAND-ALIGNMENT） | 契约 `c.mep_layer_below_drop_bottom`（`registered_conflicts: 33`） |

> 上表数字必须与 yaml 实际条目数一致，否则 `verify:facts` 的 count/fact 对账直接失败。
>
> **表头口径说明**：末行的登记数 **33 处** 是**契约登记数**（沿革：50→54（DEC-2026-10-17-R20）→52（R21）→49（R22-v0.5）→62（DEC-2026-10-19-R25 外包络复核，DEC-2026-10-22-R01 对账确认）→101（DEC-2026-10-23-R04：ceiling_guest_bath 东界随客卫东墙线 7.10→7.20 后 SE 角点 (7.20,4.30) 与走廊枢纽 bend_corridor 重合，39 条经枢纽路线起点单点触碰角部新增登记，逐条 diff 核实无实体穿越，见下段）→99（DEC-2026-10-26-R02：书桌东移，strong-power-study 与 weak-parent 改道东墙、不再南下，两专线各减 1 处低于完成面 hit，实算 101→99）→97（DEC-2026-10-27-R01：书房删除床头开关，删 strong-light-bedrooms-parent-bed 路线，带走 2 处低于完成面 hit）→95（DEC-2026-10-28-R04：客房床头双控开关与 NP-2 起夜灯从 bed_150 床头板正后方 (16.40,7.60) 南移至床边带 (16.40,8.55)，strong-light-bedrooms-study-guest-bed / -night 两条路由的竖直下引段随之移出 curtain_box_study_south footprint，2 处低于完成面 hit 合法消失）→89（DEC-2026-10-28-R05：三间朝南卧室窗帘盒归位玻璃线内侧，旧盒 footprint 内 6 处低于完成面 hit 全部消失）→50（2026-11-12：厨房/客卫/主卫铝扣板完成面 2.65→2.50，三区内 y 2.50–2.65 的 39 处低于完成面 hit 合法消失；无路线被删除、改道或改标高；授权：业主 2026-11-12 接受，DEC 体系已退役、无新 DEC 编号）→42（2026-11-14 全带泵重画：五条冷凝水支管改泵扬 2.70 + 1% 坡直达客卫固定候选点 (6.70,3.70)，到点标高 2.6375–2.6846m 全程在完成面 2.50m 之上，客厅 3 处、餐厅 3 处、主卧 1 处、儿童房 1 处共 8 处低于完成面 hit 合法消失；涉及路线 39→35、分区 13→12；授权：2026-11-13 用户全带泵裁定 + DEC-2026-10-06-R5 残留关闭）→43（2026-11-16 强电关系化：strong-power-parent-child-study-curtain 新增 2 处低于完成面 hit（curtain_box_parent_south / drying_rack_living 各 110mm），strong-power-mbath-service 的 ceiling_master_ac 43mm 一处消失，weak-master 由 ceiling_master_ac 27mm 移至 ceiling_corridor 110mm，净 42→43；涉及路线 35 不变、分区 12→14）→41（2026-11-16 Codex blocking 修复：strong-power-parent-child-study-curtain 在 (7.20,6) 先升至 2.70 再南行，2 处 110mm hit 清零）→51（2026-11-26 量房回填：主卧层高实测 2900 使 ceiling_master_beam 完成面 2.50→2.60（+8），其余为吊顶分区/落点随实测几何移动（走廊带南缘 4.30→3.75、客卫带北缘 2.20→1.36、门厅带随实测墙线移动、客厅带完成面随层高 2820 升至 2.52），净 +10；无路线增删改标高，DEC 体系已退役、无新 DEC 编号，授权为本次量房回填本身，分解见 config/facts.yaml 契约注释链）→49（2026-11-26 MEP 正交修复：weak-ap-master level 2.51→2.65 去 ceiling_living 1 处、strong-light-bedrooms-master-bed-north 删 2.55 下降步去 ceiling_master_beam 1 处，净 −2；涉及路线 39 不变、分区 12 不变）→47（2026-11-27 业主实测回填：主卧梁完成面 2.60→2.50 去 6 处（5 条主卧路由退出涉及集合、weak-master 减 1 处）、儿童房边吊厚度 0.30→0.405 保完成面 2.50（底标高本身仍未决）0 处、东南客房窗帘盒底 2.65→2.735 增 3 处、书房窗帘盒底 2.65→2.759 增 1 处（4 条路由新进入涉及集合），净 −2；涉及路线 39→38、分区 12→14；客餐厅板底复测 2820/2826（量房 2820 证实），边吊与服务带厚度 0.30→0.320、完成面仍 2.50；无路线增删改标高，DEC 体系已退役，授权为本次业主实测回填本身）→48（2026-11-27 干湿分离放弃重画：strong-power-mbath-service 新增 1 处，台盆插座 sock_mbath_vanity 随台盆移入主卫内、末段由 2.55m 下引至 0.95m 全程低于主卫吊顶完成面 2.50m；授权为本次干湿分离放弃重画本身）→47（2026-11-27 盲审漂移修复：sock_gbath_towel 随电热毛巾架由开放洗漱区西墙迁回内卫东墙（B2），strong-ded-bathheaters-gbath 末段下引点由走廊带 z≈3.955 移入客卫内 z=3.155，走廊带 1 处低于完成面 hit 合法消失；双引擎一致）→47（2026-11-27 客卫门洞移至开发商口：走廊开关 switch_corridor 改挂南缘入口墙 w_gbath_south_entry，下引段由 (7.30,4.10) 移至 (6.89,4.08)，1 处 hit 由客卫吊顶带转入走廊吊顶带、净 0，同批 ceiling_guest_bath 南缘随房间南缘 4.155→4.04 收回；授权为本次客卫门洞移位本身）→44（2026-11-28 9 条拍板实施：A2 冰箱专线改地面开槽 −2（客卫带 1960mm + 餐厅西服务带 2010mm 两处 hit 随旧吊顶路由消失，新地面垫层路由按 floor_branch 口径退出吊顶面比较）、A3 主卧弱电备用线改走入户门 −1（2.40m 降层步删除，走廊带 110mm hit 消失）；B2 走廊吊顶拆分只改分区名（2 处 hit 由 ceiling_main_corridor 转入 ceiling_main_corridor_east，净 0）；涉及路线 39→37、分区 15→16；双引擎一致；授权为本次 9 条拍板实施本身，用户 2026-11-28 裁定）→45（2026-11-28 家具/走线委托实施：夜灯插座 strong-light-entry-night-mid 由垫层 floor_branch_candidate 改走吊顶 conduit，末段由客厅北缘边吊 ceiling_living（完成面 2.52）2.55m 竖直下引至插座 0.30m，新增 1 处低于完成面 hit（已登记①类竖直下引至设备点位末点同类残留）；该路由旧垫层段按 floor_branch 口径退出吊顶面比较、新吊顶段进入涉及集合，涉及路线 37→38；儿童房书桌插座 strong-power-child 同批改走吊顶，其下引点 (2.90,3.00) 不在任何吊顶分区 footprint 内、不计入；分区 16 不变；双引擎一致；授权为本次家具/走线委托实施本身，用户 2026-11-28 委托）→40（2026-11-29 至 12-04 各轮累计，分解见 `config/facts.yaml` 契约注释链）→32（2026-12-05 厨房无主灯：ceiling_kitchen 北界由厨房北墙线收到上飘窗 kitchen_north_bay 前缘——该带底面 2.201、上方是台体，本无 2.50 吊顶，旧分区盖住它属建模错误；8 条厨房路线在该带内的沿墙下引段被按「低于吊顶完成面」误计，随分区收回合法消失；无路线改标高；双引擎一致；授权为业主 2026-12-05 无主灯裁定本身，非消音）→33（2026-12-05 厨房排烟：duct-hood-to-flue 新增烟机顶低位接入 1 处，空腔段 2.62 合规），不是任何 `fact.*` 计数的复述——它由 `config/facts.yaml` 契约 `c.mep_layer_below_drop_bottom` 的 `registered_conflicts` 字段承载，并靠该契约的 `prose` 正则回抽本表末行数字做双向绑定（该行上方没有对应的 `fact.mep_routes_count` 之类的派生事实，登记事实列因此只写契约名）。

> **2026-10-06 DEC-2026-10-06-R5 更新（#41 已裁定，160 → 24）**：**分层标高升入降板空腔、保走廊净高 2.50m**（废止「降板加厚到 0.35–0.40m」方案②），分层标高从「低于吊顶完成面」改为**分区口径**：
>
> - **A 区**（走廊满吊 / 门厅满吊 / 客厅北缘边吊 / 餐厅两条服务带 / 各房边吊，完成面 **2.50**）：强电 **2.55**、弱电 **2.60**、冷凝水 **2.65**、冷媒 **2.60**（冷媒取 2.60 而非 2.65 是梁硬约束所致，见 §3.3），上限 **≤2.75**；层间关系保持 强电 → 弱电 → 冷凝水 → 冷媒 → 送风 2.68 → 回风 2.72。
> - **B 区**（厨房铝扣板 / 主卫铝扣板 / 客卫铝扣板，完成面 **2.65**，空腔仅 150mm）：进入该区的管路段 **≥2.70 且 ≤2.76**；不进 B 区的路线不动。
> - **梁硬约束**：任一路由在 5 条参考梁约束带内必须 **≤ 该梁参考梁底 −0.05m**（南窗带 2.73→2.68、厨房北窗带 2.65→2.60、厨房局部梁头 2.56→2.51、主卫梁头 2.41→2.36、走廊服务带 2.65→2.60）。不能同时满足「高于完成面」与「低于梁底」时**优先改平面绕开梁带**（保持正交折线、不新增穿墙、不改吊顶范围、不新增路线），确实绕不开的保留原标高并逐条显式登记。
> - **配套口径修正（DEC 明文授权，写进 `shared/mep-hvac-lint.ts` 与本契约）**：`ceiling_clearance_unverified` / `c.mep_layer_below_drop_bottom` 的比较范围收窄为**吊顶承载层**（强电/弱电/冷媒/冷凝水/送风/回风），**走地给排水（water_supply 0.18 / drainage 0.10）退出比较**——地面管与吊顶完成面无可比性，原口径把地面管计入冲突、稀释真信号。
>
> **2026-11-30 阶段 2 几何重标对账减量 −18**：吊顶分区与 MEP 路线随参照墙中线双双位移（B4 重画 ceiling.yaml：客厅带 ceiling_living 由 [7.15,4.30,13.37,5.455] 改 [7.4005,4.30,13.4704,5.51]、厨房北带算厨房后 ceiling_kitchen 与厨房北墙柜体整条北移约 1.165m、客卫合并成一间、走廊/门厅/窗帘盒各带随房间新界重画；B2 路线随新几何落位），18 处低于完成面 hit 合法消失，实算 45→27，涉及路线 38→25、分区 16→14（curtain_box_study_south、ceiling_corridor、ceiling_main_corridor、ceiling_dining_north_band 退出涉及集合）；无路线增删改标高；双引擎一致（verify:facts 实算 27 处与 verify:mep survey_dependent 桶 ceiling_clearance_unverified ×27）；DEC 体系已退役、无新 DEC 编号，授权为本次几何重标本身（业主三方量房 + 2026-11-29/30 裁定进仓）。契约 registered_conflicts 已同批同步 45→27（见 config/facts.yaml 本契约注释链）——**这是登记基数同步，不是消音**：severity/tolerance/三方对账结构一字未动，机器实算仍是唯一裁判。
> 2026-11-28 家具/走线委托实施对账：夜灯插座 strong-light-entry-night-mid 由垫层 floor_branch_candidate 改走吊顶 conduit，末段由客厅北缘边吊 ceiling_living（完成面 2.52）2.55m 竖直下引至插座 0.30m，新增 1 处低于完成面 hit（已登记①类竖直下引至设备点位末点同类残留），涉及路线 37→38（该路由旧垫层段按 floor_branch 口径退出比较、新吊顶段进入涉及集合）；儿童房书桌插座 strong-power-child 同批改走吊顶，其下引点 (2.90,3.00) 不在任何吊顶分区 footprint 内、不计入；分区 16 不变；双引擎一致；授权为本次家具/走线委托实施本身，用户 2026-11-28 委托。当前实算 **33 处**「路线点位低于所经吊顶完成面」，涉及 **32 条路线 / 15 个吊顶分区**（2026-12-05 厨房无主灯：ceiling_kitchen 北界收到上飘窗 kitchen_north_bay 前缘，飘窗带内 8 条厨房路线（strong-ac-outdoor / strong-ded-dishwasher / strong-ded-oven / strong-power-kitchen / -purifier / -gas / -kitchen-east / strong-power-service-robot）的沿墙下引段不再被按「低于吊顶完成面」误计，处数 40→32、路线涉及数 39→31、分区 15 不变；前次 2026-12-04 主卧假梁加宽到与走廊完全同深，梁 footprint z[4.0525,4.5525]→[4.0525,5.510] 扩大覆盖更多 MEP 点，处数 30→31、路线涉及数 29→30；前次 2026-12-03 业主裁定边吊贴北墙）（2026-12-05 厨房排烟：duct-hood-to-flue 新增烟机顶低位接入 1 处，32→33，空腔段 2.62 合规；2026-12-03 业主裁定边吊贴北墙，DEC-LOG-20261203-AC-CEILING-BAND-ALIGNMENT：ceiling_study_ac 整体北移 1.343m 覆盖走廊轴，strong-power-parent-child-guest-north 下引段随带进入 footprint 新增 1 处 hit，路线涉及数 28→29、处数 29→30；registered_conflicts 与 prose 同批同步。前次 2026-12-03 走线重标校对 axis_living_south_z555 5.455→5.51 后 strong-power-living 新增 1 处，路线涉及数 27→28、处数 28→29，为历史口径）。2026-11-28 9 条拍板实施对账：A2 冰箱专线改地面开槽 −2、A3 主卧弱电备用线改走入户门 −1、B2 走廊吊顶拆分只改分区名（2 处 hit 由 ceiling_main_corridor 转入 ceiling_main_corridor_east，净 0）；涉及路线 39→37、分区 15→16；双引擎一致；授权为本次 9 条拍板实施本身，用户 2026-11-28 裁定。2026-11-27 业主实测回填对账减量 −2：主卧梁完成面 2.60→2.50（梁底实测 2.50，梁厚 0.30→0.404），5 条主卧路由（refrigerant-master、strong-ac-master、strong-light-master、strong-power-master、supply-air-master）退出涉及集合、weak-master 减 1 处，−6 处；东南客房窗帘盒底 2.65→2.735（板底实测 2.885）、书房窗帘盒底 2.65→2.759（板底实测 2.909），4 条路由（strong-power-living、strong-power-living-water、strong-power-parent-child-guest-west-curtain、strong-power-parent-child-study-curtain）新进入涉及集合，+4 处；净 −2，涉及路线 39→38、分区 12→14（curtain_box_study_south 与 curtain_box_parent_south 新进入涉及集合）。2026-11-27 干湿分离放弃重画与盲审漂移修复对账：实算仍 47 处（干湿分离放弃：strong-power-mbath-service 新增 1 处，47→48；盲审漂移修复：strong-ded-bathheaters-gbath 末段移入客卫、走廊带 1 处 hit 合法消失，48→47；客卫门洞移位：1 处 hit 由客卫吊顶带转入走廊吊顶带、净 0），涉及路线 38→39、分区 14→15（strong-power-mbath-service 新入 ceiling_master_bath 涉及集合；strong-ded-bathheaters-gbath 仍有其余 hit 在涉及集合内，路线数不减；verify:facts 与 verify:mep 双引擎一致）。客餐厅板底复测 2820（南向客厅）/2826（餐厅），量房 2820 证实，客厅边吊与餐厅服务带厚度 0.30→0.320、完成面仍 2.50。无路线增删改标高；DEC 体系已退役，无新 DEC 编号，授权为本次业主实测回填本身。2026-11-26 MEP 正交修复对账减量 −2：weak-ap-master level 2.51→2.65（外包络底 2.50→2.64，高于 ceiling_living 完成面 2.52）去 1 处，strong-light-bedrooms-master-bed-north 删 2.55 下降步、梁内东行段升至 2.70（外包络底 2.69，高于 ceiling_master_beam 完成面 2.60）去 1 处；涉及路线 39 不变、分区 12 不变。2026-11-26 量房回填对账增量 +10：主卧层高实测 2900 使 ceiling_master_beam 完成面 2.50→2.60，6 条主卧路由（refrigerant-master / strong-ac-master / strong-light-master / strong-power-master / supply-air-master / weak-master）+ strong-light-bedrooms-master-bed-north / weak-ap-master 首次触面（+8）；ceiling_main_corridor 南缘 4.30→3.75 使 return-air-child 与 strong-ded-bathheaters-gbath 进入走廊带（+2，同两点移出 ceiling_child_ac，−2）；ceiling_guest_bath 北缘 2.20→1.36，strong-ded-fridge-living +1；门厅带随实测墙线移动，strong-light-entry-night-guest-door +1、strong-light-entry-night-living-north 由 ceiling_living 转入（净 0）；ceiling_living 完成面随客餐厅层高 2820 升至 2.52，weak-ap-master +1；strong-light-entry-night-corridor 随 ceiling_living 南缘 5.55→5.455 移出（−1）。无路线增删改标高；DEC 体系已退役、无新 DEC 编号，授权为本次量房回填本身。2026-11-16 Codex blocking 修复对账减量 −2：strong-power-parent-child-study-curtain 在 (7.20,6) 先升至 2.70 再南行，2 处 110mm hit 清零，实算 43→41，涉及路线 35→34（该路由退出涉及集合）、分区 14→12（curtain_box_parent_south 与 drying_rack_living 退出涉及集合）。2026-11-16 强电关系化对账增量 +1：strong-power-parent-child-study-curtain 新增 2 处（curtain_box_parent_south / drying_rack_living 各 110mm 低于完成面 2.65m），strong-power-mbath-service 的 ceiling_master_ac 43mm 一处消失，weak-master 由 ceiling_master_ac 27mm 移至 ceiling_corridor 110mm，实算 42→43，涉及路线 35 不变、分区 12→14（drying_rack_living 与 curtain_box_parent_south 新进入涉及集合）。2026-11-14 全带泵重画对账减量 −8：五条冷凝水支管改泵扬 2.70 + 1% 坡直达客卫固定候选点 (6.70,3.70)，到点标高 2.6375–2.6846m 全程在完成面 2.50m 之上，客厅 3 处、餐厅 3 处、主卧 1 处、儿童房 1 处共 8 处低于完成面 hit 合法消失，实算 50→42，涉及路线 39→35、分区 13→12（ceiling_master_bath 随主卧竖直下引段消除退出涉及集合）；授权：2026-11-13 用户全带泵裁定 + DEC-2026-10-06-R5 残留关闭。2026-11-12 对账减量 −39：厨房/客卫/主卫铝扣板完成面 2.65→2.50（降板 0.15→0.30，空腔 150→300mm），三区内 y 2.50–2.65 的 39 处低于完成面 hit 合法消失，实算 89→50，涉及路线 72→39、分区 13 不变；无路线被删除、改道或改标高；授权：业主 2026-11-12 接受（DEC 体系已退役、无新 DEC 编号，授权记录在 ceiling.yaml 三条 note 内）。（DEC-2026-10-19-R25 外包络复核口径：按管径+声明保温逐点/每 50mm 采样，与契约 registered_conflicts 99 双引擎一致；2026-10-26 DEC-2026-10-26-R02 对账减量 −2：书桌东移，strong-power-study 与 weak-parent 改道东墙、不再南下，两专线各减 1 处低于完成面 hit，实算 101→99，涉及路线 78→77（其中一专线 hit 清零、退出涉及集合）；2026-10-27 DEC-2026-10-27-R01 对账减量 −2：书房删除床头开关，删 strong-light-bedrooms-parent-bed 路线，带走 2 处低于完成面 hit（灯位端点 + 开关端点），实算 99→97，涉及路线 77→76（床头路线退出涉及集合）；2026-10-28 DEC-2026-10-28-R04 对账减量 −2：客房床头双控开关与 NP-2 起夜灯从床头板正后方 (16.40,7.60) 南移至床边带 (16.40,8.55)，strong-light-bedrooms-study-guest-bed / -night 两条路由的竖直下引段移出 curtain_box_study_south footprint、各 1 处低于完成面 hit 合法消失，实算 97→95，涉及路线 76→74（两条床头路由退出涉及集合）；分区仍 16（curtain_box_study_south 仍有 strong-light-bedrooms-study-night-side 等路由命中）；2026-10-28 DEC-2026-10-28-R05 对账减量 −6：三间朝南卧室窗帘盒归位到玻璃线内侧（客房 z[9.63,9.88]、主卧/书房 z[9.55,9.80]，盒南缘贴玻璃，与客厅南盒同口径），旧盒 footprint 内 6 处低于完成面 hit 随盒移位全部消失（NP-1 与 guest-west-curtain 退出涉及集合，strong-power-master / strong-power-parent 的盒内段移出后不再撞盒），实算 95→89，涉及路线 74→72、分区 16→13（三个旧 curtain_box_* 分区退出涉及集合；curtain_box_living 仍有客厅窗帘电源 1 处存量）；床头开关供电路贴 w_east_upper 墙段增至 1.43m，新增 1 条 shear_wall_parallel_route（survey 桶 +1，两桶相抵后总 warning 274→269）；2026-10-23 DEC-2026-10-23-R04 对账增量 +39：ceiling_guest_bath 东界 7.10→7.20 后 SE 角点 (7.20,4.30) 与走廊枢纽 bend_corridor 坐标重合，39 条以该枢纽为端点的路线在起点单点触碰角部（标高 2.55 < B 区完成面 2.65、含外包络 110mm），逐条 diff 核实无一例实体穿越新增东界带，属角点单点触碰登记、量房实测任一偏移即消解；上一态 62 处 / 50 条路线（DEC-2026-10-22-R01 对账确认）；上一态 R22-v0.5 历史快照 49 处 / 42 条路线 / 15 分区，R22-v0.5-3 纯重力迭代 −3：condensate-living/dining 走廊段抬入吊顶腔（重力口假设 2.52 待厂家 #39），走廊/客厅带 3 处低板 hit 消失；上一态 52/42 为 DEC-2026-10-18-R21 走线修复 −2：strong-power-kitchen / strong-ded-dishwasher 尾段改 w_ent_west (10.8,2.35) 竖井落地进垫层，ceiling_kitchen hit 合法消失；上一态 54/44 为 DEC-2026-10-17-R20 走线专项后口径，其 +4：strong-ded-fridge-living / strong-power-waterbar / strong-power-kitchen-east / strong-power-weakbox 四条路线终点即设备点位本身，落吊顶分区边缘、属已登记①类「竖直下引至设备点位的末点」同类残留；其中 ceiling_entry_foyer 为新增涉及分区）。契约登记数已按修正通道同步 50→54（config/facts.yaml `registered_conflicts` + pending-site-data #41 注记，DEC-2026-10-17-R20 走线专项），verify:facts 双 FAIL 已闭合；上一致结果为删 2 条旧位路线后的 50/40/14。历史上，DEC-2026-10-12-R1 删除两条主卧壁灯路由后由 55→54，R2 删除四条卫浴照明路由后由 54→52；这些是设计侧删路由导致的真实减少。DEC-2026-10-17-R4 规定吊顶承载层中 `method: floor_branch` / `floor_branch_candidate` 且至少一个点进入 `y≤0.35m` 垫层带时，才退出吊顶完成面比较；高位误标仍参与比较，并由 `floor_branch_missing_floor_band` 显形，开放起降仍由 `unsupported_span` 按实际 3D 长度检查。事实引擎现与 MEP 共用渲染用的 rounded footprint 与线段相交算法，修复了此前只按 route points 统计的差异：此前漏掉的 `strong-power-master × curtain_box_master_south` 段内穿越现已计入；sofa-r 穿过 `ceiling_living` / `ceiling_entry_foyer` 的垫层段和 sofa-l 的地面支路不再产生“低于吊顶面”误报。R22-v0.5 历史双引擎快照为49处 / 42条路线 / 15个分区（R22-v0.5-3 纯重力迭代：condensate-living/dining 走廊段抬入腔 −3，52→49；上一态：DEC-2026-10-18-R21 走线修复 −2：strong-power-kitchen / strong-ded-dishwasher 尾段改 w_ent_west (10.8,2.35) 竖井落地进垫层，不再低于 ceiling_kitchen 完成面，登记数已按修正通道同步 54→52；上一态 54/44/15 为 DEC-2026-10-17-R20 走线专项 +4 后口径）；设备末端低位、贴完成面的开口及绕梁冷凝水路线仍按现场项复核。R5 原始 24 项残留分类见下文 DEC 历史说明。

> **2026-10-04 新增登记（契约 `c.mep_layer_below_drop_bottom`）——原始症状（已被 DEC-2026-10-06-R5 修正，留档备查）**：走线表的**分层标高整层低于降板完成面**——强电 2.45m / 弱电 2.50m / 冷媒 2.55m / 冷凝水 2.35m，而 0.30m 降板的完成面是 2.80−0.30=**2.50m**、0.15m 降板与铝扣板是 **2.65m**。当时实算 **160 处**「路线点位低于所经吊顶完成面」，涉及 **69 条路线 / 14 个吊顶分区**。分解链条按契约登记口径（与 `git log -p config/facts.yaml` 的 144→149→154→153→160 一致）：① 2026-10-05 给排水 v1 新增 5 条排水路线，每条在所属厨卫铝扣板吊顶范围内新增 1 处——144→149；② 2026-10-05 DEC-2026-10-05-R11 客餐厅冷凝水改线，`condensate-living`/`condensate-dining` 不再横穿客餐厅平顶，改经走廊吊顶进客卫开放洗漱区并移入候选端点——149→154，合计 +5 全部为分区内 hit；③ 2026-10-05 DEC-2026-10-05-R19 厨房铝扣板范围收回真实南墙 z=2.40（DEC-014 口径），z[2.40,4.30] 餐区改由 `ceiling_dining_north_band` + `ceiling_dining_west_band` 两条石膏板服务带（底 2.50）承担管线通道、餐桌中部恢复 2.80 平顶，`refrigerant-trunk` 原在厨房铝扣板（完成面 2.65）内的线段随之改在西侧服务带（完成面 2.50）空腔内，其 2.55 标高由低于完成面变为高于完成面，该 hit 合法消失——154→153；④ 2026-10-06 DEC-2026-10-06-R1 给排水缺项兜底新增 7 条 floor-branch 给排水路线（燃气热水器进水 / 主卫热水 / 客卫热水 / 回水管 / 洗碗机进水 / 进水总阀 / 主卫沉箱二次排水），每条在所经厨卫/套间吊顶 footprint 内新增 1 处「点位低于吊顶完成面」hit——给排水走地 0.02–0.45m 本就低于完成面，与既有给排水 floor-branch 路线同源、非 #41 分层标高问题，153→160（本轮按 `repair_channel` 附 DEC-2026-10-06-R1 全引 + 4 文件同步记此正当修正）；⑤ **2026-10-06 DEC-2026-10-06-R5 #41 裁定并执行**：160 → 24（承载层 −116、走地给排水口径豁免 −20，见上一段）。契约以 error 级强制：实算数与上表登记的 24 不符即失败（变多=有人乱加路线，变少=有人改数据消音）。

## 1. 走线总则

- **电与空调走顶**：主干藏走廊满吊（z=4.6 轴线）/门厅满吊/客厅北缘边吊，分支进各房间边吊；到点位上方后**沿墙竖直下引**（开关 1.3m、低位插座 0.3m、床头 0.6–0.7m）。空调插座贴边吊下沿，不下引。分层标高按 **A/B 分区口径**（DEC-2026-10-06-R5，见 §3.3.1；2026-11-12 B 区并入 A 区口径，见 §0 更新）：A 区（完成面 2.50）强电 2.55 / 弱电 2.60 / 冷凝水 2.65 / 冷媒 2.60，进入原 B 区（厨房/主卫/客卫铝扣板，完成面 2.50，空腔 300mm）的管路段同 A 区带 ≥2.55 且 ≤2.75；既有管路段仍走 2.70–2.76，本轮不动；参考梁约束带内 ≤ 梁底−0.05。
- **水走地**：给水垫层内 0.18m，排水贴地 0.02–0.10m；重力管（排水/冷凝水）全程 1% 坡（阳台 2%），禁止上弯。
- **全部正交折线**，穿墙段与墙正交；穿墙点逐条声明在 `docs/design-iterations/mep-routing-20260901/round.yaml` 的 datum 段（v1 留档，penetrations 15 条），每条含墙 id、坐标、标高、门洞避让关系。
  > 口径：现行 route 级穿墙声明写在 `config/mep-hvac-coordination.yaml` 每条 route 的 `penetration` 数组里，合计 **159 条声明、落在 70 个不同孔位**（同一墙同一坐标由多条路线共用一孔，如 w_strip_east(4.2,4.6) 多管同孔；2026-11-08 issue #98 第五阶段 S3 按实测修订——本行旧数「40 条声明 / 21 个孔位」为 stale 旧值，机器计数契约在 `tests/server/penetration-derivation.test.ts`；2026-11-14 全带泵重画：60→61（condensate-parent 新穿 w_st_north 1 条），孔位仍 33——旧主卧孔 w_mbath_south@2.300,2.860 随旧路由消失、新 parent 孔 w_st_north@5.400,5.550 补入、新主卧孔与 strong-ac-master 等共用 w_strip_east@4.200,4.600；2026-11-16 强电关系化：61→62（strong-light-child 补 w_strip_east 穿墙声明 1 条），孔位仍 33；2026-11-17 量价算法审计跟进 blocking 2：冷热立管错开 150mm，冷腿 z=2.76→2.61 后三处穿墙点与热腿分孔（w_gbath_east/w_gbath_west/w_mbath_east 各 +1），孔位 33→36；声明仍 62；2026-11-26/27 量房回填 PR #270：62→87（+34/−9），孔位 36→48；2026-11-27 自家设计走一轮：87→103（+18/−2：新墙 w_gbath_south_entry 17 条 + condensate-child@w_nw_south 1 条 − supply-air-child 2 条随儿童房送风支管改道删除），孔位 48→55（新墙 6 孔 + w_gbath_west_open_vanity@5.690,3.840 + w_nw_south@4.400,3.750 − w_nw_south@3.700,3.750 随旧路由消失）；2026-11-28 9 条拍板实施（A2/A3）：103→99（删 4 条：冰箱专线改地面开槽删 strong-ded-fridge-living@w_gbath_south/@w_gbath_east/@w_gbath_south_entry，弱电备用线改走主卧入户门删 weak-master@w_mb_east），孔位 55→54（只少 w_mb_east@4.160,6.300 一孔——该孔仅弱电备用线一家声明；冰箱 3 孔均与他路共用：w_gbath_south@7.450,3.640、w_gbath_east@7.500,3.300、w_gbath_south_entry@7.450,4.040 仍在）；2026-11-28 家具/走线委托实施：声明 99 不变（strong-power-child 穿墙声明由 w_strip_east 改 w_nw_south，一出一入），孔位 54→53（只少 w_strip_east@4.160,4.000 一孔——该孔仅儿童房书桌插座旧垫层路由一家声明，随改走吊顶消失；新穿点 w_nw_south@4.350,3.750 与 strong-ac-child / refrigerant-child 同孔，+0）。其中 99 条 at 可由「路线折线 ∩ 墙段」唯一交点派生（≤1e-9 恒等实证），S3 起已删字面 at、由 `shared/mep-hvac-lint.ts` 派生；48 条保留手写 at（见测试文件 KEPT_48 头注）；147 条 height（套管标高设计值）与 note（现场依赖语义）全部保留。2026-11-30 阶段 3.9 MEP 跟随重标：99→144（+56 条重标新穿墙声明 −11 条孤儿/删除墙声明），孔位 53→76；每条新穿点由墙线解算派生或按新墙端点改挂，删除清单与派生表见 `tmp/capture/mepfix/report.md` 与测试 DERIVED_95/KEPT_49。2026-12-02 外机迁移：声明总数仍 147、孔位仍 80（refrigerant-trunk 的 w_kit_balc_door 穿点声明替换为 w_kit_west，旧门头孔移除、新外机侧孔补入）；起点改新外机东侧接管点 (6.917,−0.75)，室外升至 2.70m 后正交穿 w_kit_west (7.4005,−0.75)（以上为 2026-12-02 旧坐标，现已由 provisional z=-0.8275 取代），随后沿 x=7.45 南下。此前阳台门绕行口径作废。2026-12-03 MEP 实施：声明 149→148、孔位 81→74——热水器改西墙锚后，两卫热水/回水改穿 w_kit_west、w_balc_south、w_gbath_west、w_mbath_east，旧 w_vrv_east/南墙/门洞占位声明删除；电器柜 rough-in 新增 w_kit_south 声明。2026-12-03 客卫台盆移东墙：删除 drain-gbath-vanity-to-riser@w_gbath_south_entry 一条声明与一个孔位，声明 148→147、孔位 74→73。2026-12-03 客卫淋浴缩小：冷水口穿孔由 z=2.60 移至 z=2.15 后与既有孔位合并，孔位 73→72；2026-12-03 走线重标校对：axis_living_south_z555 5.455→5.51，strong-power-parent-child-guest-west@w_be_west 手写 at.z 随折点派生交点 5.455→5.51，该穿点不再与既有孔重合，孔位 72→73、门头穿梁 23→22。2026-12-04 主卧假梁北移贴墙：机位/风口/插座同轴西移、d_mb 洞口重标为 z[4.2425,5.1425]，condensate-master 新穿点 w_strip_east@(4.2654,4.6) 与 strong-ac-master 等既有孔重合（声明仍 147、孔位仍同墙同点去重）；12-03 因 w_be_west@5.51 独立成孔的 strong-power-parent-child-guest-west 手写 at 回退与他路同孔，孔位 73→72、门头穿梁 22→28（均过门头穿梁、survey_dependent）。`design-datum.yaml` 是 2026-09-01 v1 留档（15 条），**不是现行清点工具**，两套都以量房实测终核。
- 权威几何：`config/layout/model-geometry.yaml`；吊顶通道：`config/model/envelope/ceiling.yaml`；走线：`config/mep-hvac-coordination.yaml`（每条 route 的 reason 字段含逐条说明）。

## 2. 墙体类型参考图 v1（邻户图比例映射）

读图口径：实心黑填充 = 剪力墙/结构柱；空心双线 = 填充墙；带 LD/LH/LW 标注的多线 = 窗带/幕墙。邻户图东西向尺寸链 16.65m 与模型 15.85m 有差，**只能做轴线级映射，不能坐标级映射**；交房后以物业结构图 + 钢筋探测仪终核。

### 2.1 判读为剪力墙/结构（参考置信：高）——打孔开槽按承重墙工艺

| 墙 id | 位置 | 与本方案的关系 |
|---|---|---|
| w_mb_east | x=4.2 南段（主卧东/父母房西） | condensate-parent 贴此墙东侧南下（不穿）；下引点位优先避开 |
| w_strip_east | x=4.2 北段（套间条带东） | ⚠️ 三管同孔穿点 (4.2,4.6) 在此墙（冷媒/电源/弱电进主卧檐口）——钻孔前必须探测钢筋 |
| w_mbath_east | x=2.6（主卫东/西北卧西） | 无穿越；置信中（图上黑段与 2.6 轴线粗对） |
| w_foyer_east | 门厅东（配电箱墙） | 模型注释已标承重，与图一致；强电箱/弱电箱挂此墙 |
| w_be_north | 书房北（邻电梯厅） | 无穿越，禁入侧 |
| w_east_upper | 东外框 | 无穿越 |

### 2.2 判读为填充墙（参考置信：中）——开槽相对自由

| 墙 id | 位置 | 备注 |
|---|---|---|
| w_vrv_east / w_kit_west | x=7.2 链（厨房西墙北段 / 生活阳台东共墙南段） | 两段均为现存实体墙；冷媒主干、水电穿厨房西墙均在此链，约束最小 |
| w_nw_south | z=4.3（儿童房南） | 穿点 x=4.35 距门洞仅 0.20m，量房重点复核 |
| w_st_north | z=5.55（书房北/走廊南） | 三管穿点 x=5.5 |
| w_be_west | x=13.4（书房西） | 主体填充墙，门洞旁有结构柱；过门头穿点 (13.4,5.9)/(13.4,6.29) 避开柱位 |
| w_gbath_south / w_gbath_east* | 客卫南/东 | 给水沿门洞区间低位通过，非穿孔 |
| w_st_east / w_liv_east / w_ent_west | 书房东/客厅东/入户花园西 | 图上分辨度不足，暂记填充墙待核 |

### 2.3 幕墙/窗带（禁挂、禁穿孔、禁开槽）

w_mb_south / w_st_south / w_liv_south / w_be_south（南面全链）、w_west_*（西外框含弧段）、w_bath_north / w_nw_north（北面幕墙段）、w_ent_north_railing / w_ent_west_railing（入户花园北西两侧栏杆）。与 `config/layout/model-geometry.yaml` 墙条目的 `suppressed` 属性一致（2026-11-07 issue #98 第三阶段 S3 起 suppress 住在这里，replacement 指向 `config/model/envelope/openings.yaml` 的 curtain_run/railing_run；原 overlay.yaml 顶层 suppress 清单与 spatial-validation.yaml 的 overlay_replacements 镜像表已删）。

### 2.4 新建隔墙（图上不存在，由施工做法决定）

w_mbath_south（2026-08-25 台盆外移条带新建墙，给水穿点 x=0.575、冷凝水穿点 x=2.3 在此墙；2026-11-08 按实测修订——原文 x=0.26 / x=2.0 已 stale，给水穿点经 2026-10-06-R1 修正至 0.575（water-master-bath note 在案），冷凝水现值 2.30（condensate-master note 在案））——新建轻体墙开槽最自由，但要在砌筑时预埋线管/套管，不要砌完再剔。

## 2.5 梁位参考图 v1（邻户图比例映射）

读图口径：图例中虚线 = 梁线；每个房间中央的 **+2830 = 结构板底标高**（与我们模型层高 2.8m 一致）；梁旁的 LD/LH 数字 = **板底下挂深度（mm）**，即 **梁底标高 ≈ 2.83 − 下挂/1000**。下挂 750/760 这类大数值更可能是窗洞口高度而非梁，不计入梁位。全部条目为轴线级映射，`verify:mep` 中以 `reference_constraint_uncertain` warning 形式常驻提醒，**不得据此开孔或穿梁**。

### 2.5.1 已录入 config/hvac.yaml 的 10 条（lint 自动校验）

| id | 图上标注 | 梁底参考 | 范围（模型坐标） | 影响 |
|---|---|---|---|---|
| ref_kitchen_north_ld180 | 厨房北窗带 LD:180 | 2.65m | x[7.7,10.8] z[-0.15,0.25] | 影响冷媒主管转入与冷凝水坡度 |
| ref_kitchen_local_beam_head | LH:270/LW:210 | 2.56m | x[9.0,9.4] z[1.5,2.1] | 厨房局部梁头，阻断北侧服务带横绕；**位置存疑**（2026-10-25：LH:270/LW:210 文字约在 (9.10,3.24)，与本范围差约 1.4m；并存候选 ref_kitchen_dashed_beam_candidate 已于 2026-12-04 业主裁定删除，本条为厨房唯一梁头待核项） |
| ref_master_bath_local_beam_head | LH:420/LW:400 | 2.41m | x[1.2,1.9] z[3.5,4.1] | 主卫梁头；冷凝水穿点 x=2.0 已贴其东缘避让；**归属存疑**（2026-10-25：LH:420/LW:400 文字约在 (1.44,5.27) 不在本范围，LH:250 文字约在 (1.44,3.90) 正落本范围，与 ref_master_bath_lh250_candidate 并存） |
| ref_master_bath_lh250_candidate | LH:250 | 2.58m | x[1.2,1.9] z[3.10,3.50] | 主卫 LH:250 梁头候选（同一足印的两种底沉读法，非两个独立梁头） |
| ref_master_bath_lh420_candidate | LH:420/LW:400 | 2.41m | x[1.2,1.9] z[4.32,4.72] | 主卫 LH:420 文字所在处候选梁头；若为真，按 2.41m 复核该处贴顶段 |
| ref_corridor_service_band | 走廊浅梁组 | 2.65m | x[6.9,7.5] z[3.6,8.0] | 主干/分支汇集区，偏差影响所有入房转弯；原 5 条中证据最弱（无单条 LH/LW 标签），定线前不得引用作梁底依据 |
| ref_child_guest_bath_north_beam_candidate | LH:400/LW:200 | 2.43m | x[4.4,4.8] z[4.43,4.83] | 儿童房/客卫北侧梁头候选，紧邻儿童房穿点 x=4.35 墙面，量房优先核这条 |
| ref_north_window_band_ld150_candidate | 北侧窗带 LD:150 | 2.68m | x[6.3,6.7] z[0.17,0.57] | 北侧窗带浅梁候选，可能影响主管转入与吊顶净空 |
| ref_north_window_band_ld100_candidate | 北侧窗带 LD:100 | 2.73m | x[3.5,3.9] z[1.28,1.68] | 北侧窗带浅梁候选，可能影响主管转入与吊顶净空 |

> 状态口径（2026-10-06 与 `config/hvac.yaml` 对齐；2026-10-25 梁体修正后 11 条，2026-12-03 删 `ref_south_window_band_ld100` 后 10 条，2026-12-04 删 `ref_kitchen_dashed_beam_candidate` 后 9 条）：**2 条 `inferred`**（`ref_kitchen_north_ld180` / `ref_corridor_service_band`）+ **7 条 `pending`**（原 2 条 `ref_kitchen_local_beam_head` / `ref_master_bath_local_beam_head`，位置/归属存疑；并存候选 `ref_master_bath_lh250_candidate` / `ref_master_bath_lh420_candidate` / `ref_child_guest_bath_north_beam_candidate` / `ref_north_window_band_ld150_candidate` / `ref_north_window_band_ld100_candidate`）。**均未 confirmed**，`beam_collision` 规则因此休眠（见 §6），9 条都只以 `reference_constraint_uncertain` warning 形式常驻提醒；量房逐条实测后按 §6 的墙/约束 confirmed 口径升级。**删除沿革**：① `ref_south_window_band_ld100`（南侧窗带 LD:100，x[1.8,15.2] z[9.65,9.95]，梁底 2.73m）系邻户原始结构图比例映射推断、量房未逐条复核，2026-12-03 业主裁定删除；引用它的 5 处 `constraint_refs` 与 `beam_curtain_wall_shallow_band` 的 `neighbor_ref` 指针同步收窄。② `ref_kitchen_dashed_beam_candidate`（厨房虚线梁对，x[7.37,10.15] z[2.48,2.66]，梁底 2.56m）与 `ref_kitchen_local_beam_head` 为同一 LH:270/LW:210 标签的两种读法，图上未见自家对应梁实体、量房未复核，2026-12-04 业主裁定删除；`beam_kitchen_local_head` 的 `neighbor_ref` 收窄为本条、`line.z2` 由 2.66 收回自身原登记 2.10。
>
> **z 标定口径（2026-10-25 Framework B，重要）**：邻户图的**竖向尺寸链相对平面主体被压缩约 11–13%**（链自报 10030mm 仅跨 orig y 1410px，而平面主体厨房北墙北脸 orig y 976–978 至客厅南墙北脸 orig y 2520 跨 1543px 对应 9.80m），直接按链读数会把所有 z 系统性读小。本表 z 值一律按平面主体两要素标定——厨房北墙北脸 pdf_y 325.8 ↔ z 0.00、客厅南墙北脸 pdf_y 840.0 ↔ z 9.80（52.469 pt/m，300dpi 下 orig_y = 977.4 + 157.4×z）。
>
> **R01 墙线已按本口径落模并经独立复测**：`DEC-2026-10-25-R01` 第二个 commit（3564c0d）已按本体标定重算，独立像素复测结果——南墙薄段北脸实测 z≈2.94（模型 3.00）、厚块实测 z[2.68,3.28]×x[10.75,11.63]（模型注记 z[2.72,3.25]×x[10.81,11.59]）、中竖墙实测 z[2.72,4.84] 西脸 x≈12.70（模型 12.77 / z[2.72,4.82]），主项偏差均 ≤0.07m。**唯一待核**：北厚墙模型线 4.82 注释写“北脸”，但实测墙带为 z[4.54,4.79]——4.82 实际贴近南脸（差 0.03m）、距北脸 0.28m，属取面标注不一致而非系统误差，量房时一并核该取哪个面。

### 2.5.2 图上可见的候选（2026-10-25 梁体修正后，LH:250 / LH:420 / LH:400/LW:200 / LD:150 / LD:100 均已录入 config 为 pending 候选）

- **主卫 LH:250**（竖向虚线，约 x≈1.0 一线）→ 已录入 `ref_master_bath_lh250_candidate`（pending，梁底 2.58m），影响主卫冷凝水/给水贴顶段；也可能是沉箱构造线，待量房拍照判读后定 2.41 还是 2.58；
- **主卫 LH:420/LW:400**（约 (1.44,5.27)）→ 已录入 `ref_master_bath_lh420_candidate`（pending，梁底 2.41m）；量房时核该处是否另有一条 LH:420 梁头；
- **儿童房/客卫北 LH:400/LW:200**（约 x≈4.0 一线）→ 已录入 `ref_child_guest_bath_north_beam_candidate`（pending，梁底 2.43m），紧邻儿童房穿点 x=4.35 所在墙面，**量房时优先核这条**；
- 玄关区 LH:710、各房间南向 LH:750/760 + LW:1160/1380——按窗洞口判读，不计梁位。

### 2.5.3 硬规则

管线不得穿梁（梁底受力筋密集，规范禁止梁上开洞钻孔，严于剪力墙开槽）；走线空间 = 梁底以下；绕梁优先，实测梁底低于参考值时下调穿点或改路。书房过门头穿点 2.45–2.55m 即按"门洞顶 2.1m 与参考梁底 2.65m 之间窗口"设定，梁底实测偏低则整条改路。

## 3. 规格与依据（三档置信度）


### 3.1 规范条文级（验收的硬依据）

| 事项 | 规格 | 依据 |
|---|---|---|
| 管内导线填充率 | 导线总截面积 ≤ 管内截面积 40% | GB 50327《住宅装饰装修工程施工规范》、GB 50303《建筑电气工程施工质量验收规范》 |
| 承重墙开槽 | 禁止横槽；剔槽不得损坏钢筋 | GB 50327 + 《住宅室内装饰装修管理办法》（建设部令第 110 号） |
| 钢筋保护层 | 剪力墙最小约 15–20mm | GB 50010《混凝土结构设计规范》 |
| 线管规格 | φ16 / φ20 绝缘电工套管 | JG/T 3050《建筑用绝缘电工套管及配件》 |
| 回路线径 | 照明 1.5mm²；插座 ≥2.5mm²；大功率单独回路 4mm² | JGJ 242《住宅建筑电气设计规范》 |

### 3.1a GB 55038-2025《住宅项目规范》电气条文（2026-10-03 收口新增，验收硬依据）

全文强制规范，自 2025-05-01 实施；与既有规定不一致时以本规范为准。

| 条文 | 要求 | 本项目落实 |
|---|---|---|
| 7.4.3-1 | 家居配电箱应设能同时断开相线和中性线且具隔离功能的**电源进线开关**；电源配电回路应设短路和过负荷保护；**电源插座回路均应加设剩余电流动作值 ≤30mA 的保护电器** | topology 22 路中所有含 `type: socket` 的回路 breaker 均带 `+漏保`；进线开关未建模，列入量房开箱确认（pending-site-data #30） |
| 7.4.3-2 | 保护电器单排布置的家居配电箱底边距地 **≥1.80m**；双排布置 **≥1.60m**；安装位置应便于使用维修维护 | 现 `panel_strong_entry_left` `mount_height: 1.65` → 双排箱合规、单排箱不合规；单/双排列为量房必测（#30） |
| 7.4.3-3 | 家居配电箱进出电源线应选用铜导体，**电源进线截面 ≥10mm²** | 待开箱复核（#30） |
| 7.4.4 | 住宅**照明回路、空调电源插座回路、电热水器等 2kW 及以上用电设备回路、厨房内的电源插座回路、其他功能用房的电源插座回路应分别设置**（类型级要求，不要求每房每灯独立） | 25 路合并至 22 路（DEC-2026-10-05-R3 浴霸按设备锚点拆每卫一路 → 21 路；DEC-2026-10-13-R5 删电视墙灯带整条照明回路 → 20 路）：照明 4、空调内机 2、空调外机 1（2kW 以上设备单独成路）、专用 7（冰箱/洗碗机/洗衣机/烘干机/主卫浴霸/客卫浴霸/微蒸烤）、普通 8 |
| 7.4.5 | 住宅电源插座均应采用**安全型插座**；**卫生间设置的电源插座尚应加设防溅措施**；每套住宅插座设置要求和数量应符合表 7.4.5；布置洗衣机、冰箱、排油烟机、排风机、电/燃气热水器、空调器处尚应加设 1 个专用单相三孔插座 | 专用三孔位已全覆盖（洗衣机/冰箱/烟机/两卫浴霸（换气模块承担排风，DEC-2026-10-05-R3）/燃气热水器/空调内机）；两卫共 8 个 socket，其中 6 个已在 note 声明防溅盒，`sock_mbath_batcheheater` / `sock_gbath_batheheater` 两个浴霸插座未声明，由新 lint 规则 `bath_socket_splash_box_undeclared`（`verify:electrical`）常驻盯住，水电交底前须补齐（GB 55038-2025 7.4.5，见台账 `docs/design-iterations/mep-lint-governance-20261006/review-manifest.json`） |
| 7.4.7 | 进出住宅建筑的金属管道应与接地装置做保护等电位联结；**装有固定浴盆或淋浴器的卫生间应设等电位联结作为附加防护** | 全屋尚无 LEB 点位：`shared/types.ts` 的 `PlumbingPointType` 已有 `leb` 枚举（2026-10-04 A6 补），`shared/project-render-facts-schema.ts` 已同源补齐，schema 不再挡路；契约 `c.leb_point_requires_bond_schedule` 在等端子箱位置与需联结金属构件清单，跟踪 `原量房台账 #43（已退场，未决项现由对象 blocker 承载）`（位置未知前不得造点位，防水/贴砖前必须预埋），已进验收清单 `check_elec_leb` 与量房项 |

燃气探测器位置依据 **CJJ/T 146-2011《城镇燃气报警控制系统技术规程》**：探测器距灶具及排风口的水平距离均应 **>0.5m**；使用天然气等相对密度小于 1 的燃气时，探测器应设置在**顶棚或距顶棚 <0.3m 的墙上**（液化石油气相反，距地面 ≤0.3m）；且不应装在灶具正上方。本项目 `sock_kitchen_gas` 已按此定在 (10.9255,-0.65) h=2.35（DEC-2026-10-04-R2 按机体最近缘重算后北移；2026-11-30 阶段 2 几何重标：宿主墙 w_ent_west 南端随入户门墙北移（z 3.00→2.45、中线 x 11.17→10.9855），解算位由 (11.11,0.20) 搬到 (10.9255,-0.65)，along 2.8→3.10——按机体最近缘重算后距油烟机北缘 0.53m、距灶具北缘 0.65m（along 不加调时新位距油烟机北缘仅 0.425m，不满足 >0.5m），距推断燃气表 (8.0,0.2) 3.00m<4m 覆盖半径；依据 config/electrical.yaml sock_kitchen_gas note 与 DEC-2026-10-04-R2（原文：`git show 8abfbe3b:docs/decisions/06-electrical.md#L193`）），最终位置随燃气公司报警器 + 切断阀方案终核。

### 3.2 行业惯例/厂家文件级（最佳实践，非强制条文）

| 事项 | 数值 | 来源 |
|---|---|---|
| 冷凝水管坡度 | ≥1/100，全程无上弯 | 中央空调厂家安装手册（大金/日立等 VRV 安装书） |
| 86 底盒 | 面板 86×86mm；标准深 45–50mm；剪力墙用 40mm 薄型 | 市场标准件产品规格 |
| 点位高度 | 开关 1.3m、低位插座 0.3m、床头 0.6–0.7m、厨房台面 1.2m | GB 50327 建议范围 + 通行做法 |
| 剪力墙浅槽 | φ16 管单回路（≤3×2.5mm²），槽深 20–25mm | 由 3.1 的保护层与填充率推算的工程上限 |

### 3.3 项目协调值（本方案自定，量房后修正）

#### 3.3.1 吊顶内分层标高（2026-10-06 DEC-2026-10-06-R5 分区重设，#41 已裁定；2026-11-12 B 区并入 A 区，见 §0）

`config/mep-hvac-coordination.yaml` 的 `layers.height` 是 **A 区默认层高**；B 区由各 route 的 via/from/to y 单独体现。完成面权威 = `config/model/envelope/ceiling.yaml`（0.30m 降板 2.50m、0.15m 降板/窗帘盒 2.65m，空腔即完成面至 2.80m 结构板底）。

| 分层 | A 区标高（完成面 2.50） | B 区标高（完成面 2.50，铝扣板；2026-11-12 并入 A 区） | 说明 |
|---|---:|---:|---|
| 强电 strong_power | **2.55**（下限 ≥2.55） | **2.55**（同 A 区） | 全分层最低；走廊服务带梁带内 ≤2.60；既有管路段仍走 2.70–2.76，本轮不动 |
| 弱电 weak_power | **2.60** | **2.60**（同 A 区） | 与强电保持净距；梁带内 ≤2.60（恰为参考梁底 2.65−0.05）；既有管路段仍走 2.70–2.76，本轮不动 |
| 冷凝水 condensate | **2.65** | **2.65**（同 A 区） | 重力管 1% 坡、全程禁上弯；末端需落 B 区的路线起点取 A 区上限 2.75 以保住坡度；既有管路段仍走 2.70–2.76，本轮不动 |
| 冷媒 refrigerant | **2.60** | **2.60**（同 A 区） | 取值受走廊服务带梁带 2.60 上限约束（低于 A 区下限 2.55 的上限区间内取满），详见下表梁硬约束；既有管路段仍走 2.70–2.76，本轮不动 |
| 送风 supply_air | **2.68**（原位不变） | — | 已在空腔内，无需抬升 |
| 回风 return_air | **2.72**（原位不变） | — | 回风格栅面板贴完成面（2.49，设备开口，见 §0 残留②） |

分区上限：A 区 ≤**2.75**（轻钢龙骨+板材占用后）；B 区 ≤**2.75**（同 A 区；旧口径 2.76 已废止）。

**梁硬约束（与 §2.5.1 的 10 条参考梁对应，上限 = 参考梁底 −0.05m）**：

| 参考梁 | 参考梁底 | 带内上限 | 本轮处置 |
|---|---:|---:|---|
| ref_kitchen_north_ld180（x[7.7,10.8] z[-0.15,0.25]） | 2.65 | 2.60 | 无路线进入该带 |
| ref_kitchen_local_beam_head（x[9.0,9.4] z[1.5,2.1]） | 2.56 | 2.51 | **绕梁改道**：`strong-light-kitchen` / `strong-ded-dishwasher` 原 x=9.0 竖段贴梁头西缘，与厨房铝扣板 ≥2.70 无解，改沿服务带边缘西折至 x=8.6 正交下行后东折到位 |
| ref_master_bath_local_beam_head（x[1.2,1.9] z[3.5,4.1]） | 2.41 | 2.36 | `strong-power-mbath-service` 的 x=1.5 竖段压至 **2.35**（该段无吊顶、无完成面下限，按梁约束取值而非"压标高糊过去"） |
| ref_corridor_service_band（x[6.9,7.5] z[3.6,8.0]） | 2.65 | 2.60 | 主干/分支带内全部 ≤2.60（强电 2.55、弱电/冷媒 2.60）；`condensate-living` / `condensate-dining` **绕不开**——末端立管接点 (6.70,3.70) 固定、客卫吊顶区除北缘开放边外四面有墙，重力管不得上弯，无法同时满足「梁带内 ≤2.60」与「客卫段 ≥2.70」，按 DEC「确实绕不开的保留原标高」保留原值并列为显式残留（量房实测梁底后复判） |

**A→B 升位做法**：进入厨卫铝扣板的路线不在梁带内直接换标高——统一在**服务带内设竖向升降段**（同一 x/z 两点、只改 y，模型既有竖向做法），或在**不带梁的服务带水平段**上完成升位，确保梁带内段落始终 ≤2.60、厨卫段落整体 ≥2.70。

主干轴线（z=4.6、x=13.3、x=7.45）、全部穿点坐标——见 `design-datum.yaml`（穿点标高已随分层同步抬升，见各 route `penetration.height`）。

### 3.4 给排水规格与口径（2026-10-06 DEC-2026-10-06-R1 新增）

给排水管径分级、水封与附属通气管/间接排水的工程口径（依据 GB 50242《建筑给水排水及采暖工程施工质量验收规范》与通用图集；本项目量房后按实测立管复核）：

| 项目 | 口径 |
|---|---|
| 排污（马桶）管径 | **de110** |
| 排水干管管径 | **de75** |
| 排水支管管径 | **de50** |
| 水封 | 各受水点存水弯/水封 **≥50mm**；墙排/地漏均须保证，干区地漏除外——干区地漏按下方地漏防臭方案以机械自封为主，不受本行 ≥50mm 水封约束 |
| 通气管 / 间接排水 | 按需设通气管或间接排水；排水口不得密封直插（须留溢流/间接接入，防虹吸与气堵） |
| 同层排水沉箱二次排水 | **主卫**：沉箱最低处设 **DN50 二次排水**，向二次口找 1% 坡 + 轻质回填；回填前通球与沉箱 24h 蓄水**分开验收**（见 pending-site-data #50、acceptance 主卫沉箱两条）。**客卫**：业主 2026-10-23 确认有沉箱、开发商未设二次排水、须自做——与主卫同口径：沉箱最低处设 **DN50 二次排水**，向二次口找 1% 坡 + 轻质回填；回填前通球与沉箱 24h 蓄水**分开验收**（见 pending-site-data #74、acceptance 客卫沉箱两条、DEC-2026-10-23-R03）；下沉深度/沉箱底防水现状/最低点口位待量房 |

### 3.5 厨房排油烟（2026-12-05，协调值，非放线依据）

- **专业与图层**：排油烟走 `kitchen_exhaust`，DXF 候选/正式路线后缀均为 `EX`（`M-CAND-EX` / `M-ROUTE-EX`）；不得借用送风/回风图层。当前路线 `duct-hood-to-flue` 为 `inferred / proposed / pending`。
- **实体排除区**：`kitchen.flue_shaft`、`kitchen.flue_box` 与 `kitchen.hood_chimney_cover` 是模型实体。电气、给排水点位落入其包络时由 `point_in_duct_exclusion_zone` 直接报 **error**；判定按 86×86mm 面板、±43mm 高度包络。仅 `type=duct` 排烟接口按类型豁免并登记，非接口点位不得改标 `duct` 绕过。井体/包管/罩体解算失败或尺寸缺失时 fail-closed，不默认高度、不静默漏检；包管包含井体时只点名最外层实际相交对象。
- **烟管与开孔**：基准烟机 CXW-120-MJ08 包装出风管 **φ180**；烟机顶出风口 (10.7255,0.365,1.923) 在装饰罩内竖升至 2.62m，再向南穿烟道包管北面接口 (10.7255,0.890,2.62) 进井。穿吊顶开孔 **φ190**，孔心 (10.7255,0.365)。当前全长约 **1.22m、1 个弯**；小米说明书边界为烟管尽量短、一般 **≤1.5m**，转弯半径尽可能大。
- **公共烟道与止逆阀**：公共烟道出风口小于烟管口径时须扩大；烟管不要插入公共烟道太深。止逆阀装在瓷砖完成面，规格、是否已有、安装责任与人工费由厂家/安装师傅现场核，不得把未列项当 0 元。常见阀开孔为 180×180mm 方孔或 φ180 圆孔，以最终型号为准。
- **接口高度现场复核**：烟道外框 409×370mm 来自抖家 2026-11-30 原始结构图图例矢量读数，**未实测**；接口中心高 2.62m 与 φ190 开孔是设计值。量房/物业先核进气口在哪一面、中心高度、是否主副烟道、允许开孔范围与南墙/东墙吊顶空腔梁位。若实测接口中心低于 **2.60m** 且物业不允许在吊顶以上另开孔，改为罩内升到 **2.40m** 后直接向南穿包管北面进井，并在罩顶至井体之间加过渡包管板；该过渡板也必须进点位排除体。
- **罩内直连备选（不建模）**：若现场进气口在井体北面、中心高 **2.0–2.4m**，烟管可在罩内升到接口高度后直接南进包管北面，全长约 **0.9m、不穿吊顶**；前提是装饰罩加宽到贴包管（z 约 **0.2–0.89m**）。这是可见的立面变化，业主尚未裁定，不得先改模型或默认实施。
- **烟道包砖定稿（业主 2026-12-05 裁定）**：门洞净宽 **2.785m 不变**，包管完成面 **580×455mm**，x[10.2855,10.8655]、z[0.890,1.345]、y[0,2.91]，西面与 `kitchen_dining_sliding_door` 东边缘齐平。红砖立砌约 **60mm** 包井体北面、西面并砌到楼板底；新砖与原墙拉结、挂钢丝网跨缝抹灰后再贴砖，每面完成面另加约 **25mm**。西面 **171mm 不砌实心**，采用立砖 + 轻质填充，避免约 600kg 压楼板。排烟孔位置高度先与橱柜图对齐，东墙地柜南端退至 z=0.880、与包管北面留 10mm 缝，灶台与烟机不动。抖家「砌烟道」600×470mm 的西面会伸进门洞 20mm，**不可按原尺寸施工**。
- **规范与惯例口径**：粤14J/T906 6.1.10 的网上转载条文要求排气道外壁粉刷用热镀锌钢丝网或耐碱玻璃纤维网格布防裂、与周边墙面搭接不小于 200mm、粉刷层厚不小于 10mm；室外安装才要求外围砌砖保护。JG/T 194-2018 适用于钢丝网水泥预制管道；CECS 390:2014 4.1.6 禁止任何管线横竖向穿越排气道。**没有规范强制室内烟道包砖**；包砖是施工惯例与业主裁定。瓦工/装修公司文章常把红砖立砌、挂网抹灰、直接贴砖分为三档，认为直接贴砖易空鼓开裂；这些均为网上条文转载或施工方文章，未核纸质原文。
- **交底顺序**：量房/物业核井位、截面、进气口所在面/高度、开孔许可与梁位 → 厂家核烟机顶出风口与装饰罩行程 → 安装师傅核管长/弯头/扩口/止逆阀 → 瓦工按 580×455mm 包管放线 → 水电与柜商按最终实体包络避让点位、开孔 → 隐蔽验收后封板。

### 地漏防臭落地方案（干湿分区，贴砖前水电交底确认）

本节只定密封类型与交底核查项，不改点位坐标、管径分级与预算数；品牌型号与芯子口径待水电交底与量房立管实测后确认，不作 SKU 锁定。

- **原则**：每条排水支路至少一道有效密封；湿区以水封为主、干区以机械封为主（水封仅作补充）；同一支路不得双水封；芯子须可拆洗。
- **逐点口径**（点位 id 见 `config/plumbing.yaml`）：
  - 湿区——主卫淋浴 `drain_mbath_shower`、客卫淋浴 `drain_gbath_shower`：深水封，水封 **≥50mm**，芯子可拆洗并带毛发滤网；双水封核查优先——管下已有存水弯时改用仅机械密封，不另设水封。
  - 干区——主卫干区 `drain_mbath_floor`、客卫干区 `drain_gbath_floor`：机械自封为主（翻板 / 磁吸 / T 型），水封如有仅作补充、不得作为唯一防臭；干态下密封件须闭合、无可见缝隙（按芯子类型：翻板回位 / 磁吸吸合 / T 型弹簧回位）。
  - 生活阳台地面泄水 `drain_balcony_floor`：仅作地面泄水，按干区机械自封；洗衣机排水走专用墙排 `drain_balcony_washer`（水封 **≥50mm**、独立三通），不得共用本点。
  - 入户花园 `drain_garden`：暂定点位，能否开孔待量房与物业确认；若保留按干区机械自封，若不能则删除点位（既有去留口径不变）。
- **双水封核查**：交底时逐支路核对管下是否已有存水弯；已有存水弯的支路，地漏不得再加深水封，改用仅机械密封、不另设水封的芯子。本核查由 `config/acceptance.yaml` 的 `check_plumb_drain` 第 3 步承载，交底时逐支路留痕，不得因未单独立进 pending 台账而跳过。
- **通气与防虹吸**：沿用上表通气管 / 间接排水口径，排水口不得密封直插；干区机械封做干态闭合试验——交底时确认芯子类型与试验时点，试验在芯子到货后、贴砖前做：注水排空后检查密封件回位闭合（翻板回位 / 磁吸吸合 / T 型弹簧回位）。
- **维护**：湿区芯子定期清毛发；干区机械封定期清垢并查闭合；水封-only 点位如保留，须定期补水（本方案干区不以水封-only 落地，故补水仅作兜底说明，不作干区默认做法）。

> **管径登记口径**：排污 de110 / 干管 de75 / 支管 de50 为施工分级口径；`config/plumbing.yaml` 排水立管的 `diameter: 0.075` 与其马桶排污/立管 note 已按本口径补 `de110` 注记（**只加 note 文本、不改 diameter 数值**——0.075m 是既有登记值，全宅 de110 批量升级属设计决策，留待 原量房台账 #41（已退场，未决项现由对象 blocker 承载） 轮裁定）。

**水电主材施工基线（DEC-2026-10-07-M01）**：以下是规格和安装边界，不是商品报价；采购品牌与当前成本目标见 `schedule/procurement.md` §02，点位/回路/数量以现行 `config/` 与算量为准。

| 系统 | 施工规格与控制点 |
|---|---|
| 给水 | PPR 热水管同用于冷热主管：主干 25×3.5mm S3.2，普通末端 20×2.8mm S3.2；双卫、花洒等高流量支路按拓扑保留 25mm。管件与管材同品牌同系列，不混牌；总阀/重要分区阀用全通径铜球阀。 |
| 前置过滤器 | 本期只预留 DN20/25 接口、排污与旁通三通及检修空间，设备本体另列；安装顺序按 `config/acceptance.yaml`：总阀 → 减压阀（0.25MPa）→ 前置过滤器位。 |
| 导线 | 回路线径按 §3.1 和当前负载配置；插座回路 L/N/PE 同规格，黄绿 PE 线不缩水；洗衣机与烘干机分专线，微蒸烤和 HVAC 线径必须按设备铭牌/厂家要求复核，不能直接套旧基线。 |
| 线管与弱电 | 强电、弱电分管；剪力墙执行 §4.2 的 φ16 单回路与 40mm 薄盒上限。弱电 CAT6 需纯铜、23AWG 级并独立穿管；PoE 点各自回弱电箱，光纤与箱体规格待量房闭合。 |
| 接头与排水配件 | 导线不得在线管内接头；接线端子必须留在可检修盒内，封管前确认可抽换。PVC-U 排水管件与管材同品牌同系列，优先用 45°组合满足坡度，禁止为省件破坏重力流。 |

上述项目规格中有待现场或铭牌反转的部分，按 `原量房台账（已于 S2-B 退场）` 与采购 §02 的条件闭合后再放行施工；未确认项不能因为写入基线而视为已测量或可施工。

## 4. 现场作业规则（给施工队的硬约束）

1. 玻璃幕墙/窗带墙体：禁止挂点、打孔、开槽（项目铁律）。
2. 判读为剪力墙的墙面（§2.1）：禁止横槽；竖槽前先钢筋探测仪扫筋；φ16 单回路浅槽 + 40mm 薄底盒为上限；装不下就把点位挪到填充墙。
3. 三管同孔区（w_strip_east z=4.6、w_st_north x=5.5、w_nw_south x=4.35、w_be_west 过门头）：钻孔分散排列，禁止并排大孔；过门头穿点 2.45–2.55m 位于门洞顶 2.1m 与参考梁底 2.65m 之间，量房实测梁底后方可开钻。
4. 重力管全程保坡，冷凝水禁止上弯、禁止直插地漏（要有存水弯/间接排水，最终接入点现场定）。
5. 新建隔墙（§2.4）砌筑时预埋套管，不后剔。

## 5. 量房复核清单（site-pending）

- 梁位：§2.5 表内 5 条已录 config 的参考梁位逐段实测梁底；2 条未录入候选（主卫 LH:250、儿童房/客卫北 LH:400/LW:200）拍照判读后决定是否升级进 config——后者紧邻儿童房穿点，优先核；
- 给排水立管位置、主卫沉箱下沉:300 分界线、燃气表位（不做燃气线，但表位影响厨房水电）；
- 两处薄余量穿点：w_nw_south x=4.35（距门洞 0.20m）、w_strip_east z=4.6（距门洞 0.05m）；
- 墙体类型终核：§2.1/2.2 全表按物业结构图 + 探测仪逐墙确认，确认后回填到本表并把置信度升为 confirmed；
- 三处吊顶外暴露段做法（客厅边吊南至书房过门头约 0.7m、弱电下引段、客卫开放洗漱区候选竖管穿铝扣板的收口做法）：包管/管窿/开槽现场定。原客餐厅冷凝水竖管外露段已随 DEC-2026-10-05-R11 移入 `ceiling_guest_bath` 吊顶，不再是外露段。

## 6. 验收自检

改任何走线/点位后运行：

```bash
npm run verify:all      # 含 verify:mep：穿墙声明、抑制墙穿越、坡度、包络重叠
npm run test:server
npm run typecheck
```

`verify:mep` 的结构安全规则（2026-09-01 新增，`shared/mep-hvac-lint.ts`；2026-10-06 补登此前漏登记的 `ceiling_clearance_unverified` / `reference_constraint_uncertain` / `suppressed_wall_crossing` / `nonphysical_route` / `supply_return_overlap`，并登记本轮新增的 4 条交底前规则）：

**Severity 口径（2026-10-17）**：`must_fix_before_briefing` 是硬门禁，不只是报表分桶；这类 finding 统一进入 `errors`，不因 route 仍是 inferred/pending 降级。只有明确归入 `survey_dependent` 或 `envelope_approximation` 的项保持 warning；数据近似一旦补齐并证明实体冲突，按对应硬规则报 error。`verify:mep` 在硬门禁未清时返回非零。

- `shear_wall_penetration`：路线穿越 `structure: shear` 的墙 → warning；墙与路线双双 confirmed 时升 error（剪力墙开孔须实测结构数据 + 套管 + 避钢筋区）。墙类型标注在 `config/layout/model-geometry.yaml` 的 wall 条目上（`structure` / `structure_status`），当前全部 inferred，交房量房确认后转 confirmed。
- `beam_collision`：`reference_constraints` 中 `status: confirmed` 且带 `reference_beam_bottom_y` 的梁位，物理路线在约束带内高于梁底 → error。当前 §2.5.1 的 10 条约束为 **2 条 inferred + 8 条 pending**，无一 confirmed，`beam_collision` 规则休眠；量房实测转 confirmed 后自动激活。
- `penetration_missing` / `penetration_point_mismatch`：逐墙核对——穿越的每面实体墙都要在 `penetration` 数组里有对应墙 id 的声明；缺声明或穿点与实际几何交点偏差 >0.25m 均为 must_fix error。
- `ceiling_clearance_unverified`：管线外包络（管径与已声明保温）穿出所经实心吊顶（`drop` / `aluminum_buckle` / `integrated`）完成面 → warning。与 §0 的契约登记数同源不同级：契约 `c.mep_layer_below_drop_bottom` 用 error 锁「登记数 = 实算数」，本规则用 warning 逐条点名是哪条 route / 哪个分区。**DEC-2026-10-06-R5 明文授权的比较范围**：只含吊顶承载层（strong_power / weak_power / refrigerant / condensate / supply_air / return_air）；走地给排水（water_supply / drainage）与吊顶面无可比性，退出比较。DEC-2026-10-17-R4 又排除承载层中方法为 `floor_branch` / `floor_branch_candidate` 且至少一个 route point 落入 `y≤0.35m` 地面支持带的走地候选；缺少地面点的高位误标继续参与比较，并由 `floor_branch_missing_floor_band` 提醒。其开放起降仍由 3D `unsupported_span` 检查依托。facts lint 与 MEP lint 共享渲染用 rounded footprint、管线外包络（直径+已声明保温）及50mm中心线采样；R25两引擎当前均为 **62 条 route-zone warnings / 50 条路线 / 15 个吊顶分区**；历史变化链（R22-v0.5-3 纯重力迭代 −3：condensate 走廊段抬入腔；上一态 52/44 为 DEC-2026-10-17-R20 口径）strong-power-kitchen / strong-ded-dishwasher 尾段改 (10.8,2.35) 竖井落地，ceiling_kitchen hit 合法消失，登记数已同步；上一态 54/44/15 为 DEC-2026-10-17-R20 走线专项后口径）。相较原 facts 52 处，R4 退出 floor-branch 完成面误报，并把先前只在两 route points 之间穿过 `curtain_box_master_south` 的 `strong-power-master` 段纳入；旧的双引擎差异现已消除。历史 24 处残留类型见 §0 与 DEC-2026-10-06-R5 原裁定。
- `reference_constraint_uncertain`：非 confirmed 的 `reference_constraints` 只提醒、不当硬碰撞；量房转 confirmed 后由 `beam_collision` 接手。
- `supply_return_overlap`：送/回风包络相邻重叠。风路线没有 `height`，`depth` 只是竖向代理，`shared/mep-hvac-lint.ts` 的 `airRouteBox` 注释明确它 "can produce a warning, but never supports a confirmed error"——本代码结构上不可能升 error。
- `suppressed_wall_crossing`：路线穿越或贴触 `config/layout/model-geometry.yaml` 墙条目 `suppressed` 属性声明的玻璃幕墙/窗帘墙（2026-11-07 issue #98 第三阶段 S3 起声明住这里，原 overlay.yaml 顶层 suppress 清单已删），均为 must_fix error，不因路线状态未 confirmed 降级；“到墙面结束”及沿墙敷设也纳入触碰检测。
- `nonphysical_route`：起终点重合（`design_requirement` 口径另走 `degenerate_requirement`）→ warning；confirmed 升 error。
- `route_overlap` / `route_clearance_unverified`：逐段做 3D 净距检查。圆管按管径，矩形风管按 x/y/z 轴向尺寸；缺风管高度或线段非正交时，不把代理包络直接定成实体碰撞，而转成 envelope 桶的净距待核。实体包络相交属于 must_fix，直接 error；候选路线或近似净距仍是 warning。只对同一明确端点附近 0.20m 接头段豁免；同层电气/冷媒/风管可共用走廊，重力给排水仍互相检查。当前 130 条 `route_overlap` 中 53 条为 error、77 条为近似包络 warning，另有 25 条 `route_clearance_unverified`（2026-11-28 家具/走线委托实施实测：route_overlap 75→77、route_clearance_unverified 24→25，见 §6 表；2026-11-28 9 条拍板实施实测 route_overlap 54→75；2026-11-16 强电关系化实测；同日 Codex blocking 修复后 error 侧 60→58：study-curtain 南行段升至 2.70m，与 weak-main-living / weak-parent 的 2.55m 共线重叠消失 2 处；同日第二轮修复后 error 侧 58→56、warning 侧 49→47：childbed 升位移至南行段 (5.60,4.00)，与冷媒主管/支管的 2 处重叠 error 与冷凝水主管/支管的 2 处 envelope warning 同批消失）。
- `route_furniture_collision` / `endpoint_inaccessible`：用 SceneBuilder runtime 家具包络扫描固定柜体与主要家电；路线在包络内累计超过 0.25m、或电气端点落在高柜/家电内部时，物理路线属于 must_fix，报 error。地面暗敷给排水水平段、接到相邻设备点的末端服务段按工艺豁免；声明挂载到家具端板的点位不报被家具包住。需求路线归 envelope 桶，仍是 warning。柜内服务路线须补明检修口、开放格或穿柜做法。
- `route_endpoint_unusable` / `mep_endpoint_service_conflict` / `endpoint_elevation_mismatch`：已标记 blocked/superseded 的电气端点、强弱电与给排水同柱同高冲突、或开关端点标高不符都属于 must_fix error。
- `floor_band_method_mismatch` / `gravity_method_elevation_mismatch` / `gravity_slope_pending`：未声明 floor_branch 却在地面支持带长距离走线、gravity_floor_drain 实际位于高位、或有水平投影的重力线缺坡度/流向契约，都属于 must_fix error。
- `door_opening_collision`：路线沿门洞范围低于门头连续通过至少 0.15m 属于 must_fix error；与过门头穿梁的 `penetration_door_clearance` 分开判断。
- `penetration_declaration_orphaned` / `penetration_declaration_incomplete` / `penetration_wall_unknown`：检查声明墙是否存在、声明点是否仍靠近当前路线与墙、是否同时给出穿点和高度。穿点在路由起止点或折点附近时按近邻容差识别，避免把端点穿墙误判成孤立声明。
- `gravity_slope_geometry_mismatch`：重力管声明 1%（阳台 2%）坡度，但折线段实际高差推不出该坡度（容差 ±50%）→ must_fix error。DEC-2026-10-06-R1 已把当轮 14 条清零；现场仍须按 §1「重力管全程 1% 坡、禁止上弯」敷设。
- `gravity_slope_below_design_target`：逐段（短段链）实际坡度低于声明最低坡度（仅 1mm 几何容差、无施工容差）→ must_fix error。DEC-2026-10-19-R25 随冷凝水显式汇流拓扑上线，首报 11 条；DEC-2026-10-22-R01 补短段链门槛（<0.3m 短段按链判、近竖直下行段不供落差）并把 4 条路线按声明坡度建真几何后清零。
- `route_insulation_unverified`：冷凝水/冷媒路线未声明保温厚度、或保温状态未确认 → survey_dependent warning（DEC-2026-10-19-R25 上线，DEC-2026-10-22-R01 补登治理台账）；选型与量房确认后逐条消解。
- `route_not_orthogonal`：物理路线折线不满足曼哈顿正交 → error；需求/近似包络归 envelope warning。DEC-2026-10-06-R1 已把 3 条给水路线正交化；当时 0 命中是历史基线。当前实报 4 条（0 errors + 4 envelope，2026-11-16 强电关系化 gap-2 斜段拆分后实测：27 条 must_fix 斜段全部正交化）：全部专业检查平面斜段，强弱电/给水/冷媒/送回风还检查把平面位移与升降合成一段的 3D 斜线；重力排水/冷凝水坡度由 `gravity_slope_geometry_mismatch` 检查。F02 短设备接线段例外保留。§1「全部正交折线」是硬约束。
- `penetration_door_clearance`（**本轮新增**）：声明穿点距同墙门洞 <0.15m。穿点高于门头、需复核梁底与套管的 18 条属于 survey warning（2026-11-16 强电关系化实测：strong-light-child 补 w_strip_east 穿墙声明 +1，17→18）；落在门洞高度带内、会打到门垛/门套的归 must_fix（当前 must_fix 桶无此 code，见 §6 表）。
- `shear_wall_parallel_route`（**本轮新增**）：长距离贴剪力墙敷设属于 must_fix error；须明确套管/剔槽/避钢筋策略，或移出剪力墙净距。
- `endpoint_not_bound_to_point`（**DEC-2026-10-08-W02 新增**，must_fix error）：非 requirement/candidate 路线的 `from`/`to` 写成内联坐标、且与**同专业点位**平面重合 ≤0.02m（坐标两位小数的舍入量级再留一倍余量；>0.02m 视为有意的工艺差，如 `faucet_garden` 出水口 10.85 vs 底盒 10.80 的 0.05m，不报）。**这条规则存在的理由**：量房的标准动作是改点位坐标，内联端点不会跟随，而 `endpoint_unknown` / `endpoint_unresolved` 只能查 id 能不能解析、查不出"这个字面量本来是抄某个点位的"。同距多点位时消息里列出候选，要求按 route reason 裁定绑哪一个。requirement/candidate 路线豁免（`validateMepCoordination` 禁止 design_requirement 路线引用给排水点位 id，报了也改不掉）；只查 from/to 不查 via（via 是几何弯点不是设备位）。给排水/强弱电侧当前实算 0（DEC-2026-10-08-W02 已把当年 5 处全部焊死），是哨兵而非待办。**issue #98 第五阶段 S1（2026-11-08，E4 lint 扩层）**：层范围扩到 supply_air/return_air、候选池对风层改用 `hvacTerminals`（风口位唯一声明在 hvac.yaml）——此前命中数为 0 的「干净」是**层不在范围内的假象**：5 条 inline `to:`（return-air-living / supply-air-dining / return-air-dining / supply-air-living-bottom / supply-air-dining-bottom）逐位抄写对应 terminal 的 xyz（≤1e-6），terminal 一移 MEP 端点留原地、两个 validator 不抛（探针 P2，A §3.4 / B F1）。扩层后实算 5 条 must_fix error；**issue #98 第五阶段 S2（2026-11-08）已逐点改绑** `to: <terminal id>` + `to_height`（同表 supply-air-living:175 先例；`to_height` 保留、解出端点与原内联值逐位相等 ≤1e-9、DXF/takeoff 逐字节对照零几何变化），本行回钉「实算 0」。
- `inline_endpoint_without_point_anchor`（**DEC-2026-10-08-W02 新增**，warning，survey 桶）：给排水层的内联端点 0.02m 内没有任何同专业点位 → 进"量房判读清单"，不强行绑。当前 6 条：`drain-kitchen-requirement` to(6.95,0.5)（推断立管接入方向）、`water-water-heater-recirc-requirement` to(0.4,2.6)（回水阀预留）、`water-kitchen-dishwasher-branch` to(8.8,0.3)（洗碗机锚点）、`drain-mbath-secondary-requirement` to(1.4,1.15)（#50 二次排水口方向）、`drain-gbath-secondary-requirement` from(6.60,3.05)/to(6.60,2.45)（#74 客卫二次排水示意段两端，DEC-2026-10-23-R03）。原第 5 条 `water-hot-water-gbath-requirement` to(6.7,2.7)（穿墙点）已由 DEC-2026-10-08-W03 改绑 `faucet_gbath_vanity` 并补 `w_gbath_south` 穿墙声明，该条归零。强电/弱电不报"无锚点"——它们的内联端点多数是吊顶缘汇流点（DEC-2026-10-07-M04 地插 from 口径），报了是纯噪音。

**历史基线快照（2026-10-07 / 2026-10-17 R4；数字由 `tests/server/mep-guidance-baseline.test.ts` 动态对账，不写死）**：

- `npm run verify:mep` = **0 error / 与实算一致的 warning 数**（`shared/mep-hvac-lint.ts` 只输出三桶，未登记 code 一律落 must_fix 桶）；
- `npm run verify:electrical` = **0 error / 与实算一致的 warning 数**。
| 桶 / 规则组 | 条数 | 代码明细 |
|---|---:|---|
|   MEP must_fix_before_briefing（交底前必须清，R19 硬门禁起整体计 error、由验收断言单独锁定 47）   | 47 | route_overlap 43 + suppressed_wall_crossing 2 + unsupported_span 1 + mep_endpoint_service_conflict 1（2026-12-04 厨房墙插化后实算；洗碗机旧路由碰撞随改道消失） |
 |   MEP survey_dependent（量房后自然消/复判）   | 84 | ceiling_clearance_unverified 33 + penetration_door_clearance 28 + route_insulation_unverified 7 + inline_endpoint_without_point_anchor 5 + shear_wall_penetration 6 + shear_wall_parallel_route 5（2026-12-05 厨房无主灯后实算：ceiling_kitchen 北界收到上飘窗前缘，飘窗带内 8 条厨房路线的沿墙下引段不再被按「低于吊顶完成面」误计，该码由 40 降至 32；前次 2026-12-04 厨房墙插化后实算） |
 |   MEP envelope_approximation（模型包络近似/非物理需求）   | 159 | route_overlap 79 + route_clearance_unverified 24 + bay_sill_crossing_declared 17 + nonphysical_route 13 + route_overlap_declared_trunk 13 + reference_constraint_uncertain 9 + route_furniture_collision 1 + route_not_orthogonal 1 + supply_return_overlap 1 + unsupported_span 1（2026-12-05 厨房无主灯后实算：新增任务层灯线 strong-light-kitchen-soffit 声明穿越 kitchen_north_bay，该码由 16 增至 17；前次 2026-12-04 厨房墙插化后实算） |
> R20历史快照：must_fix桶（166）已按 R19 硬门禁整体升为 errors、不在本表；本表仅承载两个 warning 桶。当前实跑分桶见上方 R25 快照。
>
> **DEC-2026-10-17-R20 走线专项增量**：为 R20 批次 7 个新点位落地 7 条路线（strong-ded-fridge-living / strong-power-waterbar / strong-power-kitchen-east / strong-power-weakbox / weak-ap-master / strong-light-balcony / strong-light-entry-night-mid，128→135），**must_fix 桶 166 逐 code 零增量**；增量全部落在允许的 survey/envelope 桶（survey +5、envelope +3，逐 code 见两行明细内注）——新路线自身不带任何交底前必清项，穿墙/共孔/贴干线均以声明通道表达。
| 电气 参数/覆盖依赖待定 | 53 | dedicated_parameters_pending 10 + point_uncovered 27 + pending_parameter 16（2026-12-04 厨房点位收口后实算；其余历史口径见 config/electrical-topology.yaml） |

**点位避让硬门禁 `point_in_duct_exclusion_zone`（2026-12-05，error，不随点位/对象 status 降级）**：电气与给排水所有可解平面点位统一检查；86×86mm 面板方框与 `flue_shaft` / `masonry_wrap` / `duct_cover` 家具包络相交，且高度 ±43mm 与排除体竖向区间相交即报错。包络复用家具摆位/AABB 解算，点位复用 `shared/point-placement.ts`；解不出平面位置的点位仍由既有 `point_placement_unresolved` / 点位专项负责，本规则不重复报。唯一类型豁免为 `type === 'duct'`：排烟接口按定义位于井体/包管/罩体表面，不适用 86mm 面板规则，但仍完整参与定位解算、MEP 校验与 DXF 标注；现状单独登记 2 条（`duct_kitchen_hood_outlet` / `duct_kitchen_exhaust`），其它类型不豁免。包管包含井体时只报最外层实际相交对象，避免同一空间重复计数。现状配置命中 0；反向探针与回归见 `tests/server/point-duct-exclusion.test.ts`。将来过渡包管板须加入 `DUCT_EXCLUSION_TYPES`，不得新增豁免开关。

**R25当前实跑结果**：verify:mep 扫描137/137条路线，149 errors / 238 warnings；基线514c715为139/214。分桶 must_fix_before_briefing 139→149，survey_dependent 91→110，envelope_approximation 123→128。新增11条逐段低于1%的硬finding属于既有 drain / 主卧与儿童房冷凝水路线；新增7条保温厚度未确认warning；完成面外包络基数由R22历史49升至62。客餐厅现行两支管与当前风管/强电无硬overlap，R24客厅×餐厅回风/送风、餐厅×弱电AP三组提示消失；Y节点3组局部接头交叠仍以 route_overlap_declared_trunk warning 显形。另有6组其他房间冷凝水×送回风外包络交叠新显形，留在原route findings，不在本轮范围清零。

当前 error 仍为 verify:mep 阻断项（R25 时点 149 个；DEC-2026-10-22-R01 对账后 138 个，见下段）；本轮保留其他路线硬冲突，不以改基线或计数钉子制造通过。R20的166-error与“30条风管净距”均为历史快照；warning按当前类别继续显形。
R20历史快照：166 个 error 属于当时 verify:mep 阻断项；本轮基线与当前值见 R25 快照。未确认风管/梁位 warning 不会仅因路线状态变成 confirmed 就自动升级。

**DEC-2026-10-22-R01 对账结果（当前口径，取代 R25 快照）**：verify:mep 扫描 137/137 条路线，138 errors / 238 warnings；分桶 must_fix_before_briefing 138、survey_dependent 110、envelope_approximation 128。R25 记录的 11 条 gravity_slope_below_design_target 已清零（短段链门槛消除短段噪音 + condensate-child / condensate-master / 两条台盆墙排按声明 1% 建真坡度）；route_overlap error 侧实修 −1（70→69）一并销账；route_insulation_unverified 7 条已登记治理台账 pending_adjudication。上方 149/139 等数字均为历史快照。

**DEC-2026-10-23-R03 对账增量（当前口径）**：verify:mep 扫描 138/138 条路线，138 errors / 240 warnings；分桶 must_fix_before_briefing 138（不变，钉死值不动）、survey_dependent 112（+2：drain-gbath-secondary-requirement 示意段两端点，量房判读清单）、envelope_approximation 128（不变：二次排水独立接立管、不与淋浴→地漏串联支路作共干管声明，PR #17 评审 P1）。errors 零新增；§6 表与治理台账已同步。

**DEC-2026-10-23-R04 对账增量（当前口径）**：verify:mep 扫描 138/138 条路线，135 errors / 279 warnings；分桶 must_fix_before_briefing 138→135（东南房玻璃线 9.88 与客卫东墙 7.20 改判的几何副产物：route_overlap 与 suppressed_wall_crossing 各减一、bay_sill_collision 清零，其余 code 与 R03 态逐项一致；改判过程中一度引入的 2 条 route_not_orthogonal（客卫电源末段斜落、走廊开关线斜折）已按正交折线当场修复、不进登记）、survey_dependent 112→151（ceiling_clearance_unverified 62→101：客卫吊顶东界东移后 SE 角点与走廊枢纽 bend_corridor 重合，39 条经枢纽路线起点单点触碰登记，逐条 diff 核实无实体穿越，见 §0 与 facts 契约 engine_note）、envelope_approximation 128（不变）。电气侧新增 curtain_power_near_curtain_wall 一条（sock_study_curtain 距改判后东南玻璃线 2.08m、超 2.00m 阈值，随东南房床尾区重新预演一并复核，已登记治理台账）。§6 表钉死值已同步，验收断言（mep-guidance-baseline / mep-hvac-lint 两处 errors 钉）已同步。

**DEC-2026-10-25-R01 对账增量（当前口径）**：verify:mep 扫描 138/138 条路线，132 errors / 281 warnings；分桶 must_fix_before_briefing 132（不变：交付态 132 的分项逐 code 复核无增减，见 §6 must_fix 行）、survey_dependent 152→153（shear_wall_parallel_route +1，guest-north 贴北墙面走线 1.10m 超 1.00m 阈值；shear_wall_penetration 11 不变，w_cent_north 声明穿孔仍在；ceiling_clearance_unverified 101 不变——weakbox×dining_north_band 新增 1 处与 guest-north 出 study_ac footprint 减少 1 处相抵，净零，见 §6 survey 行）、envelope_approximation 128（不变）。电气侧仍 0 error。§6 表钉死值已同步，验收断言（mep-guidance-baseline / mep-hvac-lint 两处 errors 钉 132）已同步。

**DEC-2026-10-26-R02 对账增量（当前口径）**：verify:mep 扫描 138/138 条路线，127 errors / 279 warnings；分桶 must_fix_before_briefing 132→127（route_overlap 67→63、route_not_orthogonal 30→28、route_furniture_collision 11→10、unsupported_span 7→9，其余 code 不变；unsupported +2 为干线/冷凝水东腿走开放空间（离墙 0.65/0.75m）的新增悬空段、施工需吊架，见 DEC R02 遗留；furniture −1 为干线/冷凝水绕柜 + 床头灯墙内管面贴合规则修正净值）、survey_dependent 153→147（ceiling_clearance_unverified 101→99、shear_wall_parallel_route 12→8）、envelope_approximation 134→132（bay_sill_crossing_declared 13→11）。§6 表钉死值已同步，验收断言（mep-guidance-baseline / mep-hvac-lint 两处 errors 钉 127、warnings 钉 279、survey 钉 147）已同步。
**DEC-2026-10-27-R01 对账增量（当前口径）**：verify:mep 扫描 137/137 条路线，126 errors / 276 warnings；分桶 must_fix_before_briefing 127→126（unsupported_span 9→8：床头路线经书房开敞空间的 2.7m 西行段悬空 hit 随路线消失）、survey_dependent 147→144（ceiling_clearance_unverified 99→97：床头路线灯位端点 + 开关端点 2 处低于完成面 hit 随路线消失；shear_wall_parallel_route 8→7：床头路线贴 w_mb_east 剪力墙南下段并行 hit 随路线消失）、envelope_approximation 132（不变）。§6 表钉死值已同步，验收断言（mep-guidance-baseline / mep-hvac-lint 两处 errors 钉 126、warnings 钉 276、survey 钉 144）已同步。
**DEC-2026-10-28-R04 对账增量（当前口径）**：verify:mep 扫描 137/137 条路线（路线数不变，只改两条路由几何与两端点坐标），126 errors（不变）/ 274 warnings；分桶 must_fix_before_briefing 126（不变）、survey_dependent 144→142（ceiling_clearance_unverified 97→95：客房床头双控开关与 NP-2 起夜灯从 bed_150 床头板正后方 (16.40,7.60) 南移至床边带 (16.40,8.55)，strong-light-bedrooms-study-guest-bed / -night 两条路由的竖直下引段移出 curtain_box_study_south footprint、2 处低于完成面 hit 合法消失——下引点改在盒外开放区沿墙下引，与 strong-light-bedrooms-study-door 的门边下引同类，不是把 hit 藏进盒子）、envelope_approximation 132（不变）。§0 表与 prose、§6 表钉死值已同步（97→95 / 76→74 条路线 / 分区 16 不变 / survey 144→142 / warnings 276→274），验收断言（mep-guidance-baseline / mep-hvac-lint 两处 errors 钉 126、warnings 钉 274、survey 钉 142）已同步。授权来源：DEC-2026-10-28-R04（原文：`git show 8abfbe3b:docs/decisions/06-electrical.md#L739`）。
**DEC-2026-10-28-R05 对账增量（当前口径）**：verify:mep 扫描 137/137 条路线（路线数不变，改三个窗帘盒 footprint 与三个窗帘电源点位/两条供电路由几何），126 errors（不变，error 集合逐条 diff 一致；唯一文本变化是 strong-power-parent-child-study-curtain 既存 route_not_orthogonal 的斜段由 2.82m 增至 3.68m，属 2026-10-07 存量）/ 269 warnings；分桶 must_fix_before_briefing 126（不变）、survey_dependent 142→137（ceiling_clearance_unverified 95→89：旧盒 footprint 内 6 处低于完成面 hit 随盒移位消失；shear_wall_parallel_route 7→8：床头开关供电路东行段提为首段接线段后，贴 w_east_upper 墙段 0.95m→1.43m 超阈值，新增登记）、envelope_approximation 132（不变）。涉及路线 74→72、涉及分区 16→13（三个旧 curtain_box_* 退出；curtain_box_living 的客厅窗帘电源 160mm 存量保留）。§0 表与 prose、§6 表钉死值已同步（89 处 / 72 条路线 / 13 分区 / survey 137 / warnings 269），验收断言（mep-guidance-baseline / mep-hvac-lint 两处 errors 钉 126、warnings 钉 269、survey 钉 137）已同步。授权来源：DEC-2026-10-28-R05（原文：`git show 8abfbe3b:docs/decisions/06-electrical.md#L751`）。
**DEC-2026-10-28 合并收敛附注（#37 先合、#38 rebase 后）**：PR #37（05-hvac.md R03，书房酒店标准布局）先合入 master，本 PR 分支 rebase 到该 master 后重钉：must_fix 125（#37 消掉 1 条 route_not_orthogonal）、survey 137（本 PR 的 ceiling 95→89 与 shear +1 不变）、envelope 128（#37 消掉 4 条 route_clearance_unverified 与 1 条 supply_return_overlap），总 warnings 265、errors 125。R04/R05 两段对账增量中的「126 errors」为该两步当时的基线（rebase 前的 master），历史记录不改；当前口径以本附注与 §6 表为准。

**DEC-2026-11-08 对账增量（issue #98 第五阶段 S1，暖通机制层；零配置数据改动）**：`shared/mep-hvac-lint.ts` 的 `ENDPOINT_BIND_LAYERS` 扩到 supply_air/return_air、`endpointBindPool` 对风层改用 `hvacTerminals`——5 条送/回风 inline `to:` 逐位抄写 hvac.yaml terminal xyz 的真双写（A §3.4 / B F1，2026-10-19 曾人肉同步过 4 条）首次被门禁点名：verify:mep 扫描 137/137 条路线，130 errors（+5 endpoint_not_bound_to_point，全部落在 must_fix 桶）/ 265 warnings（不变：分桶 survey 137、envelope 128 逐 code 不变）；§6 表钉死值与治理台账已同步，两处验收断言（mep-guidance-baseline / mep-hvac-lint 的 errors 钉）由 125 改 130。同期机制层改动（同一 PR，均不改几何/坐标/枚举数据）：`resolveMepEndpoint` 的 anchor-ref 电气分支改为一律委托 `shared/point-placement.ts` 单一解算（去掉声明 x/z 直读短路，探针 P1）、带 position 的 anchor 返回 y（junction↔anchor 跨文件比较从此覆盖 x/y/z，探针「anchor y+0.5 不抛」修复）、`normalizeCeilingZone`（area→中心）抽到 `shared/ceiling-zone.ts` 供 HvacBuilder 与 MEP 两路共用（关 F-2 潜伏）、HvacBuilder 解析失败由静默 `continue` 改为记诊断并经 SceneBuilder placementDiagnostics 通道显形、`verify-project-render-facts` 新增暖通实体计数契约（全量源 47 / 去 pointWalls 46 / 空源 34 + 期望集 47 id 一致）；导出期望集改为**声明态枚举**（`expectedHvacExportIds(planId, diagram)` 只读 diagram、不解算位置），与装配解算解耦——源缺件时以 missing + ready=false 显形，而不是期望集同步缩水吞掉（页面路径的判别性测试：`app/src/scene/HouseScene.test.ts`「期望集独立化」）。**独立验伪轮（2026-11-08）补强**：初版契约只在全量源断言「诊断为空」，而全量源无失败、新旧写法诊断都恒空——把 `resolveAnchor` 回退成 `Vec3|undefined` + `if (!position) continue` 旧写法时契约照过（实测 exit=0 + 51 测试全绿，告警化形同空转）。现补两条「告警化本身」的断言：① 不变量「可渲染实体数 == 落场景数 + 诊断数」（三个源场景各查一次，旧写法下 noPointWalls=46+0、empty=34+0 都小于 47 → 红）；② 失败场景诊断内容（noPointWalls 恰 1 条且点名 sock_child_ac、empty 恰 13 条逐条对应 ref anchor）。变异实测：回退旧写法 → 契约 exit=1（`noPointWalls … entities 46 + diagnostics 0 ≠ 47`）+ 3 条新测试红；源缺 electrical → 47→41 红；config 断引用 → 既有 schema 校验红。**这 5 条 must_fix 的处置不在本 PR**：S2 逐点改绑 `to: <terminal id>` + `to_height`（坐标按构造不变）后归零并回钉 125；未裁项（terminal 几何父对象口径 §6.3-1、sock_child_ac 双圈、penetration at 派生）一律未动。

**DEC-2026-11-08 对账增量（issue #98 第五阶段 S2，MEP 侧逐点转写）**：5 条送/回风路线（return-air-living / supply-air-dining / return-air-dining / supply-air-living-bottom / supply-air-dining-bottom）的 inline `to:` 改绑 hvac terminal id，`to_height` 保留（协调标高与端点 y 是两个口径，`mepRoutePoints` 中 to_height 静默胜出）；解出端点与原内联值逐位相等（≤1e-9，独立复核 dx=dz=0），export:dxf 产物与 S1 结束态逐字节相同（M-CAND 841 实体不变）、verify-mep-takeoff 46 孔不变（C1 137/137 resolved）。verify:mep 扫描 137/137 条路线，125 errors（−5 endpoint_not_bound_to_point，must_fix 桶其余 code 逐项不变：route_overlap 63 / route_not_orthogonal 27 / route_furniture_collision 10 / unsupported_span 8 / suppressed_wall_crossing 7 / endpoint_inaccessible 5 / mep_endpoint_service_conflict 2 / door_opening_collision 1 / floor_band_method_mismatch 1 / route_endpoint_unusable 1）/ 265 warnings（不变：survey 137、envelope 128 逐 code 不变）；§6 表钉死值、本文件规则正文与两处验收断言（mep-guidance-baseline 125 / mep-hvac-lint 无 layout 口径 94、realContext 口径 110 及 must_fix 逐 code 明细）已同步。P2 类迁移期测试已按设计文档 M4 语义反转改写为「端点跟随 + to_height 一致性」（tests/server/hvac-mep-drift-guard.test.ts）；tests/server/mep-hvac-coordination.test.ts 的 sourceIds 夹具补 4 个 terminal id（改绑后 config 引用的存在性）。未动：hvac.yaml 全部 terminal 坐标与散文、吊顶开口（留 S4）、M-CAND 隔离（construction_status 137/137 仍 pending）。

**2026-11-12 对账增量（厨房/客卫/主卫铝扣板完成面 2.65→2.50，降板 0.15→0.30）**：重力冷凝水管 2.45–2.52m 在 2.65m 完成面下露 150–200mm，降至 2.50m 后上段（2.50–2.52m）藏入 300mm 空腔，与客厅北缘边吊/走廊服务带底 2.50m 齐平；但两条 R25 候选支管末端下行段与汇流点 (6.80,3.70,2.435) 仍在新完成面之下（φ25+6mm 保温，外包络底约 2.42m、露约 84mm），残留随主管改线（机器人仓冲突）在路由 PR 一并定；业主接受（现住房平顶 2.70m、餐厅走廊吊顶 2.381m、厕所吊顶 2.362m，2.50m 高于现住体验）。verify:mep 扫描 137/137 条路线，125 errors（不变：error 集合逐条 diff 一致）/ 226 warnings（−39：survey 137→98，ceiling_clearance_unverified 89→50——三区内 y 2.50–2.65 的 39 处低于完成面 hit 全部落在 ceiling_guest_bath footprint，合法消失；envelope 128 逐 code 不变）；分桶 must_fix_before_briefing 125（不变）、survey_dependent 98、envelope_approximation 128。§0 表与 prose、§6 表钉死值已同步（50 处 / 39 条路线 / 13 分区 / survey 98 / warnings 226），验收断言（mep-guidance-baseline / mep-hvac-lint 两处 errors 钉 125、warnings 钉 226、survey 钉 98、ceiling 钉 50）已同步；治理台账 ceiling_clearance_unverified 89→50、MEP 总数 265→226 已同步。B 区并入 A 区口径（进入三区的管路段 ≥2.55 且 ≤2.75，既有管路段仍走 2.70–2.76，本轮不动），见 §0 / §1 / §3.3.1。授权来源：业主 2026-11-12 接受（DEC 体系已于 2026-11-08 退役，无新 DEC 编号，授权记录在 ceiling.yaml 三条 note 内）。未动：机型、冷凝水走向。同批下调（PR #225 Codex 复审 blocking②）：7 条贴满至吊顶完成面的砖带 2.65→2.50，clearHeight 2.65→2.50，贴砖 37.0186→35.9836㎡；重力出口 2.52m 仍为假设（P-SS 手册未给数字），梁底与立管位仍为推断、待量房。

**2026-11-14 对账增量（issue #98 MEP batch 1，全带泵重画）**：五条冷凝水支管改泵扬 2.70 + 1% 坡直达客卫固定候选点 (6.70,3.70)，R25 显式汇流节点删除、DN32 主管几何不动仍作废；verify:mep 扫描 137/137 条路线，117 errors（−7：route_overlap 63→59、route_furniture_collision 9→8、unsupported_span 8→6）/ 231 warnings（+5：survey 98→91、envelope 128→140）；分桶 must_fix_before_briefing 117、survey_dependent 91、envelope_approximation 140。§0 表与 prose、§6 表钉死值已同步（42 处 / 35 条路线 / 12 分区 / survey 91 / warnings 231），验收断言（mep-guidance-baseline errors 钉 117、mep-hvac-lint 各 code 上限已同步）已同步；治理台账已同步（ceiling_clearance_unverified 50→42、penetration_door_clearance 16→17、shear_wall_penetration 11→12、shear_wall_parallel_route 8→7、route_overlap 39→53、route_overlap_declared_trunk 14→11、nonphysical_route 8→11、unsupported_span 警告侧 2→0 移除、MEP 总数 226→231）。授权来源：2026-11-13 用户全带泵裁定（六台内机全带合同提升泵）+ DEC-2026-10-06-R5 残留关闭；DEC 体系已退役，无新 DEC 编号。未动：其余家族路线、R6、C1 裁定轴。东南客房冷凝水路线（终端待定）与 DN32 主管（下引点重裁）仍阻塞，见各条 reason 登记。

**2026-11-15 对账增量（issue #98 MEP batch 3，弱电关系化）**：7 条 weak_power 路由由绝对 via 改关系型 via，几何零变化（逐点等价容差 1e-9、三维/平面长度与 merge-base 实算值逐条相等）；新步型 axis_join / run / level 与顶层 axes 表（weak_axis_438 z=4.38 y=2.6、5 条共用；weak_axis_455 z=4.55 y=2.6、2 条共用），北上段 x=10.8 不另声明（7 条共用同一 from 端点 panel_weak_entry_left，游标 x 即 from.x）；shafts 里的 shaft_entry (10.74,2.98,y=0.02) 是强电垫层轴，未挪用；三维斜段（weak-master 末段 (4.1,6.3,2.4)→(4.2,6.5,0.3)、weak-main-living / weak-study 终端斜段）原样保留、未正交化；reason 历史文字保留、只追加本轮说明（weak-parent「边吊内西行至 x=4.3」与实画东行至 7.0 矛盾、weak-ap-master 降层点 (10.80,4.48) 与实画 (10.5,4.55) 不符，两处均按实画迁移、差异在 reason 内注明）。verify:mep 扫描 137/137 条路线，117 errors / 231 warnings（与 batch 1 对账值完全一致：分桶 must_fix_before_briefing 117、survey_dependent 91、envelope_approximation 140；lint raw 口径 90 errors / 171 warnings 同基线；逐点等价后首个重复 from 点去重，lint 段号顺移一位、计数不变）；§6 表现行值不动（历史段 2026-11-13 的 route_overlap 63 / unsupported_span 8 不改写成本轮 59/6），验收断言（mep-weak-power C1/C2/C3/C4）新增。未动：其余家族路线、R6、家具、construction_status: pending 全留。剩余绝对 via 的弱电路由：0 条。

**2026-11-15 对账增量（issue #98 MEP batch 4，冷媒家族关系化）**：六条冷媒路线（refrigerant-trunk / -master / -parent / -study / -child / -dining）由绝对 via 改关系化表达，新增共用声明 axes 4 条（axis_corridor_z46 z=4.6 走廊轴，强电/弱电/冷媒共用；axis_trunk_x745 x=7.45，与 strong-ac-outdoor 共轴；axis_living_south_z555 z=5.55；axis_be_west_x1340 x=13.4）与 levels 1 条（level_kitchen_b_270 y=2.7），新步型 axis_jog / axis_run / vertical_to（高度只取 from_height / to_height / 命名 level，不得写字面 y、不得 step.y 越权，缺上下文 fail-closed）。逐路由逐点等价 vs merge-base（容差 ≤0.005m，六条全 0.000000m；parent 末点与 to 端点重合去重同 PR #231）；trunk 保留 1 处绝对 jog 点 (7.05,0.55)（斜向进轴、无已声明锚点，关系化会多一拐点改几何；平面绝对、高度取 level_kitchen_b_270——2026-11-15 修 Codex major：原字面 y:2.7 会把标高游标重置回 2.7，改层 2.7→2.8 时只有起升点跟随、其余段留 2.7，今改 level 后厨房段全程跟随）。verify:mep 扫描 137/137 条路线，117 errors / 231 warnings（不变：error 集合逐条 diff 一致）；分桶 must_fix_before_briefing 117、survey_dependent 91、envelope_approximation 140 均不变。§6 表钉死值不变（117/231）；2026-11-13 历史段 route_overlap 63 / unsupported_span 8 按原样保留、不改成本轮值。未动：端点、R6、家具、冷媒充注量/管长厂家口径、construction_status（137/137 仍 pending）。集成 #243：axis_corridor_z46 与已声明的 corridor_axis（z=4.6）重复，按本批自带说明删除、引用改指 corridor_axis；其余 3 轴 + 1 层保留。

**2026-11-15 对账增量（issue #98 MEP batch 6，排水家族）**：10 条排水路由 via 由绝对坐标改 slope_run 关系步（沿轴按 route.slope 派生高度，末步 to:'to' 跟随端点），to_height 删除、终端标高由末步落点派生；逐点等价 vs merge-base（211831e8）最大偏差 0.0035m（客卫支管终端派生 0.0165m，旧 0.02m；其余 9 条 ≤0.00005m），平面长度全不变；算量 pipe_route_segments 6 条分段下标 2→3（点数 3→4，末段为零长复点）；verify:mep 扫描 137/137 条路线，117 errors / 231 warnings，分桶逐 code 与基线一致（findings 逐条 diff 仅 1 条 warning 文本变化：drain-guest-bath / drain-gbath-floor-to-riser 共干管中心距 0.011m→0.012m，同对同 code 同桶）；§6 表钉死值不变（117/91/140），验收断言（mep-guidance-baseline errors 钉 117）不变；新增 tests/server/mep-drainage.test.ts（C1 等价 / C2 传动 / C3 消费方对账 / C4 反例，7 项）。留绝对 3 条：drain-kitchen-requirement（中段 0.2m 落 0.0075m，派生差 0.0055m 超容差）、drain-mbath-vanity-to-riser（手写取整 0.35→0.34→0.33，终端派生差 0.01565m）、drain-gbath-vanity-to-riser（R01 立管接点下调 8mm，终端派生差 0.008m）——改高度是设计改动，不是迁移；另 4 条无 via（drain-balcony / drain-kitchen-sink-to-riser / drain-kitchen-dishwasher-to-riser / drain-balcony-floor-to-riser）本就是端点驱动。未动：其余家族路线、立管推断位、二次排水做法、R6。另：本轮顺手复原 §6 表 #116 历史段（2026-11-13）的 route_overlap / unsupported_span 为 63 / 8——PR #233 改表时误写成本轮 59 / 6（分项和 117 却称总数 124），见该 PR Codex minor；其余历史段一字未动。注：该历史段的数值在本单元格内改用“code=数字”写法（值仍是 63 / 8），因验收测试 mep-guidance-baseline 取单元格内最后一次“code 数字”出现为现行值——写成空格形式会把历史值误读为现行值（63≠实算 59、8≠实算 6）而炸测试；行首现行值仍为 route_overlap 59 / unsupported_span 6 不变。
**2026-11-15 机制增量（issue #98 MEP batch 6，PR #234 major 根治，二审修正）**：slope_run 中间步的字面坐标（7 处：主卫马桶/淋浴/地漏支路的立管轴、客卫淋浴/地漏支路的立管轴、主卫/客卫干管的终点轴）改 to:'to' 跟随端点，立管双轴移动不再断路；零行程落点规则：to 步零行程是合法落点，仍输出落点（与上一落点重合的零长段，不改点数——跳过会断终端标高派生与算量下标，二审 blocking + major）；字面目标零行程仍显式失败；冷凝水五条支管同款字面坐标（z=3.7）未动，属同类遗留、另起一笔。等价：7 条路由逐点与修前一致（容差 0.005m）；新增 tests/server/mep-drainage.test.ts 立管双轴传动 2 项 + 零行程落点 1 项 + 移动后算量交叉验证 1 项、tests/server/mep-slope-run.test.ts to 步零行程 1 项 + 全零行程终端标高 1 项；verify:mep 117 errors / 231 warnings 不变。
**2026-11-16 对账增量（issue #98 MEP batch，强电关系化）**：51 条 strong_power 路由由绝对 via 改关系型 via，几何逐点等价（137/137 解出）；13 处 gap-2 斜段拆分正交化；strong-light-child 补 w_strip_east 穿墙声明 1 条（穿墙声明 61→62，孔位仍 33）；sock_balcony_washer/dryer h 1.2→1.85、washer blocked 状态清除。本批对账值：verify:mep 扫描 137/137 条路线，92 errors（−25：route_not_orthogonal 27→0、route_endpoint_unusable 1→0、unsupported_span 6→9，route_overlap 59 不变）/ 232 warnings（+1：survey 91→94、envelope 140→138）；分桶 must_fix_before_briefing 92、survey_dependent 94、envelope_approximation 138。同日并行改动（strong-power-parent-child-childbed 段几何调整，未提交）：route_overlap must_fix 59→60、envelope 48→49，当前实算 93 errors / 233 warnings（must_fix 93、survey 94、envelope 139）。§0 表与 prose、§6 表钉死值已按当前实算同步（43 处 / 35 条路线 / 14 分区 / survey 94 / warnings 233），验收断言（mep-guidance-baseline errors 钉 93、mep-hvac-lint 各桶上限已同步）已同步；治理台账已同步（ceiling_clearance_unverified 42→43、penetration_door_clearance 17→18、shear_wall_penetration 12→13、route_overlap 53→49、route_clearance_unverified 35→38、circuit_member_dangling_or_superseded 条目删除、电气总数 53→52）。授权来源：本批强电关系化迁移 + gap-2 修复 + 用户裁定（洗烘插座 h=1.85）；DEC 体系已退役，无新 DEC 编号。未动：其余家族路线、R6、家具、construction_status（137/137 仍 pending）。
**仍未建模的检查边界**：MEP lint 现在检查门洞本身和静态柜体/家电实体，但 config 尚无门扇开启扫掠区、冰箱/洗碗机/洗烘开门区与检修抽拉区的权威几何，因此不能判定运行时活动包络是否挡线。飘窗规则也按路线中心线判定实体相交，未按管径计算贴边净距。要把这两类也纳入判定，需要先在权威配置声明扫掠/净距几何，代码不得自行猜开门角度或边界。

> 上表六组是**历史分类台账快照**，不是「已接受项」清单。逐条的 accept / reject / pending_adjudication 裁决、依据 DEC、责任人与解除条件，见治理台账 `docs/design-iterations/mep-lint-governance-20261006/review-manifest.json`（本轮新建）。旧的 `docs/design-iterations/mep-routing-20260901/round.yaml 的 review 段` 只留 v1/v2/v3 三轮评审结论，其中「15 条已接受项 / 22 warning」是 2026-09-07 的快照，**不再是现行基线**。

<!-- 2026-12-03 热水器已迁 w_kit_west 东脸（along=0.35、底高1.07m）；两卫热水/回水改穿 w_kit_west、w_balc_south、w_gbath_west、w_mbath_east，旧 w_vrv_east/南墙/门洞占位声明删除。w_vrv_east 是现存实体共墙，不再按待拆墙处理；电器柜 rough-in 新增 w_kit_south 声明。现行穿墙声明 147 条、73 个孔位（2026-12-03 走线重标校对：w_be_west 穿点 5.455→5.51 后独立成孔，72→73）。 -->
