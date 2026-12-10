/**
 * 极简 ASCII DXF R2007（AC1021）写出器 —— 项目唯一的 DXF 生成实现。
 *
 * 依据（2026-11-03 业主拍板）：导出为独立新图，1:1 毫米，不对齐开发商原图坐标；
 * 单文件多图层。实体只覆盖平面图所需：LINE / CIRCLE / ARC / TEXT / SOLID（折线按段拆 LINE）。
 *
 * 版本与编码口径（2026-11-30 改，DXF 导出审计 P8）：此前写 R12（AC1009）——文件字节是 UTF-8、
 * 头部却声明 `$DWGCODEPAGE = ANSI_936`，按标准读法中文是乱码。R2007 起的 DXF 规范上
 * 就是 UTF-8（`$DWGCODEPAGE` 置 ANSI_1252 占位），字节与声明一致：`ezdxf.readfile(path)`
 * 不传 encoding 中文即正确。图层名仍全 ASCII（CAD 侧按名开关层最稳）。
 * 若业主 CAD 乱码，buildProjectDxf 的 labels: 'ascii' 开关退回纯 ASCII 标注（一行切换，
 * 不动物理几何）。
 *
 * 线型：LTYPE 表真实定义 DASHED（待拆墙 / 排水 / 冷凝水）与 CONTINUOUS；图层线别由
 * addLayer 第三参指定。零长度 LINE 一律不写（addLine 拒绝）——竖直管段的平面投影、圆角
 * 采样的浮点末位重合点都不该成为实体，调用方按语义另画升降符号。
 */

/** DXF 组码对：[code, value]。 */
type Pair = readonly [number, string];

const LAYER_NAME_RE = /^[A-Za-z0-9\-_.$]+$/;

/** 线型名（LTYPE 表里逐个定义；图层按名引用）。 */
export type DxfLinetype = 'CONTINUOUS' | 'DASHED';

/** 线型定义：pattern 为线型元素长度（图纸单位 mm；正 = 落笔段，负 = 空段；0 = 点）。 */
const LINETYPES: Record<DxfLinetype, { description: string; pattern: number[] }> = {
  CONTINUOUS: { description: 'Solid line', pattern: [] },
  // 1:100 出图下约 3mm 实 / 1.5mm 空：墙长 1~8m 时虚线可辨，又不碎成点。
  DASHED: { description: 'Dashed __ __ __', pattern: [30.0, -15.0] },
};

export interface DxfLayerOptions {
  linetype?: DxfLinetype;
  /** 1/100 mm；-3 = 默认。 */
  lineweight?: number;
}

export class DxfWriter {
  private readonly layerOrder: string[] = [];
  private readonly layerColors = new Map<string, number>();
  private readonly layerOptions = new Map<string, DxfLayerOptions>();
  private readonly entities: Pair[][] = [];
  private minX = Infinity;
  private minY = Infinity;
  private maxX = -Infinity;
  private maxY = -Infinity;
  private nextHandle = 0x100;

  /** 图层名必须 ASCII（CAD 按名开关层）；color 为 ACI 色号（1 红 / 2 黄 / 3 绿 / 4 青 / 5 蓝 / 6 洋红 / 7 白）。 */
  addLayer(name: string, color = 7, options: DxfLayerOptions = {}): void {
    if (!LAYER_NAME_RE.test(name)) {
      throw new Error(`DXF layer name must be ASCII word: ${JSON.stringify(name)}`);
    }
    if (!this.layerColors.has(name)) {
      this.layerOrder.push(name);
      this.layerColors.set(name, color);
      this.layerOptions.set(name, options);
    }
  }

  hasLayer(name: string): boolean {
    return this.layerColors.has(name);
  }

  linetypeOf(name: string): DxfLinetype {
    return this.layerOptions.get(name)?.linetype ?? 'CONTINUOUS';
  }

  lineweightOf(name: string): number {
    return this.layerOptions.get(name)?.lineweight ?? -3;
  }

  /** 引用图层时自动补注册（防御：实体引用未注册图层是非法 DXF）。 */
  private touchLayer(layer: string, color = 7): void {
    if (!LAYER_NAME_RE.test(layer)) {
      throw new Error(`DXF layer name must be ASCII word: ${JSON.stringify(layer)}`);
    }
    if (!this.layerColors.has(layer)) {
      this.layerOrder.push(layer);
      this.layerColors.set(layer, color);
      this.layerOptions.set(layer, {});
    }
  }

  private track(x1: number, y1: number, x2: number, y2: number): void {
    this.minX = Math.min(this.minX, x1, x2);
    this.minY = Math.min(this.minY, y1, y2);
    this.maxX = Math.max(this.maxX, x1, x2);
    this.maxY = Math.max(this.maxY, y1, y2);
  }

  private handle(): string {
    this.nextHandle += 1;
    return this.nextHandle.toString(16).toUpperCase();
  }

  /** R2007 实体：句柄（5）+ AcDbEntity 子类标记；AcDb<类型> 标记附在几何组码前。 */
  private push(type: string, body: Pair[]): void {
    this.entities.push([[0, type], [5, this.handle()], [100, 'AcDbEntity'], ...body.slice(0, 1), [100, `AcDb${type}`], ...body.slice(1)]);
  }

  /** 零长度线拒绝写出（返回 false）：平面投影为零的段不是图元，调用方按语义另画升降符号等。 */
  addLine(layer: string, x1: number, y1: number, x2: number, y2: number, override: { color?: number; linetype?: DxfLinetype } = {}): boolean {
    if (Math.abs(x2 - x1) < 1e-4 && Math.abs(y2 - y1) < 1e-4) return false;
    this.touchLayer(layer);
    this.track(x1, y1, x2, y2);
    const body: Pair[] = [[8, layer]];
    if (override.linetype !== undefined) body.push([6, override.linetype]);
    if (override.color !== undefined) body.push([62, String(override.color)]);
    body.push([10, fmt(x1)], [20, fmt(y1)], [30, '0.0'], [11, fmt(x2)], [21, fmt(y2)], [31, '0.0']);
    this.push('LINE', body);
    return true;
  }

  /** 折线按段拆 LINE（closed 时首尾闭合）；零长度段自动跳过（见 addLine）。 */
  addPolyline(layer: string, points: ReadonlyArray<readonly [number, number]>, closed = false): void {
    for (let i = 1; i < points.length; i += 1) {
      this.addLine(layer, points[i - 1][0], points[i - 1][1], points[i][0], points[i][1]);
    }
    if (closed && points.length > 2) {
      const first = points[0];
      const last = points[points.length - 1];
      this.addLine(layer, last[0], last[1], first[0], first[1]);
    }
  }

  addCircle(layer: string, x: number, y: number, radius: number): void {
    if (!(radius > 0)) return;
    this.touchLayer(layer);
    this.track(x - radius, y - radius, x + radius, y + radius);
    this.push('CIRCLE', [
      [8, layer],
      [10, fmt(x)], [20, fmt(y)], [30, '0.0'],
      [40, fmt(radius)],
    ]);
  }

  addArc(layer: string, x: number, y: number, radius: number, startDeg: number, endDeg: number): void {
    if (!(radius > 0)) return;
    this.touchLayer(layer);
    // 包围盒按整圆计（弧是其子集）：EXTMIN/EXTMAX 覆盖所有实体（codex 十二审 minor）。
    this.track(x - radius, y - radius, x + radius, y + radius);
    this.push('ARC', [
      [8, layer],
      [10, fmt(x)], [20, fmt(y)], [30, '0.0'],
      [40, fmt(radius)],
      [50, fmt(startDeg)], [51, fmt(endDeg)],
    ]);
  }

  /** 实心三角（流向箭头）：SOLID 的顶点组码序为 1,2,4,3（第三、第四点重合即三角）。 */
  addTriangle(layer: string, ax: number, ay: number, bx: number, by: number, cx: number, cy: number): void {
    this.touchLayer(layer);
    this.track(Math.min(ax, bx, cx), Math.min(ay, by, cy), Math.max(ax, bx, cx), Math.max(ay, by, cy));
    this.push('SOLID', [
      [8, layer],
      [10, fmt(ax)], [20, fmt(ay)], [30, '0.0'],
      [11, fmt(bx)], [21, fmt(by)], [31, '0.0'],
      [13, fmt(cx)], [23, fmt(cy)], [33, '0.0'],
      [12, fmt(cx)], [22, fmt(cy)], [32, '0.0'],
    ]);
  }

  /** 实心矩形（墙带填充）。 */
  addRectSolid(layer: string, x1: number, y1: number, x2: number, y2: number): void {
    if (Math.abs(x2 - x1) < 1e-4 || Math.abs(y2 - y1) < 1e-4) return;
    this.addTriangle(layer, x1, y1, x2, y1, x2, y2);
    this.addTriangle(layer, x1, y1, x2, y2, x1, y2);
  }

  /**
   * @param align 'center' = 水平居中（对齐点在文字中点）；默认左下角对齐。
   */
  addText(layer: string, x: number, y: number, height: number, text: string, align: 'left' | 'center' = 'left'): void {
    // 换行/控制符规范化（codex 二十审 blocking，已复现）：组码值必须单行——原样写入
    // 'first\nsecond' 会把后续组码错位成正文，整个文件损坏且导出仍报成功。
    const normalized = text.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (normalized === '') return;
    // 文字包围盒按保守上界计（每字符占宽 = 字高，覆盖 CJK 全角）；EXTMIN/EXTMAX 含全部
    // TEXT（codex 十二审 minor）——D-NOTES 等图外说明不致被初始视图裁掉。
    const approxWidth = Math.max(normalized.length, 1) * height;
    const x0 = align === 'center' ? x - approxWidth / 2 : x;
    this.track(x0, y, x0 + approxWidth, y + height);
    const body: Pair[] = [
      [8, layer],
      [10, fmt(x)], [20, fmt(y)], [30, '0.0'],
      [40, fmt(height)],
      [1, normalized],
      [7, 'STANDARD'],
    ];
    if (align === 'center') {
      // 组码 72 = 1（水平居中）时对齐点走 11/21；72 ≠ 0 时 11/21 必须给值。
      body.push([72, '1'], [11, fmt(x)], [21, fmt(y)], [31, '0.0']);
    }
    this.push('TEXT', body);
  }

  /** 产出完整 DXF 文本。空图也会输出合法骨架（HEADER + TABLES + ENTITIES）。 */
  toString(): string {
    const pairs: Pair[] = [];
    const emit = (code: number, value: string): void => {
      pairs.push([code, value]);
    };

    // --- HEADER ---
    emit(0, 'SECTION');
    emit(2, 'HEADER');
    emit(9, '$ACADVER');
    emit(1, 'AC1021');
    // R2007+ 的 DXF 规范上是 UTF-8；$DWGCODEPAGE 只是占位（ezdxf/AutoCAD 写 ANSI_1252）。
    emit(9, '$DWGCODEPAGE');
    emit(3, 'ANSI_1252');
    emit(9, '$INSUNITS');
    emit(70, '4'); // 毫米
    emit(9, '$MEASUREMENT');
    emit(70, '1'); // 公制
    emit(9, '$LWDISPLAY');
    emit(70, '1'); // 显示线宽
    const hasBounds = this.minX !== Infinity;
    emit(9, '$EXTMIN');
    emit(10, hasBounds ? fmt(this.minX - 100) : '0.0');
    emit(20, hasBounds ? fmt(this.minY - 100) : '0.0');
    emit(30, '0.0');
    emit(9, '$EXTMAX');
    emit(10, hasBounds ? fmt(this.maxX + 100) : '0.0');
    emit(20, hasBounds ? fmt(this.maxY + 100) : '0.0');
    emit(30, '0.0');
    emit(0, 'ENDSEC');

    // --- TABLES（线型 + 图层）---
    emit(0, 'SECTION');
    emit(2, 'TABLES');
    emit(0, 'TABLE');
    emit(5, this.handle());
    emit(2, 'LTYPE');
    emit(70, String(Object.keys(LINETYPES).length));
    for (const [name, definition] of Object.entries(LINETYPES)) {
      emit(0, 'LTYPE');
      emit(5, this.handle());
      emit(100, 'AcDbSymbolTableRecord');
      emit(100, 'AcDbLinetypeTableRecord');
      emit(2, name);
      emit(70, '0');
      emit(3, definition.description);
      emit(72, '65');
      emit(73, String(definition.pattern.length));
      emit(40, fmt(definition.pattern.reduce((sum, value) => sum + Math.abs(value), 0)));
      // 负值 = 空段，正值 = 落笔段。
      for (const value of definition.pattern) emit(49, fmt(value));
    }
    emit(0, 'ENDTAB');
    emit(0, 'TABLE');
    emit(5, this.handle());
    emit(2, 'LAYER');
    emit(70, String(this.layerOrder.length + 1)); // 含内建 0 层
    const emitLayer = (name: string, color: number, options: DxfLayerOptions): void => {
      emit(0, 'LAYER');
      emit(5, this.handle());
      emit(100, 'AcDbSymbolTableRecord');
      emit(100, 'AcDbLayerTableRecord');
      emit(2, name);
      emit(70, '0');
      emit(62, String(color));
      emit(6, options.linetype ?? 'CONTINUOUS');
      emit(370, String(options.lineweight ?? -3));
    };
    emitLayer('0', 7, {});
    for (const name of this.layerOrder) emitLayer(name, this.layerColors.get(name) ?? 7, this.layerOptions.get(name) ?? {});
    emit(0, 'ENDTAB');
    emit(0, 'ENDSEC');

    // --- ENTITIES ---
    emit(0, 'SECTION');
    emit(2, 'ENTITIES');
    for (const entity of this.entities) {
      for (const [code, value] of entity) emit(code, value);
    }
    emit(0, 'ENDSEC');
    emit(0, 'EOF');

    return pairs.map(([code, value]) => `${code}\n${value}`).join('\n') + '\n';
  }

  /** 每图层实体计数（导出报告用）。 */
  layerStats(): Record<string, number> {
    const stats: Record<string, number> = {};
    for (const entity of this.entities) {
      const layer = entity.find(([code]) => code === 8)?.[1] ?? '?';
      stats[layer] = (stats[layer] ?? 0) + 1;
    }
    return stats;
  }
}

function fmt(value: number): string {
  // mm 坐标 4 位小数足够（亚微米级）；避免科学计数法（旧 CAD 不认）。
  return value.toFixed(4);
}
