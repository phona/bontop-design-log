<!-- schedule-input-snapshot:{"config/acceptance.yaml":"212cc122e52879998b03907eab18b3d33d0a5970dbc75128bcbcd3c9d65d5faf","config/decision-gates.yaml":"ae4f71f2e9860b244f9feddf7f34f0b48ecbb68707f028d2139fc662b6cc63d7","config/electrical-topology.yaml":"92e15eeff92a402e92f6afdefab323a2a64057aa7898b06cbb7ce60cf5ac6a63","config/electrical.yaml":"11e07d38c90c3acdcbe6480432399f35752b8e82d188e6e27d9084202680a24d","config/house.yaml":"b4b052f6ba24da8b72cee01967b1af71f20e02af8100d61502cc21dcb1298348","config/hvac.yaml":"82dcdc9bf729f7003e64d78c98412acb32e6c0f594453bd95e41c7be6208ae31","config/layout/model-geometry.yaml":"53b52418d509fc3521056efce34c1ca14d9e9640027682fbe30aded8e77a6afb","config/mep-hvac-coordination.yaml":"cd08e3d08bf53796c8250a1bec8c851da84986b0746fe043d4d62b7d2c93bc1b","config/model-package-links.yaml":"51972662ae7c43e79a729ac35da5abd4b14205942099f76eee08a400c463dbdf","config/model/envelope/ceiling.yaml":"6e5d7f0153c1f96879a05b6af6d66e79f0188f86e843ce69a7ff94680e2dcd42","config/model/envelope/finish-defaults.yaml":"cfb08b4fefefc71aa1525c5172cc28596b855bc6b95eb576302512314a942b4d","config/model/envelope/floor-zones.yaml":"80ede240baddbfcfc95fc81e3f67daa528bde332a4f360042270cbdb41de0a09","config/model/envelope/openings.yaml":"33120d00511e5b274543a7a724420d1af9af85249dc1a4f2824f295de165bd20","config/plumbing.yaml":"bc4d3525c278708f72e8235d669138da757dd3344caec82a0707e7c9f023adcb","schedule/phase-1/control.yaml":"89ad5a3aff402b418557047909e554638747df6f9dc7bd7d01599b107c2b2c16","schedule/phase-2/control.yaml":"bce78eb84b914f40bc5a97049fa7aee98e3ceb5de10848e022b586f082d3fdc6","schedule/phase-3/control.yaml":"fdda696d95d769bbaf6420617bb90e40053f20d1834263769c6f6ab72acc7d62","schedule/phase-scope.yaml":"2db9155069a656017dc67f533a658caec614c8e217d0074dd479e11824516c3f","schedule/roadmap.yaml":"e0203255eae42123aa20e2faa8354636b889274cfd8d06e11858ac0674827409"} -->
# 项目进度与阶段 Checkpoint

> 自动生成：请勿直接编辑。维护源为各阶段 control.yaml、roadmap.yaml、phase-scope.yaml、model-package-links.yaml、验收标准和已关联项目配置。  
> 项目数据指纹：`sha256:6fda417c927af343331707091b1693827ad827463a58cd91ac3cb0e654d8cdc0`（19 个输入文件）  
> 当前未决断构件：40 个（每个都带 blocker，可读视图跑 npm run docs:generate-pending-view）。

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
| [config/acceptance.yaml](../config/acceptance.yaml) | `212cc122e52879998b03907eab18b3d33d0a5970dbc75128bcbcd3c9d65d5faf` |
| [config/decision-gates.yaml](../config/decision-gates.yaml) | `ae4f71f2e9860b244f9feddf7f34f0b48ecbb68707f028d2139fc662b6cc63d7` |
| [config/electrical-topology.yaml](../config/electrical-topology.yaml) | `92e15eeff92a402e92f6afdefab323a2a64057aa7898b06cbb7ce60cf5ac6a63` |
| [config/electrical.yaml](../config/electrical.yaml) | `11e07d38c90c3acdcbe6480432399f35752b8e82d188e6e27d9084202680a24d` |
| [config/house.yaml](../config/house.yaml) | `b4b052f6ba24da8b72cee01967b1af71f20e02af8100d61502cc21dcb1298348` |
| [config/hvac.yaml](../config/hvac.yaml) | `82dcdc9bf729f7003e64d78c98412acb32e6c0f594453bd95e41c7be6208ae31` |
| [config/layout/model-geometry.yaml](../config/layout/model-geometry.yaml) | `53b52418d509fc3521056efce34c1ca14d9e9640027682fbe30aded8e77a6afb` |
| [config/mep-hvac-coordination.yaml](../config/mep-hvac-coordination.yaml) | `cd08e3d08bf53796c8250a1bec8c851da84986b0746fe043d4d62b7d2c93bc1b` |
| [config/model-package-links.yaml](../config/model-package-links.yaml) | `51972662ae7c43e79a729ac35da5abd4b14205942099f76eee08a400c463dbdf` |
| [config/model/envelope/ceiling.yaml](../config/model/envelope/ceiling.yaml) | `6e5d7f0153c1f96879a05b6af6d66e79f0188f86e843ce69a7ff94680e2dcd42` |
| [config/model/envelope/finish-defaults.yaml](../config/model/envelope/finish-defaults.yaml) | `cfb08b4fefefc71aa1525c5172cc28596b855bc6b95eb576302512314a942b4d` |
| [config/model/envelope/floor-zones.yaml](../config/model/envelope/floor-zones.yaml) | `80ede240baddbfcfc95fc81e3f67daa528bde332a4f360042270cbdb41de0a09` |
| [config/model/envelope/openings.yaml](../config/model/envelope/openings.yaml) | `33120d00511e5b274543a7a724420d1af9af85249dc1a4f2824f295de165bd20` |
| [config/plumbing.yaml](../config/plumbing.yaml) | `bc4d3525c278708f72e8235d669138da757dd3344caec82a0707e7c9f023adcb` |
| [schedule/phase-1/control.yaml](../schedule/phase-1/control.yaml) | `89ad5a3aff402b418557047909e554638747df6f9dc7bd7d01599b107c2b2c16` |
| [schedule/phase-2/control.yaml](../schedule/phase-2/control.yaml) | `bce78eb84b914f40bc5a97049fa7aee98e3ceb5de10848e022b586f082d3fdc6` |
| [schedule/phase-3/control.yaml](../schedule/phase-3/control.yaml) | `fdda696d95d769bbaf6420617bb90e40053f20d1834263769c6f6ab72acc7d62` |
| [schedule/phase-scope.yaml](../schedule/phase-scope.yaml) | `2db9155069a656017dc67f533a658caec614c8e217d0074dd479e11824516c3f` |
| [schedule/roadmap.yaml](../schedule/roadmap.yaml) | `e0203255eae42123aa20e2faa8354636b889274cfd8d06e11858ac0674827409` |

任何输入源变化都会使此清单的输入指纹变化；验证器会报告旧视图及变化文件。已通过的现场检查还会比较自身记录的项目数据指纹和验收标准指纹，变化后转为 stale 并阻止付款放行。
