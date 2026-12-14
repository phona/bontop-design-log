# 装扮映射表（材质/家具/灯光的外观替换映射）

生成：2026-12-14，数据源：materials.yaml / house.yaml furnishings（摆位走 shared/furniture-placement 解算器）/ electrical.yaml（灯具位置走 shared/point-placement 解算器）/ electrical-topology.yaml（回路列，S3 起单一派生）/ hvac.yaml + mep-hvac-coordination.yaml（冷凝链家具锚点）/ config/model/envelope/（openings+floor-zones+ceiling+finish-defaults）/ environment.yaml / data/current-scheme.json

数据规模：house.yaml furnishings 共 112 件（与 `fact.furnishings_count` 对账）。

用法：渲染时按本表替换材质/家具/灯光外观；节点名即映射键。渲染线现状（2026-10-22 批 2 审阅修复）：Twinmotion/Blender 线已退场（其验收文档已删除，历史见 git），现行定妆走 Web 渲染线（app/ Three.js）；本表只保留与渲染器无关的映射数据与外观意图，§6 为现行回传流程。

## 1. 房间/地面材料 → 渲染材质替换建议

| 主题 | 当前选择 | 名称 | 品牌/型号 | 规格 | 渲染替换建议 |
|---|---|---|---|---|---|
| floor | floor_pbr_tile_612 | 600x1200木纹砖·步步高错缝（DEC-040 定案，2026-10-12 起不再是选型基准） | 马可波罗 / 快环同档 / 600×1200 浅暖橡木木纹砖（柔光/天鹅绒釉，型号待门店确认） | 600x1200mm | 底色 #d8bd93，木纹·直铺，条板 600x1200mm，光泽 soft |
| floor | bath_tile_cream_600x1200 | 两卫通铺奶白 600×1200 柔光砖（墙地同款） | KT（墙面同店报价候选，地面具体 SKU/色号待门店定） / 600×1200mm 奶白柔光（表面/防滑等级/色号待门店四问） | 600x1200mm | 底色 #e5e2db |
| floor | floor_tile_antislip_400 | 中性灰哑光防滑砖（主卫/阳台） | 马可波罗 / 快环同档 / 400x400 中性灰哑光防滑砖（防滑等级 R10+，型号待门店确认） | 400x400mm | 底色 #90949a |
| wall | wall_tile_01 | 白色釉面墙砖/窗台砖候选 | 东鹏 / 300x600 白色釉面砖 | 300x600mm | 底色 #f5f5f5 |
| wall | wall_tile_kt_600x1200_01 | KT 600×1200墙砖（厨卫报价候选） | KT / 600×1200mm（系列、型号、色号与表面未提供） | 600x1200mm | 底色 #e5e2db |
| skirting | wall_tile_01 | 白色釉面墙砖/窗台砖候选 | 东鹏 / 300x600 白色釉面砖 | 300x600mm | 底色 #f5f5f5 |
| paint | latex_paint_01 | 金装净味五合一 | 多乐士 / 18L 大桶（具体型号如 A750/A8188，到店确认） | 18L | 底色 #f7f5ef |
| cabinet | cabinet_board_01 | 多层实木板柜体 + PET 肤感柜门 | 本地全屋定制工厂 / 兔宝宝 / 千年舟 / ENF/E0 级多层实木 18mm | 18mm | 底色 #f2ede2，光泽 soft |
| countertop | quartz_stone_01 | 石英石台面 | 本地石材厂 / 赛凯隆 / 中迅 / 20mm 厚单色/小颗粒 | 20mm | 底色 #e8e6e0，光泽 glossy |
| interior_door | interior_door_01 | 实木复合免漆门 | 本地大厂 / 大自然 / 美心 / 2100x900mm，门套 260mm 内 | 2100x900mm | 底色 #f2ede2，光泽 soft |
| bathroom_door | bathroom_door_01 | 卫生间门（主卫口袋 / 客卫平开） | 本地门窗厂 / 佛山型材 / 主卫 0.79×2.45m 单扇实心吊轨口袋门；客卫按实测极窄平开 | 主卫口袋门 + 客卫平开门 | 底色 #f2ede2，光泽 soft |
| entry_door | entry_door_01 | 甲级防盗门 | 盼盼 / 王力 / 步阳（门店比价） / 2100x960mm，甲级，C 级锁芯 | 2100x960mm | 按实物选材替换 |
| curtain | curtain_01 | 雪尼尔遮光帘 + 幻影纱 + 铝百叶 | 本地窗帘市场 / 绍兴工厂直发 / 雪尼尔遮光布 + 幻影纱，2.0 倍褶皱 | 按米 | 底色 #e8e0d0 |
| sanitary | sanitary_toilet_01 | 惠达马桶 1021 | 惠达 / 1021 | 坑距待补 | 按实物选材替换 |
| lighting | lighting_01 | 全屋吸顶灯套餐 | 欧普 / 雷士 / 佛山照明 / 客厅大灯 + 餐厅灯 + 3 卧室 + 2 卫浴平板灯 + 阳台灯 | 套餐 | 按实物选材替换 |
| switch_socket | switch_socket_01 | 正泰 T5/NEW7M 无边框大板 | 正泰 / 五孔/单开/空调插座/USB 等，约 50 位 | 86 型 | 按实物选材替换 |
| hardware | hardware_01 | 门锁/合页/地漏/角阀/晾衣架/毛巾架套装 | 固特 / 卡贝 / 九牧五金 / 磁吸静音锁 + 不锈钢地漏 + 全铜角阀 + 晾衣架 | 全屋 | 按实物选材替换 |
| hvac | A2 | ⚠ materials.yaml 未找到 | | | |
| water_heater | gas_water_heater_01 | 16L 恒温强排燃气热水器 | 万家乐 / 万和 / 16L，二级能效，水气双调 | 16L | 按实物选材替换 |
| range_hood | range_hood_01 | 侧吸式大吸力油烟机 | 美的 / 华帝 / 侧吸，≥22m³/min，静压 ≥400Pa | 900mm | 按实物选材替换 |
| smart_home | smart_home_01 | 智能预留 B 级套装 | 米家 / Aqara / 易来 / 智能开关零线 + 网关 + 电动窗帘电源 + 人体传感器位 | 全屋 | 按实物选材替换 |
| bed | bed_180_01 | 1.8m 实木床 | 本地家具厂 / 源氏木语 / 1.8×2.0m 中浅胡桃木细框架 + 暖米灰软包床头 | 1800×2000mm | 按实物选材替换 |
| mattress | mattress_180_01 | 1.8m 独立袋装弹簧床垫 | 喜临门 / 雅兰 / 20-25cm 独立袋装弹簧 + 乳胶 | 1800×2000mm | 按实物选材替换 |
| wardrobe | wardrobe_240_01 | 2.4m 定制衣柜 | 本地全屋定制工厂 / 2.4×0.6×2.7m，平开门 | 2400×600×2700mm | 按实物选材替换 |
| wardrobe | wardrobe_180_01 | 1.8m 定制衣柜 | 本地全屋定制工厂 / 1.8×0.6×2.7m，平开门 | 1800×600×2700mm | 底色 #d8cbb2 |
| wardrobe | wardrobe_mb_full_height_custom_01 | 主卧通顶定制柜（issue #116，2026-11-13） | 本地全屋定制工厂 / 待核样 / 1380×565×2800mm，三扇平开门（约 0.46m/扇）朝西，柜身 2.50m + 顶封 0.30m 至 2.80m，上下分门；柜顶干净固定板，不藏冷凝水管 | 1380×565×2800mm | 按实物选材替换 |
| wardrobe | study_seasonal_wardrobe_170_01 | 1.7m 模块化季节后台柜（书房） | 本地全屋定制工厂 / 宜家 modular 系列 / 1.70×0.55×2.40m 模块化组合柜，换季收纳 | 1700×550×2400mm | 按实物选材替换 |
| dresser | light_midcentury_dresser_01 | 轻中古六抽矮柜（主卧南侧窗带） | 林氏家居 / 源氏木语 / 本地家具厂（按中古款筛选） / 1.40×0.48×0.85m 六抽屉细腿矮柜，中古木色（与梳妆桌同族） | 1400×480×850mm | 按实物选材替换 |
| sofa | sofa_3seat_01 | 直排现代中古沙发（深棕/黑棕仿皮，低矮简洁轮廓） | 林氏家居 / 源氏木语 / 本地家具厂（按中古款筛选） / 3.2m 直排三人位，细金属腿或矮木腿，无拉扣无弧形背 | 3200×900×750mm（坐高≤420mm） | 按实物选材替换 |
| dining_table | dining_table_01 | 1.4m 深胡桃色餐桌（木质视觉，造型简洁） | 本地家具厂 / 林氏家居 / 1.4×0.8m 深胡桃贴皮/板式台面 + 黑色金属或深木腿 | 1400×800×750mm | 按实物选材替换 |
| dining_chair | dining_chair_01 | 细腿软包餐椅（深棕仿皮） | 林氏家居 / 本地家具厂 / 细金属腿 + 低背软包，无拉扣 | 标准 | 按实物选材替换 |
| tv_stand | tv_stand_01 | 西墙电视背景柜墙（定制，DEC-029） | 本地全屋定制工厂 / 北段通顶 1.35m + TV 区低柜 2.1m，浅 PET 门 + 深胡桃开放格/背板 | 约 5 投影㎡（0.35-0.4m 深） | 底色 #8a6f52 |
| desk | desk_01 | 1.2m 书桌 | 本地家具厂 / 林氏家居 / 1.2×0.6×0.75m 板式/实木 | 1200×600×750mm | 底色 #b08d5e |
| chair | chair_01 | 人体工学椅 | 西昊 / 永艺 / 网布升降转椅 | 标准 | 底色 #3a3a3a |
| bookshelf | bookshelf_01 | 0.8m 书架 | 本地家具厂 / 林氏家居 / 0.8×0.3×1.8m 开放式 | 800×300×1800mm | 底色 #9c7b52 |
| shoe_cabinet | shoe_cabinet_01 | 玄关收纳组合（花园换鞋站+门内半高定制柜） | 成品鞋柜 / 本地全屋定制工厂（待选型） / 1.1m 可移动鞋柜+自立洞洞板；1.46×0.45×1.05m 双面矮柜+通顶长虹玻璃屏风 | 花园站为成品可移动；门内柜为暖白双面落地矮柜，南北胡桃木侧板，东脸三门、西脸三抽，柜底灯带取自柜上插座，柜上通顶竖纹超白长虹玻璃屏风 | 底色 #c4a882 |
| coffee_table | coffee_table_01 | 圆形/椭圆黑色茶几（轻巧造型） | 本地家具厂 / 林氏家居 / φ0.7-0.8m 圆形，黑色/深木色，细腿 | φ700-800×420mm | 底色 #2f2822 |
| gas_stove | gas_stove_01 | 5.0kW 嵌入式燃气灶 | 美的 / 华帝 / 双灶嵌入式，5.0kW | 760×450mm | 按实物选材替换 |
| dishwasher | dishwasher_01 | 嵌入式洗碗机 | 美的 / 海尔 / 8-13 套嵌入式 | 标准 | 按实物选材替换 |
| water_purifier | water_purifier_01 | RO 反渗透净水器 | 小米 / 美的 / 400-600G 厨下式 | 标准 | 按实物选材替换 |
| washer | washer_01 | 10kg 滚筒洗衣机 | 小天鹅 / 海尔 / 10kg 滚筒变频 | 标准 | 按实物选材替换 |
| dryer | dryer_01 | 9kg 热泵烘干机 | 小天鹅 / 海尔 / 9kg 热泵式 | 标准 | 按实物选材替换 |
| shower_enclosure | shower_enclosure_01 | 精度淋浴房 SY20 | 精度 / SY20（拉丝不锈钢，8mm） | 1套，2.8㎡ | 按实物选材替换 |
| robot_vacuum | robot_vacuum_narwal_jx_01 | 云鲸 JX 超薄上下水版 | 云鲸 / JX 超薄上下水版 YJCC034 | 基站410×433×280mm | 按实物选材替换 |

## 2. 家具体块清单 → 库家具替换参照

3D 场景中未声明 id 的家具节点名为 `furniture:{room}:{type}:{index}`，体块尺寸即下表 width×depth（米）。

| 房间 | 类型 | 数量 | 宽×深 (m) | 摆位 (x, z) / 朝向 |
|---|---|---|---|---|
| master_bedroom | bed_180 | 1 | 1.8×2 | (3.2654, 7.05) / 270° |
| master_bedroom | master_north_wall_wardrobe_950 | 1 | 1.449×0.6 | (2.351, 3.328) / 270°（解算） |
| master_bedroom | master_bedside_cabinet_350_north | 1 | 0.38×0.35 | (4.075, 5.895) / 0°（解算） |
| master_bedroom | master_dressing_cabinet_600 | 1 | 0.6×0.4 | (3.960, 8.330) / 270°（解算） |
| master_bedroom | master_dressing_table | 1 | 0.75×0.4 | (3.960, 8.855) / 270°（解算） |
| master_bedroom | dressing_stool | 1 | 0.37×0.37 | (3.960, 8.930) / 90°（解算） |
| master_bedroom | faucet | 1 | — | count-only（无家具体块，按实物补摆） |
| master_bedroom | mattress_180 | 1 | — | count-only（无家具体块，按实物补摆） |
| master_bedroom | curtain_set | 1 | — | count-only（无家具体块，按实物补摆） |
| master_bedroom | ceiling_light | 1 | — | count-only（无家具体块，按实物补摆） |
| bedroom_nw | bed_150 | 1 | 1.5×2 | (3.901, 2.150) / 90°（解算） |
| bedroom_nw | wardrobe_180 | 1 | 1.5×0.6 | (3.675, 3.710) / 0°（解算） |
| bedroom_nw | desk | 1 | 1.2×0.45 | (3.550, 0.375) / 0°（解算） |
| bedroom_nw | chair | 1 | 0.5×0.5 | (3.550, 0.875) / 180°（解算） |
| bedroom_nw | shelf | 1 | 0.8×0.4 | (4.976, 0.370) / 0°（解算） |
| bedroom_nw | mattress_150 | 1 | — | count-only（无家具体块，按实物补摆） |
| bedroom_nw | curtain_set | 1 | — | count-only（无家具体块，按实物补摆） |
| bedroom_nw | ceiling_light | 1 | — | count-only（无家具体块，按实物补摆） |
| bedroom_se | wardrobe_180 | 1 | 1.8×0.6 | (15.331, 4.619) / 180°（解算） |
| bedroom_se | bed_180 | 1 | 1.8×2 | (15.33, 6.52) / 270° |
| bedroom_se | mattress_180 | 1 | — | count-only（无家具体块，按实物补摆） |
| bedroom_se | curtain_set | 1 | — | count-only（无家具体块，按实物补摆） |
| bedroom_se | ceiling_light | 1 | — | count-only（无家具体块，按实物补摆） |
| study | desk | 1 | 1.2×0.6 | (6.910, 7.220) / 90°（解算） |
| study | chair | 1 | 0.5×0.5 | (6.311, 7.220) / 90°（解算） |
| study | study_seasonal_wardrobe_wall | 3 | 1.8×0.55 | (5.165, 5.785) / 0°（解算）；(4.540, 6.249) / 90°（解算）；(4.540, 7.300) / 90°（解算） |
| study | curtain_set | 1 | — | count-only（无家具体块，按实物补摆） |
| study | ceiling_light | 1 | — | count-only（无家具体块，按实物补摆） |
| living_dining | tv_display_cabinet | 1 | 1.35×0.35 | (7.5405, 6.225) / 270° |
| living_dining | plant_stand_legged | 1 | 0.45×0.35 | (7.6554, 8.215) / 90° |
| living_dining | low_chest_closed_105_niche | 1 | 1.2×0.4 | (8.790, 6.970) / 90°（解算） |
| living_dining | low_chest_closed_105 | 1 | 1.2×0.4 | (8.790, 8.170) / 90°（解算） |
| living_dining | table_lamp_small | 1 | 0.22×0.22 | (8.790, 7.275) / 0°（解算） |
| living_dining | wall_art_leaning | 1 | 0.5×0.13 | (8.790, 6.720) / 90°（解算） |
| living_dining | tv_65_mobile_stand | 1 | 1.45×0.65 | (12.75, 7.7) / 96° |
| living_dining | low_chest_closed_105_light | 1 | 1.05×0.4 | (13.1754, 9) / 90° |
| living_dining | floor_lamp | 1 | 0.32×0.32 | (13.02, 6.55) / 0° |
| living_dining | wall_art_vertical_east | 1 | 0.5×0.04 | (13.320, 6.550) / 90°（解算） |
| living_dining | wall_art_bw_floral | 1 | 0.5×0.11 | (13.278, 8.750) / 90°（解算） |
| living_dining | vase_monstera_glass | 1 | 0.36×0.28 | (13.175, 9.250) / 0°（解算） |
| living_dining | plant_fiddle | 1 | 0.5×0.5 | (11.905, 9.180) / 270°（解算） |
| living_dining | sofa_3seat | 1 | 2.65×0.95 | (9.585, 7.570) / 90°（解算） |
| living_dining | side_table | 1 | 0.5×0.5 | (10.434, 6.520) / 0°（解算） |
| living_dining | footstool_movable | 1 | 0.5×0.4 | (10.385, 8.520) / 0°（解算） |
| living_dining | entry_half_height_cabinet | 1 | 1.46×0.45 | (11.3604, 3.38) / 90° |
| living_dining | entry_pegboard_wall | 1 | 0.9×0.14 | (12.716, 3.315) / 90°（解算） |
| living_dining | entry_pegboard_slot_strip | 1 | 0.47×0.14 | (12.716, 2.630) / 90°（解算） |
| living_dining | cabinet_base | 3 | 1.06×0.465 | (9.753, 1.825) / 180°；(10.373, 1.825) / 180°；(10.663, 1.825) / 180° |
| living_dining | kitchen_countertop_bridge | 1 | 1.64×0.665 | (10.043, 1.925) / 0° |
| living_dining | stool_round | 2 | 0.34×0.34 | (9.620, 2.460)（解算）；(10.040, 2.460)（解算） |
| living_dining | dining_table_round | 1 | 1.35×1.35 | (9.863, 3.837)（解算） |
| living_dining | dining_chair | 6 | 0.45×0.45 | (9.463, 2.917) / 0°（解算）；(10.263, 2.917) / 0°（解算）；(10.783, 3.837) / 270°（解算）；(9.463, 4.768) / 180°（解算）；(10.263, 4.768) / 180°（解算）；(8.943, 3.837) / 90°（解算） |
| living_dining | fridge | 1 | 0.833×0.6 | (7.851, 2.117) / 270°（解算） |
| living_dining | waterbar_low_cabinet_800_preview | 1 | 1.5635×0.42 | (7.678, 3.316) / 90°（解算） |
| living_dining | mijia_instant_dispenser_s1_preview | 1 | 0.106×0.312 | (7.718, 2.771) / 90°（解算） |
| living_dining | coffee_machine_em450 | 1 | 0.22×0.285 | (7.618, 3.131) / 90°（解算） |
| living_dining | wall_art_leaning_dining | 1 | 0.5×0.13 | (7.598, 3.616) / 90°（解算） |
| living_dining | table_lamp_dining | 1 | 0.22×0.22 | (7.758, 4.036) / 0°（解算） |
| living_dining | vase_dining_table | 1 | 0.36×0.28 | (9.863, 3.837) / 0°（解算） |
| living_dining | curtain_set | 2 | — | count-only（无家具体块，按实物补摆） |
| living_dining | ceiling_light | 2 | — | count-only（无家具体块，按实物补摆） |
| living_dining | clothes_drying_rack_folding | 1 | — | count-only（无家具体块，按实物补摆） |
| kitchen | kitchen_cabinet_run | 5 | 1.28×0.6 | (8.060, -0.865) / 0°（解算）；(10.120, -0.865) / 0°（解算）；(10.605, -0.375) / 90°（解算）；(10.605, 0.393) / 90°（解算）；(7.683, 1.020) / 270°（解算） |
| kitchen | kitchen_countertop_bridge | 1 | 0.6×0.6 | (8.980, -0.865) / 0°（解算） |
| kitchen | dishwasher | 1 | 0.6×0.6 | (8.980, -0.885) / 0°（解算） |
| kitchen | cabinet_base | 2 | 0.35×0.35 | (10.691, -0.950) / 270°（解算）；(10.691, -0.325) / 270°（解算） |
| kitchen | gas_stove | 1 | 0.75×0.6 | (10.625, 0.365) / 90°（解算） |
| kitchen | range_hood | 1 | 0.896×0.353 | (10.689, 0.365) / 90°（解算） |
| kitchen | flue_shaft | 1 | 0.409×0.37 | (10.661, 1.160) / 0°（解算） |
| kitchen | masonry_wrap | 1 | 0.58×0.455 | (10.576, 1.117) / 0°（解算） |
| kitchen | duct_cover | 1 | 0.32×0.28 | (10.726, 0.365) / 90°（解算） |
| kitchen | sink | 1 | 0.8×0.6 | (7.800, -0.885) / 0°（解算） |
| kitchen | water_heater | 1 | 0.34×0.175 | (7.588, -0.965) / 90°（解算） |
| kitchen | robot_dock_gbath | 1 | 0.41×0.433 | (8.420, -0.781) / 0°（解算） |
| kitchen | mijia_ro_purifier_1400g_under_sink_preview | 1 | 0.163×0.445 | (10.191, -0.865) / 0°（解算） |
| kitchen | cabinet_base | 3 | — | count-only（无家具体块，按实物补摆） |
| kitchen | countertop_quartz | 5 | — | count-only（无家具体块，按实物补摆） |
| kitchen | ceiling_light | 5 | — | count-only（无家具体块，按实物补摆） |
| master_bath | toilet | 1 | 0.4×0.6 | (2.275, 0.45) / 270° |
| master_bath | mb_washbasin_cabinet | 1 | 1.5×0.5 | (2.410, 1.800) / 270°（解算） |
| master_bath | mirror_cabinet_gbath | 1 | 1.5×0.16 | (2.571, 1.800) / 270°（解算） |
| master_bath | towel_set | 1 | 0.45×0.06 | (0.309, 2.180) / 90°（解算） |
| master_bath | exhaust_fan | 1 | 0.3×0.3 | (1, 2.4375) |
| master_bath | shower_set | 1 | — | count-only（无家具体块，按实物补摆） |
| guest_bath | vanity | 1 | 0.8×0.3 | (7.143, 3.640) / 270°（解算） |
| guest_bath | toilet | 1 | 0.4×0.6 | (6.9, 2.85) / 270° |
| guest_bath | exhaust_fan | 1 | 0.3×0.3 | (6.35, 2) |
| guest_bath | mirror_cabinet_gbath | 1 | 1.39×0.14 | (7.223, 3.345) / 270°（解算） |
| guest_bath | towel_set | 1 | 0.45×0.06 | (5.885, 2.950) / 90°（解算） |
| guest_bath | faucet | 1 | — | count-only（无家具体块，按实物补摆） |
| guest_bath | shower_set | 1 | — | count-only（无家具体块，按实物补摆） |
| balcony | washer | 1 | 0.6×0.6 | (6.206, 0.940) / 90°（解算） |
| balcony | dryer | 1 | 0.6×0.6 | (6.206, 0.940) / 90°（解算） |
| balcony | cabinet_base | 1 | 0.66×0.35 | (6.091, 0.900) / 90°（解算） |
| balcony | ceiling_light | 1 | — | count-only（无家具体块，按实物补摆） |
| entry_garden | garden_entry_station | 1 | 1.1×0.38 | (15.3255, 1.35) / 270° |
| entry_garden | shoe_cabinet | 1 | — | count-only（无家具体块，按实物补摆） |

## 3. 灯光点位（32 个）→ 灯具与光源摆放单

| id | 房间 | 类型 | 位置 (x, z) | 高度 (m) | 色温 (K) | 回路 | 备注 |
|---|---|---|---|---|---|---|---|
| light_balcony_dome | balcony | 吸顶灯 | (6.6, 1.15) | 2.8 | 4000 | lighting_wet_zones | 生活阳台感应吸顶灯（DEC-2026-10-17-R20 补齐：阳台此前无任何灯具/开关，furnishings 预算行无对应点位）：光控+人体感应双模、带常亮档，无墙面开关——东墙门洞 d_kit_balc 占 z[1.20,2.00]，剩余墙垛 0.30/0.10m 容不下 86 底盒；点位避晾衣架主机 (6.40,1.60) 吊顶占用；归 lighting_wet_zones。height=2.8 判定依据：config/ceiling.yaml（现 config/model/envelope/ceiling.yaml，issue #98 S1 搬迁）与 config/layout/overlay.yaml（现 config/model/envelope/*）均未声明 balcony 吊顶分区（2026-10-17 复核，paths 为搬迁前原文件），按原顶完成面落点。若后续阳台做铝扣板吊顶，height 随完成面同步下调 |
| light_dining_pendant | living_dining | 天花灯 | (9.25, 3.65) | 2.826 | 3000 | lighting_living_dining | 餐厅灯天花出线（DEC-2026-08-02-013、DEC-021、DEC-034 为历史随餐桌灯位）。DEC-2026-10-16-R12 曾将灯位修正至桌心 (9.80,3.45) 并将 type 改为 ceiling_light；DEC-2026-10-17-R8 按业主奶油云团灯参考图替换造型；DEC-2026-10-17-R9 按业主选择移至餐厅平顶范围几何中心 (9.25,3.65)，餐桌保持 (9.80,3.45)（原文，2026-12-02 改 Ø1.35 圆桌前的桌心）。**2026-12-11 口径同步（按 config/house.yaml `ld.dining_table` 现值）：餐桌为 2026-12-02 改的 Ø1.35 圆桌，桌心现为 (9.863,3.8375)，灯到餐桌中心的水平偏移约 0.641m（旧 0.585m 是 1.20m 方桌桌心 (9.80,3.45) 下的旧值，随桌改作废）。该偏心是业主 2026-10-17 R9/R10 明示接受的「空间中心氛围灯」语义——灯位锚在餐厅平顶几何中心、不追桌心——不是缺陷，不按缺陷处理。** 主体尺寸取用户参数图，木球/吊线为主图比例视觉估值；电气安装高度 2026-11-27 业主实测回填由 2.80m 改为 2.826m（餐厅板底复测 2826mm，灯挂原顶；首轮 2715 读数错误，作废）。点位 id、dining 单独回路、墙控 switch_dining（餐桌旁走廊墙 h1.3，DEC-2026-09-08-R1）和拓扑成员关系不变。2026-12-12 选型走向：wow 上下发光漫反射吸顶灯 808 起，上光洗天花、下光照桌面，上下分控待商家确认；灯到餐桌中心水平偏移按 2026-12-11 口径同步取 0.641m（旧 0.585m 已随 Ø1.35 圆桌作废，不复活）。桌面照度目标150 lx/3000K/Ra≥90（100 lx为备选）须按实际 SKU 的3000K档光通量与配光核验，不能由商品标称3200lm或5–10㎡推定，见 schedule/procurement.md。 |
| light_living_dome | living_dining | 吸顶灯 | (10.423, 7.47) | 2.82 | 3000 | lighting_living_dining | 客厅基础光吸顶灯（DEC-2026-10-13-R1 推翻 DEC-2026-08-26-043 的明装轨道灯：原顶条件下明装轨道①无吊顶可藏 1.95m 走线，只能明装线槽外露；②4 个可调灯头是点状配光，实测口径 U₀≈0，客厅一般活动 100 lx 要求 U₀≥0.7，原理上不满足；③轨道+加固板+可调头是三重可调冗余，业主从未要求过重点照明。改为贴原顶安装的宽配光吸顶灯（2026-11-27 业主实测回填：客厅板底 2.80→2.820m，安装高度同步改为 2.820m；首轮 2715 读数错误，作废），光通量按 7,100–8,500 lm 选型）。出线沿用 strong-light-living 既有路由，出 ceiling_living 边吊后明装线槽沿原顶板面敷设至灯位（见 config/mep-hvac-coordination.yaml）。状态依据：归入 topology 回路 lighting_living_dining（confirmed），客厅基础光吸顶灯为设计声明→inferred；位置为设计值未实测；2026-12-06 业主裁定（客厅边吊尺寸审计，「要，不然好丑」）：灯位居中于客厅浅口字顶——东西取西/东边带内缘中点 (7.7254+13.12)/2=10.4227，南北取北设备带内缘与南侧 curtain_box_living 内缘中点 (5.51+9.43)/2=7.47（灯位所在 x 处南侧是 curtain_box_living 的内缘 9.43，不是西南角晾衣架吊顶内缘 9.08）；原 (10.80,7.15) 为 2026-10-16 口径，偏口字中心东 0.38、北 0.32，作废。灯位南移后出边吊后的明装线槽由约 1.60m 增至约 1.92m（原顶无空腔，明装是该灯的固有代价）。 |
| light_living_west_down_1 | living_dining | 筒灯 | (7.6, 6.47) | 2.5 | 3000 | lighting_living_dining | 客厅西侧浅口字边吊筒灯1：嵌 ceiling_living_west_band_north 吊底2.50m（2026-12-07 整圈降到2.50，此前2.65），3000K，归 lighting_living_dining，与客厅主灯同回路；x=7.60045 为西墙100mm找平后客厅侧墙脸7.4755与内缘7.7254的中点（离墙脸/离立面各125mm；2026-12-06 尺寸审计随填平口径由未填平墙脸中心7.55045东移50mm，否则填平后离墙仅75mm偏心）。位置为设计预演，开孔与龙骨/风管净距待现场复核；2026-12-06 至 12-07 全屋筒灯评审（业主裁定每侧 3 盏）：z 由 6.45 微调到 6.47，三盏关于口字中心线 z=7.47 对称、间距 1.00m、北头留 0.96m。本条未决口径（卡在谁/何时解锁/何时反转/为何卡）已结构化到 blocker 字段，以 blocker 为单一真相，note 不再重复登记。 |
| light_living_west_down_2 | living_dining | 筒灯 | (7.6, 7.47) | 2.5 | 3000 | lighting_living_dining | 客厅西侧浅口字边吊筒灯2：嵌 ceiling_living_west_band_north 吊底2.50m（2026-12-07 整圈降到2.50，此前2.65），3000K，归 lighting_living_dining，与客厅主灯同回路；x=7.60045 与第一盏同轴，保持在找平后的可见带中心。位置为设计预演，开孔与龙骨/风管净距待现场复核；2026-12-06 至 12-07 全屋筒灯评审（业主裁定每侧 3 盏）：由南端 z=8.15 挪到中间 z=7.47，与主灯及口字中心线同轴，三盏关于 z=7.47 对称、间距 1.00m。本条未决口径（卡在谁/何时解锁/何时反转/为何卡）已结构化到 blocker 字段，以 blocker 为单一真相，note 不再重复登记。 |
| light_living_east_down_1 | living_dining | 筒灯 | (13.245, 6.47) | 2.5 | 3000 | lighting_living_dining | 客厅东侧浅口字边吊筒灯1：嵌 ceiling_living_east_band 吊底2.50m（2026-12-07 整圈降到2.50，此前2.65），3000K，归 lighting_living_dining，与客厅主灯同回路；x=13.245 为客厅侧墙脸13.3704与内缘13.12的中点（离墙脸/离立面各约125mm；2026-12-06 东边带由可见140mm加宽到250mm后居中，原x=13.27在14cm带里离立面仅40mm、Φ90开孔会破立面）。位置为设计预演，开孔与龙骨/风管净距待现场复核；2026-12-06 至 12-07 全屋筒灯评审（业主裁定每侧 3 盏）：z 由 6.45 微调到 6.47，三盏关于 z=7.47 对称、间距 1.00m、两头各留 0.96m。本条未决口径（卡在谁/何时解锁/何时反转/为何卡）已结构化到 blocker 字段，以 blocker 为单一真相，note 不再重复登记。 |
| light_living_east_down_2 | living_dining | 筒灯 | (13.245, 7.47) | 2.5 | 3000 | lighting_living_dining | 客厅东侧浅口字边吊筒灯2：嵌 ceiling_living_east_band 吊底2.50m（2026-12-07 整圈降到2.50，此前2.65），3000K，归 lighting_living_dining，与客厅主灯同回路；x=13.245 与第一盏同轴（2026-12-06 随东边带加宽居中）。位置为设计预演，开孔与龙骨/风管净距待现场复核；2026-12-06 至 12-07 全屋筒灯评审（业主裁定每侧 3 盏）：由南端 z=8.15 挪到中间 z=7.47，与主灯及口字中心线同轴，三盏关于 z=7.47 对称、间距 1.00m。本条未决口径（卡在谁/何时解锁/何时反转/为何卡）已结构化到 blocker 字段，以 blocker 为单一真相，note 不再重复登记。 |
| light_living_west_down_3 | living_dining | 筒灯 | (7.6, 8.47) | 2.5 | 3000 | lighting_living_dining | 客厅西侧浅口字边吊筒灯3（2026-12-06 至 12-07 业主裁定全屋筒灯评审新增）：与 _1/_2 关于 z=7.47 对称、间距 1.00m；西带 z[5.51,9.08]，北留 0.96m、南留 0.61m（南端 0.35m 被晾衣架吊顶占用）。x=7.60045 保持找平后可见带中心，高 2.50m（2026-12-07 整圈降到2.50）、3000K、嵌入式。本条未决口径（卡在谁/何时解锁/何时反转/为何卡）已结构化到 blocker 字段，以 blocker 为单一真相，note 不再重复登记。 |
| light_living_east_down_3 | living_dining | 筒灯 | (13.245, 8.47) | 2.5 | 3000 | lighting_living_dining | 客厅东侧浅口字边吊筒灯3（2026-12-06 至 12-07 业主裁定全屋筒灯评审新增）：与 _1/_2 关于 z=7.47 对称、间距 1.00m；东带 z[5.51,9.43]，两头各留 0.96m。x=13.245 保持加宽后可见带中心，高 2.50m（2026-12-07 整圈降到2.50）、3000K、嵌入式；路线避开书房冷凝水与窗帘电源贴墙走线。本条未决口径（卡在谁/何时解锁/何时反转/为何卡）已结构化到 blocker 字段，以 blocker 为单一真相，note 不再重复登记。 |
| light_living_east_down_4 | living_dining | 筒灯 | (13.245, 9) | 2.5 | 3000 | lighting_living_dining | 客厅东侧浅口字边吊筒灯4（2026-12-11 roam3 评审 P1-4 新增）：与东柜中心 z=9.00 对齐，管东柜柜顶画与花瓶；8.47 那只（_3）保留、管电视架北段。东带 z[5.51,9.43]，本灯离南端 0.43m。x=13.245 保持加宽后可见带中心，高 2.50m、3000K、嵌入式；路线自 _3 南行串接（见 config/mep-hvac-coordination.yaml），避开书房冷凝水与窗帘电源贴墙走线。本条未决口径（卡在谁/何时解锁/何时反转/为何卡）已结构化到 blocker 字段，以 blocker 为单一真相，note 不再重复登记。 |
| light_master_dome | master_bedroom | 吸顶灯 | (2.9, 6.85) | 2.9 | 3000 | lighting_bedrooms | 主卧吸顶灯（DEC-2026-10-13-R3 移位：原 (2.60,7.60) 落在 bed_180 平面投影内（床 AABB x[2.30,4.10]×z[6.47,8.33]），既正压床头眩光，又把房间最远的条带洗漱区甩到 3.91m/入射角 57°、照度仅灯正下方 1/6。移位至 (1.70,6.00)：房间开敞中部、避床/衣柜/梳妆桌/窗帘盒，到条带台盆 3.05m、到通顶衣柜 1.60m、到梳妆桌 1.28m；牺牲的是床面环境光，但 DEC-2026-10-12-R1 已把两盏床头壁灯改为小米床头灯插电，床头阅读/起夜本就不再依赖吸顶灯——三个功能缺口各有专属光源，吸顶灯只管一般照明，居中才是正确分工）。状态依据：归入 topology 回路 lighting_bedrooms（proposed），主卧吸顶灯为设计声明→inferred；位置为设计值未实测。2026-12-07 业主在四个候选里选了 (2.90,6.85)（原话「感觉丙更好」），本轮从 (1.70,6.00) 挪到此位；（2026-12-09 更正：本句作废）口径：求房间中心时把 L 形上飘窗当边吊扣掉再取形心（约 (2.90,6.85)），而不是取墙中线矩形中心（矩形 bbox 中心 (2.2229,6.10625)）——上句 (1.70,6.00) 及「居中才是正确分工」的关系描述为改前原文，保留不删；灯高 2.90、三控绑定与回路不变。2026-12-09 更正追加（业主验收指出上句形心口径是算不出来的事后叙事，独立实算扣上飘窗后的房间形心为 (2.33,5.55) 或 (2.12,6.33)，都推不出 (2.90,6.85)）：(2.90,6.85) 是业主 2026-12-07 在四个候选图里凭观感选定的位置（原话「感觉丙更好」），位于下述活动区中部附近，不是任何形心公式的解算结果。活动区 = 西飘窗前缘以东、南飘窗前缘以北、墙室内面以内的矩形 x[1.1404,4.1604] z[4.155,8.43]（西界取 master_bedroom_west_bay 前缘 x=1.1404，南界取 master_bedroom_south_bay 前缘 z=8.43，东界取 w_mb_east 西室内面 4.2654−0.105=4.1604，北界取 w_nw_south 南室内面 4.0525+0.1025=4.155；均由仓库解算器 buildBaySillGeometry + wallFaces/faceDistance 实算，见 tmp/capture/curtain-landing-20261209/probe-activity-rect.ts），矩形中心 (2.6504,6.2925)；如果哪天要把它改成解算值，按这个矩形中心重定。上述作废句整句保留，仅作沿革，不参与口径。2026-12-13 业主裁定（第四项研究收口，结论见会话研究：吸顶灯单灯下上飘窗立面 27 > 平顶 18，不是暗墙；灯带会把立面抬到 192、顶边刷成 1000+ 亮线）：**不做洗顶灯带、不做无主灯/吊灯**，用一只较好的吸顶灯；暗角（上飘窗朝下的底面）用一只落地台灯补光，台灯属软装后配、型号未定。2026-12-14 业主裁定：落地台灯改自带电源/充电式，不占任何插电孔；镜前灯、床头灯同口径。暗角补光的功能要求不变。因此薄窗帘盒内不再需要灯带位，前述「给灯带留位」仅作沿革。 |
| light_parent_dome | study | 吸顶灯 | (5.7, 7.675) | 2.909 | 3000 | lighting_bedrooms | 书房吸顶灯（2026-10-05 功能互换，id/位置不变）；状态依据：归入 topology 回路 lighting_bedrooms（proposed），书房吸顶灯为设计声明→inferred；2026-10-05 功能互换位置不变，为设计值未实测 |
| light_child_dome | bedroom_nw | 吸顶灯 | (4.288, 2.276) | 2.905 | 3000 | lighting_bedrooms | 西北次卧吸顶灯；状态依据：归入 topology 回路 lighting_bedrooms（DEC-2026-10-03-R1，proposed），每室一吸顶灯为设计声明→inferred；位置为房间设计值未实测。2026-12-11 业主裁定（照主卧口径重算到平顶区中心）：原 (4.10,2.70) 为旧房间矩形中心附近的手填值，本轮按现行平顶区用仓内解算器重算——房间墙中线 box x[2.7755,5.8005] z[−0.16,4.0525]，扣北飘窗投影（bedroom_nw_north_bay wallRefs→buildBaySillGeometry 解出 z 至 1.00）与南墙边吊（ceiling_child_ac area z[3.5525,4.0525]），剩余平顶带 z[1.00,3.5525]，中心 x=(2.7755+5.8005)/2=4.288、z=(1.00+3.5525)/2=2.2763。**仍压床**（儿童房 bnw.bed_150 AABB x[2.9005,4.9005] z[1.40,2.90]，新点在其内）——业主 2026-12-11 裁定「两盏次卧吸顶灯压床可接受，跟主卧一致」，按既有裁定放行（见 verify:glass-anchor ADJUDICATED / open-items OI-101 现状同步）；不做侧吸/壁灯。原 (4.10,2.70) 作废，保留供追溯 |
| light_child_desk_soffit | bedroom_nw | 筒灯 | (3.55, 0.42) | 2.156 | 3000 | lighting_bedrooms | 儿童房书桌灯（2026-12-11 业主裁定新增）：参考厨房 light_kitchen_soffit_* 做法——明装可调角射灯装在北飘窗底板上、不开原顶（房内层高 2.905、北飘窗 bedroom_nw_north_bay.sill=2.156 即底板标高），height=2.156 即底板标高、灯体坐在底板之上；3000K 暖白，与全房吸顶灯同色温。位置用仓内解算器定：x=书桌 bnw.desk 中心 3.5505（帘贴玻璃后墙锚解算值），z=北飘窗 outline bbox 中心 0.42（bay wallRefs→buildBaySillGeometry 解出 bbox z[-0.16,1.00]，中心 0.42），灯位落在飘窗底板投影内、正对书桌座位区（桌心 z=0.375），安装时调角照桌面、不垂直下照。状态依据：归入 topology 回路 lighting_bedrooms（成员新增，15→16），受控于 control_child_light（门口 switch_child + 床头 switch_child_bed 双控）——书桌作业照明随房间主灯同开同关，不新增独立墙控；位置为设计候选、未实测。路线本批未做（业主交办口径：牵连过大时先落点位+回路成员），进线路径/空腔穿管待水电交底。本条未决口径（卡在谁/何时解锁/何时反转/为何卡）已结构化到 blocker 字段，以 blocker 为单一真相，note 不再重复登记。 |
| light_study_dome | bedroom_se | 吸顶灯 | (14.96, 6.162) | 2.885 | 3000 | lighting_bedrooms | 客房吸顶灯（2026-08-27 房间南缘凹进至 z=8.70 后居中；2026-10-05 功能互换，id/位置不变）；状态依据：归入 topology 回路 lighting_bedrooms（proposed），客房吸顶灯为设计声明→inferred；位置随房间南缘凹进取居中，为设计值未实测。2026-12-11 业主裁定（照主卧口径重算到平顶区中心）：原 (14.90,7.125) 为旧值，本轮按现行平顶区用仓内解算器重算——房间墙中线 box x[13.4704,16.4505] z[4.207,8.676]，扣北墙边吊（ceiling_study_ac area z[4.207,4.807] + corner z[4.207,4.507]，合并北缘止 4.807）与南飘窗投影（bedroom_se_south_bay wallRefs→buildBaySillGeometry 解出前缘 z=7.516），剩余平顶带 z[4.807,7.516]，中心 x=(13.4704+16.4505)/2=14.9605、z=(4.807+7.516)/2=6.1615。**仍压床**（客房 bese.bed_150 AABB x[14.33,16.33] z[5.92,7.42]，新点在其内）——业主 2026-12-11 裁定「两盏次卧吸顶灯压床可接受，跟主卧一致」，按既有裁定放行（见 verify:glass-anchor / open-items OI-101 现状同步）；不做侧吸/壁灯。原 (14.90,7.125) 作废，保留供追溯 |
| light_corridor_1 | main_corridor | 筒灯 | (5.008, 4.781) | 2.5 | 3000 | lighting_entry_base | 历史旧位：坐标由原(7.9,5.75)调整至既有ceiling_living范围(7.9,5.0)，避开电视高柜x≤7.55并靠近走廊口；原点嵌入既有边吊、不新增吊顶；这些旧位理由和坐标由DEC-2026-10-15-C02覆盖。当前点：因距餐厅下出风槽投影边约75mm，迁至主走廊中段(5.70,4.90)，嵌入ceiling_main_corridor吊底y=2.50；归入lighting_entry_base的回路与开关控制拓扑保持，线路同步协调。开孔、上方风管/梁/冷媒/冷凝水/桥架与龙骨净距待现场复核；坐标是设计候选值，未实测。状态依据：lighting_entry_base回路confirmed，当前灯位为业主明确确认的预演位置。2026-12-04 业主裁定重新布点：移至 ceiling_main_corridor 西段几何中心 (5.0079,4.78125)，嵌入2.50m吊底，保持 lighting_entry_base 回路。 |
| light_dining_west_down_1 | living_dining | 筒灯 | (7.754, 2.729) | 2.5 | 3000 | lighting_living_dining | 餐边柜上方西服务带筒灯1（2026-12-06 至 12-07 业主裁定全屋筒灯评审新增）：x=7.754 为墙脸 7.5075 与内缘 8.0005 的可见带正中；三盏以 ld.waterbar_cabinet 的 z[2.534,4.0975]（长 1.5635m）为中心对称，间距 0.587m、两头各留 0.195m。高 2.50m、3000K、嵌入式；接料线避开带内既有路线，冰箱上方不放灯。本条未决口径（卡在谁/何时解锁/何时反转/为何卡）已结构化到 blocker 字段，以 blocker 为单一真相，note 不再重复登记。 |
| light_dining_west_down_2 | living_dining | 筒灯 | (7.754, 3.316) | 2.5 | 3000 | lighting_living_dining | 餐边柜上方西服务带筒灯2（2026-12-06 至 12-07 业主裁定全屋筒灯评审新增）：z=3.316 为餐边柜中轴，x=7.754 为可见带正中；三盏关于柜体中心对称、间距 0.587m、两头各留 0.195m。高 2.50m、3000K、嵌入式；接料线避开带内既有路线。本条未决口径（卡在谁/何时解锁/何时反转/为何卡）已结构化到 blocker 字段，以 blocker 为单一真相，note 不再重复登记。 |
| light_dining_west_down_3 | living_dining | 筒灯 | (7.754, 3.903) | 2.5 | 3000 | lighting_living_dining | 餐边柜上方西服务带筒灯3（2026-12-06 至 12-07 业主裁定全屋筒灯评审新增）：与另两盏关于餐边柜中心对称，间距 0.587m、南头留 0.195m；x=7.754 为可见带正中。高 2.50m、3000K、嵌入式；接料线避开带内既有路线。本条未决口径（卡在谁/何时解锁/何时反转/为何卡）已结构化到 blocker 字段，以 blocker 为单一真相，note 不再重复登记。 |
| light_mbath_door_corridor | master_bedroom | 筒灯 | (1.4, 3.5) | 2.5 | 3000 | lighting_wet_zones | 主卫门前过道筒灯（2026-12-10 业主裁定补漏项）：主卧西臂『主卫门→主卧门』过道带（x[0.18,2.78] z[2.60,4.05]）此前零灯具——全屋筒灯评审（12-06/07）走廊两盏只在走廊吊顶区，light_corridor_1 虽贴主卧门口（z4.78 对主卧门中心 z4.69）但照不到门后西臂，夜里从主卧门口走到主卫摸黑。本盏嵌入主卧北条带平顶 ceiling_master_bedroom_strip（完成面 2.50），落过道中心轴 x=1.40（主卫门中心 1.555 与臂中线 1.48 之间）、z=3.50（主卫门内开扫掠区 z[2.60,3.39] 以北）；1 盏为业主裁定口径。归 lighting_wet_zones，由主卫门外开关 switch_mbath_ambient 并控（业主 2026-12-10：开关用主卫外面那个）。本条未决口径（卡在谁/何时解锁/何时反转/为何卡）已结构化到 blocker 字段，以 blocker 为单一真相，note 不再重复登记。 |
| light_corridor_2 | main_corridor | 筒灯 | (6.575, 4.781) | 2.5 | 3000 | lighting_entry_base | 走廊第 2 盏筒灯（2026-12-06 至 12-07 业主裁定全屋筒灯评审新增）：与 light_corridor_1 同属 z=4.78125 轴线，位于走廊东段中心；两点间距约 1.568m。高 2.50m、3000K、嵌入式，归 lighting_entry_base，由 control_corridor_downlight 控制，不新增开关。主管线束在 z≈4.60，支线就近分支且不重叠。本条未决口径（卡在谁/何时解锁/何时反转/为何卡）已结构化到 blocker 字段，以 blocker 为单一真相，note 不再重复登记。 |
| light_entry_foyer | living_dining | 筒灯 | (11.935, 3.211) | 2.5 | 3000 | lighting_entry_base | 室内玄关门厅（门厅吊顶跨 entry_garden/living_dining 过渡带），不是入户花园；利用既有门厅吊顶，不新增吊顶/背景墙；位于红框中心附近，避让玄关半高柜与入户门开启区；状态依据：归入 topology 回路 lighting_entry_base（confirmed），门厅筒灯利用既有吊顶为设计声明→inferred；取红框中心避让半高柜与入户门，位置为设计值未实测；2026-10-25 DEC-2026-10-25-R01（本体标定重算）：随入户门厅吊顶北缘 2.90→3.00、东缘 13.40→12.77，仍在新吊顶内（新吊顶 z[3.00,4.30]，中心 z≈4.05，x 不变）。2026-12-04 业主裁定重新布点：移至 ceiling_entry_foyer 几何中心 (11.9355,3.211)，嵌入2.50m吊底，避让半高柜并保持 lighting_entry_base 回路；2026-12-09 业主裁定入户花园用电点位全删（原开关 switch_garden 随之删除），同日业主裁定「加」：本灯并入进门处客厅开关组 control_living_entrance_corridor，由 switch_living_entrance / switch_living_corridor 双控（该归属已于 2026-12-14 被推翻，见下）；此前「现无任何墙控开关、是否另配开关待裁定」的说法作废。**2026-12-14 业主裁定**：本灯归走廊灯组 control_corridor_downlight（开关 switch_corridor），与 light_corridor_1 / light_corridor_2 同组——客厅组按主灯/筒灯拆两键后，门厅灯不再跟客厅主灯同键；三盏灯同属 lighting_entry_base 供电回路，归走廊组不跨回路。本灯仍只在 lighting_entry_base 一个供电回路内。 |
| light_kitchen_soffit_1 | kitchen | 筒灯 | (7.8, -0.85) | 2.201 | 4000 | lighting_wet_zones | 厨房任务层射灯 1/3（上飘窗底板）：三列居中、等距 0.90m、左右各留 0.8925m，与吊顶 light_kitchen_ceiling_1..3 逐列对齐；本盏安装时调角照向洗手台（水槽中心 x=7.80，水平偏 0.493m），不垂直下照。选可调角度防眩嵌入式射灯（调节范围 ≥30°），不再要求宽光束。嵌 kitchen_north_bay 底板，height=2.201 即底面标高（2026-11-27 实测 2201），灯体坐在底板以上空腔内；z=-0.85 近北墙台面中线（台面 z[-1.165,-0.565]）。状态依据：归 topology 回路 lighting_wet_zones，受控于 control_kitchen_task（switch_kitchen 键 1）；位置为设计候选、未实测；2026-12-06 至 12-07 全屋筒灯评审（业主裁定）：由嵌入式改明装可调角，不再开孔嵌底板，前述三列对齐（x=8.293）与「灯体坐在底板以上空腔内」作废；x 由 8.293 改 7.80，三盏在窗带 x[7.5005,9.9755] 上等距、间距 0.94m、两头各留 0.30m，h=2.201 不变；本盏垂直 0°照水槽，4000K、由 control_kitchen_task 控制；开孔四项前提随之作废，改为现场核底板平整度、明装固定点与空腔进线路径。本条未决口径（卡在谁/何时解锁/何时反转/为何卡）已结构化到 blocker 字段，以 blocker 为单一真相，note 不再重复登记。 |
| light_kitchen_soffit_2 | kitchen | 筒灯 | (8.74, -0.85) | 2.201 | 4000 | lighting_wet_zones | 厨房任务层射灯 2/3（上飘窗底板）：三列居中、等距 0.90m、左右各留 0.8925m，与吊顶 light_kitchen_ceiling_1..3 逐列对齐；本盏安装时调角照向切菜台（x 约 8.2–9.3），不垂直下照。选可调角度防眩嵌入式射灯（调节范围 ≥30°），不再要求宽光束；其余口径同 light_kitchen_soffit_1（h=2.201、control_kitchen_task、设计候选未实测）；2026-12-06 至 12-07 全屋筒灯评审（业主裁定）：由嵌入式改明装可调角，不再开孔嵌底板，前述三列对齐作废；x 由 9.193 改 8.74（窗带上等距，间距 0.94m），h=2.201 不变；本盏向东倾 8°照中段；其余同 light_kitchen_soffit_1。本条未决口径（卡在谁/何时解锁/何时反转/为何卡）已结构化到 blocker 字段，以 blocker 为单一真相，note 不再重复登记。 |
| light_kitchen_soffit_3 | kitchen | 筒灯 | (9.68, -0.85) | 2.201 | 4000 | lighting_wet_zones | 厨房任务层射灯 3/3（上飘窗底板）：三列居中、等距 0.90m、左右各留 0.8925m，与吊顶 light_kitchen_ceiling_1..3 逐列对齐；本盏安装时调角照向备菜台（x 约 9.3–10.3），不垂直下照。选可调角度防眩嵌入式射灯（调节范围 ≥30°），不再要求宽光束；其余口径同 light_kitchen_soffit_1；2026-12-06 至 12-07 全屋筒灯评审（业主裁定）：由嵌入式改明装可调角，不再开孔嵌底板，前述三列对齐作废；x 由 10.093 改 9.68（窗带上等距，间距 0.94m），h=2.201 不变；本盏向东倾 18°照拐角；其余同 light_kitchen_soffit_1。本条未决口径（卡在谁/何时解锁/何时反转/为何卡）已结构化到 blocker 字段，以 blocker 为单一真相，note 不再重复登记。 |
| light_kitchen_panel_1 | kitchen | 天花灯 | (8.601, 0.535) | 2.5 | 4000 | lighting_wet_zones | 厨房扣板灯1（2026-12-06 至 12-07 业主裁定全屋筒灯评审）：300×600、固定 4000K、Ra≥90，占 2×1 个 300 模块、不切板；矩形 x[8.3005,8.9005]、z[0.385,0.685]，四边落在模块缝上。与灯2关于吊顶东西中线 x=9.193 近似对称（中心差 7.5mm，由模块缝决定），z=0.535 取最靠近南北中线 0.616 的整排。高 2.50m，由 control_kitchen_ambient 控制。本条未决口径（卡在谁/何时解锁/何时反转/为何卡）已结构化到 blocker 字段，以 blocker 为单一真相，note 不再重复登记。 |
| light_kitchen_panel_2 | kitchen | 天花灯 | (9.8, 0.535) | 2.5 | 4000 | lighting_wet_zones | 厨房扣板灯2（2026-12-06 至 12-07 业主裁定全屋筒灯评审）：300×600、固定 4000K、Ra≥90，占 2×1 个 300 模块、不切板；矩形 x[9.5005,10.1005]、z[0.385,0.685]，四边落在模块缝上。与灯1关于 x=9.193 近似对称（中心差 7.5mm），z=0.535 取最靠近南北中线 0.616 的整排。高 2.50m，由 control_kitchen_ambient 控制。本条未决口径（卡在谁/何时解锁/何时反转/为何卡）已结构化到 blocker 字段，以 blocker 为单一真相，note 不再重复登记。 |
| light_mbath_bay_north | master_bath | 筒灯 | (2.32, 0.28) | 2.07 | 4000 | lighting_wet_zones | 主卫干区环境灯 1/3：北 bay 西/中段，4000K、Ra≥95、5–7W、光束角硬限制 24°；西移避让东侧马桶与镜柜，独立于浴霸回路。开孔、湿区等级与驱动检修 site_pending；2026-12-06 至 12-07 全屋筒灯评审（业主裁定）：由旧 (1.10,0.10) 移至马桶上方 (2.32,0.28)，与西北角灯同排，前句「西移避让东侧马桶与镜柜」作废；光束角由硬限制 24° 改为 36°；高 2.07m、4000K、Ra≥95，由 control_mbath_ambient 控制。2026-12-07 业主裁定（筒灯在上飘窗处一律明装，暗装有风险）：由嵌入式改明装，不再在飘窗底板开孔，前述「开孔」前提与「开孔不可行」反转条件作废，改为现场核底板平整度与明装固定点；灯位、h=2.07、回路不变。本条未决口径（卡在谁/何时解锁/何时反转/为何卡）已结构化到 blocker 字段，以 blocker 为单一真相，note 不再重复登记。 |
| light_mbath_bay_corner | master_bath | 筒灯 | (0.67, 0.28) | 2.07 | 4000 | lighting_wet_zones | 主卫西北飘窗转角晾晒区补光 3/3：4000K、Ra≥95、5–7W、24° 光束，服务业主计划的角落晾晒区；与另外两盏干区灯同组独立控制，避开玻璃反光与湿区；2026-12-06 至 12-07 全屋筒灯评审（业主裁定）：由旧 (0.45,0.30) 移至 (0.67,0.28)，与马桶上方灯同排；光束角由 24° 改 36°；高 2.07m，由 control_mbath_ambient 控制；干区灯由三盏减为两盏。2026-12-07 业主裁定（筒灯在上飘窗处一律明装，暗装有风险）：由嵌入式改明装，不再在飘窗底板开孔，前述「开孔」前提与「开孔不可行」反转条件作废，改为现场核底板平整度与明装固定点；灯位、h=2.07、回路不变。本条未决口径（卡在谁/何时解锁/何时反转/为何卡）已结构化到 blocker 字段，以 blocker 为单一真相，note 不再重复登记。 |
| night_guest_bed_side | bedroom_se | 起夜灯 | (13.51, 7.047) | 0.3 | — | lighting_bedrooms | 起夜 NP-1 床沿下位灯（R15）：挂在客房西墙 w_be_west 卧室侧、床西侧（上下床侧）地面引导，与床西缘距约 1.0m；避 d_bese 门扫掠域（z 6.05 洞口以北/以南均不侵入）；高度 0.30m 符合 night_light 0.25–0.40m 区间；状态依据：归入 topology 回路 lighting_bedrooms（proposed），起夜 NP-1 床沿灯为设计声明→inferred；挂 w_be_west 实体隔墙、高度符合夜灯区间，位置为设计值未实测 |
| night_guest_head | bedroom_se | 起夜灯 | (16.391, 7.617) | 0.35 | — | lighting_bedrooms | 起夜 NP-2 床头小夜灯（R15）：床头正上方低位，触摸+感应双模；w_east_upper 剪力墙 inferred，挂装条件 site_pending；回路归属 lighting_bedrooms（proposed），起夜 NP-2 床头小夜灯（topology 回路）。**2026-12-09 业主裁定随床北移 1.05m 重排**：随 switch_guest_bed 同点改至 z=7.617（along 1.33→1.059），仍在床南缘 7.42 外 0.197m、bedside 即触即亮；与开关保持同点竖直流叠（MEP strong-light-bedrooms-study-guest-night 共享下引段不变），两盒竖向净距 0.75−0.35=0.40m。**推翻的旧口径**：2026-10-28 R04「南移至 (16.40,8.55)」及 11-30 重标遗留的解算 z=7.346（压在新床板后）作废。本条未决口径（卡在谁/何时解锁/何时反转/为何卡）已结构化到 blocker 字段，以 blocker 为单一真相，note 不再重复登记。 |
| night_living_north | living_dining | 起夜灯 | (12.825, 3.155) | 0.3 | — | lighting_entry_base | 起夜 NP-4a 客厅北段灯（R15）：w_liv_east 客厅侧，补客房门与走廊之间的北线引导；状态依据：归入 topology 回路 lighting_entry_base（confirmed），起夜 NP-4a 客厅北段灯为设计声明→inferred；挂 w_liv_east 客厅侧，位置为设计值未实测；2026-10-25 DEC-2026-10-25-R01（本体标定重算）：随中竖墙西移至（12.77,4.37），挂 w_cent_south 西脸，距北厚墙角 4.82 南退 0.45m（原 5.55 角南退 0.45m 口径不变）。 |

### 后续深化预留（当前未实施点位）
厨房台面/柜底灯、主卫/客卫镜前灯、父母房床头灯、书房桌面灯均为后续深化预留/现场确认项，不属于当前已实施灯光点位。主卧南床头梳妆台的镜前灯为家具插接式部件，复用南床头双联 `sock_master_bed_r_head`（z 8.287/8.373、h 0.75；2026-12-13 台面北挑 150 后双联由 0.90 降为 0.75），不新增墙内灯位（2026-12-13 业主裁定取消梳妆台专用插座 sock_master_bed_r）。

**已取消、不再纳入装扮**：电视墙灯带（DEC-2026-10-13-R5，业主裁定「不搞了」）。点位与整条照明回路已从 config 删除，**不要**在渲染里摆这条灯带。取电插座 `sock_living_tv_led` 保留在电视墙，后期想要氛围光走插电式灯带挂该插座即可，零预埋零开槽。

## 4. 玻璃幕/飘窗清单 → 玻璃材质（Low-E 微反）

| id | 类型 | 参数 | 备注 |
|---|---|---|---|
| west_curtain | 玻璃幕墙 | 高 2.8m | Low-E 微反玻璃 |
| north_recess_curtain | 玻璃幕墙 | 高 2.8m | Low-E 微反玻璃 |
| living_south_curtain | 玻璃幕墙 | 高 2.8m | Low-E 微反玻璃 |
| master_bedroom_west_bay | 飘窗 | 深 0.96m / 台高 2.149m | 主卧西墙飘窗（直墙段）。2026-12-03：front_path 把 SW 圆角处前缘南端收到直角交点 M(1.1404,8.43)，消除 0.22m 翻折缺口；墙线/玻璃 R535 外圆角不动 |
| master_bedroom_south_bay | 飘窗 | 深 1.18m / 台高 2.149m | 主卧南墙环幕飘窗。2026-11-27 业主实测：地面到下飘窗 2149，下飘窗高 750，深 1180；顶 2149+750=2899，对层高 2.904 差 5mm，闭合。量房 DWG 2165/750 作废。2026-12-03：front_path 把 SW 圆角处前缘收到直角交点 M(1.1404,8.43)，消除与西飘窗的 0.22m 翻折缺口 |
| study_south_bay | 飘窗 | 深 1.1m / 台高 2.163m | 书房南墙飘窗。2026-11-27 业主实测：地面到下飘窗 2166/2163/2161，均值 2163，下飘窗高 750；顶 2163+750=2913，对层高 2.909 差 4mm，闭合。量房 DWG 2165/750 作废。 |
| bedroom_se_south_bay | 飘窗 | 深 1.16m / 台高 2.15m | 客房南向飘窗。2026-11-27 业主实测：地面到下飘窗 2148/2156/2145/2151，均值 2150；飘窗深 1160；顶 2150+735=2885，对层高 2.885 闭合。下飘窗高 735 为推导值（2885−2150），非实测，接近 750 标准；量房 DWG 2165/750 作废。 |
| master_bath_west_lower_bay | 飘窗 | 深 1.1m / 台高 2.07m | 主卫西墙南段飘窗（2026-10-09 由 bedroom_nw_west_bay 改名，DEC-2026-10-09-P10：原名「西北次卧西墙」与几何不符——outline x[0,1.1]×z[2.10,2.86] 整块在 master_bath 矩形内，bedroom_nw 西界是 x=2.6。只改 id 不动几何/面积/room） |
| master_bedroom_west_lower_bay | 飘窗 | 深 0.96m / 台高 2.149m | 主卧西墙北段飘窗（2026-12-03 业主裁定补齐；量房主卧西飘窗整体 sill 750/深 960；北端贴主卫南墙、南端接 master_bedroom_west_mid_bay） |
| master_bedroom_west_mid_bay | 飘窗 | 深 0.96m / 台高 2.149m | 主卧西墙中段飘窗（2026-10-09 由 corridor_west_bay 改名，DEC-2026-10-09-P10：原名「走廊西墙」与几何不符——outline x[0,1.1]×z[2.86,5.55] 整块在 master_bedroom 矩形内，且模型里根本没有 corridor 这个 room，走廊本体在 x[4.2,7.2]×z[4.3,6.45]，离这扇窗 4 米。只改 id 不动几何/面积/room） |
| master_bath_west_bay | 飘窗 | 深 1.1m / 台高 2.07m | 主卫西北角飘窗 |
| bedroom_nw_north_bay | 飘窗 | 深 1.16m / 台高 2.156m | 西北次卧北墙飘窗（北墙 z≈0；旧「z=1.10 凹进段」作废，2026-11-26 量房北墙拉直）。2026-11-27 业主实测：地面到下飘窗 2152/2159/2158，均值 2156，下飘窗高 750，深约 1160；顶 2156+750=2906，对层高 2.905 差 1mm，闭合。量房 DWG 2165/750 作废。 |
| kitchen_north_bay | 飘窗 | 深 1.1m / 台高 2.201m | 厨房北墙 CW2575 高窗（窗台 2201、窗高约 700），不是通高幕墙。2026-12-06 提取纠错：旧模型把整面 3.585m 北墙 suppress 成 2.8m 幕墙，现恢复实体墙并保留东侧 1010mm 墙墩；本构件沿墙仅取 2.575m 窗带。墙中线 z=−1.315、室内侧 footprint 至 z≈−0.215；2026-11-27 业主实测地面到下飘窗 2205/2201/2199，均值 2201，顶 2901 对层高 2.910 差 9mm。量房 DWG 2165/750 作废。2026-12-05 业主现场约束：空心水泥结构体，物业/开发商不允许拆除；严禁底板开长深槽；窗框 2–3cm 缝隙为发泡胶安装施工缝，不可抠挖或藏灯，施工前须割平多余发泡胶并彻底封严。2026-12-05 迭代 kitchen-no-main-light 业主现场确认：底板以上有空腔、可以开孔——厨房任务层 3 盏可调角度防眩嵌入式射灯 light_kitchen_soffit_1..3 开孔嵌在底板（h=2.201），灯体坐在空腔内、线走空腔。底板厚度、钢筋位置、空腔进线路径均未实测（开孔四项前提登记在 light_kitchen_soffit_1 的 blocker）；探测失败（压筋且无法微调、板厚不足）时改贴底板的超薄线性透镜灯，不开长深槽。本模型仍把窗带画成 2.201–2.901 的实体包络，只用于 3D 表现与 MEP 飘窗碰撞体，不代表内部是实心。进深 1.1 为全屋统一假设值（commit bf07253a），厨房未实测；前缘 z=−0.215 是 ceiling_kitchen 新北界的依据，实测后同步。 |
| living_south_waterproof_ledge | 飘窗 | 深 0.15m / 台高 0m | 客厅落地幕墙根部防水台（150 高 × 150 出檐常规口径，量级待量房核实）；竖面与水平台面由 sill_region 挂贴砖 |
| mbath_west_lower_waterproof_ledge | 飘窗 | 深 0.1m / 台高 0m | 主卫西墙淋浴段玻璃根部低矮墙；自家原始结构图 W:100 H:470，front+top 贴砖（2026-12-06 更正） |
| mbath_north_waterproof_ledge | 飘窗 | 深 0.1m / 台高 0m | 主卫北墙玻璃根部低矮墙；自家原始结构图 W:100 H:470，front+top 贴砖（2026-12-06 更正） |
| master_bedroom_west_lower_waterproof_ledge | 飘窗 | 深 0.1m / 台高 0m | 主卧西墙北段玻璃根部低矮墙；自家原始结构图 W:100 H:370，front+top 贴砖（2026-12-06 更正，旧 150×150 估算作废） |
| master_bedroom_west_mid_waterproof_ledge | 飘窗 | 深 0.1m / 台高 0m | 主卧西墙中段玻璃根部低矮墙；自家原始结构图 W:100 H:370，front+top 贴砖（2026-12-06 更正，旧 150×150 估算作废） |
| master_bedroom_west_upper_waterproof_ledge | 飘窗 | 深 0.1m / 台高 0m | 主卧西墙上段玻璃根部低矮墙；自家原始结构图 W:100 H:370，front+top 贴砖（2026-12-06 更正，旧 150×150 估算作废） |
| master_bedroom_south_waterproof_ledge | 飘窗 | 深 0.1m / 台高 0m | 主卧南墙玻璃根部低矮墙；自家原始结构图 W:100 H:370，front+top 贴砖（2026-12-06 更正，旧 150×150 估算作废） |
| study_south_waterproof_ledge | 飘窗 | 深 0.1m / 台高 0m | 书房南墙玻璃根部低矮墙；自家原始结构图 W:100 H:370，front+top 贴砖（2026-12-06 更正，旧 150×150 估算作废） |
| bedroom_nw_north_waterproof_ledge | 飘窗 | 深 0.1m / 台高 0m | 西北次卧北墙玻璃根部低矮墙；自家原始结构图 W:100 H:370，front+top 贴砖（2026-12-06 更正，旧 150×150 估算作废） |
| bedroom_se_south_waterproof_ledge | 飘窗 | 深 0.1m / 台高 0m | 东南客房南墙玻璃根部低矮墙；自家原始结构图 W:100 H:370。窗洞本身 LD115 不变，矮墙在室内侧；front+top 贴砖（2026-12-06 更正） |
| kitchen_north_waterproof_ledge | 飘窗 | 深 0.1m / 台高 0m | 厨房北窗玻璃根部低矮墙；自家原始结构图 W:100 H:370，front+top 贴砖（2026-12-06 补齐） |

## 5. 太阳定位参数

- 地点：南宁 22.82°N, 108.37°E（UTC+8）
- 建议工况 A：8 月 17:30 西晒（检验玻璃幕/西墙眩光与掠射光）
- 建议工况 B：20:00 夜景（检验全屋 3000K 暖光氛围，厨卫 4000K）

## 6. 渲染与回传指引（现行）

### 地面（含人字拼 A/B）
- Web 渲染的程序化贴图仅打底（程序化生成，质感非最终）；人字拼须用带多版面+倒角的真人字拼材质，不得以直纹贴图冒充，拖到地面节点比对版面
- 直铺选浅胡桃色（#c49a6c 方向）柔光木地板款；替换后对比人字拼/直铺，作为 DEC-011 门店终审前的证据

### 玻璃幕（5 段 curtain_run + 9 处飘窗）
- 玻璃节点（`west_curtain` 等）质感目标：反射率微升、微绿着色 ≈ Low-E 微反
- 框料：导出为整片玻璃面，开发商幕墙的竖梃/横梁分格需手动补，分格尺寸按现场照片
- **外景必须配**：城市/天空环境，否则玻璃无反射内容显假（"镜子+灰片"观感的根因）

### 回传审阅
- 静帧建议两工况各一张：17:30 西晒 / 20:00 夜景（见 §5 太阳定位参数），4K 导出 PNG
- PNG 先放本地 `tmp/capture/`（过程图不进 git，批 0 铁律）；定稿每视角 ≤1 张入对应 design-iterations 轮次的 evidence/final/ 留档，再把文件路径发给 AI 逐张审阅并给调整建议
- 已退场的 Twinmotion Cloud 发布链路不再使用
