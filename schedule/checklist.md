<!-- schedule-input-snapshot:{"config/acceptance.yaml":"b29f90098e40a6d67f4ee1522ee072d44ba8c60bb9cad4d81eea8ff17626bb0c","config/decision-gates.yaml":"4ad568bafeacc3811fe261608171b759f21585bdfe841c05a92d902c453051bb","config/electrical-topology.yaml":"414acef88342fb75ff3a93897ef4866e451952d1177d8bcac58df6779161e9c3","config/electrical.yaml":"f90fa1442a573baf6b58993a7ce6e6d05757fd8d620eda84b0def6b75644eb6e","config/house.yaml":"a52a486d0e21b1a771df05a1e8bd58b2c55ccb35277ab91aa1f26d6a59171169","config/hvac.yaml":"24343f138f41008ee9e222d666743a11c557e3881a7bbc99b80a672bcb3e5ce5","config/layout/model-geometry.yaml":"5c88dd73ec6ccd47ed578313ad7dfb8e53600d3a4cd53d60edf26316ba6704d0","config/mep-hvac-coordination.yaml":"70dee5fc17026fec4320a6f04c30db0a21b664796bdc728178a4c3c2bb7f3f0e","config/model-package-links.yaml":"f87a79217cc41f3285931cfc6e18f48a8c4c7f6a6439955ab367ec0ea23c85bb","config/model/envelope/ceiling.yaml":"cc54b67581c4e1636aba867274297b15a020bc0d796322d262be2e3924db9eec","config/model/envelope/finish-defaults.yaml":"622ce6580a6db367557f915aaccd1ab0a951aa266dc8ab9bd77d33f3bb8123ef","config/model/envelope/floor-zones.yaml":"4f1bba582886827880f20c9f034a45c059f73b074eb9ac028c7fa97b8f1da243","config/model/envelope/openings.yaml":"b4fe0f2f0d61aec100a30728387c6bced3d4c11d15d9fbc90dda5bae921da397","config/plumbing.yaml":"f4c963b3bbbe42b61ca8ee83fa02bf9dc732083c9c740f24de30311839865618","schedule/phase-1/control.yaml":"957fd21ff72fff62594872329d469d3bb2ebe1e1ca71c57e93b7734692706271","schedule/phase-2/control.yaml":"bce78eb84b914f40bc5a97049fa7aee98e3ceb5de10848e022b586f082d3fdc6","schedule/phase-3/control.yaml":"fdda696d95d769bbaf6420617bb90e40053f20d1834263769c6f6ab72acc7d62","schedule/phase-scope.yaml":"ec567a3a74a49ae37a07b9c97a3a76bccaa08cf77bd3e7b166e4104408ce838f","schedule/roadmap.yaml":"e0203255eae42123aa20e2faa8354636b889274cfd8d06e11858ac0674827409"} -->
# 项目进度与阶段 Checkpoint

> 自动生成：请勿直接编辑。维护源为各阶段 control.yaml、roadmap.yaml、phase-scope.yaml、model-package-links.yaml、验收标准和已关联项目配置。  
> 项目数据指纹：`sha256:233febfa2a74ec66874e090311e77ae57575d8ac2cc896c033f27c13a0153fd4`（19 个输入文件）  
> 当前未决断构件：26 个（每个都带 blocker，可读视图跑 npm run docs:generate-pending-view）。

## 怎么用这份清单

- 先看阶段表，按“当前状态”和“启动门槛”决定是否进入下一阶段。
- 一期按 [一期施工与验收清单](phase-1/checklist.md) 的当前工作包推进；每个包展示开始条件、检查方法、通过标准、证据和关联项目数据。
- 二期、三期目前仍是提案，只能核对启动门槛；选定范围后还要把每个项目拆成施工工作包，不能把候选清单当采购或施工指令。
- 更新了项目配置或现场台账后，运行 `npm run schedule:render`。`npm run verify:schedule` 只读检查生成文件是否过期，不会替你悄悄重写。

## 阶段路线与状态

| 阶段 | 当前状态 | 当前预算口径 | 启动 / 下一步条件 | 执行清单 |
|---|---|---:|---|---|
| 一期基本入住 | in_progress | ¥210,099 上限 | 交房查验完成后进入PKG-000；量房、图纸会审和同口径报价须在施工放线前完成，物业手续须在施工进场前完成 | [打开清单](phase-1/checklist.md) |
| 二期功能升级 | proposed | ¥43,400—¥67,400 | 一期竣工结算完成，业主重新确认范围和预算上限 | [打开清单](phase-2/checklist.md) |
| 三期入住后软装优化 | proposed | ¥5,000—¥10,000 | 入住观察期结束，业主确认实际缺口 | [打开清单](phase-3/checklist.md) |

## 当前应推进的工作包

- **PKG-000｜设计、量房与开工准备**：施工就绪保持 blocked；当前可推进预交房设计/资料准备。
- 要做：交房前可先做有据可查的初版设计预演和现场资料准备；交房后再量房、回填配置、冻结专业图纸、同范围报价并签约。预演检查通过不代表具备施工放线或采购条件。
- 等待：墙体结构、梁底及允许打孔或穿墙条件未确认、中央空调管线、冷凝水、风口和检修口尚未完成厂家深化及三方会审、燃气厨房门的现场验收要求未确认、影响水电与中央空调施工的现场数据尚未全部实测、显式豁免或登记为阻塞；当前清单和数据状态见 原量房台账（已退场）
- 下一检查点：SCH-000-PRE-01｜建立交房前初版设计基线（仅预演，不作施工图）（预交房可推进，不放施工）。
- 责任角色：业主、拆改师傅、水电师傅、空调商。详情见 [PKG-000 现场检查点](phase-1/checklist.md#pkg-000)。

## 当前关联项目数据版本

| 数据源 | 当前 SHA-256 |
|---|---|
| [config/acceptance.yaml](../config/acceptance.yaml) | `b29f90098e40a6d67f4ee1522ee072d44ba8c60bb9cad4d81eea8ff17626bb0c` |
| [config/decision-gates.yaml](../config/decision-gates.yaml) | `4ad568bafeacc3811fe261608171b759f21585bdfe841c05a92d902c453051bb` |
| [config/electrical-topology.yaml](../config/electrical-topology.yaml) | `414acef88342fb75ff3a93897ef4866e451952d1177d8bcac58df6779161e9c3` |
| [config/electrical.yaml](../config/electrical.yaml) | `f90fa1442a573baf6b58993a7ce6e6d05757fd8d620eda84b0def6b75644eb6e` |
| [config/house.yaml](../config/house.yaml) | `a52a486d0e21b1a771df05a1e8bd58b2c55ccb35277ab91aa1f26d6a59171169` |
| [config/hvac.yaml](../config/hvac.yaml) | `24343f138f41008ee9e222d666743a11c557e3881a7bbc99b80a672bcb3e5ce5` |
| [config/layout/model-geometry.yaml](../config/layout/model-geometry.yaml) | `5c88dd73ec6ccd47ed578313ad7dfb8e53600d3a4cd53d60edf26316ba6704d0` |
| [config/mep-hvac-coordination.yaml](../config/mep-hvac-coordination.yaml) | `70dee5fc17026fec4320a6f04c30db0a21b664796bdc728178a4c3c2bb7f3f0e` |
| [config/model-package-links.yaml](../config/model-package-links.yaml) | `f87a79217cc41f3285931cfc6e18f48a8c4c7f6a6439955ab367ec0ea23c85bb` |
| [config/model/envelope/ceiling.yaml](../config/model/envelope/ceiling.yaml) | `cc54b67581c4e1636aba867274297b15a020bc0d796322d262be2e3924db9eec` |
| [config/model/envelope/finish-defaults.yaml](../config/model/envelope/finish-defaults.yaml) | `622ce6580a6db367557f915aaccd1ab0a951aa266dc8ab9bd77d33f3bb8123ef` |
| [config/model/envelope/floor-zones.yaml](../config/model/envelope/floor-zones.yaml) | `4f1bba582886827880f20c9f034a45c059f73b074eb9ac028c7fa97b8f1da243` |
| [config/model/envelope/openings.yaml](../config/model/envelope/openings.yaml) | `b4fe0f2f0d61aec100a30728387c6bced3d4c11d15d9fbc90dda5bae921da397` |
| [config/plumbing.yaml](../config/plumbing.yaml) | `f4c963b3bbbe42b61ca8ee83fa02bf9dc732083c9c740f24de30311839865618` |
| [schedule/phase-1/control.yaml](../schedule/phase-1/control.yaml) | `957fd21ff72fff62594872329d469d3bb2ebe1e1ca71c57e93b7734692706271` |
| [schedule/phase-2/control.yaml](../schedule/phase-2/control.yaml) | `bce78eb84b914f40bc5a97049fa7aee98e3ceb5de10848e022b586f082d3fdc6` |
| [schedule/phase-3/control.yaml](../schedule/phase-3/control.yaml) | `fdda696d95d769bbaf6420617bb90e40053f20d1834263769c6f6ab72acc7d62` |
| [schedule/phase-scope.yaml](../schedule/phase-scope.yaml) | `ec567a3a74a49ae37a07b9c97a3a76bccaa08cf77bd3e7b166e4104408ce838f` |
| [schedule/roadmap.yaml](../schedule/roadmap.yaml) | `e0203255eae42123aa20e2faa8354636b889274cfd8d06e11858ac0674827409` |

任何输入源变化都会使此清单的输入指纹变化；验证器会报告旧视图及变化文件。已通过的现场检查还会比较自身记录的项目数据指纹和验收标准指纹，变化后转为 stale 并阻止付款放行。
