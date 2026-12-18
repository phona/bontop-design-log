<!-- schedule-input-snapshot:{"config/acceptance.yaml":"2b03eaa74db1328c1485697496b40ea2a1287b71d91b2e511419bf1a949bc985","config/decision-gates.yaml":"4ad568bafeacc3811fe261608171b759f21585bdfe841c05a92d902c453051bb","config/electrical-topology.yaml":"92ef9c11632d5f45dbf92916b17973512ee03cf9d81b6a091cbdeff354827c43","config/electrical.yaml":"2f824a96c488b9d87ab509bd5c8bdefd5522382b0cb0388b03483ab1e9d8e209","config/house.yaml":"5751db2ec6137b0c01aacbe9ee1a65d25080dd118a11cb48dde6021ad969a38a","config/hvac.yaml":"aeb63be2b67a53c01bde63d1f828dabbf2278aba8bf6d85ae0b4e193105dd4d0","config/layout/model-geometry.yaml":"aba79d08dcb17c656bca0b83b10b81b98aa6466b09df000d0ba1e7dbc1ebc706","config/mep-hvac-coordination.yaml":"5c4115d02993055728094922452fce302efc82e82f204aaf77e7d6564a3826b9","config/model-package-links.yaml":"18ba9ea93e581ece47ac6120a83441f424ed8b2ed0dfde457d7193bf88c8567b","config/model/envelope/ceiling.yaml":"4db3fbd69b9eaf6a6c05b5a0113751310839278472727cfed3ce221e363a682c","config/model/envelope/finish-defaults.yaml":"622ce6580a6db367557f915aaccd1ab0a951aa266dc8ab9bd77d33f3bb8123ef","config/model/envelope/floor-zones.yaml":"4f1bba582886827880f20c9f034a45c059f73b074eb9ac028c7fa97b8f1da243","config/model/envelope/openings.yaml":"7a37afd1acbcc0fbe273d1517f33df2ec55ae464c0846636a8f550cae8bf9c48","config/plumbing.yaml":"24bb5dc03809699f5815081f78295a70ed6f5fb1b9ffd74942c46efbf4dd6586","schedule/phase-1/control.yaml":"d87d822f043672d557716c1868eed4191fb0b345437ccff9bf65b093397c234b","schedule/phase-2/control.yaml":"bce78eb84b914f40bc5a97049fa7aee98e3ceb5de10848e022b586f082d3fdc6","schedule/phase-3/control.yaml":"fdda696d95d769bbaf6420617bb90e40053f20d1834263769c6f6ab72acc7d62","schedule/phase-scope.yaml":"239ac1e7a659051fb7d4b5f70c01236bde8b52c66f92408daa63e82fca084188","schedule/roadmap.yaml":"e0203255eae42123aa20e2faa8354636b889274cfd8d06e11858ac0674827409"} -->
# 项目进度与阶段 Checkpoint

> 自动生成：请勿直接编辑。维护源为各阶段 control.yaml、roadmap.yaml、phase-scope.yaml、model-package-links.yaml、验收标准和已关联项目配置。  
> 项目数据指纹：`sha256:e404ced0d5ab709706d50602ca95ad841fb34101374f58dea9de3f6f7f3ae357`（19 个输入文件）  
> 当前未决断构件：28 个（每个都带 blocker，可读视图跑 npm run docs:generate-pending-view）。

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
| [config/acceptance.yaml](../config/acceptance.yaml) | `2b03eaa74db1328c1485697496b40ea2a1287b71d91b2e511419bf1a949bc985` |
| [config/decision-gates.yaml](../config/decision-gates.yaml) | `4ad568bafeacc3811fe261608171b759f21585bdfe841c05a92d902c453051bb` |
| [config/electrical-topology.yaml](../config/electrical-topology.yaml) | `92ef9c11632d5f45dbf92916b17973512ee03cf9d81b6a091cbdeff354827c43` |
| [config/electrical.yaml](../config/electrical.yaml) | `2f824a96c488b9d87ab509bd5c8bdefd5522382b0cb0388b03483ab1e9d8e209` |
| [config/house.yaml](../config/house.yaml) | `5751db2ec6137b0c01aacbe9ee1a65d25080dd118a11cb48dde6021ad969a38a` |
| [config/hvac.yaml](../config/hvac.yaml) | `aeb63be2b67a53c01bde63d1f828dabbf2278aba8bf6d85ae0b4e193105dd4d0` |
| [config/layout/model-geometry.yaml](../config/layout/model-geometry.yaml) | `aba79d08dcb17c656bca0b83b10b81b98aa6466b09df000d0ba1e7dbc1ebc706` |
| [config/mep-hvac-coordination.yaml](../config/mep-hvac-coordination.yaml) | `5c4115d02993055728094922452fce302efc82e82f204aaf77e7d6564a3826b9` |
| [config/model-package-links.yaml](../config/model-package-links.yaml) | `18ba9ea93e581ece47ac6120a83441f424ed8b2ed0dfde457d7193bf88c8567b` |
| [config/model/envelope/ceiling.yaml](../config/model/envelope/ceiling.yaml) | `4db3fbd69b9eaf6a6c05b5a0113751310839278472727cfed3ce221e363a682c` |
| [config/model/envelope/finish-defaults.yaml](../config/model/envelope/finish-defaults.yaml) | `622ce6580a6db367557f915aaccd1ab0a951aa266dc8ab9bd77d33f3bb8123ef` |
| [config/model/envelope/floor-zones.yaml](../config/model/envelope/floor-zones.yaml) | `4f1bba582886827880f20c9f034a45c059f73b074eb9ac028c7fa97b8f1da243` |
| [config/model/envelope/openings.yaml](../config/model/envelope/openings.yaml) | `7a37afd1acbcc0fbe273d1517f33df2ec55ae464c0846636a8f550cae8bf9c48` |
| [config/plumbing.yaml](../config/plumbing.yaml) | `24bb5dc03809699f5815081f78295a70ed6f5fb1b9ffd74942c46efbf4dd6586` |
| [schedule/phase-1/control.yaml](../schedule/phase-1/control.yaml) | `d87d822f043672d557716c1868eed4191fb0b345437ccff9bf65b093397c234b` |
| [schedule/phase-2/control.yaml](../schedule/phase-2/control.yaml) | `bce78eb84b914f40bc5a97049fa7aee98e3ceb5de10848e022b586f082d3fdc6` |
| [schedule/phase-3/control.yaml](../schedule/phase-3/control.yaml) | `fdda696d95d769bbaf6420617bb90e40053f20d1834263769c6f6ab72acc7d62` |
| [schedule/phase-scope.yaml](../schedule/phase-scope.yaml) | `239ac1e7a659051fb7d4b5f70c01236bde8b52c66f92408daa63e82fca084188` |
| [schedule/roadmap.yaml](../schedule/roadmap.yaml) | `e0203255eae42123aa20e2faa8354636b889274cfd8d06e11858ac0674827409` |

任何输入源变化都会使此清单的输入指纹变化；验证器会报告旧视图及变化文件。已通过的现场检查还会比较自身记录的项目数据指纹和验收标准指纹，变化后转为 stale 并阻止付款放行。
