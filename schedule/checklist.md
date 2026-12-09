<!-- schedule-input-snapshot:{"config/acceptance.yaml":"26cf5ebf0e16b8bb37b8307c64c398e7946a1b48480342ad74eacfcd19d897ba","config/decision-gates.yaml":"4ad568bafeacc3811fe261608171b759f21585bdfe841c05a92d902c453051bb","config/electrical-topology.yaml":"159e6949ba1b0cb0e7fbd6ffcaa28b13ec5324603cc05a530a0f4f37be9109c3","config/electrical.yaml":"a5e9fe20473f5ffc687c88b63043f230b0ea9329d45e85d2d961696c370ed2e8","config/house.yaml":"6497eef72c8e62b6dbd5149f14d0dc806d19d5bca9dc836301a3dab58893068f","config/hvac.yaml":"93a0d9234481bbe2bcbc95f2e514212d25cb00e3e636f8ced51f7894114b6323","config/layout/model-geometry.yaml":"ca90f4456df252c0e8db3bfc6229cecfdee4c205762f263524bdd5898735da38","config/mep-hvac-coordination.yaml":"1bb521d5377c55322322cd4adc4fc633a35f7ac7eea7f43ed42c75396cb9780c","config/model-package-links.yaml":"319cb28b2664cc443d9230f698ca612c348cf10de86e11055dbfccc0f7f4bd66","config/model/envelope/ceiling.yaml":"2c11255c0c19ba99977d307e38e12cc503bd6a41e5e86022203e3348e7fb529b","config/model/envelope/finish-defaults.yaml":"cfb08b4fefefc71aa1525c5172cc28596b855bc6b95eb576302512314a942b4d","config/model/envelope/floor-zones.yaml":"4f1bba582886827880f20c9f034a45c059f73b074eb9ac028c7fa97b8f1da243","config/model/envelope/openings.yaml":"1e109e20819cc7e0a4b51d88d2a079a692a6fd925caa54ab1b10c9044afd33e9","config/plumbing.yaml":"da194ee96559c7650de44e0fc85970c1d8ac6694e94f18ded35a1af0354ed7eb","schedule/phase-1/control.yaml":"393b6e350c02c0bcaab0859039b29223efaacb5070db6f4bff201dd4d42e9119","schedule/phase-2/control.yaml":"bce78eb84b914f40bc5a97049fa7aee98e3ceb5de10848e022b586f082d3fdc6","schedule/phase-3/control.yaml":"fdda696d95d769bbaf6420617bb90e40053f20d1834263769c6f6ab72acc7d62","schedule/phase-scope.yaml":"51314bb36ca6b35b8b152e0e1f6823fe29fb58d54913118510419186e8411b2b","schedule/roadmap.yaml":"e0203255eae42123aa20e2faa8354636b889274cfd8d06e11858ac0674827409"} -->
# 项目进度与阶段 Checkpoint

> 自动生成：请勿直接编辑。维护源为各阶段 control.yaml、roadmap.yaml、phase-scope.yaml、model-package-links.yaml、验收标准和已关联项目配置。  
> 项目数据指纹：`sha256:735b334067c0b03d90c670ac3c1a738ed17e7bee12221271121d22067b8eb6db`（19 个输入文件）  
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
| [config/acceptance.yaml](../config/acceptance.yaml) | `26cf5ebf0e16b8bb37b8307c64c398e7946a1b48480342ad74eacfcd19d897ba` |
| [config/decision-gates.yaml](../config/decision-gates.yaml) | `4ad568bafeacc3811fe261608171b759f21585bdfe841c05a92d902c453051bb` |
| [config/electrical-topology.yaml](../config/electrical-topology.yaml) | `159e6949ba1b0cb0e7fbd6ffcaa28b13ec5324603cc05a530a0f4f37be9109c3` |
| [config/electrical.yaml](../config/electrical.yaml) | `a5e9fe20473f5ffc687c88b63043f230b0ea9329d45e85d2d961696c370ed2e8` |
| [config/house.yaml](../config/house.yaml) | `6497eef72c8e62b6dbd5149f14d0dc806d19d5bca9dc836301a3dab58893068f` |
| [config/hvac.yaml](../config/hvac.yaml) | `93a0d9234481bbe2bcbc95f2e514212d25cb00e3e636f8ced51f7894114b6323` |
| [config/layout/model-geometry.yaml](../config/layout/model-geometry.yaml) | `ca90f4456df252c0e8db3bfc6229cecfdee4c205762f263524bdd5898735da38` |
| [config/mep-hvac-coordination.yaml](../config/mep-hvac-coordination.yaml) | `1bb521d5377c55322322cd4adc4fc633a35f7ac7eea7f43ed42c75396cb9780c` |
| [config/model-package-links.yaml](../config/model-package-links.yaml) | `319cb28b2664cc443d9230f698ca612c348cf10de86e11055dbfccc0f7f4bd66` |
| [config/model/envelope/ceiling.yaml](../config/model/envelope/ceiling.yaml) | `2c11255c0c19ba99977d307e38e12cc503bd6a41e5e86022203e3348e7fb529b` |
| [config/model/envelope/finish-defaults.yaml](../config/model/envelope/finish-defaults.yaml) | `cfb08b4fefefc71aa1525c5172cc28596b855bc6b95eb576302512314a942b4d` |
| [config/model/envelope/floor-zones.yaml](../config/model/envelope/floor-zones.yaml) | `4f1bba582886827880f20c9f034a45c059f73b074eb9ac028c7fa97b8f1da243` |
| [config/model/envelope/openings.yaml](../config/model/envelope/openings.yaml) | `1e109e20819cc7e0a4b51d88d2a079a692a6fd925caa54ab1b10c9044afd33e9` |
| [config/plumbing.yaml](../config/plumbing.yaml) | `da194ee96559c7650de44e0fc85970c1d8ac6694e94f18ded35a1af0354ed7eb` |
| [schedule/phase-1/control.yaml](../schedule/phase-1/control.yaml) | `393b6e350c02c0bcaab0859039b29223efaacb5070db6f4bff201dd4d42e9119` |
| [schedule/phase-2/control.yaml](../schedule/phase-2/control.yaml) | `bce78eb84b914f40bc5a97049fa7aee98e3ceb5de10848e022b586f082d3fdc6` |
| [schedule/phase-3/control.yaml](../schedule/phase-3/control.yaml) | `fdda696d95d769bbaf6420617bb90e40053f20d1834263769c6f6ab72acc7d62` |
| [schedule/phase-scope.yaml](../schedule/phase-scope.yaml) | `51314bb36ca6b35b8b152e0e1f6823fe29fb58d54913118510419186e8411b2b` |
| [schedule/roadmap.yaml](../schedule/roadmap.yaml) | `e0203255eae42123aa20e2faa8354636b889274cfd8d06e11858ac0674827409` |

任何输入源变化都会使此清单的输入指纹变化；验证器会报告旧视图及变化文件。已通过的现场检查还会比较自身记录的项目数据指纹和验收标准指纹，变化后转为 stale 并阻止付款放行。
