<!-- schedule-input-snapshot:{"config/acceptance.yaml":"3fd00e266a9e86e0a35bb3dfc415b7bce489bd6d1ec20516ef6c37608471464b","config/decision-gates.yaml":"4ad568bafeacc3811fe261608171b759f21585bdfe841c05a92d902c453051bb","config/electrical-topology.yaml":"7925c77182ef8ee1908f5830765840abe38457f4b44e12022ce3d6b40f3b118c","config/electrical.yaml":"6b8ee07d8ea7d6c9fa85dcdbe9bc5eae5ab1fad98f6beebe523259eadd605364","config/house.yaml":"cb6d56d6297f3fbd0ba9231a9e843f834833c3dce30cd98d55759115f2413b69","config/hvac.yaml":"867a06deba0981560844cbf6bcc03a3a8debae303821e34b29a63774d8e7139e","config/layout/model-geometry.yaml":"92083c7ddb27712e09cdb1bee75b9f9b86305a39907236c72c33273855d6322d","config/mep-hvac-coordination.yaml":"8846ff1c5a93dec69a1c16c83a335cae2593b0bc913069e3e0aa14ca39bef660","config/model-package-links.yaml":"a641ef880db63af6a80b011f403f5c48db8dfa60d875b2259d124d4e94087586","config/model/envelope/ceiling.yaml":"79aab7c57c3c6eb0a33edd031b199fc6e7f46f0dd437ffd16268ee2ba8def0e7","config/model/envelope/finish-defaults.yaml":"622ce6580a6db367557f915aaccd1ab0a951aa266dc8ab9bd77d33f3bb8123ef","config/model/envelope/floor-zones.yaml":"4f1bba582886827880f20c9f034a45c059f73b074eb9ac028c7fa97b8f1da243","config/model/envelope/openings.yaml":"93b8112852e812e0f8cbb4c15bc0286bdb3c84dfabe6aff71155d3c55de5de11","config/plumbing.yaml":"26d16e86c1134af963efc23bbd724e7092ef1a2967db8febebd5aafc55a55dac","schedule/phase-1/control.yaml":"31cc18a4cbed21bdd88f2447493f4e6d463524ba873823f1b6201f7c1ad048b6","schedule/phase-2/control.yaml":"bce78eb84b914f40bc5a97049fa7aee98e3ceb5de10848e022b586f082d3fdc6","schedule/phase-3/control.yaml":"fdda696d95d769bbaf6420617bb90e40053f20d1834263769c6f6ab72acc7d62","schedule/phase-scope.yaml":"ab1f4996c9a7f0f4704d2a8c3a4fb175f72927ee0428d7c387c80f680dfcffbc","schedule/roadmap.yaml":"e0203255eae42123aa20e2faa8354636b889274cfd8d06e11858ac0674827409"} -->
# 项目进度与阶段 Checkpoint

> 自动生成：请勿直接编辑。维护源为各阶段 control.yaml、roadmap.yaml、phase-scope.yaml、model-package-links.yaml、验收标准和已关联项目配置。  
> 项目数据指纹：`sha256:536aad193a8905b50027562e589fedc9961815a8de554efb465d6a656653e8d1`（19 个输入文件）  
> 当前未决断构件：29 个（每个都带 blocker，可读视图跑 npm run docs:generate-pending-view）。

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
| [config/acceptance.yaml](../config/acceptance.yaml) | `3fd00e266a9e86e0a35bb3dfc415b7bce489bd6d1ec20516ef6c37608471464b` |
| [config/decision-gates.yaml](../config/decision-gates.yaml) | `4ad568bafeacc3811fe261608171b759f21585bdfe841c05a92d902c453051bb` |
| [config/electrical-topology.yaml](../config/electrical-topology.yaml) | `7925c77182ef8ee1908f5830765840abe38457f4b44e12022ce3d6b40f3b118c` |
| [config/electrical.yaml](../config/electrical.yaml) | `6b8ee07d8ea7d6c9fa85dcdbe9bc5eae5ab1fad98f6beebe523259eadd605364` |
| [config/house.yaml](../config/house.yaml) | `cb6d56d6297f3fbd0ba9231a9e843f834833c3dce30cd98d55759115f2413b69` |
| [config/hvac.yaml](../config/hvac.yaml) | `867a06deba0981560844cbf6bcc03a3a8debae303821e34b29a63774d8e7139e` |
| [config/layout/model-geometry.yaml](../config/layout/model-geometry.yaml) | `92083c7ddb27712e09cdb1bee75b9f9b86305a39907236c72c33273855d6322d` |
| [config/mep-hvac-coordination.yaml](../config/mep-hvac-coordination.yaml) | `8846ff1c5a93dec69a1c16c83a335cae2593b0bc913069e3e0aa14ca39bef660` |
| [config/model-package-links.yaml](../config/model-package-links.yaml) | `a641ef880db63af6a80b011f403f5c48db8dfa60d875b2259d124d4e94087586` |
| [config/model/envelope/ceiling.yaml](../config/model/envelope/ceiling.yaml) | `79aab7c57c3c6eb0a33edd031b199fc6e7f46f0dd437ffd16268ee2ba8def0e7` |
| [config/model/envelope/finish-defaults.yaml](../config/model/envelope/finish-defaults.yaml) | `622ce6580a6db367557f915aaccd1ab0a951aa266dc8ab9bd77d33f3bb8123ef` |
| [config/model/envelope/floor-zones.yaml](../config/model/envelope/floor-zones.yaml) | `4f1bba582886827880f20c9f034a45c059f73b074eb9ac028c7fa97b8f1da243` |
| [config/model/envelope/openings.yaml](../config/model/envelope/openings.yaml) | `93b8112852e812e0f8cbb4c15bc0286bdb3c84dfabe6aff71155d3c55de5de11` |
| [config/plumbing.yaml](../config/plumbing.yaml) | `26d16e86c1134af963efc23bbd724e7092ef1a2967db8febebd5aafc55a55dac` |
| [schedule/phase-1/control.yaml](../schedule/phase-1/control.yaml) | `31cc18a4cbed21bdd88f2447493f4e6d463524ba873823f1b6201f7c1ad048b6` |
| [schedule/phase-2/control.yaml](../schedule/phase-2/control.yaml) | `bce78eb84b914f40bc5a97049fa7aee98e3ceb5de10848e022b586f082d3fdc6` |
| [schedule/phase-3/control.yaml](../schedule/phase-3/control.yaml) | `fdda696d95d769bbaf6420617bb90e40053f20d1834263769c6f6ab72acc7d62` |
| [schedule/phase-scope.yaml](../schedule/phase-scope.yaml) | `ab1f4996c9a7f0f4704d2a8c3a4fb175f72927ee0428d7c387c80f680dfcffbc` |
| [schedule/roadmap.yaml](../schedule/roadmap.yaml) | `e0203255eae42123aa20e2faa8354636b889274cfd8d06e11858ac0674827409` |

任何输入源变化都会使此清单的输入指纹变化；验证器会报告旧视图及变化文件。已通过的现场检查还会比较自身记录的项目数据指纹和验收标准指纹，变化后转为 stale 并阻止付款放行。
