<!-- schedule-input-snapshot:{"config/acceptance.yaml":"88200c3ff68325c3c805ccf09ff911081c374647d3a8c3874c39084978c3f84c","config/decision-gates.yaml":"4ad568bafeacc3811fe261608171b759f21585bdfe841c05a92d902c453051bb","config/electrical-topology.yaml":"dee5c5fdb168efaca76974a396e1656399af63e4065e9a3c6a706e6ce10fcc16","config/electrical.yaml":"7d299376d5f22201ebadf45972c56dfb5bdb7f0e0e8c28bf170ac99544963cb7","config/house.yaml":"b3a579250d5f07900c66cbb820a92dc1f12d1147dd59ef79dc6d694b4899bffb","config/hvac.yaml":"24343f138f41008ee9e222d666743a11c557e3881a7bbc99b80a672bcb3e5ce5","config/layout/model-geometry.yaml":"882feada4d51f912a471cc5a03c5915be5dcfe8695899e6bbe23ab92a43f0e07","config/mep-hvac-coordination.yaml":"39d09972cee0898e6272613e662e4315245bda3540cbdb142d956434e9727868","config/model-package-links.yaml":"d0b431eb58e6d72a347dccfbce691c687d35d981dec4d7bc2de3df97524bafa0","config/model/envelope/ceiling.yaml":"fd64463c9b695e244ab72b720e0f9840fd59f286d2a67b0f882ae8fe51fd43d4","config/model/envelope/finish-defaults.yaml":"622ce6580a6db367557f915aaccd1ab0a951aa266dc8ab9bd77d33f3bb8123ef","config/model/envelope/floor-zones.yaml":"4f1bba582886827880f20c9f034a45c059f73b074eb9ac028c7fa97b8f1da243","config/model/envelope/openings.yaml":"f8262bef94eac5adb249dce1ecd71eafdfb34ada82be7d5c42603fef953b53d4","config/plumbing.yaml":"3140ad119e9185a39ed126c7ac9cdc5af671e00c80fbfdc92c96507f8ad1b3dc","schedule/phase-1/control.yaml":"a4aa2160a0264f402f890f0246757fb1ed33d770e9487f94ecef97ae5d045a98","schedule/phase-2/control.yaml":"bce78eb84b914f40bc5a97049fa7aee98e3ceb5de10848e022b586f082d3fdc6","schedule/phase-3/control.yaml":"fdda696d95d769bbaf6420617bb90e40053f20d1834263769c6f6ab72acc7d62","schedule/phase-scope.yaml":"bc44426ded44c704024ac6617b240d148b24845484e633155a7cecafb14e2775","schedule/roadmap.yaml":"e0203255eae42123aa20e2faa8354636b889274cfd8d06e11858ac0674827409"} -->
# 项目进度与阶段 Checkpoint

> 自动生成：请勿直接编辑。维护源为各阶段 control.yaml、roadmap.yaml、phase-scope.yaml、model-package-links.yaml、验收标准和已关联项目配置。  
> 项目数据指纹：`sha256:226c5e91ebfd2c41d93d51383f9ae5b91924abbab6ac56bcf5b4f566c3c0b364`（19 个输入文件）  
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
| [config/acceptance.yaml](../config/acceptance.yaml) | `88200c3ff68325c3c805ccf09ff911081c374647d3a8c3874c39084978c3f84c` |
| [config/decision-gates.yaml](../config/decision-gates.yaml) | `4ad568bafeacc3811fe261608171b759f21585bdfe841c05a92d902c453051bb` |
| [config/electrical-topology.yaml](../config/electrical-topology.yaml) | `dee5c5fdb168efaca76974a396e1656399af63e4065e9a3c6a706e6ce10fcc16` |
| [config/electrical.yaml](../config/electrical.yaml) | `7d299376d5f22201ebadf45972c56dfb5bdb7f0e0e8c28bf170ac99544963cb7` |
| [config/house.yaml](../config/house.yaml) | `b3a579250d5f07900c66cbb820a92dc1f12d1147dd59ef79dc6d694b4899bffb` |
| [config/hvac.yaml](../config/hvac.yaml) | `24343f138f41008ee9e222d666743a11c557e3881a7bbc99b80a672bcb3e5ce5` |
| [config/layout/model-geometry.yaml](../config/layout/model-geometry.yaml) | `882feada4d51f912a471cc5a03c5915be5dcfe8695899e6bbe23ab92a43f0e07` |
| [config/mep-hvac-coordination.yaml](../config/mep-hvac-coordination.yaml) | `39d09972cee0898e6272613e662e4315245bda3540cbdb142d956434e9727868` |
| [config/model-package-links.yaml](../config/model-package-links.yaml) | `d0b431eb58e6d72a347dccfbce691c687d35d981dec4d7bc2de3df97524bafa0` |
| [config/model/envelope/ceiling.yaml](../config/model/envelope/ceiling.yaml) | `fd64463c9b695e244ab72b720e0f9840fd59f286d2a67b0f882ae8fe51fd43d4` |
| [config/model/envelope/finish-defaults.yaml](../config/model/envelope/finish-defaults.yaml) | `622ce6580a6db367557f915aaccd1ab0a951aa266dc8ab9bd77d33f3bb8123ef` |
| [config/model/envelope/floor-zones.yaml](../config/model/envelope/floor-zones.yaml) | `4f1bba582886827880f20c9f034a45c059f73b074eb9ac028c7fa97b8f1da243` |
| [config/model/envelope/openings.yaml](../config/model/envelope/openings.yaml) | `f8262bef94eac5adb249dce1ecd71eafdfb34ada82be7d5c42603fef953b53d4` |
| [config/plumbing.yaml](../config/plumbing.yaml) | `3140ad119e9185a39ed126c7ac9cdc5af671e00c80fbfdc92c96507f8ad1b3dc` |
| [schedule/phase-1/control.yaml](../schedule/phase-1/control.yaml) | `a4aa2160a0264f402f890f0246757fb1ed33d770e9487f94ecef97ae5d045a98` |
| [schedule/phase-2/control.yaml](../schedule/phase-2/control.yaml) | `bce78eb84b914f40bc5a97049fa7aee98e3ceb5de10848e022b586f082d3fdc6` |
| [schedule/phase-3/control.yaml](../schedule/phase-3/control.yaml) | `fdda696d95d769bbaf6420617bb90e40053f20d1834263769c6f6ab72acc7d62` |
| [schedule/phase-scope.yaml](../schedule/phase-scope.yaml) | `bc44426ded44c704024ac6617b240d148b24845484e633155a7cecafb14e2775` |
| [schedule/roadmap.yaml](../schedule/roadmap.yaml) | `e0203255eae42123aa20e2faa8354636b889274cfd8d06e11858ac0674827409` |

任何输入源变化都会使此清单的输入指纹变化；验证器会报告旧视图及变化文件。已通过的现场检查还会比较自身记录的项目数据指纹和验收标准指纹，变化后转为 stale 并阻止付款放行。
