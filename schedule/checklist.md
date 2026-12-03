<!-- schedule-input-snapshot:{"config/acceptance.yaml":"212cc122e52879998b03907eab18b3d33d0a5970dbc75128bcbcd3c9d65d5faf","config/decision-gates.yaml":"ae4f71f2e9860b244f9feddf7f34f0b48ecbb68707f028d2139fc662b6cc63d7","config/electrical-topology.yaml":"a14a2cf93340a763468ba00212efeed9a7c899cf55697be7822ca231ec9e1181","config/electrical.yaml":"e20e1d27d406dad2c85ecc5828ab5db118337d4c87fe5b729ddfdcf4bbd0e0dd","config/house.yaml":"f29f0e06d17674aefac1905b9963734a50a1494fcdde60f9c91356f58cd18c25","config/hvac.yaml":"9b73bf283c4a467072920a6f4672dc84851f0a90b4fa296e8f7ae58ab9b5489e","config/layout/model-geometry.yaml":"121cf445059b540da8ac42e5b55ec55549a57ee610127c77ddcbeb0a21515fb4","config/mep-hvac-coordination.yaml":"8ae5427b682c56c4df42c5ce9bcfdcce350da881efbd6a73709799bff386b479","config/model-package-links.yaml":"edb84e3f55a6bca48c72580fdf0ded2b6ea2c9aa73c7e1396b98a5fb89bfe63e","config/model/envelope/ceiling.yaml":"a059d9857cae7cd44392dd400de99a81e9420aea866ac17c2a8746ac6a473a28","config/model/envelope/finish-defaults.yaml":"cfb08b4fefefc71aa1525c5172cc28596b855bc6b95eb576302512314a942b4d","config/model/envelope/floor-zones.yaml":"80ede240baddbfcfc95fc81e3f67daa528bde332a4f360042270cbdb41de0a09","config/model/envelope/openings.yaml":"51fde13891a55c9053369c9778404c25114d5e2f3cd4c8b6c37d16a7f1ef40b7","config/plumbing.yaml":"6bdd255d68589f7066b4f5af75c337fd6b41298bb38b4821c9947db8ac1796d8","schedule/phase-1/control.yaml":"f5eefc3e12f61dbaae0334c9b7d8e4423382152b49eea3f6f4c74a17eb2d0790","schedule/phase-2/control.yaml":"bce78eb84b914f40bc5a97049fa7aee98e3ceb5de10848e022b586f082d3fdc6","schedule/phase-3/control.yaml":"fdda696d95d769bbaf6420617bb90e40053f20d1834263769c6f6ab72acc7d62","schedule/phase-scope.yaml":"f72db1d233ebede852bfc2126973633d53157201228d634e2e576fd73cda3149","schedule/roadmap.yaml":"e0203255eae42123aa20e2faa8354636b889274cfd8d06e11858ac0674827409"} -->
# 项目进度与阶段 Checkpoint

> 自动生成：请勿直接编辑。维护源为各阶段 control.yaml、roadmap.yaml、phase-scope.yaml、model-package-links.yaml、验收标准和已关联项目配置。  
> 项目数据指纹：`sha256:d6ed1216d89f54973ee2524a267aac5415f2892c0657b344a3033826ca0d84e3`（19 个输入文件）  
> 当前未决断构件：39 个（每个都带 blocker，可读视图跑 npm run docs:generate-pending-view）。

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
| [config/electrical-topology.yaml](../config/electrical-topology.yaml) | `a14a2cf93340a763468ba00212efeed9a7c899cf55697be7822ca231ec9e1181` |
| [config/electrical.yaml](../config/electrical.yaml) | `e20e1d27d406dad2c85ecc5828ab5db118337d4c87fe5b729ddfdcf4bbd0e0dd` |
| [config/house.yaml](../config/house.yaml) | `f29f0e06d17674aefac1905b9963734a50a1494fcdde60f9c91356f58cd18c25` |
| [config/hvac.yaml](../config/hvac.yaml) | `9b73bf283c4a467072920a6f4672dc84851f0a90b4fa296e8f7ae58ab9b5489e` |
| [config/layout/model-geometry.yaml](../config/layout/model-geometry.yaml) | `121cf445059b540da8ac42e5b55ec55549a57ee610127c77ddcbeb0a21515fb4` |
| [config/mep-hvac-coordination.yaml](../config/mep-hvac-coordination.yaml) | `8ae5427b682c56c4df42c5ce9bcfdcce350da881efbd6a73709799bff386b479` |
| [config/model-package-links.yaml](../config/model-package-links.yaml) | `edb84e3f55a6bca48c72580fdf0ded2b6ea2c9aa73c7e1396b98a5fb89bfe63e` |
| [config/model/envelope/ceiling.yaml](../config/model/envelope/ceiling.yaml) | `a059d9857cae7cd44392dd400de99a81e9420aea866ac17c2a8746ac6a473a28` |
| [config/model/envelope/finish-defaults.yaml](../config/model/envelope/finish-defaults.yaml) | `cfb08b4fefefc71aa1525c5172cc28596b855bc6b95eb576302512314a942b4d` |
| [config/model/envelope/floor-zones.yaml](../config/model/envelope/floor-zones.yaml) | `80ede240baddbfcfc95fc81e3f67daa528bde332a4f360042270cbdb41de0a09` |
| [config/model/envelope/openings.yaml](../config/model/envelope/openings.yaml) | `51fde13891a55c9053369c9778404c25114d5e2f3cd4c8b6c37d16a7f1ef40b7` |
| [config/plumbing.yaml](../config/plumbing.yaml) | `6bdd255d68589f7066b4f5af75c337fd6b41298bb38b4821c9947db8ac1796d8` |
| [schedule/phase-1/control.yaml](../schedule/phase-1/control.yaml) | `f5eefc3e12f61dbaae0334c9b7d8e4423382152b49eea3f6f4c74a17eb2d0790` |
| [schedule/phase-2/control.yaml](../schedule/phase-2/control.yaml) | `bce78eb84b914f40bc5a97049fa7aee98e3ceb5de10848e022b586f082d3fdc6` |
| [schedule/phase-3/control.yaml](../schedule/phase-3/control.yaml) | `fdda696d95d769bbaf6420617bb90e40053f20d1834263769c6f6ab72acc7d62` |
| [schedule/phase-scope.yaml](../schedule/phase-scope.yaml) | `f72db1d233ebede852bfc2126973633d53157201228d634e2e576fd73cda3149` |
| [schedule/roadmap.yaml](../schedule/roadmap.yaml) | `e0203255eae42123aa20e2faa8354636b889274cfd8d06e11858ac0674827409` |

任何输入源变化都会使此清单的输入指纹变化；验证器会报告旧视图及变化文件。已通过的现场检查还会比较自身记录的项目数据指纹和验收标准指纹，变化后转为 stale 并阻止付款放行。
