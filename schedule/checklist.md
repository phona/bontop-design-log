<!-- schedule-input-snapshot:{"config/acceptance.yaml":"e9e2b5879915047a6db0d681a5f02d295e365742ef50e5e4727d8f4fa3f59736","config/decision-gates.yaml":"4ad568bafeacc3811fe261608171b759f21585bdfe841c05a92d902c453051bb","config/electrical-topology.yaml":"96abb69f118f27477800e918ffde8236deae7560acb320f5a1b7df6d61a49003","config/electrical.yaml":"67d54d4dc028bf72e8d96032a0147e6a0c7fa80a2bedce9fd54d5c53cb3fb5fc","config/house.yaml":"85b50e27806da8370ea9929574d3ccbb4059ede5df83f2ebea245f0a9a6a6d26","config/hvac.yaml":"93a0d9234481bbe2bcbc95f2e514212d25cb00e3e636f8ced51f7894114b6323","config/layout/model-geometry.yaml":"24cda4811238833919190f473b1e5c623ae6bdc6c86e8246b924281143869721","config/mep-hvac-coordination.yaml":"27f56cfe0b8f6601beb5425a7747122885ac3680fc60a9d973db9010011cf772","config/model-package-links.yaml":"1d4cc2d7f7e520e3f357fb5b5480bf90af4bfa8b6500a575a8a7b9baee142fbe","config/model/envelope/ceiling.yaml":"437472905c4b37ee590340af868c92845a422a548fce7ef76a4f8febece10d68","config/model/envelope/finish-defaults.yaml":"cfb08b4fefefc71aa1525c5172cc28596b855bc6b95eb576302512314a942b4d","config/model/envelope/floor-zones.yaml":"4f1bba582886827880f20c9f034a45c059f73b074eb9ac028c7fa97b8f1da243","config/model/envelope/openings.yaml":"446409bf35a3f5c9e4b4de67465c8ac5f95df8c371a808013a3d1cdf18b32c14","config/plumbing.yaml":"28741446d4c451626eb2523e2b236c689e37bd687e4062974c78f82fe676c15d","schedule/phase-1/control.yaml":"eb273b66052d89a356965fe5fb6e099ae86e63d425a206421631b3abd3ea4d13","schedule/phase-2/control.yaml":"bce78eb84b914f40bc5a97049fa7aee98e3ceb5de10848e022b586f082d3fdc6","schedule/phase-3/control.yaml":"fdda696d95d769bbaf6420617bb90e40053f20d1834263769c6f6ab72acc7d62","schedule/phase-scope.yaml":"8fa99b70d128337713fc0f6d4a986ec411e3783b93aae6fd6e17c911f74ebb96","schedule/roadmap.yaml":"e0203255eae42123aa20e2faa8354636b889274cfd8d06e11858ac0674827409"} -->
# 项目进度与阶段 Checkpoint

> 自动生成：请勿直接编辑。维护源为各阶段 control.yaml、roadmap.yaml、phase-scope.yaml、model-package-links.yaml、验收标准和已关联项目配置。  
> 项目数据指纹：`sha256:95f801bc4cf6cee6d012bf95edc98e5ad249edb2d68c28a45f707d5634aacdc6`（19 个输入文件）  
> 当前未决断构件：30 个（每个都带 blocker，可读视图跑 npm run docs:generate-pending-view）。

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
| [config/acceptance.yaml](../config/acceptance.yaml) | `e9e2b5879915047a6db0d681a5f02d295e365742ef50e5e4727d8f4fa3f59736` |
| [config/decision-gates.yaml](../config/decision-gates.yaml) | `4ad568bafeacc3811fe261608171b759f21585bdfe841c05a92d902c453051bb` |
| [config/electrical-topology.yaml](../config/electrical-topology.yaml) | `96abb69f118f27477800e918ffde8236deae7560acb320f5a1b7df6d61a49003` |
| [config/electrical.yaml](../config/electrical.yaml) | `67d54d4dc028bf72e8d96032a0147e6a0c7fa80a2bedce9fd54d5c53cb3fb5fc` |
| [config/house.yaml](../config/house.yaml) | `85b50e27806da8370ea9929574d3ccbb4059ede5df83f2ebea245f0a9a6a6d26` |
| [config/hvac.yaml](../config/hvac.yaml) | `93a0d9234481bbe2bcbc95f2e514212d25cb00e3e636f8ced51f7894114b6323` |
| [config/layout/model-geometry.yaml](../config/layout/model-geometry.yaml) | `24cda4811238833919190f473b1e5c623ae6bdc6c86e8246b924281143869721` |
| [config/mep-hvac-coordination.yaml](../config/mep-hvac-coordination.yaml) | `27f56cfe0b8f6601beb5425a7747122885ac3680fc60a9d973db9010011cf772` |
| [config/model-package-links.yaml](../config/model-package-links.yaml) | `1d4cc2d7f7e520e3f357fb5b5480bf90af4bfa8b6500a575a8a7b9baee142fbe` |
| [config/model/envelope/ceiling.yaml](../config/model/envelope/ceiling.yaml) | `437472905c4b37ee590340af868c92845a422a548fce7ef76a4f8febece10d68` |
| [config/model/envelope/finish-defaults.yaml](../config/model/envelope/finish-defaults.yaml) | `cfb08b4fefefc71aa1525c5172cc28596b855bc6b95eb576302512314a942b4d` |
| [config/model/envelope/floor-zones.yaml](../config/model/envelope/floor-zones.yaml) | `4f1bba582886827880f20c9f034a45c059f73b074eb9ac028c7fa97b8f1da243` |
| [config/model/envelope/openings.yaml](../config/model/envelope/openings.yaml) | `446409bf35a3f5c9e4b4de67465c8ac5f95df8c371a808013a3d1cdf18b32c14` |
| [config/plumbing.yaml](../config/plumbing.yaml) | `28741446d4c451626eb2523e2b236c689e37bd687e4062974c78f82fe676c15d` |
| [schedule/phase-1/control.yaml](../schedule/phase-1/control.yaml) | `eb273b66052d89a356965fe5fb6e099ae86e63d425a206421631b3abd3ea4d13` |
| [schedule/phase-2/control.yaml](../schedule/phase-2/control.yaml) | `bce78eb84b914f40bc5a97049fa7aee98e3ceb5de10848e022b586f082d3fdc6` |
| [schedule/phase-3/control.yaml](../schedule/phase-3/control.yaml) | `fdda696d95d769bbaf6420617bb90e40053f20d1834263769c6f6ab72acc7d62` |
| [schedule/phase-scope.yaml](../schedule/phase-scope.yaml) | `8fa99b70d128337713fc0f6d4a986ec411e3783b93aae6fd6e17c911f74ebb96` |
| [schedule/roadmap.yaml](../schedule/roadmap.yaml) | `e0203255eae42123aa20e2faa8354636b889274cfd8d06e11858ac0674827409` |

任何输入源变化都会使此清单的输入指纹变化；验证器会报告旧视图及变化文件。已通过的现场检查还会比较自身记录的项目数据指纹和验收标准指纹，变化后转为 stale 并阻止付款放行。
