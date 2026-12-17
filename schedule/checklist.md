<!-- schedule-input-snapshot:{"config/acceptance.yaml":"e45c9f1882d1032914e53eb5d95465904cb39bc5b6b4562572071f8b669bf2a1","config/decision-gates.yaml":"4ad568bafeacc3811fe261608171b759f21585bdfe841c05a92d902c453051bb","config/electrical-topology.yaml":"3f3d13b759bde4eef76f4240e424215f81c70b39c6db45a4a1dd9aa8998d5c02","config/electrical.yaml":"4827095f90abca03e2279490af1d1c7439c967445d524f424935c8c156af5f79","config/house.yaml":"962a665dfd2c7158317637987e5afa6669609455b4b784f15bd1f112abc6c778","config/hvac.yaml":"aeb63be2b67a53c01bde63d1f828dabbf2278aba8bf6d85ae0b4e193105dd4d0","config/layout/model-geometry.yaml":"a440e70e47a693dc42ada812c416ba23a005017456a98a62bbe55085fa644db2","config/mep-hvac-coordination.yaml":"2a35ce676bafe39692c8e7bd629233028d4b1e0f4724e7bb85b0776aa0fe8bea","config/model-package-links.yaml":"9113d13dd23c028e8b3069a47ff3a215f51bf8e0ad3f0401e3da5d598ede8563","config/model/envelope/ceiling.yaml":"1f2dd577f5a88deb93ddd891a16383971f607d3a6b08778f9401231d875d007a","config/model/envelope/finish-defaults.yaml":"622ce6580a6db367557f915aaccd1ab0a951aa266dc8ab9bd77d33f3bb8123ef","config/model/envelope/floor-zones.yaml":"4f1bba582886827880f20c9f034a45c059f73b074eb9ac028c7fa97b8f1da243","config/model/envelope/openings.yaml":"fe0412bd28ee028d76bd89b78ac0037f928d20ad91a50d1bb5d3b7e81b5f602c","config/plumbing.yaml":"193d4d07dd5529e4e9abc36f48a3bc16231b9315866f8ecf177779297b6725a9","schedule/phase-1/control.yaml":"8c129bc2bd1dc69c971c88a590db9a9d17b28c9d1e86d8fbb55301a4a0d6b1b2","schedule/phase-2/control.yaml":"bce78eb84b914f40bc5a97049fa7aee98e3ceb5de10848e022b586f082d3fdc6","schedule/phase-3/control.yaml":"fdda696d95d769bbaf6420617bb90e40053f20d1834263769c6f6ab72acc7d62","schedule/phase-scope.yaml":"ab1f4996c9a7f0f4704d2a8c3a4fb175f72927ee0428d7c387c80f680dfcffbc","schedule/roadmap.yaml":"e0203255eae42123aa20e2faa8354636b889274cfd8d06e11858ac0674827409"} -->
# 项目进度与阶段 Checkpoint

> 自动生成：请勿直接编辑。维护源为各阶段 control.yaml、roadmap.yaml、phase-scope.yaml、model-package-links.yaml、验收标准和已关联项目配置。  
> 项目数据指纹：`sha256:580231a4684034f9ee0ae3decc63f1f3fbf0bf7fdde29385f16f24f38594b806`（19 个输入文件）  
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
| [config/acceptance.yaml](../config/acceptance.yaml) | `e45c9f1882d1032914e53eb5d95465904cb39bc5b6b4562572071f8b669bf2a1` |
| [config/decision-gates.yaml](../config/decision-gates.yaml) | `4ad568bafeacc3811fe261608171b759f21585bdfe841c05a92d902c453051bb` |
| [config/electrical-topology.yaml](../config/electrical-topology.yaml) | `3f3d13b759bde4eef76f4240e424215f81c70b39c6db45a4a1dd9aa8998d5c02` |
| [config/electrical.yaml](../config/electrical.yaml) | `4827095f90abca03e2279490af1d1c7439c967445d524f424935c8c156af5f79` |
| [config/house.yaml](../config/house.yaml) | `962a665dfd2c7158317637987e5afa6669609455b4b784f15bd1f112abc6c778` |
| [config/hvac.yaml](../config/hvac.yaml) | `aeb63be2b67a53c01bde63d1f828dabbf2278aba8bf6d85ae0b4e193105dd4d0` |
| [config/layout/model-geometry.yaml](../config/layout/model-geometry.yaml) | `a440e70e47a693dc42ada812c416ba23a005017456a98a62bbe55085fa644db2` |
| [config/mep-hvac-coordination.yaml](../config/mep-hvac-coordination.yaml) | `2a35ce676bafe39692c8e7bd629233028d4b1e0f4724e7bb85b0776aa0fe8bea` |
| [config/model-package-links.yaml](../config/model-package-links.yaml) | `9113d13dd23c028e8b3069a47ff3a215f51bf8e0ad3f0401e3da5d598ede8563` |
| [config/model/envelope/ceiling.yaml](../config/model/envelope/ceiling.yaml) | `1f2dd577f5a88deb93ddd891a16383971f607d3a6b08778f9401231d875d007a` |
| [config/model/envelope/finish-defaults.yaml](../config/model/envelope/finish-defaults.yaml) | `622ce6580a6db367557f915aaccd1ab0a951aa266dc8ab9bd77d33f3bb8123ef` |
| [config/model/envelope/floor-zones.yaml](../config/model/envelope/floor-zones.yaml) | `4f1bba582886827880f20c9f034a45c059f73b074eb9ac028c7fa97b8f1da243` |
| [config/model/envelope/openings.yaml](../config/model/envelope/openings.yaml) | `fe0412bd28ee028d76bd89b78ac0037f928d20ad91a50d1bb5d3b7e81b5f602c` |
| [config/plumbing.yaml](../config/plumbing.yaml) | `193d4d07dd5529e4e9abc36f48a3bc16231b9315866f8ecf177779297b6725a9` |
| [schedule/phase-1/control.yaml](../schedule/phase-1/control.yaml) | `8c129bc2bd1dc69c971c88a590db9a9d17b28c9d1e86d8fbb55301a4a0d6b1b2` |
| [schedule/phase-2/control.yaml](../schedule/phase-2/control.yaml) | `bce78eb84b914f40bc5a97049fa7aee98e3ceb5de10848e022b586f082d3fdc6` |
| [schedule/phase-3/control.yaml](../schedule/phase-3/control.yaml) | `fdda696d95d769bbaf6420617bb90e40053f20d1834263769c6f6ab72acc7d62` |
| [schedule/phase-scope.yaml](../schedule/phase-scope.yaml) | `ab1f4996c9a7f0f4704d2a8c3a4fb175f72927ee0428d7c387c80f680dfcffbc` |
| [schedule/roadmap.yaml](../schedule/roadmap.yaml) | `e0203255eae42123aa20e2faa8354636b889274cfd8d06e11858ac0674827409` |

任何输入源变化都会使此清单的输入指纹变化；验证器会报告旧视图及变化文件。已通过的现场检查还会比较自身记录的项目数据指纹和验收标准指纹，变化后转为 stale 并阻止付款放行。
