# 一键机位 + 设计师级渲染图流水线

业主 2026-12-17 定版：拍照（模型底图）后加工出设计师级别渲染图，不是模型图。

## 流程

1. 起截图服务（API 4000 / Vite 5173 / headless Chrome 9222）。本机一键重建脚本在仓外 `~/workspace/bontop-shots/restart-shots.sh`，指向当前要拍的仓（worktree 拍摄时把 REPO 改到该 worktree，拍完改回）。
2. 一键拍全部命名机位底图：

   ```bash
   npm run shots:views                 # 全部 12 机位 → tmp/capture/shots-views-<时分>/
   npm run shots:views -- --list       # 列机位
   npm run shots:views -- --only living,dining,master --out tmp/capture/shots-sample
   ```

   机位注册表 `views.json`（12 个：客厅/餐厅/玄关/厨房/阳台/走廊/主卧/主卫/客卫/书房/儿童房/客房），随手拍口径（眼高 1.45–1.6m、偏轴、微倾斜），不用标准四分之三机位。串行单页拍摄，不并行覆盖。
3. AI 美化：每张底图按 `manifest.json` 里该机位的 `prompt`（`style-template.md` 保真模板填充，含配色白名单与该机位 `lock` 元素锁定清单）做图像编辑，产出同目录 `<id>-render.png`。这是保真材质替换不是重新设计：2026-12-17 首版样张氛围对但配色/几何漂移（地面变灰石、浅木刷深胡桃、门框变木色、幕墙加栏杆竖框、软装新增），整改后白名单写死 config finish 色值（墙 #f7f5ef、奶白 #f2ede2、台面 #e8e6e0、吊顶 #f2f2ef），深胡桃只许原深色件，禁止新增/删除/移位。
4. 保真 QA（交付前逐项打勾，任一不过重跑不交付）：机位/透视一致；元素计数与 `lock` 清单一致、无新增无删除；地面色值/砖幅/砖缝同底图；浅木仍浅木；门扇奶白门框哑光黑踢脚奶白 80mm；幕墙无栏杆无竖框、窗外实景口径；吊顶边带/空调槽同底图、调试网格不画成格栅顶；无新增软装小物。底图与渲染并排对照交付。地面为 KT 锦悦311 木纹砖（浅色原木、细腻木纹、柔光低饱和，2026-12-10 业主确认已下订）；config 呈现态 floor.default 已改指 floor_tile_kt_1000x600_01 并补木纹 appearance，底图木纹弱时渲染按 311 补纹。
5. 联系表总览：`npm run shots:contact -- tmp/capture/<目录>`（渲染图优先，缺的用底图并标注）。

## 纪律

- 底图必须来自当前 config 的模型截图（尺寸比例以模型为准），禁止拿 AI 图当底图再加工。
- 过程图不进 git（`tmp/capture/`）；终稿按关账挑选。
- 渲染串行排队：同一时刻只跑一条拍摄/美化线，输出目录独立。
