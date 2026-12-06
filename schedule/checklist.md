<!-- schedule-input-snapshot:{"config/acceptance.yaml":"054abedfb7a76be8a6431a6c78c176f5ab378ae2bd8e31d4d19746786630b33b","config/decision-gates.yaml":"9309555ac2b4a09aad0aa99dcded057c02243252c992bed5f826157894e48657","config/electrical-topology.yaml":"7a38679779d14d7274c094f5cfa2965f0d88b8f9c9ad90185f0e6b76f0cfe115","config/electrical.yaml":"41f4f870d560ae3c3f8fe9abf9e9e0dbf1e9ee3d528914149c41c132dbaa650e","config/house.yaml":"97047ce869bd64daeb90134337000605eeb80ddffcd8aa248ad0150da674b598","config/hvac.yaml":"35c0aeafe884a122e9747c9ce577fc203e76312d46a6c282b3ab96952ba2d4d5","config/layout/model-geometry.yaml":"79ad87e4ea99a0f4d707308e45d664cec747f6c914e6dceb17fe82afd9471e9f","config/mep-hvac-coordination.yaml":"0a77a426f36bc24c0c46e4ccf33cfd8fc7543cf1552b5a32a401e20d0dd94612","config/model-package-links.yaml":"ce0e526e67d6aa84bbdc669175079b0752d29d53d1b897111bfee3f6c0435216","config/model/envelope/ceiling.yaml":"adbc7b0f56aa48dab77f66748ff2605e68372425b2c6d7ea78fd1fb18cc16f37","config/model/envelope/finish-defaults.yaml":"cfb08b4fefefc71aa1525c5172cc28596b855bc6b95eb576302512314a942b4d","config/model/envelope/floor-zones.yaml":"3d5f6015b1285302b98218c518b4e6e820d837e84873b34b7fabb520d2a0de39","config/model/envelope/openings.yaml":"6f93330409ef86f1f48c4c2f691a202ab99cf09e3ba11a600991a2b4b00b637f","config/plumbing.yaml":"7b8bb8a0878c73e6be2301a7dbac8a84550f3d55a5c7ec3807b11fe1de36c6f4","schedule/phase-1/control.yaml":"aeee2e5053ef3b20977f1059bec827edcc31332542a86cbb1d5fa4a6ae162ac2","schedule/phase-2/control.yaml":"bce78eb84b914f40bc5a97049fa7aee98e3ceb5de10848e022b586f082d3fdc6","schedule/phase-3/control.yaml":"fdda696d95d769bbaf6420617bb90e40053f20d1834263769c6f6ab72acc7d62","schedule/phase-scope.yaml":"51314bb36ca6b35b8b152e0e1f6823fe29fb58d54913118510419186e8411b2b","schedule/roadmap.yaml":"e0203255eae42123aa20e2faa8354636b889274cfd8d06e11858ac0674827409"} -->
# 项目进度与阶段 Checkpoint

> 自动生成：请勿直接编辑。维护源为各阶段 control.yaml、roadmap.yaml、phase-scope.yaml、model-package-links.yaml、验收标准和已关联项目配置。  
> 项目数据指纹：`sha256:36815d2831a0b8e5dc7ea8817d992ec60e6f23875db563367dc1e9403de0fa91`（19 个输入文件）  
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
| [config/acceptance.yaml](../config/acceptance.yaml) | `054abedfb7a76be8a6431a6c78c176f5ab378ae2bd8e31d4d19746786630b33b` |
| [config/decision-gates.yaml](../config/decision-gates.yaml) | `9309555ac2b4a09aad0aa99dcded057c02243252c992bed5f826157894e48657` |
| [config/electrical-topology.yaml](../config/electrical-topology.yaml) | `7a38679779d14d7274c094f5cfa2965f0d88b8f9c9ad90185f0e6b76f0cfe115` |
| [config/electrical.yaml](../config/electrical.yaml) | `41f4f870d560ae3c3f8fe9abf9e9e0dbf1e9ee3d528914149c41c132dbaa650e` |
| [config/house.yaml](../config/house.yaml) | `97047ce869bd64daeb90134337000605eeb80ddffcd8aa248ad0150da674b598` |
| [config/hvac.yaml](../config/hvac.yaml) | `35c0aeafe884a122e9747c9ce577fc203e76312d46a6c282b3ab96952ba2d4d5` |
| [config/layout/model-geometry.yaml](../config/layout/model-geometry.yaml) | `79ad87e4ea99a0f4d707308e45d664cec747f6c914e6dceb17fe82afd9471e9f` |
| [config/mep-hvac-coordination.yaml](../config/mep-hvac-coordination.yaml) | `0a77a426f36bc24c0c46e4ccf33cfd8fc7543cf1552b5a32a401e20d0dd94612` |
| [config/model-package-links.yaml](../config/model-package-links.yaml) | `ce0e526e67d6aa84bbdc669175079b0752d29d53d1b897111bfee3f6c0435216` |
| [config/model/envelope/ceiling.yaml](../config/model/envelope/ceiling.yaml) | `adbc7b0f56aa48dab77f66748ff2605e68372425b2c6d7ea78fd1fb18cc16f37` |
| [config/model/envelope/finish-defaults.yaml](../config/model/envelope/finish-defaults.yaml) | `cfb08b4fefefc71aa1525c5172cc28596b855bc6b95eb576302512314a942b4d` |
| [config/model/envelope/floor-zones.yaml](../config/model/envelope/floor-zones.yaml) | `3d5f6015b1285302b98218c518b4e6e820d837e84873b34b7fabb520d2a0de39` |
| [config/model/envelope/openings.yaml](../config/model/envelope/openings.yaml) | `6f93330409ef86f1f48c4c2f691a202ab99cf09e3ba11a600991a2b4b00b637f` |
| [config/plumbing.yaml](../config/plumbing.yaml) | `7b8bb8a0878c73e6be2301a7dbac8a84550f3d55a5c7ec3807b11fe1de36c6f4` |
| [schedule/phase-1/control.yaml](../schedule/phase-1/control.yaml) | `aeee2e5053ef3b20977f1059bec827edcc31332542a86cbb1d5fa4a6ae162ac2` |
| [schedule/phase-2/control.yaml](../schedule/phase-2/control.yaml) | `bce78eb84b914f40bc5a97049fa7aee98e3ceb5de10848e022b586f082d3fdc6` |
| [schedule/phase-3/control.yaml](../schedule/phase-3/control.yaml) | `fdda696d95d769bbaf6420617bb90e40053f20d1834263769c6f6ab72acc7d62` |
| [schedule/phase-scope.yaml](../schedule/phase-scope.yaml) | `51314bb36ca6b35b8b152e0e1f6823fe29fb58d54913118510419186e8411b2b` |
| [schedule/roadmap.yaml](../schedule/roadmap.yaml) | `e0203255eae42123aa20e2faa8354636b889274cfd8d06e11858ac0674827409` |

任何输入源变化都会使此清单的输入指纹变化；验证器会报告旧视图及变化文件。已通过的现场检查还会比较自身记录的项目数据指纹和验收标准指纹，变化后转为 stale 并阻止付款放行。
