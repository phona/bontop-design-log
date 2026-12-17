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
3. AI 美化：每张底图按 `manifest.json` 里该机位的 `prompt`（`style-template.md` 固定风格模板填充）做图像编辑，产出同目录 `<id>-render.png`。风格固定：现代轻中古、深胡桃、奶白砖、Low-E 通透、窗外对面高层+绿树阴天光、生活气息非样板间。
4. 几何漂移 QA（交付前逐张对底图）：门窗洞口、柜体、灯具、家具的数量与位置与底图一致；窗外是实景口径、无天际线；玻璃通透非蓝墙。漂移的图重做，不交付。
5. 联系表总览：`npm run shots:contact -- tmp/capture/<目录>`（渲染图优先，缺的用底图并标注）。

## 纪律

- 底图必须来自当前 config 的模型截图（尺寸比例以模型为准），禁止拿 AI 图当底图再加工。
- 过程图不进 git（`tmp/capture/`）；终稿按关账挑选。
- 渲染串行排队：同一时刻只跑一条拍摄/美化线，输出目录独立。
