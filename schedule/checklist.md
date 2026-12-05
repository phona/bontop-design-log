<!-- schedule-input-snapshot:{"config/acceptance.yaml":"78189e7881430edd09e807c5d97dad7b91f26a556edc6448669da6cde3d7a4d0","config/decision-gates.yaml":"ba20160f204d883ff2479989a0236227a7ec7aeb72b90c99d5ed12dab4a0e701","config/electrical-topology.yaml":"99a88ae078ff5c2af0a43d8707f7d9c354920b879bc652257c66ce2dbeb66a42","config/electrical.yaml":"5aa263aeea251f6acd958adc2e436d689de5a985806bb7f0f5b9b00858e26a51","config/house.yaml":"743f73a306526a688bb8a5916a5f215c46b05cb45f432cab72435c09d1f6933a","config/hvac.yaml":"35c0aeafe884a122e9747c9ce577fc203e76312d46a6c282b3ab96952ba2d4d5","config/layout/model-geometry.yaml":"79ad87e4ea99a0f4d707308e45d664cec747f6c914e6dceb17fe82afd9471e9f","config/mep-hvac-coordination.yaml":"12b4d1fc6eabb149e9025053b253ce5b330a1bfafbdca2b3854c14d1fda22ca7","config/model-package-links.yaml":"68242b6eb80d2c5075dbe1533929cf59784e6199611d69378305b90307997b7a","config/model/envelope/ceiling.yaml":"b72bad8e0b8a79e3f70dc62f012c2eb3da2614588e1b1c9b326026867207b120","config/model/envelope/finish-defaults.yaml":"cfb08b4fefefc71aa1525c5172cc28596b855bc6b95eb576302512314a942b4d","config/model/envelope/floor-zones.yaml":"3d5f6015b1285302b98218c518b4e6e820d837e84873b34b7fabb520d2a0de39","config/model/envelope/openings.yaml":"57e2c4a51e5f49bfab045a6205611b8b7765e595634e96519372339f91a9c067","config/plumbing.yaml":"0e46b21203008f770028b279ccb2250a96b834b453b05f30624b8f66d20b70f9","schedule/phase-1/control.yaml":"8e430efe5e6ac0c9b1bbf430b325babb1e444a4e1d4c803fd9981deb7fa03bda","schedule/phase-2/control.yaml":"bce78eb84b914f40bc5a97049fa7aee98e3ceb5de10848e022b586f082d3fdc6","schedule/phase-3/control.yaml":"fdda696d95d769bbaf6420617bb90e40053f20d1834263769c6f6ab72acc7d62","schedule/phase-scope.yaml":"51314bb36ca6b35b8b152e0e1f6823fe29fb58d54913118510419186e8411b2b","schedule/roadmap.yaml":"e0203255eae42123aa20e2faa8354636b889274cfd8d06e11858ac0674827409"} -->
# 项目进度与阶段 Checkpoint

> 自动生成：请勿直接编辑。维护源为各阶段 control.yaml、roadmap.yaml、phase-scope.yaml、model-package-links.yaml、验收标准和已关联项目配置。  
> 项目数据指纹：`sha256:3abd9f7ec5439b8ca3e84fbb5264303291a632aedc66c972af91c879437ded29`（19 个输入文件）  
> 当前未决断构件：32 个（每个都带 blocker，可读视图跑 npm run docs:generate-pending-view）。

## 怎么用这份清单

- 先看阶段表，按“当前状态”和“启动门槛”决定是否进入下一阶段。
- 一期按 [一期施工与验收清单](phase-1/checklist.md) 的当前工作包推进；每个包展示开始条件、检查方法、通过标准、证据和关联项目数据。
- 二期、三期目前仍是提案，只能核对启动门槛；选定范围后还要把每个项目拆成施工工作包，不能把候选清单当采购或施工指令。
- 更新了项目配置或现场台账后，运行 `npm run schedule:render`。`npm run verify:schedule` 只读检查生成文件是否过期，不会替你悄悄重写。

## 阶段路线与状态

| 阶段 | 当前状态 | 当前预算口径 | 启动 / 下一步条件 | 执行清单 |
|---|---|---:|---|---|
| 一期基本入住 | planning | ¥210,099 上限 | 交房查验完成后进入PKG-000；量房、图纸会审和同口径报价须在施工放线前完成，物业手续须在施工进场前完成 | [打开清单](phase-1/checklist.md) |
| 二期功能升级 | proposed | ¥43,400—¥67,400 | 一期竣工结算完成，业主重新确认范围和预算上限 | [打开清单](phase-2/checklist.md) |
| 三期入住后软装优化 | proposed | ¥5,000—¥10,000 | 入住观察期结束，业主确认实际缺口 | [打开清单](phase-3/checklist.md) |

## 当前应推进的工作包

- **PKG-000｜设计、量房与开工准备**：施工就绪保持 blocked；当前可推进预交房设计/资料准备。
- 要做：交房前可先做有据可查的初版设计预演和现场资料准备；交房后再量房、回填配置、冻结专业图纸、同范围报价并签约。预演检查通过不代表具备施工放线或采购条件。
- 等待：尚未交房，无法完成现场量房及房屋查验、墙体结构、梁底及允许打孔或穿墙条件未确认、中央空调管线、冷凝水、风口和检修口尚未完成厂家深化及三方会审、燃气厨房门的现场验收要求未确认、影响水电与中央空调施工的现场数据尚未全部实测、显式豁免或登记为阻塞；当前清单和数据状态见 原量房台账（已退场）
- 下一检查点：SCH-000-PRE-01｜建立交房前初版设计基线（仅预演，不作施工图）（预交房可推进，不放施工）。
- 责任角色：业主、拆改师傅、水电师傅、空调商。详情见 [PKG-000 现场检查点](phase-1/checklist.md#pkg-000)。

## 当前关联项目数据版本

| 数据源 | 当前 SHA-256 |
|---|---|
| [config/acceptance.yaml](../config/acceptance.yaml) | `78189e7881430edd09e807c5d97dad7b91f26a556edc6448669da6cde3d7a4d0` |
| [config/decision-gates.yaml](../config/decision-gates.yaml) | `ba20160f204d883ff2479989a0236227a7ec7aeb72b90c99d5ed12dab4a0e701` |
| [config/electrical-topology.yaml](../config/electrical-topology.yaml) | `99a88ae078ff5c2af0a43d8707f7d9c354920b879bc652257c66ce2dbeb66a42` |
| [config/electrical.yaml](../config/electrical.yaml) | `5aa263aeea251f6acd958adc2e436d689de5a985806bb7f0f5b9b00858e26a51` |
| [config/house.yaml](../config/house.yaml) | `743f73a306526a688bb8a5916a5f215c46b05cb45f432cab72435c09d1f6933a` |
| [config/hvac.yaml](../config/hvac.yaml) | `35c0aeafe884a122e9747c9ce577fc203e76312d46a6c282b3ab96952ba2d4d5` |
| [config/layout/model-geometry.yaml](../config/layout/model-geometry.yaml) | `79ad87e4ea99a0f4d707308e45d664cec747f6c914e6dceb17fe82afd9471e9f` |
| [config/mep-hvac-coordination.yaml](../config/mep-hvac-coordination.yaml) | `12b4d1fc6eabb149e9025053b253ce5b330a1bfafbdca2b3854c14d1fda22ca7` |
| [config/model-package-links.yaml](../config/model-package-links.yaml) | `68242b6eb80d2c5075dbe1533929cf59784e6199611d69378305b90307997b7a` |
| [config/model/envelope/ceiling.yaml](../config/model/envelope/ceiling.yaml) | `b72bad8e0b8a79e3f70dc62f012c2eb3da2614588e1b1c9b326026867207b120` |
| [config/model/envelope/finish-defaults.yaml](../config/model/envelope/finish-defaults.yaml) | `cfb08b4fefefc71aa1525c5172cc28596b855bc6b95eb576302512314a942b4d` |
| [config/model/envelope/floor-zones.yaml](../config/model/envelope/floor-zones.yaml) | `3d5f6015b1285302b98218c518b4e6e820d837e84873b34b7fabb520d2a0de39` |
| [config/model/envelope/openings.yaml](../config/model/envelope/openings.yaml) | `57e2c4a51e5f49bfab045a6205611b8b7765e595634e96519372339f91a9c067` |
| [config/plumbing.yaml](../config/plumbing.yaml) | `0e46b21203008f770028b279ccb2250a96b834b453b05f30624b8f66d20b70f9` |
| [schedule/phase-1/control.yaml](../schedule/phase-1/control.yaml) | `8e430efe5e6ac0c9b1bbf430b325babb1e444a4e1d4c803fd9981deb7fa03bda` |
| [schedule/phase-2/control.yaml](../schedule/phase-2/control.yaml) | `bce78eb84b914f40bc5a97049fa7aee98e3ceb5de10848e022b586f082d3fdc6` |
| [schedule/phase-3/control.yaml](../schedule/phase-3/control.yaml) | `fdda696d95d769bbaf6420617bb90e40053f20d1834263769c6f6ab72acc7d62` |
| [schedule/phase-scope.yaml](../schedule/phase-scope.yaml) | `51314bb36ca6b35b8b152e0e1f6823fe29fb58d54913118510419186e8411b2b` |
| [schedule/roadmap.yaml](../schedule/roadmap.yaml) | `e0203255eae42123aa20e2faa8354636b889274cfd8d06e11858ac0674827409` |

任何输入源变化都会使此清单的输入指纹变化；验证器会报告旧视图及变化文件。已通过的现场检查还会比较自身记录的项目数据指纹和验收标准指纹，变化后转为 stale 并阻止付款放行。
