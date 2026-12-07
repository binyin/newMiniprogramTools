/**
 * ============================================================================
 * 环形图绘制模块
 * ============================================================================
 *
 * 核心职责
 *   在 canvas 2d 上绘制环形图：按百分比绘制扇区，并在圆心绘制标题与金额。
 *   本模块只负责几何绘制，不做任何数值计算；扇区百分比、颜色与中心文案
 *   均由 domain 层以视图数据形式提供。
 *
 * 输入
 *   - paintDonut(ctx, width, height, data) :
 *       ctx    Canvas 2D 上下文
 *       width  逻辑宽度（px）
 *       height 逻辑高度（px）
 *       data   环形图视图：
 *         segments        扇区列表（percent 为数值百分比，color 为扇区颜色）
 *         centerLabel     圆心标题
 *         centerValue     圆心金额文案
 *         centerLabelColor 圆心标题颜色
 *         centerValueColor 圆心金额颜色
 *
 * 输出
 *   直接在传入的 ctx 上绘制，不返回数据；绘制失败由调用方捕获并记日志。
 *
 * 依赖
 *   纯绘制逻辑，不依赖存储与服务端。
 *
 * @packageDocumentation
 * ============================================================================
 */

/** Canvas 2D 上下文的最小接口（避免依赖 DOM 类型定义） */
export interface DonutCanvasContext {
  clearRect(x: number, y: number, w: number, h: number): void;
  beginPath(): void;
  arc(x: number, y: number, radius: number, start: number, end: number): void;
  stroke(): void;
  fillText(text: string, x: number, y: number): void;
  strokeStyle: string;
  lineWidth: number;
  lineCap: string;
  fillStyle: string;
  font: string;
  textAlign: string;
  textBaseline: string;
}

/** 环形图扇区 */
export interface DonutSegment {
  /** 百分比数值（如 42.31） */
  percent: number;
  /** 扇区颜色（CSS 颜色值） */
  color: string;
}

/** 环形图视图数据 */
export interface DonutChartData {
  /** 扇区列表 */
  segments: DonutSegment[];
  /** 圆心标题 */
  centerLabel: string;
  /** 圆心金额文案 */
  centerValue: string;
  /** 圆心标题颜色 */
  centerLabelColor: string;
  /** 圆心金额颜色 */
  centerValueColor: string;
}

/** 环形图内圈半径占外圈半径的比例 */
const INNER_RADIUS_RATIO = 0.62;
/** 环形图与画布边缘的留白（px） */
const EDGE_PADDING = 6;

/**
 * 绘制环形扇区与中心文字
 * @param ctx    Canvas 2D 上下文
 * @param width  逻辑宽度（px）
 * @param height 逻辑高度（px）
 * @param data   环形图视图
 */
export function paintDonut(
  ctx: DonutCanvasContext,
  width: number,
  height: number,
  data: DonutChartData
): void {
  const cx = width / 2;
  const cy = height / 2;
  const radius = Math.max(0, Math.min(width, height) / 2 - EDGE_PADDING);
  const thickness = Math.max(10, radius * (1 - INNER_RADIUS_RATIO));
  const segments = Array.isArray(data.segments) ? data.segments : [];
  const total = segments.reduce(
    (sum, item) => sum + Math.max(0, Number(item.percent) || 0),
    0
  );

  ctx.clearRect(0, 0, width, height);
  if (total <= 0 || radius <= 0) return;

  let start = -Math.PI / 2;
  segments.forEach((item) => {
    const ratio = Math.max(0, Number(item.percent) || 0) / total;
    const end = start + ratio * Math.PI * 2;
    ctx.beginPath();
    ctx.arc(cx, cy, radius - thickness / 2, start, end);
    ctx.strokeStyle = item.color;
    ctx.lineWidth = thickness;
    ctx.lineCap = 'butt';
    ctx.stroke();
    start = end;
  });

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = data.centerLabelColor;
  ctx.font = `${Math.max(10, Math.round(radius * 0.14))}px sans-serif`;
  ctx.fillText(data.centerLabel, cx, cy - Math.max(8, radius * 0.13));
  ctx.fillStyle = data.centerValueColor;
  ctx.font = `bold ${Math.max(12, Math.round(radius * 0.2))}px sans-serif`;
  ctx.fillText(data.centerValue, cx, cy + Math.max(8, radius * 0.14));
}

/** 聚合导出对象 */
export const donutChart = {
  paintDonut
};

export default donutChart;
