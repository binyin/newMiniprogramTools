/**
 * ============================================================================
 * 本量利分析（CVP / Break-Even Chart）算法模块
 * ============================================================================
 *
 * 核心职责
 *   计算本量利图所需的全部数值：加权平均单价、加权平均单位变动成本、
 *   保本点坐标、当前经营位置，以及图表坐标轴范围。
 *   本模块与 calc.ts 同属数值计算层，是本量利相关数值的唯一来源，
 *   页面层不得自行计算任何金额或比率。
 *
 * 输入
 *   - getWeightedAveragePrice(products)   : 产品列表 → 加权平均单价（元/件）
 *   - getWeightedAverageVariableCost(products) : 产品列表 → 加权平均单位变动成本（元/件）
 *   - getBreakevenPoint(unitPrice, unitVariableCost, dailyFixedCost)
 *                                          : 加权单价、单位变动成本、每日固定成本 → 保本点
 *   - buildCvpChart(params)               : 本量利图计算入参 → 完整图表数据
 *
 * 输出
 *   导出上述函数。金额一律两位小数；非法入参统一归零；除零安全；
 *   无销量时返回 empty 标记，调用方据此展示空态而非绘图。
 *
 * 计算口径说明
 *   - 加权平均以各产品**当前录入的销量**为权重；销量为 0 的产品不参与加权。
 *   - 固定成本在总成本线中表现为 y 轴截距（每日固定总开支）。
 *   - 变动成本为产品的直接材料成本（随销量线性增长的部分）。
 *   - 保本点 = 总收入线与总成本线的交点，即
 *     保本销量 = 每日固定成本 ÷ (加权平均单价 − 加权平均单位变动成本)。
 *
 * @packageDocumentation
 * ============================================================================
 */

import { num, round2 } from './calc.js';
import { logger } from './logger.js';
import type { Money, Product } from '../types/index.js';

const log = logger.child('cvp');

/**
 * 统计参与加权平均的有效销量
 *
 * @param products 产品列表
 * @returns 有效销量合计
 */
function sumSales(products: Product[]): number {
  const list = Array.isArray(products) ? products : [];
  return list.reduce((sum, p) => (p && p.sales > 0 ? sum + Math.max(0, Math.round(num(p.sales))) : sum), 0);
}

/**
 * 计算加权平均单价
 *
 * 权重为各产品当前销量：Σ(销量 × 售价) ÷ Σ销量。
 * 无销量的产品不参与计算。
 *
 * @param products 产品列表
 * @returns 加权平均单价（元/件）；无有效销量时返回 0
 */
export function getWeightedAveragePrice(products: Product[]): Money {
  const list = Array.isArray(products) ? products : [];
  const total = sumSales(list);
  if (total <= 0) return 0;

  const revenue = list.reduce((sum, p) => {
    if (!p || p.sales <= 0) return sum;
    const qty = Math.max(0, Math.round(num(p.sales)));
    return sum + qty * num(p.price);
  }, 0);

  return round2(revenue / total);
}

/**
 * 计算加权平均单位变动成本
 *
 * 权重为各产品当前销量：Σ(销量 × 材料成本) ÷ Σ销量。
 * 变动成本指随销量线性增长的成本，此处为产品的直接材料成本。
 *
 * @param products 产品列表
 * @returns 加权平均单位变动成本（元/件）；无有效销量时返回 0
 */
export function getWeightedAverageVariableCost(products: Product[]): Money {
  const list = Array.isArray(products) ? products : [];
  const total = sumSales(list);
  if (total <= 0) return 0;

  const materialTotal = list.reduce((sum, p) => {
    if (!p || p.sales <= 0) return sum;
    const qty = Math.max(0, Math.round(num(p.sales)));
    return sum + qty * num(p.materialCost);
  }, 0);

  return round2(materialTotal / total);
}

/**
 * 保本点坐标
 */
export interface BreakevenPoint {
  /** 保本销量（件/日）；不保本时为 0 */
  qty: number;
  /** 保本营业额（元） */
  revenue: Money;
  /** 单位边际贡献（元/件）＝ 加权平均单价 − 加权平均单位变动成本 */
  contributionMargin: Money;
  /** 是否存在保本点（边际贡献 <= 0 时不存在） */
  reachable: boolean;
}

/**
 * 求解本量利图的保本点
 *
 * 保本销量 = 每日固定成本 ÷ (加权平均单价 − 加权平均单位变动成本)。
 * 边际贡献 <= 0 时卖得越多亏得越多，不存在保本点。
 *
 * @param unitPrice         加权平均单价（元/件）
 * @param unitVariableCost  加权平均单位变动成本（元/件）
 * @param dailyFixedCost    每日固定总开支（元）
 * @returns 保本点坐标
 */
export function getBreakevenPoint(
  unitPrice: Money,
  unitVariableCost: Money,
  dailyFixedCost: Money
): BreakevenPoint {
  const contribution = round2(num(unitPrice) - num(unitVariableCost));
  const fixed = num(dailyFixedCost);

  if (contribution <= 0) {
    return { qty: 0, revenue: 0, contributionMargin: contribution, reachable: false };
  }

  const qty = Math.ceil(fixed / contribution);
  return {
    qty,
    revenue: round2(qty * num(unitPrice)),
    contributionMargin: contribution,
    reachable: true
  };
}

/** 本量利图计算入参 */
export interface CvpChartParams {
  /** 参与加权平均的产品列表（整店图传全部产品，单品图传单个产品） */
  products: Product[];
  /** 每日固定总开支（元） */
  dailyFixedCost: Money;
  /** 当前总销量（件/日），用于绘制当前位置竖线 */
  currentQty: number;
  /** 当前营业额（元） */
  currentRevenue: Money;
  /** 当前净利（元） */
  currentProfit: Money;
  /** 横轴范围 = 当前销量的倍数 */
  rangeMultiplier: number;
  /** 保本点占横轴范围的余量比例，用于留出标注空间 */
  breakevenPadding: number;
}

/** 本量利图数据 */
export interface CvpChart {
  /** 是否有有效数据可绘制 */
  visible: boolean;
  /** 加权平均单价（元/件） */
  unitPrice: Money;
  /** 加权平均单位变动成本（元/件） */
  unitVariableCost: Money;
  /** 单位边际贡献（元/件） */
  contributionMargin: Money;
  /** 每日固定成本（元） */
  dailyFixedCost: Money;
  /** 当前总销量（件/日） */
  currentQty: number;
  /** 当前营业额（元） */
  currentRevenue: Money;
  /** 当前净利（元） */
  currentProfit: Money;
  /** 保本点 */
  breakeven: BreakevenPoint;
  /** 横轴最大值（件/日） */
  maxQty: number;
  /** 纵轴最大值（元） */
  maxAmount: Money;
}

/**
 * 构建本量利图所需的完整数值
 *
 * 横轴范围 = max(当前销量 × rangeMultiplier, 保本销量 × (1 + breakevenPadding))，
 * 保证保本点始终落在图内且留有标注空间。
 * 纵轴最大值取总收入线与总成本线在横轴末端的较大值。
 *
 * @param params 计算入参
 * @returns 本量利图数据
 */
export function buildCvpChart(params: CvpChartParams): CvpChart {
  const products = Array.isArray(params.products) ? params.products : [];
  const dailyFixedCost = round2(num(params.dailyFixedCost));
  const currentQty = Math.max(0, Math.round(num(params.currentQty)));

  const unitPrice = getWeightedAveragePrice(products);
  const unitVariableCost = getWeightedAverageVariableCost(products);
  const contributionMargin = round2(unitPrice - unitVariableCost);
  const breakeven = getBreakevenPoint(unitPrice, unitVariableCost, dailyFixedCost);

  const multiplier = num(params.rangeMultiplier) > 0 ? num(params.rangeMultiplier) : 2;
  const padding = num(params.breakevenPadding) >= 0 ? num(params.breakevenPadding) : 0.2;

  const maxByCurrent = currentQty * multiplier;
  const maxByBreakeven = breakeven.reachable ? breakeven.qty * (1 + padding) : 0;
  const maxQty = Math.max(Math.ceil(Math.max(maxByCurrent, maxByBreakeven, 1)), 1);

  // 纵轴上限：两条线在横轴末端的较高者
  const revenueAtEnd = unitPrice * maxQty;
  const costAtEnd = dailyFixedCost + unitVariableCost * maxQty;
  const maxAmount = round2(Math.max(revenueAtEnd, costAtEnd, 1));

  const visible = currentQty > 0 && unitPrice > 0;

  if (!visible) {
    log.warn('本量利图数据不足，无法绘制', {
      module: 'cvp.buildCvpChart',
      currentQty,
      unitPrice,
      unitVariableCost
    });
  }

  return {
    visible,
    unitPrice,
    unitVariableCost,
    contributionMargin,
    dailyFixedCost,
    currentQty,
    currentRevenue: round2(num(params.currentRevenue)),
    currentProfit: round2(num(params.currentProfit)),
    breakeven,
    maxQty,
    maxAmount
  };
}

/** 聚合导出对象 */
export const cvp = {
  getWeightedAveragePrice,
  getWeightedAverageVariableCost,
  getBreakevenPoint,
  buildCvpChart
};
