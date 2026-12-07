/**
 * ============================================================================
 * 本量利图（CVP）绘制模块
 * ============================================================================
 *
 * 核心职责
 *   在 canvas 2d 上绘制本量利折线图：坐标轴、总收入线、总成本线、
 *   保本点标记与当前销量竖线。本模块只负责几何绘制，不做任何数值计算，
 *   所有数值均由 domain 层以视图数据形式提供。
 *
 * 输入
 *   - paintCvpChart(ctx, width, height, chart, config) : 画布上下文、尺寸、视图数据、样式配置
 *   视图数据需包含：maxQty / maxAmount / unitPrice / unitVariableCost /
 *   dailyFixedCost / currentQty / breakevenQty / breakevenRevenue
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
export interface CvpCanvasContext {
  clearRect(x: number, y: number, w: number, h: number): void;
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  stroke(): void;
  fill(): void;
  fillText(text: string, x: number, y: number): void;
  arc(x: number, y: number, radius: number, start: number, end: number): void;
  save(): void;
  restore(): void;
  setLineDash?(pattern: number[]): void;
  strokeStyle: string;
  lineWidth: number;
  fillStyle: string;
  font: string;
  textAlign: string;
  textBaseline: string;
}

/** 绘制所需的图表数值 */
export interface CvpChartData {
  /** 横轴最大值（件/日） */
  maxQty: number;
  /** 纵轴最大值（元） */
  maxAmount: number;
  /** 加权平均单价（元/件） */
  unitPrice: number;
  /** 加权平均单位变动成本（元/件） */
  unitVariableCost: number;
  /** 每日固定成本（元） */
  dailyFixedCost: number;
  /** 当前总销量（件/日） */
  currentQty: number;
  /** 保本销量（件/日） */
  breakevenQty: number;
  /** 保本营业额（元） */
  breakevenRevenue: number;
}

/** 绘制样式配置 */
export interface CvpChartStyle {
  /** 总收入线颜色 */
  revenueLineColor: string;
  /** 总成本线颜色 */
  costLineColor: string;
  /** 坐标轴颜色 */
  axisColor: string;
  /** 网格线颜色 */
  gridColor: string;
  /** 当前销量竖线颜色 */
  currentLineColor: string;
  /** 保本点颜色 */
  breakevenPointColor: string;
  /** 次要文字颜色 */
  subTextColor: string;
  /** 线条宽度（px） */
  lineWidth: number;
  /** 坐标轴线宽（px） */
  axisLineWidth: number;
  /** 虚线间隔（px） */
  dashPattern: number[];
  /** 绘图区四周留白（px） */
  padding: number;
  /** 坐标轴刻度数量 */
  tickCount: number;
  /** 保本点圆点半径（px） */
  pointRadius: number;
  /** 纵轴（营收）轴标题 */
  revenueAxisLabel: string;
}

/**
 * 绘制本量利图
 *
 * 坐标约定：
 * - 原点位于绘图区左下角，x 轴向右为销量递增，y 轴向上为金额递增；
 * - 总收入线自原点出发，斜率为加权平均单价；
 * - 总成本线自 (0, 每日固定成本) 出发，斜率为单位变动成本；
 * - 两线交点即保本点；
 * - 当前销量以竖向虚线标出。
 *
 * @param ctx    Canvas 2D 上下文
 * @param width  逻辑宽度（px）
 * @param height 逻辑高度（px）
 * @param chart  本量利图数值
 * @param config 样式配置
 */
export function paintCvpChart(
  ctx: CvpCanvasContext,
  width: number,
  height: number,
  chart: CvpChartData,
  config: CvpChartStyle
): void {
  if (!ctx || !chart || !config) return;

  const padding = config.padding;
  const plotLeft = padding;
  const plotRight = width - padding;
  const plotTop = padding;
  const plotBottom = height - padding;
  const plotWidth = plotRight - plotLeft;
  const plotHeight = plotBottom - plotTop;

  if (plotWidth <= 0 || plotHeight <= 0) return;

  const maxQty = Math.max(1, chart.maxQty);
  const maxAmount = Math.max(1, chart.maxAmount);

  // 数据坐标 → 画布坐标
  const toX = (qty: number): number =>
    plotLeft + (Math.max(0, Math.min(qty, maxQty)) / maxQty) * plotWidth;
  const toY = (amount: number): number =>
    plotBottom - (Math.max(0, Math.min(amount, maxAmount)) / maxAmount) * plotHeight;

  ctx.clearRect(0, 0, width, height);

  drawGrid(ctx, plotLeft, plotRight, plotTop, plotBottom, maxQty, maxAmount, toX, toY, config);
  drawCurrentQtyLine(ctx, toX, plotTop, plotBottom, chart, config);
  drawLines(ctx, toX, toY, chart, config);
  drawBreakevenPoint(ctx, toX, toY, chart, config);
  drawAxisLabels(ctx, plotLeft, plotRight, plotTop, plotBottom, maxQty, config);
}

/**
 * 绘制网格线与坐标轴
 */
function drawGrid(
  ctx: CvpCanvasContext,
  left: number,
  right: number,
  top: number,
  bottom: number,
  maxQty: number,
  maxAmount: number,
  toX: (qty: number) => number,
  toY: (amount: number) => number,
  config: CvpChartStyle
): void {
  const tickCount = Math.max(2, config.tickCount);

  // 横向网格线（金额刻度）
  ctx.strokeStyle = config.gridColor;
  ctx.lineWidth = config.axisLineWidth;
  for (let i = 0; i <= tickCount; i += 1) {
    const amount = (maxAmount / tickCount) * i;
    const y = toY(amount);
    ctx.beginPath();
    ctx.moveTo(left, y);
    ctx.lineTo(right, y);
    ctx.stroke();
  }

  // 坐标轴
  ctx.strokeStyle = config.axisColor;
  ctx.lineWidth = config.axisLineWidth;
  ctx.beginPath();
  ctx.moveTo(left, top);
  ctx.lineTo(left, bottom);
  ctx.lineTo(right, bottom);
  ctx.stroke();

  // 纵向刻度短线
  ctx.beginPath();
  for (let i = 0; i <= tickCount; i += 1) {
    const qty = (maxQty / tickCount) * i;
    const x = toX(qty);
    ctx.moveTo(x, bottom);
    ctx.lineTo(x, bottom + 4);
  }
  ctx.stroke();
}

/**
 * 绘制当前销量竖线（虚线）
 */
function drawCurrentQtyLine(
  ctx: CvpCanvasContext,
  toX: (qty: number) => number,
  top: number,
  bottom: number,
  chart: CvpChartData,
  config: CvpChartStyle
): void {
  if (!chart.currentQty || chart.currentQty <= 0) return;

  const x = toX(chart.currentQty);
  ctx.save();
  ctx.strokeStyle = config.currentLineColor;
  ctx.lineWidth = config.axisLineWidth;
  if (ctx.setLineDash) {
    ctx.setLineDash(config.dashPattern || []);
  }
  ctx.beginPath();
  ctx.moveTo(x, top);
  ctx.lineTo(x, bottom);
  ctx.stroke();
  if (ctx.setLineDash) {
    ctx.setLineDash([]);
  }
  ctx.restore();
}

/**
 * 绘制总收入线与总成本线
 */
function drawLines(
  ctx: CvpCanvasContext,
  toX: (qty: number) => number,
  toY: (amount: number) => number,
  chart: CvpChartData,
  config: CvpChartStyle
): void {
  // 总收入线：自原点出发
  ctx.strokeStyle = config.revenueLineColor;
  ctx.lineWidth = config.lineWidth;
  ctx.beginPath();
  ctx.moveTo(toX(0), toY(0));
  ctx.lineTo(toX(chart.maxQty), toY(chart.unitPrice * chart.maxQty));
  ctx.stroke();

  // 总成本线：自 (0, 每日固定成本) 出发
  ctx.strokeStyle = config.costLineColor;
  ctx.beginPath();
  ctx.moveTo(toX(0), toY(chart.dailyFixedCost));
  ctx.lineTo(toX(chart.maxQty), toY(chart.dailyFixedCost + chart.unitVariableCost * chart.maxQty));
  ctx.stroke();
}

/**
 * 绘制保本点标记
 */
function drawBreakevenPoint(
  ctx: CvpCanvasContext,
  toX: (qty: number) => number,
  toY: (amount: number) => number,
  chart: CvpChartData,
  config: CvpChartStyle
): void {
  if (!chart.breakevenQty || chart.breakevenQty <= 0) return;

  const x = toX(chart.breakevenQty);
  const y = toY(chart.breakevenRevenue);
  const radius = config.pointRadius;

  ctx.fillStyle = config.breakevenPointColor;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
}

/**
 * 绘制横轴刻度文案与纵轴轴标题
 */
function drawAxisLabels(
  ctx: CvpCanvasContext,
  left: number,
  right: number,
  top: number,
  bottom: number,
  maxQty: number,
  config: CvpChartStyle
): void {
  ctx.fillStyle = config.subTextColor;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.font = '10px sans-serif';

  const tickCount = Math.max(2, config.tickCount);
  for (let i = 0; i <= tickCount; i += 1) {
    const qty = Math.round((maxQty / tickCount) * i);
    const x = left + (right - left) * (i / tickCount);
    ctx.fillText(String(qty), x, bottom + 6);
  }

  // 横轴名称
  ctx.textAlign = 'right';
  ctx.fillText('销量(件)', right, bottom + 18);

  // 纵轴名称（轴顶标注）
  ctx.textAlign = 'left';
  ctx.textBaseline = 'bottom';
  ctx.fillText(config.revenueAxisLabel, left, top - 6);
}

/** 聚合导出对象 */
export const cvpChart = {
  paintCvpChart
};

export default cvpChart;
