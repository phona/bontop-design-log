/**
 * 白色线型风口（finish=white_linear_louver）的几何口径（2026-12-26 业主：「一长条的百叶很丑，
 * 照参考图改」）。渲染（HvacGeometryBuilder）读这一份常数，不各自写死。
 *
 * 参考图两款的共同点：四边窄白框、白叶为主、叶间只有一道阴影缝——不是深灰格栅，也不是露底边的
 * 细白条。旧画法是「3–7 根 12×30mm 厚叶斜置」：斜看时缝里全是叶片背光的背面，整口读成深灰格栅。
 * 饰面口径沿用 2026-12-17 业主裁定（白框白叶、仅阴影缝，禁黑线/黑框/槽底涂黑）：底板只取中灰。
 *
 * 现口径：叶片是薄片（4mm），斜看时缝里透出的是中灰底板而不是叶片背面；条距约 18mm 随高度取数
 * （3–26 根，儿童房 168 高 = 8 根，与参考图一款一致），叶高占条距 2/3；窄白框压住底板边缘。
 * 叶片一律顺长边：窄长槽（高 > 宽，如底面 80 宽的线槽）按长边建好转 90°，不排成短横条梯格。
 * 尺寸装不下直接抛错（fail-closed），不钳位。
 */

/** 窄白框宽（米）。 */
export const WHITE_LINEAR_LOUVER_FRAME = 0.01;
/** 百叶区离框内缘的分界缝宽（米），缝里透出底板。 */
export const WHITE_LINEAR_LOUVER_SEAM = 0.004;
/** 叶间阴影缝宽（米）。 */
export const WHITE_LINEAR_LOUVER_GAP = 0.006;
/** 白叶目标条距（米），叶高 = 条距 − 阴影缝。 */
export const WHITE_LINEAR_LOUVER_SLAT_PITCH = 0.018;
/** 白叶厚度（沿法线，米）：薄片，缝里才透得出底板。 */
export const WHITE_LINEAR_LOUVER_SLAT_DEPTH = 0.004;
/** 窄白框厚度（沿法线，米），比叶片凸出。 */
export const WHITE_LINEAR_LOUVER_FRAME_DEPTH = 0.016;
/** 底板色（中灰）：只在缝里透出。 */
export const WHITE_LINEAR_LOUVER_SHADOW_COLOR = 0x5f5f5a;
const SLAT_COUNT_RANGE: readonly [number, number] = [3, 26];

/** 百叶区尺寸 [宽, 高] = 风口外尺寸 − 两侧（窄白框 + 分界缝）；装不下即抛错。 */
export function whiteLinearLouverSlatArea(width: number, height: number): [number, number] {
  const inner = (value: number, name: string) => {
    const result = value - 2 * (WHITE_LINEAR_LOUVER_FRAME + WHITE_LINEAR_LOUVER_SEAM);
    if (!(result > 0.001)) {
      throw new Error(`白色线型风口${name} ${value} 装不下窄白框与分界缝（至少 ${2 * (WHITE_LINEAR_LOUVER_FRAME + WHITE_LINEAR_LOUVER_SEAM) + 0.001}）`);
    }
    return result;
  };
  return [inner(width, '宽'), inner(height, '高')];
}

/** 白叶片数：百叶区高度 / 目标条距四舍五入，夹在 3–26。 */
export function whiteLinearSlatCount(slatAreaHeight: number): number {
  return Math.max(SLAT_COUNT_RANGE[0], Math.min(SLAT_COUNT_RANGE[1], Math.round(slatAreaHeight / WHITE_LINEAR_LOUVER_SLAT_PITCH)));
}
