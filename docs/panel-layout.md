# 全屋面板排版图（配置派生）

> 高度口径：面板高度按房间家具定（各点位 h 取自 `config/electrical.yaml` 声明，不强制全屋统一；本表由生成器派生，不手改）。
> 生成命令：`node --import tsx scripts/docs/generate-panel-layout.ts`（2026-12-14 业主裁定 权衡 8 / CROSS-02）。
> 数据源：`config/electrical.yaml`（点位声明与 h）、`config/electrical-topology.yaml`（回路/控制组）、`config/layout/model-geometry.yaml`（房间名与墙材质）、`config/house.yaml`（挂载宿主）、`config/materials.yaml` 室内门外观色。点位平面位置走 `shared/point-placement.ts` 单一解算，回路走 `shared/point-circuits.ts` 单一派生。
> 范围：面板点位 93 个（socket / floor_socket / switch / switch_2way / network / ac_controller / strong_panel / weak_panel）；全屋点位总数 125（其余 32 个为灯具、起夜灯、感应器，另见 docs/dressing-map.md）。
> 面板采购色值：`#f2ede2`（门扇奶白，2026-12-14 业主裁定 CROSS-02，交底前实物对色）。

## 主卧（`master_bedroom`）

| 点位 id | 类型 | 面板/键数 | 安装位置 | 解算 (x, z) | 高度 h (m) | 所属回路 | 控制组 / 角色 | 所在墙材质 | 采购色值 | 备注 |
|---|---|---|---|---|---|---|---|---|---|---|
| sock_master_bed_l | 插座 | 2 位 | w_mb_east west 面 along=0.622 face_offset=-0.06 | (4.2204, 5.852) | 0.75 | ordinary_power_master | — | 剪力墙/inferred | `#f2ede2` | 方案A 北侧床头插座：DEC-2026-09-08-R1 z=6.245→6.202，与 switch_master_bed_north（z=6.288）组成暖白哑光一体双联框，围… |
| switch_master_bed_north | 双控开关 | 1 位 | w_mb_east west 面 along=0.708 face_offset=-0.06 | (4.2204, 5.938) | 0.75 | lighting_bedrooms | control_master_bed_door: 中途（一开多控） | 剪力墙/inferred | `#f2ede2` | DEC-2026-09-08-R1 北侧床头吸顶灯控制：z=6.288、h=0.75，与 sock_master_bed_l（z=6.202）组双联围绕北柜轴 6.245 居中 |
| switch_master_bed_l | 双控开关 | 1 位 | w_mb_east west 面 along=3.143 face_offset=-0.06 | (4.2204, 8.373) | 0.9 | lighting_bedrooms | control_master_bed_door: 两端（一开双控） | 剪力墙/inferred | `#f2ede2` | 方案A 南侧床头吸顶灯双控：与 sock_master_bed_r_head 组成暖白哑光一体双联框，模块中心距86mm、并集宽约172mm |
| switch_master_door | 双控开关 | 1 位 | w_mb_east west 面 along=0.2 face_offset=-0.06 | (4.2204, 5.43) | 1.3 | lighting_bedrooms | control_master_bed_door: 两端（一开双控） | 剪力墙/inferred | `#f2ede2` | 主卧灯光双控（门口） |
| switch_master_bay | 开关 | 1 位 | w_mb_east west 面 along=0.286 face_offset=-0.06 | (4.2204, 5.516) | 1.3 | — | — | 剪力墙/inferred | `#f2ede2` | 主卧 L 形上飘窗氛围灯独立智能调光开关 |
| sock_master_bath_exit_west | 插座 | 1 位 | w_mbath_south south 面 along=0.45 face_offset=0 | (0.6304, 2.655) | 0.3 | ordinary_power_master | — | 新隔墙/inferred | `#f2ede2` | 2026-12-14 业主裁定 PRIV-04：主卫出来的西侧墙体补 1 只通用插座 |
| sock_master_entry_north | 插座 | 1 位 | w_nw_south south 面 along=0.75 face_offset=-0.06 | (3.5255, 4.095) | 0.3 | ordinary_power_master | — | 实体墙（结构未声明） | `#f2ede2` | 2026-12-14 业主裁定 PRIV-04：主卧进门北侧墙体补 1 只通用插座 |
| sock_master_bed_r_head | 插座 | 2 位 | w_mb_east west 面 along=3.057 face_offset=-0.06 | (4.2204, 8.287) | 0.9 | ordinary_power_master | — | 剪力墙/inferred | `#f2ede2` | status=pending；方案A 南侧床头插座：与 switch_master_bed_l 组成暖白哑光一体双联框，模块中心距86mm、并集宽约172mm，五孔＋可换USB-C |
| ac_panel_master | 空调线控面板 | 1 位 | w_mb_east west 面 along=0.372 face_offset=-0.06 | (4.2204, 5.602) | 1.3 | — | — | 剪力墙/inferred | `#f2ede2` | 主卧空调线控器（DEC-2026-09-08-R1 全屋六房预留线控底盒+信号线管） |
| sock_master_ac | 插座 | 1 位 | 绝对定位声明 (2.8654, 4.82125) | (2.8654, 4.8213) | 2.6 | hvac_power_bedrooms | — | — | `#f2ede2` | 主卧空调内机电源 |
| net_master | 网口 | 2 位 | w_mb_east west 面 along=0.45 face_offset=-0.06 | (4.2204, 5.68) | 0.3 | — | — | 剪力墙/inferred | `#f2ede2` | 主卧网口（2026-12-16 业主裁定：弱电不走吊顶、全屋只有以太网口没有 AP 位 |
| switch_mbath_ambient | 开关 | 1 位 | w_mbath_south south 面 along=0.82 face_offset=0 | (1.0004, 2.655) | 1.3 | lighting_wet_zones | control_mbath_ambient: 单控 | 新隔墙/inferred | `#f2ede2` | 主卫干区独立环境灯开关 |
| sock_master_curtain | 插座 | 1 位 | 绝对定位声明 (4.05, 9.32) | (4.05, 9.32) | 2.1 | ordinary_power_master | — | — | `#f2ede2` | 主卧电动窗帘电源（DEC-2026-10-06-R2 移入窗帘盒（盒底 2.65m）藏电机 |

## 主卫（`master_bath`）

| 点位 id | 类型 | 面板/键数 | 安装位置 | 解算 (x, z) | 高度 h (m) | 所属回路 | 控制组 / 角色 | 所在墙材质 | 采购色值 | 备注 |
|---|---|---|---|---|---|---|---|---|---|---|
| sock_mbath_vanity | 插座 | 4 位 | w_mbath_east west 面 along=1.55 face_offset=0.04 | (2.6105, 1.28) | 0.95 | ordinary_power_mbath | — | 剪力墙/inferred | `#f2ede2` | status=pending；2026-12-04 迭代 mbath-mirror-full-width：镜柜加长成整片 z[1.05,2.55] 覆盖整条浴室柜上方，原沿位 2.32（z=2.05）落进镜柜投… |
| sock_mbath_toilet | 插座 | 1 位 | w_mbath_east west 面 along=1.02 face_offset=-0.06 | (2.7105, 0.75) | 0.3 | ordinary_power_mbath | — | 剪力墙/inferred | `#f2ede2` | status=pending；2026-12-04 迭代 mbath-toilet-south-shift：马桶南移 z 0.15→0.45，智能盖预留插座随至沿位 0.42→0.72（z=0.45），与给水 … |
| sock_mbath_batheheater | 插座 | 1 位 | 绝对定位声明 (1.3, 2.3) | (1.3, 2.3) | 2.5 | dedicated_bath_heater_mbath | — | — | `#f2ede2` | 主卫浴霸电源（DEC-2026-10-05-R3：原独立排气点位并入——设备锚点奥普 S2-Air 风暖 2750W+换气 49W+照明 24W 三合一，业主自购候选、京东自营国补… |
| heater_panel_mbath | 空调线控面板 | 1 位 | w_mbath_south north 面 along=2.02 face_offset=0 | (2.2004, 2.55) | 1.3 | — | — | 新隔墙/inferred | `#f2ede2` | 主卫浴霸线控面板（奥普 S2-Air 随机附带的有线触控面板 |

## 西北次卧（`bedroom_nw`）

| 点位 id | 类型 | 面板/键数 | 安装位置 | 解算 (x, z) | 高度 h (m) | 所属回路 | 控制组 / 角色 | 所在墙材质 | 采购色值 | 备注 |
|---|---|---|---|---|---|---|---|---|---|---|
| sock_child_bed | 插座 | 1 位 | w_mbath_east east 面 along=3.472 face_offset=-0.06 | (2.8405, 3.202) | 0.3 | ordinary_power_parent_child | — | 剪力墙/inferred | `#f2ede2` | 儿童房床南角通用插座：2026-12-16 业主裁定插座统一通用高度 0.3（业主不定制桌子，桌面按配方 0.75） |
| switch_child_bed | 双控开关 | 1 位 | w_mbath_east east 面 along=3.558 face_offset=-0.06 | (2.8405, 3.288) | 1.2 | lighting_bedrooms | control_child_light: 两端（一开双控） | 剪力墙/inferred | `#f2ede2` | 儿童房床头双控开关（control_child_light 床头端）：**2026-12-16 业主裁定推翻 2026-12-14「switch_child_bed 挪东墙」裁定*… |
| sock_child_bed_north | 插座 | 1 位 | w_mbath_east east 面 along=1.673 face_offset=-0.06 | (2.8405, 1.403) | 0.75 | ordinary_power_parent_child | — | 剪力墙/inferred | `#f2ede2` | 儿童房床头北侧插座（2026-12-17 业主裁定新增，床头两侧对称）：挂西墙 w_mbath_east 东脸 along 1.673，解算 (2.8405,1.403)，h=0.… |
| switch_child_bed_north | 双控开关 | 1 位 | w_mbath_east east 面 along=1.759 face_offset=-0.06 | (2.8405, 1.489) | 0.75 | lighting_bedrooms | control_child_light: 两端（一开双控） | 剪力墙/inferred | `#f2ede2` | 儿童房床头北侧双控开关（2026-12-17 业主裁定新增，control_child_light 升三地多控：门口 switch_child + 床南 switch_child_… |
| sock_child_desk | 插座 | 3 位 | w_mbath_east east 面 along=0.55 face_offset=-0.06 | (2.8405, 0.28) | 0.3 | ordinary_power_parent_child | — | 剪力墙/inferred | `#f2ede2` | 儿童房书桌位 3 位通用插座：2026-12-16 业主裁定插座统一通用高度 0.3（业主不定制桌子，桌面按配方 0.75），本点 h 1.1→0.3 |
| switch_child | 双控开关 | 1 位 | w_nw_south north 面 along=1.818 face_offset=-0.06 | (4.5935, 4.01) | 1.3 | lighting_bedrooms | control_child_light: 两端（一开双控） | 实体墙（结构未声明） | `#f2ede2` | 儿童房灯光开关：**2026-12-16 业主裁定推翻 2026-12-03「南墙双联再往门侧移 30mm（柜侧 188 / 门侧 70）」的落位**，双联整体贴门框侧 0.10m… |
| ac_panel_child | 空调线控面板 | 1 位 | w_nw_south north 面 along=1.904 face_offset=-0.06 | (4.6795, 4.01) | 1.3 | — | — | 实体墙（结构未声明） | `#f2ede2` | 儿童房空调线控器：**2026-12-16 业主裁定推翻 2026-12-03「整组再往门洞方向移 30mm（柜侧 188mm / 门侧 70mm）」落位**，随 switch_c… |
| sock_child_east | 插座 | 1 位 | w_gbath_west west 面 along=0.7925 face_offset=-0.06 | (5.7454, 2.15) | 0.3 | ordinary_power_parent_child | — | 实体墙（结构未声明） | `#f2ede2` | 儿童房东墙通用插座（2026-12-16 业主裁定新增）：挂 w_gbath_west 西脸 along 0.7925（原 2026-12-14 switch_child_bed … |
| sock_child_ac | 插座 | 1 位 | w_gbath_west west 面 along=2.09 face_offset=-0.06 | (5.7454, 3.4475) | 2.5 | hvac_power_bedrooms | — | 实体墙（结构未声明） | `#f2ede2` | status=pending；儿童房空调内机电源（南墙边吊内东端，随内机 2026-08-26 南移 |
| sock_child_curtain | 插座 | 1 位 | 绝对定位声明 (2.8355, 0.08) | (2.8355, 0.08) | 2.1 | ordinary_power_parent_child | — | — | `#f2ede2` | 儿童房电动窗帘预留电源（2026-12-15 业主裁定：儿童房加 25cm 窗帘盒并补电动窗帘预留电位，照 sock_living_curtain / sock_master_cu… |

## 客卫（`guest_bath`）

| 点位 id | 类型 | 面板/键数 | 安装位置 | 解算 (x, z) | 高度 h (m) | 所属回路 | 控制组 / 角色 | 所在墙材质 | 采购色值 | 备注 |
|---|---|---|---|---|---|---|---|---|---|---|
| sock_gbath_vanity | 插座 | 1 位 | w_gbath_east west 面 along=2.0625 | (7.293, 3.42) | 1 | ordinary_power_gbath | — | 实体墙（结构未声明） | `#f2ede2` | status=pending；2026-12-03 台盆移东墙南段后随迁 |
| sock_gbath_vanity_2 | 插座 | 2 位 | w_gbath_east west 面 along=2.5325 | (7.293, 3.89) | 1 | ordinary_power_gbath | — | 实体墙（结构未声明） | `#f2ede2` | status=pending；2026-12-03 台盆移东墙南段后随迁 |
| sock_gbath_batheheater | 插座 | 1 位 | 绝对定位声明 (6.3, 2.95) | (6.3, 2.95) | 2.5 | dedicated_bath_heater_gbath | — | — | `#f2ede2` | status=pending；客卫浴霸电源（DEC-2026-10-05-R3：原独立排气点位 (6.35,2.45) 并入且南移——原位在北侧淋浴区正上方，风暖不宜 |
| heater_panel_gbath | 空调线控面板 | 1 位 | w_gbath_west east 面 along=1.7225 face_offset=0 | (5.8154, 3.08) | 1.3 | — | — | 实体墙（结构未声明） | `#f2ede2` | 2026-12-17 业主裁定公卫浴霸五合一、控制面板放卫生间里：本点已在客卫内西墙干燥区 h1.30，维持不外移 |
| sock_gbath_toilet | 插座 | 1 位 | w_gbath_east west 面 along=1.6925 face_offset=-0.06 | (7.353, 3.05) | 0.3 | ordinary_power_gbath | — | 实体墙（结构未声明） | `#f2ede2` | status=pending；2026-12-07 业主最终裁定马桶南移0.02后，智能盖预留插座随至东墙沿位 1.6925（z=3.05），与给水 toilet_gbath（沿位1.4925/z=2.85）错… |

## 厨房（`kitchen`）

| 点位 id | 类型 | 面板/键数 | 安装位置 | 解算 (x, z) | 高度 h (m) | 所属回路 | 控制组 / 角色 | 所在墙材质 | 采购色值 | 备注 |
|---|---|---|---|---|---|---|---|---|---|---|
| sock_kitchen_counter_east | 插座 | 5 位 | w_ent_west west 面 along=3.3 face_offset=-0.06 | (10.9255, -0.85) | 1.15 | ordinary_power_kitchen | — | 实体墙（结构未声明） | `#f2ede2` | 2026-12-04 厨房东墙北区台面墙插：挂 w_ent_west 西脸 along=3.30（z=-0.85），h=1.15、count=5（4 位使用 + 1 位备用） |
| sock_kitchen_hood | 插座 | 1 位 | w_ent_west west 面 along=2.39 face_offset=-0.06 | (10.9255, 0.06) | 2.2 | ordinary_power_kitchen | — | 实体墙（结构未声明） | `#f2ede2` | status=pending；2026-12-05 迭代 kitchen-no-main-light：北移到烟机立管罩北侧——w_ent_west 西脸 along=2.39（z=0.06）、h=2.2、cou… |
| sock_kitchen_purifier | 插座 | 1 位 | 挂载 kitchen.cabinet_run_north_east north along=0.31 face_offset=-0.03 | (10.1905, -1.035) | 0.55 | ordinary_power_kitchen | — | 柜面挂载（kitchen.cabinet_run_north_east） | `#f2ede2` | status=pending；2026-12-14 业主裁定 PUB-08：RO 机身位置不动（世界 (10.1905,-0.865)），插座从东北柜西侧板北端（距机身约 0.8m）挪到机身那一段：候选挂 w_… |
| sock_kitchen_appliance_cabinet | 插座 | 3 位 | w_vrv_east east 面 along=0.345 face_offset=0.04 | (7.548, 1.02) | 1.25 | ordinary_power_kitchen | — | 实体墙（结构未声明） | `#f2ede2` | 2026-12-04 西墙电器柜改矮柜后，本点改为 w_vrv_east 东脸墙插：along=0.345、face_offset=0.04、h=1.25 |
| sock_kitchen_gas | 插座 | 1 位 | w_ent_west west 面 along=3.1 face_offset=-0.06 | (10.9255, -0.65) | 2.05 | dedicated_always_on | — | 实体墙（结构未声明） | `#f2ede2` | status=pending；2026-12-05 迭代 kitchen-no-main-light：高度 2.35→2.05，平面不动——w_ent_west 西脸 along=3.10，解算 (10.925… |
| sock_kitchen_oven | 插座 | 1 位 | 挂载 kitchen.cabinet_run_north_east west along=0.28 face_offset=-0.02 | (9.9005, -0.785) | 0.5 | dedicated_kitchen_oven | — | 柜面挂载（kitchen.cabinet_run_north_east） | `#f2ede2` | 2026-12-16 业主裁定 A 方案（烤箱搬到北墙第 4 站）：微蒸烤专用固定插座改挂烤箱柜东侧相邻东北柜西侧板（kitchen.cabinet_run_north_east … |
| switch_kitchen | 开关 | 2 键 | w_vrv_east east 面 along=0.53 face_offset=-0.06 | (7.448, 1.205) | 1.3 | lighting_wet_zones | control_kitchen_task: 单控；control_kitchen_ambient: 单控 | 实体墙（结构未声明） | `#f2ede2` | 厨房灯光开关，双开面板（count=2，**键序写死**）：键 1（上/左模块）= 任务层 `light_kitchen_soffit_1..3`（上飘窗底 3 盏明装可调角射灯） |
| sock_vrf_outdoor_a2 | 插座 | 1 位 | w_kit_west east 面 along=0.95 face_offset=-0.06 | (7.4405, -0.365) | 1.6 | hvac_power_outdoor_a2 | — | 实体墙（结构未声明） | `#f2ede2` | status=pending；2026-12-03 随外机 north_platform provisional (6.60,-0.8275) 更新：本取电点仍暂挂 w_kit_west 厨房侧脸，沿位 0.9… |
| sock_kitchen_dishwasher | 插座 | 1 位 | 挂载 kitchen.cabinet_run_north_oven west along=0.28 face_offset=-0.02 | (9.3005, -0.785) | 0.5 | dedicated_kitchen_dishwasher | — | 柜面挂载（kitchen.cabinet_run_north_oven） | `#f2ede2` | 2026-12-16 业主裁定 A 方案（烤箱搬到北墙第 4 站）：洗碗机固定插座改挂新烤箱柜 kitchen.cabinet_run_north_oven 西侧板（face we… |
| sock_kitchen_disposer | 插座 | 1 位 | 挂载 kitchen.cabinet_run_north_west east along=0.45 face_offset=-0.05 | (8.6505, -0.615) | 0.5 | ordinary_power_kitchen | — | 柜面挂载（kitchen.cabinet_run_north_west） | `#f2ede2` | status=pending；水槽柜内固定插座（2026-12-14 业主裁定：装垃圾处理器，水槽柜内补 1 只带开关五孔）：挂 kitchen.cabinet_run_north_west 东侧板（face … |
| sock_gbath_robot | 插座 | 1 位 | w_kit_north south 面 along=0.7 face_offset=0.04 | (8.1005, -1.085) | 0.35 | ordinary_power_kitchen | — | 实体墙（结构未声明） | `#f2ede2` | 扫地机器人基站插座（2026-12-16 业主质疑西墙位后改位）：原 w_kit_west 东脸 along=0.90（z=-0.415）、距基站约 0.95m 沿柜侧保护管绕远，… |

## 生活阳台（`balcony`）

| 点位 id | 类型 | 面板/键数 | 安装位置 | 解算 (x, z) | 高度 h (m) | 所属回路 | 控制组 / 角色 | 所在墙材质 | 采购色值 | 备注 |
|---|---|---|---|---|---|---|---|---|---|---|
| sock_balcony_washer | 插座 | 1 位 | w_balc_south north 面 along=1.1925 face_offset=0 | (6.993, 1.23) | 1 | dedicated_balcony_washer | — | 实体墙（结构未声明） | `#f2ede2` | status=pending；洗衣机插座 |
| sock_balcony_dryer | 插座 | 1 位 | w_balc_south north 面 along=0.3995 face_offset=0 | (6.2, 1.23) | 1 | dedicated_balcony_dryer | — | 实体墙（结构未声明） | `#f2ede2` | status=pending；烘干机插座 |
| sock_balcony_waterheater | 插座 | 1 位 | w_balc_west east 面 along=0.2 face_offset=0.04 | (5.9555, 0.04) | 1.55 | ordinary_power_kitchen | — | 实体墙（结构未声明） | `#f2ede2` | status=pending；燃气热水器插座 |

## 主走廊（`main_corridor`）

| 点位 id | 类型 | 面板/键数 | 安装位置 | 解算 (x, z) | 高度 h (m) | 所属回路 | 控制组 / 角色 | 所在墙材质 | 采购色值 | 备注 |
|---|---|---|---|---|---|---|---|---|---|---|
| ac_panel_living | 空调线控面板 | 1 位 | w_gbath_south_entry south 面 along=1.0886 face_offset=0.04 | (6.839, 4.195) | 1.3 | — | — | 实体墙（结构未声明） | `#f2ede2` | 客厅空调线控器（DEC-2026-09-08-R1 全屋六房预留线控底盒+信号线管 |
| ac_panel_dining | 空调线控面板 | 1 位 | w_gbath_south_entry south 面 along=1.1886 face_offset=0.04 | (6.939, 4.195) | 1.3 | — | — | 实体墙（结构未声明） | `#f2ede2` | 2026-12-17 业主裁定移走廊东侧与客厅线控并排（along 1.2196，h1.30），信号线随走廊吊顶至餐区内机，交底贴标「餐厅空调」与客厅区分 |
| switch_living_corridor | 双控开关 | 2 键 | w_gbath_south_entry south 面 along=1.4886 face_offset=0.04 | (7.239, 4.195) | 1.3 | lighting_living_dining | control_living_dome: 双控端点；control_living_downlights: 双控端点 | 实体墙（结构未声明） | `#f2ede2` | 客厅灯光双控（走廊侧 |
| switch_gbath_light | 开关 | 1 位 | w_gbath_south_entry south 面 along=1.5886 face_offset=0.04 | (7.339, 4.195) | 1.3 | lighting_wet_zones | control_gbath_ambient: 单控 | 实体墙（结构未声明） | `#f2ede2` | 2026-12-17 业主裁定补客卫门外开关：挂客卫南缘入口墙走廊侧（南脸）along 1.5196（解算约 (7.27,4.195)、h1.30），接走廊口面板组东端（ac_pa… |
| switch_corridor | 开关 | 1 位 | w_gbath_south_entry south 面 along=1.2886 face_offset=0.04 | (7.039, 4.195) | 1.3 | lighting_entry_base | control_corridor_downlight: 单控 | 实体墙（结构未声明） | `#f2ede2` | 走廊灯光开关（DEC-2026-09-08-R1：改挂 w_gbath_east_open_vanity 归位意图坐标 (7.20,4.10)——原挂 w_gbath_east 但… |
| sock_corridor_sensor_night | 插座 | 1 位 | w_st_north north 面 along=1.5 face_offset=0.04 | (5.7654, 5.41) | 0.3 | ordinary_power_living | — | 新隔墙/confirmed | `#f2ede2` | 2026-12-09 业主裁定：走廊带感应夜灯的插座，标准五孔（非 USB 款）1 位，取代原挂餐边高柜的起夜灯 night_corridor |
| switch_dining | 双控开关 | 1 位 | w_gbath_south_entry south 面 along=1.3886 face_offset=0.04 | (7.139, 4.195) | 1.3 | lighting_living_dining | control_dining: 双控端点 | 实体墙（结构未声明） | `#f2ede2` | 餐桌灯墙控开关（DEC-2026-09-08-R1：落实 light_dining_pendant 原注释'开关在餐桌旁墙上h1.3' |

## 书房（`study`）

| 点位 id | 类型 | 面板/键数 | 安装位置 | 解算 (x, z) | 高度 h (m) | 所属回路 | 控制组 / 角色 | 所在墙材质 | 采购色值 | 备注 |
|---|---|---|---|---|---|---|---|---|---|---|
| sock_parent_bed_r | 插座 | 1 位 | w_st_east west 面 along=2.222 face_offset=-0.06 | (7.2105, 7.732) | 0.7 | ordinary_power_parent_child | — | 实体墙（结构未声明） | `#f2ede2` | 2026-12-14 业主裁定 PRIV-12：『书桌下设备位（主机/盘位）』插座从书房西墙挪到书桌侧东墙 w_st_east 西脸、与书桌位 sock_parent_desk 同… |
| switch_parent_door | 开关 | 1 位 | w_st_north south 面 along=1.693 face_offset=-0.06 | (5.9584, 5.51) | 1.3 | lighting_bedrooms | control_parent_bed_door: 单控 | 新隔墙/confirmed | `#f2ede2` | 书房门口单控——2026-10-27 业主裁定删除 switch_parent_bed、双控改门口单控 |
| ac_panel_parent | 空调线控面板 | 1 位 | w_st_north south 面 along=1.607 face_offset=-0.06 | (5.8724, 5.51) | 1.3 | — | — | 新隔墙/confirmed | `#f2ede2` | 书房空调线控器（DEC-2026-09-08-R1 全屋六房预留线控底盒+信号线管）：2026-12-15 业主裁定改挂书房北墙 w_st_north 南脸、衣柜东端 300 开放… |
| sock_parent_desk | 插座 | 2 位 | w_st_east west 面 along=2.05 face_offset=-0.06 | (7.2105, 7.56) | 0.3 | ordinary_power_parent_child | — | 实体墙（结构未声明） | `#f2ede2` | 书房书桌位（2026-10-05 B5-A 改道后为书房书桌位电脑插座，DEC-2026-10-05-R13 |
| sock_parent_curtain | 插座 | 1 位 | 绝对定位声明 (4.3255, 9.3) | (4.3255, 9.3) | 2.1 | ordinary_power_parent_child | — | — | `#f2ede2` | 书房电动窗帘电源（DEC-2026-10-06-R2 移入窗帘盒（盒底 2.65m）藏电机 |
| sock_parent_ac | 插座 | 1 位 | 绝对定位声明 (6.6354, 6.2) | (6.6354, 6.2) | 2.5 | hvac_power_bedrooms | — | — | `#f2ede2` | 书房空调内机电源（北缘边吊内，随内机移动 |

## 客餐厅（`living_dining`）

| 点位 id | 类型 | 面板/键数 | 安装位置 | 解算 (x, z) | 高度 h (m) | 所属回路 | 控制组 / 角色 | 所在墙材质 | 采购色值 | 备注 |
|---|---|---|---|---|---|---|---|---|---|---|
| sock_living_tv | 插座 | 2 位 | w_st_east east 面 along=1.37 face_offset=-0.06 | (7.3155, 6.88) | 0.3 | ordinary_power_living | — | 实体墙（结构未声明） | `#f2ede2` | 客厅西墙中点通用插座2位（2026-12-17业主批准东西墙三段打散：原南端4位扎堆拆北/中/南三段各2位h0.30，家具挪动最多挡一段 |
| net_living | 网口 | 1 位 | w_st_east east 面 along=1.335 face_offset=-0.06 | (7.3155, 6.845) | 0.3 | — | — | 实体墙（结构未声明） | `#f2ede2` | 客厅西墙中点网口1个（2026-12-17业主批准三段打散并定网口只留2处：西墙中点1+东墙中点net_living_east保留2，西墙南点不留网口 |
| sock_living_west_north | 插座 | 2 位 | w_st_east east 面 along=0.4 face_offset=-0.06 | (7.3155, 5.91) | 0.3 | ordinary_power_living | — | 实体墙（结构未声明） | `#f2ede2` | 客厅西墙北点通用插座2位（2026-12-17三段打散新增：距墙北端0.40m，避过道转角 |
| sock_living_west_south | 插座 | 2 位 | w_st_east east 面 along=2.355 face_offset=-0.06 | (7.3155, 7.865) | 0.3 | ordinary_power_living | — | 实体墙（结构未声明） | `#f2ede2` | 客厅西墙南点通用插座2位（2026-12-17三段打散新增：距墙南端0.35m靠南窗墙垛，极少被厚柜封死 |
| sock_living_water | 插座 | 2 位 | w_be_west west 面 along=4.109 face_offset=-0.06 | (13.4304, 8.376) | 0.3 | ordinary_power_living | — | 实体墙（结构未声明） | `#f2ede2` | 客厅东墙南点通用插座2位（2026-12-17三段打散：自距南端0.829m挪至距南端0.30m紧贴南窗角、避开低柜背后，1位升2位 |
| sock_living_tv_east | 插座 | 2 位 | w_be_west west 面 along=3.4 face_offset=-0.06 | (13.4304, 7.667) | 0.3 | ordinary_power_living | — | 实体墙（结构未声明） | `#f2ede2` | 东墙电视专用低位五孔预留（2026-12-12 业主裁定：东墙可以留、成本不高）：w_be_west 为 200mm 实体隔墙（非玻璃幕墙、无 suppress），电视 A 形架 … |
| net_living_east | 网口 | 2 位 | w_be_west west 面 along=3.29 face_offset=-0.06 | (13.4304, 7.557) | 0.3 | — | — | 实体墙（结构未声明） | `#f2ede2` | 东墙电视网口预留（2026-12-12 业主裁定与 sock_living_tv_east 同批留）：w_be_west 实体隔墙客厅面，z≈7.56、h=0.30，电视架后方低位… |
| sock_fridge_living | 插座 | 1 位 | w_gbath_east east 面 along=0.9 face_offset=0.04 | (7.548, 2.2575) | 2.02 | dedicated_always_on | — | 实体墙（结构未声明） | `#f2ede2` | 冰箱专用插座·2026-12-10 业主裁定、2026-12-16 确认改放冰箱上方（推翻 h=0.5m 低位口径：低位落机身后、须前拉约 0.10m 才可插拔，且插头顶出 600… |
| sock_waterbar | 插座 | 3 位 | w_gbath_east east 面 along=2.4355 face_offset=0.04 | (7.548, 3.793) | 1.1 | ordinary_power_living | — | 实体墙（结构未声明） | `#f2ede2` | 2026-12-17 业主裁定餐边柜共4个插座：通用排3位+S1专线1位（原通用2位作废） |
| sock_waterbar_s1 | 插座 | 1 位 | w_gbath_east east 面 along=2.2635 face_offset=0.04 | (7.548, 3.621) | 1.1 | dedicated_waterbar_s1 | — | 实体墙（结构未声明） | `#f2ede2` | S1 即热饮水机专用插座（2026-12-05 走地整改批次 2 新增）：由 sock_waterbar 三位拆出，2026-12-17 随4插座并排整体南移，位于通用排北端相邻一… |
| sock_living_curtain | 插座 | 1 位 | 绝对定位声明 (13.3, 9.65) | (13.3, 9.65) | 2.6 | ordinary_power_living | — | — | `#f2ede2` | 电动窗帘电源（南墙窗帘盒内东端，藏电机 |
| sock_living_ac | 插座 | 1 位 | 绝对定位声明 (10, 4.75) | (10, 4.75) | 2.5 | hvac_power_living | — | — | `#f2ede2` | 客厅空调内机电源（北缘边吊内，随内机北移）（与 ac_living 内机中心 x=10.30 存在 0.30m 固有偏移，同边吊内贴机取电口径，与 sock_dining_ac 完… |
| sock_dining_ac | 插座 | 1 位 | 绝对定位声明 (8, 4.75) | (8, 4.75) | 2.5 | hvac_power_living | — | — | `#f2ede2` | status=pending；餐厅空调内机电源（业主 2026-10-05 确认成交配置为 42T2 |
| switch_living_entrance | 双控开关 | 2 键 | w_cent_south west 面 along=0.3 face_offset=-0.06 | (12.8255, 2.455) | 1.3 | lighting_living_dining | control_living_dome: 双控端点；control_living_downlights: 双控端点 | 剪力墙/inferred | `#f2ede2` | 客厅灯光双控（入户侧 |
| switch_dining_entry | 双控开关 | 1 位 | w_cent_south west 面 along=0.42 face_offset=-0.06 | (12.8255, 2.575) | 1.3 | lighting_living_dining | control_dining: 双控端点 | 剪力墙/inferred | `#f2ede2` | 入口侧餐灯双控开关（2026-12-16 业主裁定：客餐厅只有入户口和走廊口两个出入口，两个口的面板组都要能操作客餐厅全部的灯 |
| sock_kitchen_island_floor | 插座 | 2 位 | w_ent_west west 面 along=0.3 face_offset=-0.06 | (10.9255, 2.15) | 1.15 | ordinary_power_island | — | 实体墙（结构未声明） | `#f2ede2` | 2026-12-04 业主确认厨房零地插：本点由导台地插改为 w_ent_west 西脸墙插，along=0.30（z=2.15）、h=1.15、count=2 |
| panel_strong_entry_left | 强电箱 | 1 位 | w_ent_west west 面 along=0.44 face_offset=-0.06 | (10.9255, 2.01) | — | — | — | 实体墙（结构未声明） | `#f2ede2` | 强电箱：开发商预留嵌墙箱，箱门朝客餐厅（玄关过道墙客厅面） |
| panel_weak_entry_left | 弱电箱 | 1 位 | w_ent_west west 面 along=0.44 face_offset=-0.06 | (10.9255, 2.01) | — | — | — | 实体墙（结构未声明） | `#f2ede2` | 弱电箱：开发商预留嵌墙箱，箱门朝客餐厅（玄关过道墙客厅面） |
| sock_weakbox | 插座 | 1 位 | w_ent_west west 面 along=0.7 face_offset=-0.06 | (10.9255, 1.75) | 0.4 | dedicated_always_on | — | 实体墙（结构未声明） | `#f2ede2` | 弱电箱供电/服务位（DEC-2026-10-17-R20 补齐 |
| sock_foyer_sensor_night | 插座 | 1 位 | w_blk_north south 面 along=0.06 face_offset=0.04 | (11.0455, 2.61) | 0.3 | ordinary_power_living | — | 实体墙（结构未声明） | `#f2ede2` | 2026-12-09 业主裁定：玄关带感应夜灯的插座，标准五孔（非 USB 款）1 位，紧挨玄关矮柜西北角的短墙、入户门内侧 |
| sock_gateway | 插座 | 1 位 | 挂载 ld.island_cabinet_e east along=0.065 face_offset=-0.02 | (10.843, 1.6575) | 0.5 | dedicated_always_on | — | 柜面挂载（ld.island_cabinet_e） | `#f2ede2` | status=pending；厨房导台东端柜内取电位（2026-12-14 业主追加裁定 NET：网络设备拆开放）：**本点仅服务岛台东柜内的路由器** |
| net_gateway | 网口 | 1 位 | 挂载 ld.island_cabinet_e east along=0.16 face_offset=-0.02 | (10.843, 1.7525) | 0.5 | — | — | 柜面挂载（ld.island_cabinet_e） | `#f2ede2` | 厨房导台东端柜内网络点位（2026-12-14 业主追加裁定 NET：网络设备拆开放）：**本点为岛台路由器网络口** |
| sock_guest_door | 插座 | 2 位 | w_be_west west 面 along=2.08 face_offset=-0.06 | (13.4304, 6.347) | 0.3 | ordinary_power_living | — | 实体墙（结构未声明） | `#f2ede2` | 2026-12-09 业主裁定：原起夜 NP-3 客房门外灯 night_guest_door 改为普通五孔插座（非 USB 款），2026-12-17三段打散升为东墙北点2位，位… |
| night_living_mid | 插座 | 1 位 | 挂载 ld.entry_half_height_cabinet east along=1.36 face_offset=0.005 | (11.5904, 4.01) | 0.95 | ordinary_power_living | — | 柜面挂载（ld.entry_half_height_cabinet） | `#f2ede2` | 2026-12-06 随矮柜加深上移：本点仍为普通插座，不硬绑夜灯，插什么由业主日后定，坏了拔下来换、不动线 |

## 客房（`bedroom_se`）

| 点位 id | 类型 | 面板/键数 | 安装位置 | 解算 (x, z) | 高度 h (m) | 所属回路 | 控制组 / 角色 | 所在墙材质 | 采购色值 | 备注 |
|---|---|---|---|---|---|---|---|---|---|---|
| sock_study_desk | 插座 | 3 位 | w_be_west east 面 along=3.08 face_offset=-0.06 | (13.5104, 7.347) | 0.3 | ordinary_power_guest | — | 实体墙（结构未声明） | `#f2ede2` | 客房备用插座（2026-08-25 原书房桌面位 |
| sock_study_extra | 插座 | 1 位 | w_be_north south 面 along=1.1 face_offset=-0.06 | (13.9855, 4.3195) | 0.3 | ordinary_power_guest | — | 剪力墙/inferred | `#f2ede2` | 客房北墙备用插座（DEC-2026-09-08-R1 补声明 wall_side south |
| switch_study | 双控开关 | 1 位 | w_be_west east 面 along=1.263 face_offset=-0.06 | (13.5104, 5.53) | 1.3 | lighting_bedrooms | control_study_light: 两端（一开双控） | 实体墙（结构未声明） | `#f2ede2` | 客房灯光开关（2026-10-05 功能互换，id/位置不变） |
| ac_panel_study | 空调线控面板 | 1 位 | w_be_west east 面 along=1.383 face_offset=-0.06 | (13.5104, 5.65) | 1.3 | — | — | 实体墙（结构未声明） | `#f2ede2` | 客房空调线控器（DEC-2026-09-08-R1 全屋六房预留线控底盒+信号线管）：与 switch_study（z=5.530）组 0.12m 间距双联，距 d_bese 完成… |
| sock_study_curtain | 插座 | 1 位 | 绝对定位声明 (13.9539, 8.456) | (13.9539, 8.456) | 2.1 | ordinary_power_guest | — | — | `#f2ede2` | 客房电动窗帘电源（DEC-2026-10-06-R2 移入窗帘盒（盒底 2.65m）藏电机 |
| sock_study_ac | 插座 | 1 位 | 绝对定位声明 (13.8, 4.95) | (13.8, 4.95) | 2.5 | hvac_power_bedrooms | — | — | `#f2ede2` | 客房空调内机电源（北墙边吊内，随内机北移 |
| sock_guest_bed_l | 插座 | 1 位 | w_east_upper west 面 along=3.256 face_offset=-0.06 | (16.3905, 5.42) | 0.75 | ordinary_power_guest | — | 剪力墙/inferred | `#f2ede2` | status=pending；客房床头插座·北侧（2026-10-05 R15 新增 |
| sock_guest_bed_r | 插座 | 1 位 | w_east_upper west 面 along=0.973 face_offset=-0.06 | (16.3905, 7.703) | 0.75 | ordinary_power_guest | — | 剪力墙/inferred | `#f2ede2` | status=pending；客房床头插座·南侧（2026-10-05 R15 新增 |
| switch_guest_bed | 双控开关 | 1 位 | w_east_upper west 面 along=1.059 face_offset=-0.06 | (16.3905, 7.617) | 0.75 | lighting_bedrooms | control_study_light: 两端（一开双控） | 剪力墙/inferred | `#f2ede2` | 客房床头双控（DEC-2026-10-05-R15 新增）：与门边 switch_study 组双控控制客房吸顶灯 light_study_dome |
| switch_guest_bed_n | 双控开关 | 1 位 | w_east_upper west 面 along=3.17 face_offset=-0.06 | (16.3905, 5.506) | 0.75 | lighting_bedrooms | control_study_light: 中途（一开多控） | 剪力墙/inferred | `#f2ede2` | 客房床头双控·北侧（2026-12-10 床边对称性核查新增，业主「每张床两边都应该有相同的灯控」）：床 AABB z[5.62,7.42]，本点 z=5.506=北插座 z=5.… |
