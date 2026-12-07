"use strict";
/**
 * ============================================================================
 * 历史账本快照与明细还原
 * ============================================================================
 *
 * 核心职责
 *   1. 归档时把当日经营参数冻结为快照，避免后续改价/改配方/改开支污染历史；
 *   2. 把一条历史记录还原成可直接渲染的明细视图（商品成本、售价、销量、
 *      店面成本、汇总指标），旧记录没有快照时降级为「仅汇总」。
 *
 * 输入
 *   - buildSnapshot(data, quickRevenue) : 当前店铺数据、方案B 总营收
 *   - buildHistoryDetail(record)        : 一条每日归档记录
 *
 * 输出
 *   - DailySnapshot      : 写入 DailyRecord.snapshot 的持久化快照
 *   - HistoryDetailView  : 历史账本明细弹窗视图（全部文案已格式化）
 *
 * 降级规则
 *   缺少 snapshot 的旧记录不抛异常：hasSnapshot=false，商品/店面成本为空，
 *   只返回汇总指标，并由 legacyTip 说明原因。
 *
 * 依赖
 *   config（文案与默认值）、format（金额/百分比）、calc（数值清洗）
 *
 * @packageDocumentation
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.history = void 0;
exports.buildSnapshot = buildSnapshot;
exports.buildHistoryDetail = buildHistoryDetail;
exports.hasSnapshot = hasSnapshot;
const config_js_1 = require("./config.js");
const format_js_1 = require("./format.js");
const calc_js_1 = require("./calc.js");
const expense_js_1 = require("./expense.js");
const enums_js_1 = require("../types/enums.js");
/** 深拷贝材料明细 */
function cloneMaterials(src) {
    return (Array.isArray(src) ? src : []).map((m) => ({
        name: String((m && m.name) || ''),
        amount: (0, calc_js_1.round2)((0, calc_js_1.num)(m && m.amount))
    }));
}
/** 深拷贝批次配方 */
function cloneBatch(src) {
    return {
        output: Math.max(0, (0, calc_js_1.num)(src && src.output)),
        materials: cloneMaterials(src && src.materials)
    };
}
/** 深拷贝价格方案 */
function clonePlans(src) {
    return (Array.isArray(src) ? src : []).map((p) => ({
        id: p.id,
        name: String((p && p.name) || ''),
        price: (0, calc_js_1.round2)((0, calc_js_1.num)(p && p.price)),
        kind: p.kind
    }));
}
/** 深拷贝固定开支；设备折旧项按原值与年限重算月折旧 */
function cloneExpenses(src) {
    return (Array.isArray(src) ? src : []).map((e) => (0, expense_js_1.normalizeExpense)(e));
}
/**
 * 生成归档快照
 * @param data         当前店铺数据（调用方传入 store.get() 的深拷贝）
 * @param quickRevenue 方案B 录入的当日总营收
 * @returns 与后续改动完全隔离的每日快照
 */
function buildSnapshot(data, quickRevenue) {
    const products = (data.products || []).map((p) => ({
        id: p.id,
        name: String(p.name || ''),
        batch: cloneBatch(p.batch),
        unitMaterials: cloneMaterials(p.unitMaterials),
        lossRate: Math.max(0, (0, calc_js_1.num)(p.lossRate)),
        materialCost: (0, calc_js_1.round2)((0, calc_js_1.num)(p.materialCost)),
        price: (0, calc_js_1.round2)((0, calc_js_1.num)(p.price)),
        sales: Math.max(0, Math.round((0, calc_js_1.num)(p.sales))),
        pricingPlans: clonePlans(p.pricingPlans)
    }));
    return {
        products,
        expenses: cloneExpenses(data.expenses),
        days: Math.max(0, (0, calc_js_1.num)(data.days)),
        estimatedDailyOutput: Math.max(0, (0, calc_js_1.num)(data.estimatedDailyOutput)),
        targetMargin: Math.max(0, (0, calc_js_1.num)(data.targetMargin)),
        quickRevenue: Math.max(0, (0, calc_js_1.round2)((0, calc_js_1.num)(quickRevenue)))
    };
}
/** 构建单个商品的明细行 */
function buildProductRow(product) {
    const cfg = config_js_1.APP_CONFIG.history;
    const qty = Math.max(0, Math.round((0, calc_js_1.num)(product.sales)));
    const price = (0, calc_js_1.num)(product.price);
    const materialCost = (0, calc_js_1.num)(product.materialCost);
    const revenue = (0, calc_js_1.round2)(price * qty);
    const cost = (0, calc_js_1.round2)(materialCost * qty);
    const gross = (0, calc_js_1.round2)(revenue - cost);
    return {
        id: String(product.id),
        name: String(product.name || ''),
        costText: `${cfg.productCostLabel} ${format_js_1.fmt.money(materialCost)}`,
        priceText: `${cfg.productPriceLabel} ${format_js_1.fmt.money(price)}`,
        qtyText: `${cfg.productQtyLabel} ${qty} ${cfg.qtyUnit}`,
        revenueText: `${cfg.productRevenueLabel} ${format_js_1.fmt.money(revenue)}`,
        grossText: `${cfg.productGrossLabel} ${format_js_1.fmt.signedMoney(gross)}`,
        grossClass: gross >= 0 ? 'success' : 'danger'
    };
}
/** 构建店面成本明细行 */
function buildExpenseRow(expense) {
    const cfg = config_js_1.APP_CONFIG.history;
    return {
        id: String(expense.id),
        name: String(expense.name || ''),
        amountText: `${format_js_1.fmt.money(expense.amount)}${cfg.expenseSuffix}`
    };
}
/**
 * 把一条归档记录还原成明细视图
 * @param record 每日归档记录（可能来自旧版本，没有 snapshot）
 * @returns 可直接渲染的明细视图
 */
function buildHistoryDetail(record) {
    const cfg = config_js_1.APP_CONFIG.history;
    const snapshot = record.snapshot;
    const hasSnapshot = !!snapshot;
    const netProfit = (0, calc_js_1.num)(record.netProfit);
    const metrics = [
        {
            key: 'revenue',
            label: cfg.revenueLabel,
            value: format_js_1.fmt.money(record.revenue),
            tone: 'default'
        },
        {
            key: 'variableCost',
            label: cfg.variableCostLabel,
            value: format_js_1.fmt.money(record.variableCost),
            tone: 'default'
        },
        {
            key: 'dailyFixed',
            label: cfg.dailyFixedLabel,
            value: format_js_1.fmt.money(record.dailyFixed),
            tone: 'default'
        },
        {
            key: 'netProfit',
            label: cfg.netProfitLabel,
            value: format_js_1.fmt.signedMoney(netProfit),
            tone: netProfit >= 0 ? 'success' : 'danger'
        },
        {
            key: 'breakeven',
            label: cfg.breakevenLabel,
            value: format_js_1.fmt.money(record.breakeven),
            tone: 'highlight'
        },
        {
            key: 'totalQty',
            label: cfg.totalQtyLabel,
            value: `${Math.max(0, Math.round((0, calc_js_1.num)(record.totalQty)))} ${cfg.qtyUnit}`,
            tone: 'default'
        }
    ];
    const products = hasSnapshot
        ? (snapshot.products || []).map(buildProductRow)
        : [];
    const expenses = hasSnapshot
        ? (snapshot.expenses || []).map(buildExpenseRow)
        : [];
    const expenseTotal = hasSnapshot
        ? (snapshot.expenses || []).reduce((sum, e) => sum + (0, calc_js_1.num)(e.amount), 0)
        : 0;
    const params = hasSnapshot
        ? [
            {
                label: cfg.daysLabel,
                value: `${Math.max(0, (0, calc_js_1.num)(snapshot.days))} ${cfg.daysUnit}`
            },
            {
                label: cfg.outputLabel,
                value: `${Math.max(0, Math.round((0, calc_js_1.num)(snapshot.estimatedDailyOutput)))} ${cfg.qtyUnit}`
            },
            {
                label: cfg.targetMarginLabel,
                value: format_js_1.fmt.percent((0, calc_js_1.num)(snapshot.targetMargin) * 100)
            }
        ]
        : [];
    return {
        id: String(record.id),
        title: cfg.detailTitle,
        date: String(record.date || ''),
        docName: String(record.docName || ''),
        modeText: record.mode === enums_js_1.SaleMode.Total ? cfg.modeTotalText : cfg.modeTableText,
        hasSnapshot,
        legacyTip: hasSnapshot ? '' : cfg.legacyTip,
        note: hasSnapshot ? cfg.snapshotNote : '',
        metrics,
        products,
        productsTitle: cfg.productsTitle,
        productsEmptyText: cfg.productsEmptyText,
        productsEmpty: products.length === 0,
        expenses,
        expensesTitle: cfg.expensesTitle,
        expensesEmptyText: cfg.expensesEmptyText,
        expensesEmpty: expenses.length === 0,
        expenseTotalLabel: cfg.expenseTotalLabel,
        expenseTotalText: `${format_js_1.fmt.money(expenseTotal)}${cfg.expenseSuffix}`,
        params,
        paramsTitle: cfg.paramsTitle,
        hasParams: params.length > 0,
        closeText: cfg.closeText
    };
}
/**
 * 判断记录是否带有可用快照
 * @param record 每日归档记录
 * @returns 是否可还原商品与店面成本明细
 */
function hasSnapshot(record) {
    return !!record.snapshot;
}
/** 汇总导出，便于 domain 以命名空间方式引用 */
exports.history = {
    buildSnapshot,
    buildHistoryDetail,
    hasSnapshot
};
exports.default = exports.history;
