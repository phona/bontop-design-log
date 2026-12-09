<!-- schedule-input-snapshot:{"config/acceptance.yaml":"26cf5ebf0e16b8bb37b8307c64c398e7946a1b48480342ad74eacfcd19d897ba","config/decision-gates.yaml":"4ad568bafeacc3811fe261608171b759f21585bdfe841c05a92d902c453051bb","config/electrical.yaml":"a95d71e25c36f87149f13163e5b206f172d33775ec09ffbcf3bb108455ba3153","config/house.yaml":"777cce8e92c2c8a5dada7c6b2f700980e4dc062a50adccfc6c2933b83f0a0593","config/model-package-links.yaml":"319cb28b2664cc443d9230f698ca612c348cf10de86e11055dbfccc0f7f4bd66","config/model/envelope/finish-defaults.yaml":"cfb08b4fefefc71aa1525c5172cc28596b855bc6b95eb576302512314a942b4d","config/model/envelope/floor-zones.yaml":"4f1bba582886827880f20c9f034a45c059f73b074eb9ac028c7fa97b8f1da243","config/model/envelope/openings.yaml":"1e109e20819cc7e0a4b51d88d2a079a692a6fd925caa54ab1b10c9044afd33e9","config/plumbing.yaml":"da194ee96559c7650de44e0fc85970c1d8ac6694e94f18ded35a1af0354ed7eb","schedule/phase-1/control.yaml":"a61e5705e43a422db17e07f9c846bd6780b75e73aab8c416255ee9935b542d25","schedule/phase-2/control.yaml":"bce78eb84b914f40bc5a97049fa7aee98e3ceb5de10848e022b586f082d3fdc6","schedule/phase-scope.yaml":"51314bb36ca6b35b8b152e0e1f6823fe29fb58d54913118510419186e8411b2b","schedule/roadmap.yaml":"e0203255eae42123aa20e2faa8354636b889274cfd8d06e11858ac0674827409"} -->
# 二期功能升级推进清单

> 自动生成：请勿直接编辑。维护源：`schedule/phase-2/control.yaml`  
> 视图输入指纹：`sha256:3e5c271dde2591448057c6a815df06558eb05cafb30adfc4a337322f8a1ccdd9`（13 个输入文件）  
> Gate记录用项目数据指纹：`sha256:23cdfe58aebccf5969ac0d16fe9ca99479456261616b91691a89f148063111a7`  
> 阶段状态：`proposed`；决策状态：`alignment_required`

## 当前可执行范围

- 当前只执行启动条件核对、范围澄清和预算确认；不得将候选清单视为采购或施工授权。
- 启动门槛全部通过并由业主冻结范围后，须把选中的项目拆成有顺序、依赖、负责人、数据输入、验收标准、证据和验收/付款门槛的工作包，再生成实施清单。

## 阶段启动 Checkpoint

| ID | 当前状态 | 要完成什么 | 通过条件 | 责任角色 | 必需证据 | 当前验收指纹 |
|---|---|---|---|---|---|---|
| P2-GATE-01 | blocked | 一期竣工结算和资料移交完成 | PKG-170 通过；最终结算、缺陷清单和一期竣工资料已签收 | 业主、拆改师傅、水电师傅、空调商、瓦工师傅、吊顶师傅、涂装师傅、各供应商 | final_account_statement、closed_defect_register、signed_handover_index | `39de7040bd9542234fd8d7c5085c30e4316958bec8dc72d5b0c6fa2a5c855fce`<br>尚无检查记录 |
| P2-GATE-02 | blocked | 根据一期实际结余重新确定二期总上限 | 一期实际支出、未付承诺和预备金结余已对账，业主书面批准二期预算上限 | 业主 | phase_1_final_budget、owner_budget_approval | `5163923f8787aa994805caeb20db7e2fd10c39c3263666dfed48a8ab9b9266cd`<br>尚无检查记录 |
| P2-GATE-03 | blocked | 逐项确认采购必要性、尺寸、接口、保修和当前方案是否仍有效 | 每个候选均明确保留/延期/取消；保留项有现场复尺、接口与书面报价，P2-100柜组边界和P2-160灯光范围已对齐当前项目数据，并已拆成可验收工作包 | 业主、设备供应商、定制供应商 | approved_phase_scope、site_fit_records、written_quotes、approved_work_package_plan | `b070a77810bdba0858147a212397c4d8f93e87b6ab880cde1c52294ca7d7073d`<br>尚无检查记录 |

## 候选范围

| ID | 项目 | 预算区间 | 状态 | 关联项目数据 |
|---|---|---:|---|---|
| P2-010 | 电视及电视墙系统（含客厅低柜） | ¥11,000—¥14,000 | proposed | [config/house.yaml](../../config/house.yaml) — ids=ld.wall_cabinet_tall,ld.tv_wall_low,ld.tv_65 |
| P2-020 | 烘干机 | ¥2,500—¥4,500 | proposed | [config/house.yaml](../../config/house.yaml) — ids=balcony.dryer |
| P2-040 | 净水器 | ¥1,500—¥2,500 | proposed | [config/plumbing.yaml](../../config/plumbing.yaml) — ids=faucet_kitchen_purifier |
| P2-060 | 客厅咖啡桌、地灯、绿植等小件家具 | ¥2,000—¥4,000 | proposed | [config/house.yaml](../../config/house.yaml) — ids=ld.floor_lamp,ld.plant_fiddle,ld.coffee_table |
| P2-070 | 窗帘电机 | ¥3,000—¥4,000 | proposed | [config/model/envelope/openings.yaml](../../config/model/envelope/openings.yaml) — ids=curtain_living_south,curtain_master_west,curtain_master_south,curtain_parent_south,curtain_study_south,curtain_nw_north,curtain_mbath_corner<br>[config/model/envelope/floor-zones.yaml](../../config/model/envelope/floor-zones.yaml) — ids=curtain_living_south,curtain_master_west,curtain_master_south,curtain_parent_south,curtain_study_south,curtain_nw_north,curtain_mbath_corner<br>[config/model/envelope/finish-defaults.yaml](../../config/model/envelope/finish-defaults.yaml) — ids=curtain_living_south,curtain_master_west,curtain_master_south,curtain_parent_south,curtain_study_south,curtain_nw_north,curtain_mbath_corner<br>[config/electrical.yaml](../../config/electrical.yaml) — ids=sock_living_curtain,sock_master_curtain,sock_parent_curtain,sock_study_curtain |
| P2-080 | 家庭健身设备 | ¥1,000—¥1,500 | proposed | 待补数据映射 |
| P2-090 | 晾衣架 | ¥600—¥700 | proposed | [config/house.yaml](../../config/house.yaml) — types=clothes_drying_rack_folding |
| P2-100 | 主卧通顶定制柜（一期后移，必须定制） | ¥3,000—¥5,000 | proposed | [config/house.yaml](../../config/house.yaml) — ids=mb.bed_180,mb.wardrobe_mbath_east,mb.bedside_cabinet_north,mb.bedside_cabinet_south,mb.washbasin_cabinet,mb.dressing_table,mb.dressing_stool,mb.low_dresser |
| P2-110 | 客厅与书房窗帘（一期后移） | ¥4,000—¥6,000 | proposed | [config/house.yaml](../../config/house.yaml) — room_ids=living_dining,study; types=curtain_set |
| P2-120 | 书房与西北次卧家具（一期后移） | ¥3,000—¥5,000 | proposed | [config/house.yaml](../../config/house.yaml) — ids=bnw.bed_150,bnw.wardrobe_180,bnw.desk,bnw.chair,bnw.shelf,study.desk,study.chair,study.seasonal_wardrobe_wall,study.seasonal_wardrobe_step_north,study.seasonal_wardrobe_step_south |
| P2-130 | 壁床柜（一期后移） | ¥3,000—¥5,000 | proposed | 待补数据映射 |
| P2-140 | 客厅大收纳柜（一期后移） | ¥2,000—¥4,000 | proposed | 待补数据映射 |
| P2-150 | 展示柜（一期后移） | ¥1,000—¥3,000 | proposed | 待补数据映射 |
| P2-160 | 复杂灯光升级（筒射灯轨道灯，一期后移） | ¥2,000—¥4,000 | proposed | [config/electrical.yaml](../../config/electrical.yaml) — ids=light_dining_pendant,light_corridor_1,light_entry_foyer |
| P2-170 | 微蒸烤一体机 GC5 | ¥3,800—¥4,200 | proposed | [config/electrical.yaml](../../config/electrical.yaml) — ids=sock_kitchen_oven |
## 验收与记录

- 每个启动 Checkpoint 核对后，在阶段控制源的 `audit.records` 追加 `gate_id`、结果、检查人、日期、证据、`gate_spec_sha256` 和 `project_data_sha256`。复验追加记录，不覆盖历史。
- 未定义通过条件、责任角色或证据的 gate 不能标为 passed。
- 项目数据或本阶段范围变化后重新生成清单；旧的通过记录需按当前数据重新核对。
