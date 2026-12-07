"use strict";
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
Object.defineProperty(exports, "__esModule", { value: true });
exports.cvp = void 0;
exports.getWeightedAveragePrice = getWeightedAveragePrice;
exports.getWeightedAverageVariableCost = getWeightedAverageVariableCost;
exports.getBreakevenPoint = getBreakevenPoint;
exports.buildCvpChart = buildCvpChart;
const calc_js_1 = require("./calc.js");
const logger_js_1 = require("./logger.js");
const log = logger_js_1.logger.child('cvp');
/**
 * 统计参与加权平均的有效销量
 *
 * @param products 产品列表
 * @returns 有效销量合计
 */
function sumSales(products) {
    const list = Array.isArray(products) ? products : [];
    return list.reduce((sum, p) => (p && p.sales > 0 ? sum + Math.max(0, Math.round((0, calc_js_1.num)(p.sales))) : sum), 0);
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
function getWeightedAveragePrice(products) {
    const list = Array.isArray(products) ? products : [];
    const total = sumSales(list);
    if (total <= 0)
        return 0;
    const revenue = list.reduce((sum, p) => {
        if (!p || p.sales <= 0)
            return sum;
        const qty = Math.max(0, Math.round((0, calc_js_1.num)(p.sales)));
        return sum + qty * (0, calc_js_1.num)(p.price);
    }, 0);
    return (0, calc_js_1.round2)(revenue / total);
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
function getWeightedAverageVariableCost(products) {
    const list = Array.isArray(products) ? products : [];
    const total = sumSales(list);
    if (total <= 0)
        return 0;
    const materialTotal = list.reduce((sum, p) => {
        if (!p || p.sales <= 0)
            return sum;
        const qty = Math.max(0, Math.round((0, calc_js_1.num)(p.sales)));
        return sum + qty * (0, calc_js_1.num)(p.materialCost);
    }, 0);
    return (0, calc_js_1.round2)(materialTotal / total);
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
function getBreakevenPoint(unitPrice, unitVariableCost, dailyFixedCost) {
    const contribution = (0, calc_js_1.round2)((0, calc_js_1.num)(unitPrice) - (0, calc_js_1.num)(unitVariableCost));
    const fixed = (0, calc_js_1.num)(dailyFixedCost);
    if (contribution <= 0) {
        return { qty: 0, revenue: 0, contributionMargin: contribution, reachable: false };
    }
    const qty = Math.ceil(fixed / contribution);
    return {
        qty,
        revenue: (0, calc_js_1.round2)(qty * (0, calc_js_1.num)(unitPrice)),
        contributionMargin: contribution,
        reachable: true
    };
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
function buildCvpChart(params) {
    const products = Array.isArray(params.products) ? params.products : [];
    const dailyFixedCost = (0, calc_js_1.round2)((0, calc_js_1.num)(params.dailyFixedCost));
    const currentQty = Math.max(0, Math.round((0, calc_js_1.num)(params.currentQty)));
    const unitPrice = getWeightedAveragePrice(products);
    const unitVariableCost = getWeightedAverageVariableCost(products);
    const contributionMargin = (0, calc_js_1.round2)(unitPrice - unitVariableCost);
    const breakeven = getBreakevenPoint(unitPrice, unitVariableCost, dailyFixedCost);
    const multiplier = (0, calc_js_1.num)(params.rangeMultiplier) > 0 ? (0, calc_js_1.num)(params.rangeMultiplier) : 2;
    const padding = (0, calc_js_1.num)(params.breakevenPadding) >= 0 ? (0, calc_js_1.num)(params.breakevenPadding) : 0.2;
    const maxByCurrent = currentQty * multiplier;
    const maxByBreakeven = breakeven.reachable ? breakeven.qty * (1 + padding) : 0;
    const maxQty = Math.max(Math.ceil(Math.max(maxByCurrent, maxByBreakeven, 1)), 1);
    // 纵轴上限：两条线在横轴末端的较高者
    const revenueAtEnd = unitPrice * maxQty;
    const costAtEnd = dailyFixedCost + unitVariableCost * maxQty;
    const maxAmount = (0, calc_js_1.round2)(Math.max(revenueAtEnd, costAtEnd, 1));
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
        currentRevenue: (0, calc_js_1.round2)((0, calc_js_1.num)(params.currentRevenue)),
        currentProfit: (0, calc_js_1.round2)((0, calc_js_1.num)(params.currentProfit)),
        breakeven,
        maxQty,
        maxAmount
    };
}
/** 聚合导出对象 */
exports.cvp = {
    getWeightedAveragePrice,
    getWeightedAverageVariableCost,
    getBreakevenPoint,
    buildCvpChart
};
