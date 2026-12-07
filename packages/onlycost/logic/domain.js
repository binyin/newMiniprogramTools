"use strict";
/**
 * ============================================================================
 * 领域服务层 —— 页面的唯一业务入口
 * ============================================================================
 *
 * 核心职责
 *   编排算法、存储与服务端适配层，向 ui-layer 暴露粗粒度、可直接渲染的
 *   业务操作。ui-layer 只做「取数 → 渲染」，不参与任何业务计算。
 *
 * 输入
 *   全部方法返回 Promise 或同步结果，失败时抛出 AppError。
 *
 * 输出
 *   导出：
 *   - getSaleView(mode, quickRevenue, draft?) : 售卖页视图数据（可带预览草稿）
 *   - stepSales(id, delta)    : 调整某产品销量
 *   - updateProductSales(id, patch, mode?, quickRevenue?) : 落盘销量
 *   - archiveDailyRecord()    : 归档当日账单并清零销量
 *   - getProductListView()    : 产品列表视图数据（毛利 / 净利参考）
 *   - saveProduct(draft)      : 新建/更新产品
 *   - removeProduct(id)       : 删除产品
 *   - getProductDraft(id?)    : 载入编辑草稿
 *   - getDirectCostPreview(input) : 成本录入实时预览（批次 + 单件）
 *   - getPricingPreview(materialCost, price) : 毛利口径定价演算预览（含建议售价）
 *   - getProfitView()         : 店面利润页视图数据
 *   - getHistoryDetail(id)    : 历史账本明细视图（按归档快照还原）
 *   - loadHistorySimulation(id) : 按历史快照覆盖当前模拟数据
 *   - createNewDocument()     : 新建空白文档（只清销量，保留产品与固定成本）
 *   - removeHistoryRecord(id) : 删除历史归档文档
 *   - getDocumentPickerView() : 启动时的文档选择视图
 *   - getStoreNameView()     : 店名设置项视图（产品目录页顶部）
 *   - setStoreName(name)     : 保存店名（参与文档名称生成）
 *   - renameDocument(name)   : 重命名当前文档
 *   - saveDocumentAs(mode, quickRevenue) : 另存为新文档（保留当前经营数据）
 *   - getProfitDistributionView() : 各产品利润分布视图（利润饼图）
 *   - getExpenseView(open)    : 固定成本视图数据（产品目录页）
 *   - addExpense(input)       : 新增固定开支
 *   - updateExpense(id, patch) : 修改固定开支
 *   - removeExpense(id)       : 删除固定开支
 *   - getDepreciationPreview(originalCost, years) : 设备月折旧预览
 *   - addDepreciationExpense(name, originalCost, years) : 新增设备折旧
 *   - updateDepreciationExpense(id, patch) : 修改设备折旧（自动重算月折旧）
 *   - updateConfig(patch)     : 修改营业天数/预估产量/目标毛利率
 *
 * @packageDocumentation
 * ============================================================================
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.domain = void 0;
exports.getSaleView = getSaleView;
exports.stepSales = stepSales;
exports.updateProductSales = updateProductSales;
exports.archiveDailyRecord = archiveDailyRecord;
exports.getProductListView = getProductListView;
exports.getProductDraft = getProductDraft;
exports.getDirectCostPreview = getDirectCostPreview;
exports.getPricingPreview = getPricingPreview;
exports.saveProduct = saveProduct;
exports.removeProduct = removeProduct;
exports.getProfitDistributionView = getProfitDistributionView;
exports.getCvpChartView = getCvpChartView;
exports.getProductCvpChartView = getProductCvpChartView;
exports.getProfitView = getProfitView;
exports.getExpenseView = getExpenseView;
exports.getDocumentPickerView = getDocumentPickerView;
exports.createNewDocument = createNewDocument;
exports.getStoreNameView = getStoreNameView;
exports.setStoreName = setStoreName;
exports.renameDocument = renameDocument;
exports.saveDocumentAs = saveDocumentAs;
exports.removeHistoryRecord = removeHistoryRecord;
exports.getHistoryDetail = getHistoryDetail;
exports.loadHistorySimulation = loadHistorySimulation;
exports.addExpense = addExpense;
exports.updateExpense = updateExpense;
exports.removeExpense = removeExpense;
exports.getDepreciationPreview = getDepreciationPreview;
exports.addDepreciationExpense = addDepreciationExpense;
exports.updateDepreciationExpense = updateDepreciationExpense;
exports.updateConfig = updateConfig;
const config_js_1 = require("./config.js");
const logger_js_1 = require("./logger.js");
const errors_js_1 = require("./errors.js");
const calc_js_1 = require("./calc.js");
const expense_js_1 = require("./expense.js");
const color_js_1 = require("./color.js");
const cvp_js_1 = require("./cvp.js");
const storage_js_1 = require("./storage.js");
const api_js_1 = require("./api.js");
const format_js_1 = require("./format.js");
const history_js_1 = require("./history.js");
const document_name_js_1 = require("./document-name.js");
const enums_js_1 = require("../types/enums.js");
const log = logger_js_1.logger.child('domain');
/**
 * 计算当前分摊固定成本
 * @param data 店铺数据
 * @returns 单品分摊固定成本（元/件）
 */
function resolveApportion(data) {
    const dailyFixed = calc_js_1.calc.getDailyFixedCost(data.expenses, data.days);
    return calc_js_1.calc.getApportionPerItem(dailyFixed, data.estimatedDailyOutput);
}
/**
 * 归一化销量：非法/负数夹紧为 0，并记录诊断日志
 * @param value 原始值
 * @param field 字段名
 * @param id    产品 ID
 * @returns 非负整数销量
 */
function normalizeQty(value, field, id) {
    const raw = Number(value);
    if (!isFinite(raw) || raw < 0) {
        log.warn('销量入参非法，已夹紧为 0', { module: 'domain.normalizeQty', id, field, value });
    }
    return Math.max(0, Math.round((0, calc_js_1.num)(value)));
}
/**
 * 将单个销量字段写入产品
 * @param product 产品
 * @param field   字段
 * @param value   目标值
 * @param id      产品 ID（日志上下文）
 */
function applySalesField(product, field, value, id) {
    if (field === 'sales') {
        product.sales = normalizeQty(value, field, id);
        return;
    }
    throw (0, errors_js_1.createAppError)(errors_js_1.ErrorCode.ValidationFailed, '未知销量字段', { id, field });
}
/**
 * 将销量补丁写入产品
 * @param product 产品
 * @param patch   销量补丁
 * @param id      产品 ID（日志上下文）
 */
function applySalesPatch(product, patch, id) {
    const safe = patch || {};
    if (safe.sales !== undefined)
        applySalesField(product, 'sales', safe.sales, id);
}
/**
 * 组装毛利率 / 净利率视图
 * 毛利率 = 毛利 ÷ 营收；净利率 = 净利 ÷ 营收；营收为 0 时均记 0。
 * @param revenue     营收（元）
 * @param grossProfit 毛利（元）
 * @param netProfit   净利（元）
 * @returns 可直接渲染的利润率视图
 */
function buildMarginSummary(revenue, grossProfit, netProfit) {
    const cfg = config_js_1.APP_CONFIG.analysis;
    const safeRevenue = (0, calc_js_1.num)(revenue);
    const grossMargin = safeRevenue > 0 ? (0, calc_js_1.round2)(((0, calc_js_1.num)(grossProfit) / safeRevenue) * 100) : 0;
    const netMargin = safeRevenue > 0 ? (0, calc_js_1.round2)(((0, calc_js_1.num)(netProfit) / safeRevenue) * 100) : 0;
    return {
        grossLabel: cfg.grossMarginLabel,
        grossText: format_js_1.fmt.percent(grossMargin),
        grossClass: (0, calc_js_1.num)(grossProfit) >= 0 ? 'positive' : 'negative',
        netLabel: cfg.netMarginLabel,
        netText: format_js_1.fmt.percent(netMargin),
        netClass: (0, calc_js_1.num)(netProfit) >= 0 ? 'positive' : 'negative'
    };
}
/**
 * 按饼图上限拆分项目
 *
 * 项目数不超过上限时全部单独展示；超过上限时保留前 N−1 项，
 * 剩余项目合并为「其他」，保证最终扇区数不超过上限。
 *
 * @param items     已排序的项目列表
 * @param maxSlices 单张饼图最多展示的分区数（含「其他」）
 * @returns visible 单独展示的项目；rest 需要合并为「其他」的项目
 */
function splitPieItems(items, maxSlices) {
    const max = Math.max(1, Math.floor((0, calc_js_1.num)(maxSlices)));
    if (items.length <= max) {
        return { visible: items, rest: [] };
    }
    return {
        visible: items.slice(0, max - 1),
        rest: items.slice(max - 1)
    };
}
/**
 * 将整店 / 单品的分析数据组装为统一视图
 * @param params 分析参数
 * @returns 可直接渲染的分析视图
 */
function composeAnalysisView(params) {
    const cfg = config_js_1.APP_CONFIG.analysis;
    const pieCfg = config_js_1.APP_CONFIG.pie;
    const split = splitPieItems(params.costItems, pieCfg.maxSlices);
    const visibleNames = split.visible.map((item) => item.name);
    if (split.rest.length) {
        visibleNames.push(pieCfg.otherLabel);
    }
    // 同图内一次性分配颜色：跨图同名同色，图内互不相同
    const colors = assignCostItemColors(visibleNames);
    const items = split.visible.map((item) => toCostItemView(item, params.totalCost, colors));
    if (split.rest.length) {
        const restAmount = (0, calc_js_1.round2)(split.rest.reduce((sum, item) => sum + item.amount, 0));
        items.push(toCostItemView({ name: pieCfg.otherLabel, amount: restAmount }, params.totalCost, colors));
    }
    const visible = params.visible && items.length > 0;
    return {
        visible,
        title: params.title,
        emptyText: params.emptyText,
        margins: buildMarginSummary(params.revenue, params.grossProfit, params.netProfit),
        netProfitLabel: cfg.netProfitLabel,
        netProfitText: format_js_1.fmt.signedMoney(params.netProfit),
        revenueLabel: cfg.revenueLabel,
        revenueText: format_js_1.fmt.money(params.revenue),
        costTitle: cfg.costTitle,
        totalCostText: format_js_1.fmt.money(params.totalCost),
        costItems: visible ? items : [],
        centerLabel: cfg.chartCenterLabel,
        centerValue: format_js_1.fmt.money(params.totalCost),
        centerLabelColor: cfg.chartCenterLabelColor,
        centerValueColor: cfg.chartCenterValueColor,
        note: params.note
    };
}
/**
 * 构建整店利润分析视图
 * @param overview 整店当日汇总
 * @param products 原始产品列表（含材料明细）
 * @returns 可直接渲染的分析视图
 */
function buildAnalysisView(overview, products) {
    const cfg = config_js_1.APP_CONFIG.analysis;
    const totalCost = (0, calc_js_1.round2)(overview.variableCost + overview.dailyFixed);
    const visible = overview.mode === enums_js_1.SaleMode.Table && overview.totalQty > 0;
    let items = [];
    if (visible) {
        try {
            items = calc_js_1.calc.getCostBreakdown(products, overview.dailyFixed);
        }
        catch (e) {
            log.errorFrom(e, {
                module: 'domain.buildAnalysisView',
                totalQty: overview.totalQty,
                totalCost,
                productCount: products.length
            });
        }
    }
    return composeAnalysisView({
        title: cfg.title,
        emptyText: cfg.emptyText,
        note: cfg.note,
        visible,
        revenue: overview.revenue,
        grossProfit: (0, calc_js_1.round2)(overview.revenue - overview.variableCost),
        netProfit: overview.netProfit,
        totalCost,
        costItems: items
    });
}
/**
 * 构建单品利润分析视图
 *
 * 固定成本口径：单品分摊固定成本（元/件）× 该单品销量。
 *
 * @param stat    单品当日统计
 * @param product 原始产品（含材料明细）
 * @returns 可直接渲染的分析视图
 */
function buildProductAnalysisView(stat, product) {
    const cfg = config_js_1.APP_CONFIG.analysis;
    const qty = Math.max(0, Math.round((0, calc_js_1.num)(stat.sales)));
    const fixedCost = (0, calc_js_1.round2)(qty * (0, calc_js_1.num)(stat.apportion));
    const totalCost = (0, calc_js_1.round2)((0, calc_js_1.num)(stat.cost) + fixedCost);
    const netProfit = (0, calc_js_1.round2)((0, calc_js_1.num)(stat.revenue) - totalCost);
    const visible = qty > 0;
    let items = [];
    if (visible) {
        try {
            const target = Object.assign({}, product, { sales: qty });
            items = calc_js_1.calc.getCostBreakdown([target], fixedCost);
        }
        catch (e) {
            log.errorFrom(e, {
                module: 'domain.buildProductAnalysisView',
                productId: stat.id,
                qty,
                fixedCost,
                totalCost
            });
        }
    }
    return composeAnalysisView({
        title: cfg.productTitle,
        emptyText: cfg.productEmptyText,
        note: cfg.productNote,
        visible,
        revenue: stat.revenue,
        grossProfit: (0, calc_js_1.round2)((0, calc_js_1.num)(stat.revenue) - (0, calc_js_1.num)(stat.cost)),
        netProfit,
        totalCost,
        costItems: items
    });
}
/**
 * 为同一张成本饼图分配颜色
 *
 * 规则：跨图同名同色 + 图内互不相同。
 * 详见 logic/color.ts 的 assignByName。
 *
 * @param names 该图内全部成本项名称
 * @returns 名称 → 颜色
 */
function assignCostItemColors(names) {
    const cfg = config_js_1.APP_CONFIG.analysis;
    const pieCfg = config_js_1.APP_CONFIG.pie;
    const assignment = (0, color_js_1.assignByName)(names, {
        palette: cfg.chartColors,
        fixedColors: {
            ...cfg.fixedCostColors,
            [pieCfg.otherLabel]: pieCfg.otherColor
        },
        minDistance: cfg.chartMinColorDistance
    });
    return assignment.colors;
}
/**
 * 将成本项转换为视图项
 * @param item      成本项
 * @param totalCost 总成本
 * @param colors    本图已分配的颜色（名称 → 颜色）
 * @returns 成本项视图
 */
function toCostItemView(item, totalCost, colors) {
    const percent = totalCost > 0 ? (0, calc_js_1.round2)((item.amount / totalCost) * 100) : 0;
    return {
        name: item.name,
        amountText: format_js_1.fmt.money(item.amount),
        percent,
        percentText: format_js_1.fmt.percent(percent),
        color: colors[item.name] || ''
    };
}
/**
 * 读取售卖页视图数据
 * @param mode         记账模式
 * @param quickRevenue 方案B 已录入总额
 * @param draft        可选：拖动中的预览草稿（不落盘）
 * @returns 售卖页视图数据
 */
function getSaleView(mode, quickRevenue, draft) {
    const data = storage_js_1.store.get();
    if (draft) {
        const target = data.products.find((p) => String(p.id) === String(draft.id));
        if (!target) {
            throw (0, errors_js_1.createAppError)(errors_js_1.ErrorCode.NotFound, '产品不存在', { id: draft.id, module: 'domain.getSaleView.draft' });
        }
        applySalesField(target, draft.field, draft.value, draft.id);
    }
    const overview = calc_js_1.calc.calcDailyOverview({
        products: data.products,
        expenses: data.expenses,
        days: data.days,
        estimatedDailyOutput: data.estimatedDailyOutput,
        mode,
        quickRevenue
    });
    const cfg = config_js_1.APP_CONFIG.analysis;
    const activeDoc = findActiveDocument(data);
    const productById = new Map();
    data.products.forEach((p) => productById.set(String(p.id), p));
    const rows = overview.products.map((p) => {
        const profit = (0, calc_js_1.round2)(p.revenue - p.cost);
        const source = productById.get(String(p.id));
        let analysis;
        let productCvp;
        if (source) {
            analysis = buildProductAnalysisView(p, source);
            try {
                productCvp = getProductCvpChartView(p.id);
            }
            catch (e) {
                log.errorFrom(e, {
                    module: 'domain.getSaleView',
                    productId: p.id,
                    productName: p.name
                });
                productCvp = buildCvpChartView({
                    products: [],
                    dailyFixedCost: 0,
                    currentRevenue: 0,
                    currentProfit: 0,
                    title: config_js_1.APP_CONFIG.cvp.productSectionTitle,
                    sectionTitle: String(p.name || ''),
                    note: cfg.productNote
                });
            }
        }
        else {
            log.error('单品分析缺少产品源数据，已降级为空分析', {
                module: 'domain.getSaleView',
                productId: p.id,
                productName: p.name
            });
            analysis = composeAnalysisView({
                title: cfg.productTitle,
                emptyText: cfg.productEmptyText,
                note: cfg.productNote,
                visible: false,
                revenue: p.revenue,
                grossProfit: 0,
                netProfit: 0,
                totalCost: 0,
                costItems: []
            });
            productCvp = buildCvpChartView({
                products: [],
                dailyFixedCost: 0,
                currentRevenue: 0,
                currentProfit: 0,
                title: config_js_1.APP_CONFIG.cvp.productSectionTitle,
                sectionTitle: String(p.name || ''),
                note: cfg.productNote
            });
        }
        return {
            id: p.id,
            name: p.name,
            fullCostText: `全成本:${format_js_1.fmt.money(p.fullCost)}`,
            priceText: format_js_1.fmt.money(p.price),
            materialCostText: format_js_1.fmt.money(p.materialCost),
            sales: p.sales,
            profitText: format_js_1.fmt.money(profit),
            grossMarginText: `${cfg.grossMarginLabel} ${format_js_1.fmt.percent(p.grossMargin)}`,
            profitClass: profit >= 0 ? 'positive' : 'negative',
            analysis,
            cvp: productCvp
        };
    });
    return {
        mode,
        breakeven: format_js_1.fmt.money(overview.breakevenLine),
        dailyFixedText: format_js_1.fmt.money(overview.dailyFixed),
        revenue: format_js_1.fmt.money(overview.revenue),
        netProfit: format_js_1.fmt.money(overview.netProfit),
        netProfitClass: overview.netProfit >= 0 ? 'positive' : 'negative',
        rows,
        quickRevenue: quickRevenue ? format_js_1.fmt.plain(quickRevenue) : '',
        showEmpty: rows.length === 0,
        emptyText: config_js_1.APP_CONFIG.ui.saleEmptyText,
        totalQty: overview.totalQty,
        totalQtyText: String(overview.totalQty),
        sliderMin: config_js_1.APP_CONFIG.sale.sliderMin,
        sliderMax: config_js_1.APP_CONFIG.sale.sliderMax,
        sliderStep: config_js_1.APP_CONFIG.sale.sliderStep,
        docStatusText: activeDoc
            ? config_js_1.APP_CONFIG.document.activeTemplate.replace('{date}', activeDoc.date)
            : config_js_1.APP_CONFIG.document.draftText,
        hasActiveDoc: !!activeDoc,
        docName: resolveCurrentDocName(data, activeDoc),
        docNameCustomized: !!activeDoc ? !!activeDoc.docName : !!data.draftDocName
    };
}
/**
 * 解析当前操作文档的展示名称
 *
 * 规则：
 * - 已归档文档：优先取归档时保存的 docName；旧记录缺该字段时按规则回算；
 * - 未归档的新建文档：优先取用户自定义的 draftDocName；
 *   否则按「店名 + 当天日期 + 营收」自动生成。
 *
 * @param data     当前店铺数据
 * @param activeDoc 当前归档记录（可能为空）
 * @returns 文档名称
 */
function resolveCurrentDocName(data, activeDoc) {
    if (activeDoc) {
        return document_name_js_1.documentName.resolveDocName(activeDoc, data.storeName);
    }
    const draft = String(data.draftDocName || '').trim();
    if (draft)
        return draft;
    return document_name_js_1.documentName.buildDocName(format_js_1.fmt.date(), data.storeName);
}
/**
 * 解析归档时写入记录的文档名称
 *
 * 规则：
 * - 覆盖已有文档：保留该文档已有的名称（用户重命名过就不被自动规则覆盖）；
 *   旧记录没有名称时按规则回算。
 * - 新建归档：优先用未归档文档的自定义名称（重命名 / 另存为预填），
 *   否则按「店名 + 日期 + 营收」生成。
 *
 * @param data  当前店铺数据
 * @param target 目标归档记录（覆盖时非空）
 * @param today  当天日期
 * @returns 归档文档名称
 */
function resolveArchiveDocName(data, target, today) {
    if (target) {
        const existing = String(target.docName || '').trim();
        if (existing)
            return existing;
        return document_name_js_1.documentName.buildDocName(target.date || today, data.storeName);
    }
    const draft = String(data.draftDocName || '').trim();
    if (draft)
        return draft;
    return document_name_js_1.documentName.buildDocName(today, data.storeName);
}
/**
 * 调整某产品当日销量
 * @param id    产品 ID
 * @param delta 增减数量（可为负），下限为 0
 * @returns 更新后的售卖页视图数据
 */
function stepSales(id, delta) {
    const step = (0, calc_js_1.num)(delta);
    if (step === 0) {
        log.warn('销量步进为 0，已忽略', { id, delta });
    }
    try {
        storage_js_1.store.update((data) => {
            const product = data.products.find((p) => String(p.id) === String(id));
            if (!product) {
                throw (0, errors_js_1.createAppError)(errors_js_1.ErrorCode.NotFound, '产品不存在', { id });
            }
            product.sales = Math.max(0, (0, calc_js_1.num)(product.sales) + step);
            return data;
        });
    }
    catch (e) {
        log.errorFrom(e, { module: 'domain.stepSales', id, delta });
        throw e;
    }
    return getSaleView(enums_js_1.SaleMode.Table, 0);
}
/**
 * 落盘产品的销量
 * @param id           产品 ID
 * @param patch        待更新字段
 * @param mode         返回视图使用的记账模式
 * @param quickRevenue 方案B 已录入总额
 * @returns 更新后的售卖页视图数据
 */
function updateProductSales(id, patch, mode = enums_js_1.SaleMode.Table, quickRevenue = 0) {
    try {
        storage_js_1.store.update((data) => {
            const product = data.products.find((p) => String(p.id) === String(id));
            if (!product) {
                throw (0, errors_js_1.createAppError)(errors_js_1.ErrorCode.NotFound, '产品不存在', { id });
            }
            applySalesPatch(product, patch, id);
            return data;
        });
    }
    catch (e) {
        log.errorFrom(e, { module: 'domain.updateProductSales', id, patch, mode });
        throw e;
    }
    return getSaleView(mode, quickRevenue);
}
/**
 * 归档当日账单：写入历史账本、清零所有产品销量
 * @param mode         记账模式
 * @param quickRevenue 方案B 录入总额
 * @returns 归档后的记录
 */
function archiveDailyRecord(mode, quickRevenue) {
    const data = storage_js_1.store.get();
    const overview = calc_js_1.calc.calcDailyOverview({
        products: data.products,
        expenses: data.expenses,
        days: data.days,
        estimatedDailyOutput: data.estimatedDailyOutput,
        mode,
        quickRevenue
    });
    const today = format_js_1.fmt.date();
    // 当前正在编辑的文档：保存归档时覆盖它，保留原 ID、日期与历史账本中的位置
    const active = findActiveDocument(data);
    // 同日已存在的归档记录：即使当前没有编辑中的文档，也按日期覆盖同一条记录
    const sameDay = (data.history || []).find((h) => h.date === today);
    const target = active || sameDay || null;
    const record = {
        id: target ? target.id : format_js_1.fmt.uid(),
        date: target ? target.date : today,
        docName: resolveArchiveDocName(data, target, today),
        revenue: (0, calc_js_1.round2)(overview.revenue),
        netProfit: (0, calc_js_1.round2)(overview.netProfit),
        dailyFixed: (0, calc_js_1.round2)(overview.dailyFixed),
        variableCost: (0, calc_js_1.round2)(overview.variableCost),
        breakeven: (0, calc_js_1.round2)(overview.breakevenLine),
        mode: overview.mode,
        totalQty: overview.totalQty,
        // 冻结归档瞬间的商品成本/售价/销量与店面成本，供历史账本还原明细
        snapshot: history_js_1.history.buildSnapshot(data, quickRevenue)
    };
    const overwritten = !!target;
    try {
        storage_js_1.store.update((d) => {
            if (overwritten) {
                // 原地覆盖：保持原记录在历史账本中的位置不变
                const index = d.history.findIndex((h) => String(h.id) === String(record.id));
                if (index >= 0) {
                    d.history[index] = record;
                }
                else {
                    d.history.unshift(record);
                }
            }
            else {
                d.history.unshift(record);
            }
            // 当前操作文档指向刚保存的这条记录
            d.activeDocId = record.id;
            // 名称已固化到归档记录上，清空未归档文档的临时名称
            d.draftDocName = undefined;
            return d;
        });
    }
    catch (e) {
        log.errorFrom(e, { module: 'domain.archiveDailyRecord', overwritten, recordId: record.id });
        throw e;
    }
    api_js_1.api.uploadDailyRecord(record).catch((e) => {
        log.errorFrom(e, { module: 'domain.archiveDailyRecord.upload', recordId: record.id });
    });
    return { record, overwritten };
}
/**
 * 查找当前正在编辑的归档文档
 *
 * activeDocId 指向 history 中的一条记录；为空或指向的记录已不存在时视为没有文档。
 *
 * @param data 当前店铺数据
 * @returns 当前归档记录或空值
 */
function findActiveDocument(data) {
    if (data.activeDocId === undefined || data.activeDocId === null)
        return null;
    const id = String(data.activeDocId);
    const found = (data.history || []).find((h) => String(h.id) === id);
    return found || null;
}
/**
 * 占位符模板替换（仅支持 {key} 形式）
 * @param template 模板文本
 * @param vars     占位符取值表
 * @returns 替换后的文本
 */
function applyTemplate(template, vars) {
    return String(template).replace(/\{(\w+)\}/g, (match, key) => Object.prototype.hasOwnProperty.call(vars, key) ? vars[key] : match);
}
/**
 * 产品材料的读取兜底：优先 unitMaterials，其次旧版 materials
 * @param product 产品
 * @returns 每件金额口径的材料明细
 */
function readUnitMaterials(product) {
    if (Array.isArray(product.unitMaterials))
        return product.unitMaterials;
    return Array.isArray(product.materials) ? product.materials : [];
}
/**
 * 产品批次配方的读取兜底（旧数据没有 batch 字段）
 * @param product 产品
 * @returns 批次配方
 */
function readBatch(product) {
    const batch = product.batch;
    if (!batch)
        return { output: 0, materials: [] };
    return {
        output: Math.max(0, (0, calc_js_1.num)(batch.output)),
        materials: Array.isArray(batch.materials) ? batch.materials : []
    };
}
/**
 * 草稿行：把数值材料转成输入态（金额为 0 时留空，便于直接输入）
 * @param materials 数值材料明细
 * @returns 输入态行
 */
function toCostRowDrafts(materials) {
    return (Array.isArray(materials) ? materials : []).map((m) => ({
        name: String((m && m.name) || ''),
        amount: (0, calc_js_1.num)(m && m.amount) > 0 ? format_js_1.fmt.plain(m.amount) : ''
    }));
}
/**
 * 保存前清洗成本行：空行剔除，空名称用默认名兜底
 * @param rows         输入行
 * @param fallbackName 名称兜底
 * @returns 金额 > 0 的材料明细
 */
function sanitizeCostRows(rows, fallbackName) {
    return (Array.isArray(rows) ? rows : [])
        .map((m) => ({
        name: String((m && m.name) || '').trim() || fallbackName,
        amount: (0, calc_js_1.num)(m && m.amount)
    }))
        .filter((m) => m.amount > 0);
}
/**
 * 百分数输入 → 损耗率
 * 空值/非法/负数按 0 处理（即不折算损耗），超过上限夹到 maxLossRate。
 * @param input 百分数（如 `3` 表示 3%）
 * @returns 损耗率（0~0.99）
 */
function parseLossPercent(input) {
    const cfg = config_js_1.APP_CONFIG.costEntry;
    if (input === undefined || input === null || input === '')
        return 0;
    const percent = (0, calc_js_1.num)(input);
    if (!Number.isFinite(percent) || percent < 0)
        return 0;
    return Math.min(percent / 100, cfg.maxLossRate);
}
/**
 * 损耗率 → 百分数输入文本
 * @param rate 损耗率（0~1）
 * @returns 如 `3`
 */
function toLossPercentText(rate) {
    const safe = Math.max(0, Math.min((0, calc_js_1.num)(rate), 1));
    return format_js_1.fmt.plain(safe * 100);
}
/**
 * 构建成本录入弹窗静态文案
 *
 * 建议售价相关文案含目标毛利率与取整步长，需要读取当前店铺配置，
 * 因此本函数接收店铺数据。
 *
 * @param data 店铺数据（提供 targetMargin）
 * @returns 文案集合
 */
function buildCostEntryTexts(data) {
    const cfg = config_js_1.APP_CONFIG.costEntry;
    // 模板里的 {rate} 后面自带 '%'，因此这里传裸数字
    const rateText = format_js_1.fmt.plain((0, calc_js_1.round2)((0, calc_js_1.num)(data.targetMargin) * 100));
    const stepText = `${format_js_1.fmt.plain(config_js_1.APP_CONFIG.pricing.suggestPriceStep)}`;
    return {
        batchTitle: cfg.batchTitle,
        batchHint: cfg.batchHint,
        batchNamePlaceholder: cfg.batchNamePlaceholder,
        batchAmountPlaceholder: cfg.batchAmountPlaceholder,
        batchAddText: cfg.batchAddText,
        batchOutputLabel: cfg.batchOutputLabel,
        batchOutputPlaceholder: cfg.batchOutputPlaceholder,
        batchTotalLabel: cfg.batchTotalLabel,
        batchPerUnitLabel: cfg.batchPerUnitLabel,
        unitTitle: cfg.unitTitle,
        unitHint: cfg.unitHint,
        unitToggleOpen: cfg.unitToggleOpen,
        unitToggleClosed: cfg.unitToggleClosed,
        unitNamePlaceholder: cfg.unitNamePlaceholder,
        unitAmountPlaceholder: cfg.unitAmountPlaceholder,
        unitAddText: cfg.unitAddText,
        unitTotalLabel: cfg.unitTotalLabel,
        directCostLabel: cfg.directCostLabel,
        baseCostLabel: cfg.baseCostLabel,
        lossLabel: cfg.lossLabel,
        lossUnit: cfg.lossUnit,
        lossPlaceholder: cfg.lossPlaceholder,
        lossAmountLabel: cfg.lossAmountLabel,
        grossProfitLabel: cfg.grossProfitLabel,
        grossMarginLabel: cfg.grossMarginLabel,
        suggestPriceLabel: cfg.suggestPriceLabel,
        suggestPriceTitle: applyTemplate(cfg.suggestPriceTitleTemplate, { rate: rateText }),
        suggestPriceHint: applyTemplate(cfg.suggestPriceHintTemplate, {
            rate: rateText,
            step: stepText
        }),
        suggestPriceRowLabel: applyTemplate(cfg.suggestPriceRowLabelTemplate, { rate: rateText })
    };
}
/**
 * 统计产品的直接成本项数
 *
 * 直接成本项 = 批次材料 + 单件另加成本中「金额 > 0」的条目。
 * 仅用于毛利健康徽标判定，不参与任何成本金额计算。
 *
 * @param product 产品
 * @returns 直接成本项数（非负整数）
 */
function countDirectCostItems(product) {
    const batch = readBatch(product);
    // 批次未启用（产量 ≤ 0）时，批次材料不参与单件成本，也不计为成本项
    const batchRows = batch.output > 0 ? batch.materials : [];
    const rows = batchRows.concat(readUnitMaterials(product));
    return rows.filter((item) => (0, calc_js_1.num)(item && item.amount) > 0).length;
}
/**
 * 判断产品毛利是否达到健康阈值
 *
 * 阈值按直接成本项数选择：项数 ≤ strictCostItemLimit 时用 strictGrossMargin，
 * 其余用 grossMargin；两种情况都要求毛利率严格高于阈值。
 *
 * @param price         售价（元）
 * @param materialCost  直接成本（元）
 * @param costItemCount 直接成本项数
 * @returns 是否达到健康阈值
 */
function isGrossMarginHealthy(price, materialCost, costItemCount) {
    const cfg = config_js_1.APP_CONFIG.productList.health;
    const margin = calc_js_1.calc.getGrossProfit((0, calc_js_1.num)(price), (0, calc_js_1.num)(materialCost)).margin;
    const threshold = costItemCount <= cfg.strictCostItemLimit ? cfg.strictGrossMargin : cfg.grossMargin;
    return margin > threshold;
}
/**
 * 读取产品列表视图数据
 * @returns 产品视图数组
 */
function getProductListView() {
    const data = storage_js_1.store.get();
    const apportion = resolveApportion(data);
    const costCfg = config_js_1.APP_CONFIG.costEntry;
    const healthCfg = config_js_1.APP_CONFIG.productList.health;
    const listCfg = config_js_1.APP_CONFIG.productList;
    return data.products.map((p) => {
        const materialCost = (0, calc_js_1.num)(p.materialCost);
        const price = (0, calc_js_1.num)(p.price);
        const fullCost = calc_js_1.calc.getFullCost(materialCost, apportion);
        const gross = calc_js_1.calc.getGrossProfit(price, materialCost);
        const net = calc_js_1.calc.getNetProfit(price, fullCost);
        const healthy = isGrossMarginHealthy(price, materialCost, countDirectCostItems(p));
        const batch = readBatch(p);
        const batchTotal = calc_js_1.calc.getDirectCost(batch, readUnitMaterials(p)).batchTotal;
        const hasBatch = batch.output > 0 && batchTotal > 0;
        return {
            id: p.id,
            name: p.name,
            badgeText: healthy ? healthCfg.healthyBadge : healthCfg.lowMarginBadge,
            badgeClass: healthy ? 'green' : 'red',
            line1: `售价: ${format_js_1.fmt.money(p.price)} | 真实全成本: ${format_js_1.fmt.money(fullCost)}`,
            line2: applyTemplate(listCfg.grossLineTemplate, {
                profit: format_js_1.fmt.money(gross.profit),
                margin: format_js_1.fmt.percent(gross.margin)
            }),
            line3: applyTemplate(listCfg.netLineTemplate, {
                profit: format_js_1.fmt.money(net.profit),
                margin: format_js_1.fmt.percent(net.margin)
            }),
            line4: hasBatch
                ? applyTemplate(costCfg.listBatchLineTemplate, {
                    output: String(batch.output),
                    material: format_js_1.fmt.money(batchTotal)
                })
                : '',
            hasLine4: hasBatch
        };
    });
}
/**
 * 载入产品编辑草稿
 * @param id 产品 ID，缺省表示新建
 * @returns 产品草稿
 */
function getProductDraft(id) {
    const data = storage_js_1.store.get();
    const costCfg = config_js_1.APP_CONFIG.costEntry;
    const target = id === undefined || id === null || id === '' ? null : data.products.find((p) => String(p.id) === String(id));
    if (id !== undefined && id !== null && id !== '' && !target) {
        throw (0, errors_js_1.createAppError)(errors_js_1.ErrorCode.NotFound, '产品不存在', { id });
    }
    if (!target) {
        const detail = calc_js_1.calc.getDirectCost({ output: 0, materials: [] }, [], costCfg.defaultLossRate);
        return {
            editId: '',
            name: '',
            price: costCfg.defaultPrice,
            batchOutput: '',
            batchMaterials: [{ name: '', amount: '' }],
            unitMaterials: [],
            unitOpen: costCfg.unitDefaultOpen,
            minBatchRows: costCfg.minBatchRows,
            texts: buildCostEntryTexts(data),
            lossRate: toLossPercentText(costCfg.defaultLossRate),
            materialCostText: format_js_1.fmt.money(detail.materialCost),
            batchTotalText: format_js_1.fmt.money(detail.batchTotal),
            batchPerUnitText: format_js_1.fmt.money(detail.batchPerUnit),
            unitTotalText: format_js_1.fmt.money(detail.unitExtra)
        };
    }
    const batch = readBatch(target);
    const unitMaterials = readUnitMaterials(target);
    const lossRate = (0, calc_js_1.num)(target.lossRate);
    const detail = calc_js_1.calc.getDirectCost(batch, unitMaterials, lossRate);
    return {
        editId: String(target.id),
        name: target.name,
        price: format_js_1.fmt.plain(target.price),
        batchOutput: batch.output > 0 ? String(batch.output) : '',
        batchMaterials: toCostRowDrafts(batch.materials),
        unitMaterials: toCostRowDrafts(unitMaterials),
        unitOpen: costCfg.unitDefaultOpen || unitMaterials.some((m) => (0, calc_js_1.num)(m && m.amount) > 0),
        minBatchRows: costCfg.minBatchRows,
        texts: buildCostEntryTexts(data),
        lossRate: toLossPercentText(lossRate),
        materialCostText: format_js_1.fmt.money(detail.materialCost),
        batchTotalText: format_js_1.fmt.money(detail.batchTotal),
        batchPerUnitText: format_js_1.fmt.money(detail.batchPerUnit),
        unitTotalText: format_js_1.fmt.money(detail.unitExtra)
    };
}
/**
 * 成本录入实时预览（批次 + 单件）
 *
 * 页面在任一成本输入变化时调用，返回可直接 setData 的文案与数值。
 * 批次产量为 0/空时批次部分按 0 计，不抛错（录入中途不打断）。
 *
 * @param input.batchOutput   这批产量输入
 * @param input.batchMaterials 批次材料（amount 为整批总金额输入）
 * @param input.unitMaterials  单件另加材料（amount 为每件金额输入）
 * @param input.lossRate      损耗率百分数（如 3 表示 3%；空/非法回落 0，即不折算损耗）
 * @returns 直接成本预览
 */
function getDirectCostPreview(input) {
    const costCfg = config_js_1.APP_CONFIG.costEntry;
    const src = input || {};
    const batchRows = Array.isArray(src.batchMaterials) ? src.batchMaterials : [];
    const unitRows = Array.isArray(src.unitMaterials) ? src.unitMaterials : [];
    const batchMaterials = batchRows.map((m) => ({
        name: String((m && m.name) || ''),
        amount: (0, calc_js_1.num)(m && m.amount)
    }));
    const unitMaterials = unitRows.map((m) => ({
        name: String((m && m.name) || ''),
        amount: (0, calc_js_1.num)(m && m.amount)
    }));
    const batch = { output: (0, calc_js_1.num)(src.batchOutput), materials: batchMaterials };
    const lossRate = parseLossPercent(src.lossRate);
    const detail = calc_js_1.calc.getDirectCost(batch, unitMaterials, lossRate);
    const unitCount = unitMaterials.filter((m) => m.amount > 0).length;
    return {
        batchTotalText: format_js_1.fmt.money(detail.batchTotal),
        batchPerUnitText: format_js_1.fmt.money(detail.batchPerUnit),
        unitTotalText: format_js_1.fmt.money(detail.unitExtra),
        unitSummaryText: unitCount === 0
            ? costCfg.unitSummaryEmpty
            : applyTemplate(costCfg.unitSummaryTemplate, {
                count: String(unitCount),
                amount: format_js_1.fmt.money(detail.unitExtra)
            }),
        materialCostText: format_js_1.fmt.money(detail.materialCost),
        materialCost: detail.materialCost,
        baseCostText: format_js_1.fmt.money(detail.baseCost),
        lossAmountText: format_js_1.fmt.money(detail.lossAmount),
        lossRateText: `${toLossPercentText(detail.lossRate)}%`,
        batchActive: detail.batchOutput > 0 && detail.batchTotal > 0
    };
}
/**
 * 计算定价演算预览（毛利口径）
 *
 * 建议售价 = 向上取整(直接材料成本 ÷ (1 − 目标毛利率), 步长)
 *
 * @param materialCost 直接材料成本（元）
 * @param price        用户输入售价（元）
 * @returns 定价演算预览
 */
function getPricingPreview(materialCost, price) {
    const data = storage_js_1.store.get();
    const cost = (0, calc_js_1.num)(materialCost);
    const gross = calc_js_1.calc.getGrossProfit((0, calc_js_1.num)(price), cost);
    const targetRate = (0, calc_js_1.num)(data.targetMargin);
    const rawSuggest = calc_js_1.calc.getSuggestPriceByGrossMargin(cost, targetRate);
    const suggest = config_js_1.APP_CONFIG.pricing.roundUpEnabled
        ? calc_js_1.calc.roundUpToStep(rawSuggest, config_js_1.APP_CONFIG.pricing.suggestPriceStep)
        : rawSuggest;
    // 毛利率未达目标毛利率时标红，提示店主该调价
    const targetPercent = targetRate * 100;
    const belowTarget = gross.margin < targetPercent;
    return {
        grossProfit: format_js_1.fmt.money(gross.profit),
        grossMargin: format_js_1.fmt.percent(gross.margin),
        grossMarginClass: belowTarget ? 'danger' : 'highlight',
        suggest: format_js_1.fmt.money(suggest),
        targetGrossMarginText: `${format_js_1.fmt.plain((0, calc_js_1.round2)(targetPercent))}%`
    };
}
/**
 * 保存产品（新建或更新）
 *
 * 直接材料成本统一由 calc.getDirectCost 推导：
 *   每件成本 = 批次材料合计 ÷ 产量 + 单件另加合计
 *
 * @param draft 产品草稿
 * @param draft.batch          批次配方（output 可传输入态字符串）
 * @param draft.unitMaterials  单件另加成本
 * @param draft.materials      旧版调用兼容字段（等同 unitMaterials）
 * @returns 保存后的产品列表视图
 */
function saveProduct(draft) {
    const costCfg = config_js_1.APP_CONFIG.costEntry;
    const batchMaterials = sanitizeCostRows(draft.batch && draft.batch.materials, costCfg.defaultMaterialName);
    const unitSource = Array.isArray(draft.unitMaterials) ? draft.unitMaterials : draft.materials;
    const unitMaterials = sanitizeCostRows(unitSource, costCfg.defaultUnitName);
    const batch = {
        output: Math.max(0, (0, calc_js_1.num)(draft.batch && draft.batch.output)),
        materials: batchMaterials
    };
    const lossRate = parseLossPercent(draft.lossRate);
    const detail = calc_js_1.calc.getDirectCost(batch, unitMaterials, lossRate);
    const name = String(draft.name || '').trim() || costCfg.defaultProductName;
    const price = (0, calc_js_1.num)(draft.price);
    try {
        storage_js_1.store.update((data) => {
            if (draft.editId) {
                const target = data.products.find((p) => String(p.id) === String(draft.editId));
                if (!target) {
                    throw (0, errors_js_1.createAppError)(errors_js_1.ErrorCode.NotFound, '产品不存在', { editId: draft.editId });
                }
                target.name = name;
                target.price = price;
                target.batch = batch;
                target.unitMaterials = unitMaterials;
                target.lossRate = lossRate;
                target.materialCost = detail.materialCost;
                return data;
            }
            const product = {
                id: format_js_1.fmt.uid(),
                name,
                batch,
                unitMaterials,
                lossRate,
                materialCost: detail.materialCost,
                price,
                sales: 0,
                pricingPlans: []
            };
            data.products.push(product);
            return data;
        });
    }
    catch (e) {
        log.errorFrom(e, { module: 'domain.saveProduct', editId: draft.editId, name });
        throw e;
    }
    return getProductListView();
}
/**
 * 删除产品
 * @param id 产品 ID
 * @returns 删除后的产品列表视图
 */
function removeProduct(id) {
    try {
        storage_js_1.store.update((data) => {
            const before = data.products.length;
            data.products = data.products.filter((p) => String(p.id) !== String(id));
            if (data.products.length === before) {
                throw (0, errors_js_1.createAppError)(errors_js_1.ErrorCode.NotFound, '产品不存在', { id });
            }
            return data;
        });
    }
    catch (e) {
        log.errorFrom(e, { module: 'domain.removeProduct', id });
        throw e;
    }
    return getProductListView();
}
/**
 * 构建各产品利润分布视图
 *
 * 计算口径由 calc.getProfitDistribution 提供：
 * 净利 = 营收 − 直接材料成本 − 分摊固定成本（分摊成本按预估产量摊到单件）。
 *
 * 展示规则：
 * - 饼图只展示净利 > 0 的产品（亏损产品无法用扇区表达，改由亏损列表单独呈现）；
 * - 盈利产品按净利降序展示，最多 maxSlices 个扇区；超过上限时前 N−1 项单独展示，
 *   其余合并为「其他」；
 * - 无销量的产品不参与分布。
 *
 * @param data 店铺数据
 * @returns 利润分布视图
 */
function buildProfitDistributionView(data) {
    const cfg = config_js_1.APP_CONFIG.profitDistribution;
    const apportion = resolveApportion(data);
    let distribution = [];
    try {
        distribution = calc_js_1.calc.getProfitDistribution(data.products, apportion);
    }
    catch (e) {
        log.errorFrom(e, {
            module: 'domain.buildProfitDistributionView',
            productCount: data.products.length,
            apportion
        });
    }
    const winners = distribution.filter((item) => item.netProfit > 0);
    const losers = distribution.filter((item) => item.netProfit <= 0);
    const totalProfit = (0, calc_js_1.round2)(winners.reduce((sum, item) => sum + item.netProfit, 0));
    const pieCfg = config_js_1.APP_CONFIG.pie;
    const split = splitPieItems(winners, pieCfg.maxSlices);
    const visibleNames = split.visible.map((item) => item.name);
    if (split.rest.length) {
        visibleNames.push(pieCfg.otherLabel);
    }
    // 同图内一次性分配颜色：跨图同名同色，图内互不相同
    const colors = assignProfitSliceColors(visibleNames);
    const slices = split.visible.map((item) => toProfitSliceView(String(item.id), item.name, item.netProfit, totalProfit, colors));
    if (split.rest.length) {
        const restAmount = (0, calc_js_1.round2)(split.rest.reduce((sum, item) => sum + item.netProfit, 0));
        slices.push(toProfitSliceView(pieCfg.otherLabel, pieCfg.otherLabel, restAmount, totalProfit, colors));
    }
    const visible = slices.length > 0;
    return {
        visible,
        title: cfg.title,
        sectionTitle: cfg.sectionTitle,
        emptyText: distribution.length === 0 ? cfg.emptyText : cfg.allLossText,
        emptyActionText: cfg.emptyActionText,
        emptyActionUrl: cfg.emptyActionUrl,
        slices,
        totalProfitText: format_js_1.fmt.money(totalProfit),
        centerLabel: cfg.centerLabel,
        centerValue: format_js_1.fmt.money(totalProfit),
        centerLabelColor: cfg.centerLabelColor,
        centerValueColor: cfg.centerValueColor,
        lossTitle: cfg.lossTitle,
        losses: losers.map((item) => ({
            id: item.id,
            name: item.name,
            profitText: format_js_1.fmt.signedMoney(item.netProfit),
            qtyText: String(item.sales)
        })),
        lossEmpty: losers.length === 0,
        lossEmptyText: cfg.lossEmptyText,
        note: cfg.note
    };
}
/**
 * 为同一张利润分布饼图分配颜色
 *
 * 规则：跨图同名同色 + 图内互不相同。
 * 详见 logic/color.ts 的 assignByName。
 *
 * @param names 该图内全部分区名称
 * @returns 名称 → 颜色
 */
function assignProfitSliceColors(names) {
    const cfg = config_js_1.APP_CONFIG.profitDistribution;
    const pieCfg = config_js_1.APP_CONFIG.pie;
    const assignment = (0, color_js_1.assignByName)(names, {
        palette: cfg.chartColors,
        // 产品按名称稳定取色；「其他」使用固定灰色
        fixedColors: { [pieCfg.otherLabel]: pieCfg.otherColor },
        minDistance: cfg.chartMinColorDistance
    });
    return assignment.colors;
}
/**
 * 将利润分布项转换为饼图扇区视图
 * @param key        唯一键（产品 ID）
 * @param name       分区名称
 * @param amount    净利金额（元）
 * @param total     盈利总净利（元）
 * @param colors     本图已分配的颜色（名称 → 颜色）
 * @returns 饼图扇区视图
 */
function toProfitSliceView(key, name, amount, total, colors) {
    const percent = total > 0 ? (0, calc_js_1.round2)((amount / total) * 100) : 0;
    return {
        key,
        name,
        amountText: format_js_1.fmt.money(amount),
        percent,
        percentText: format_js_1.fmt.percent(percent),
        color: colors[name] || ''
    };
}
/**
 * 读取各产品利润分布视图
 *
 * 供利润页绘制利润饼图使用；内部复用 buildProfitDistributionView。
 * @returns 利润分布视图
 */
function getProfitDistributionView() {
    return buildProfitDistributionView(storage_js_1.store.get());
}
/**
 * 构建本量利图视图
 *
 * 计算口径由 cvp 模块提供：
 * - 加权平均单价 / 单位变动成本按各产品当前销量加权；
 * - 总成本线在 y 轴的截距为每日固定总开支；
 * - 保本点 = 总收入线与总成本线交点。
 *
 * @param products       参与计算的产品列表（整店传全部，单品传单个）
 * @param dailyFixedCost 每日固定总开支（元）
 * @param currentRevenue 当前营业额（元）
 * @param currentProfit  当前净利（元）
 * @param title          卡片标题
 * @param sectionTitle   分区标题
 * @param note           口径说明
 * @returns 本量利图视图
 */
function buildCvpChartView(params) {
    const cfg = config_js_1.APP_CONFIG.cvp;
    const products = Array.isArray(params.products) ? params.products : [];
    const currentQty = products.reduce((sum, p) => (p && p.sales > 0 ? sum + Math.max(0, Math.round((0, calc_js_1.num)(p.sales))) : sum), 0);
    let chart;
    try {
        chart = cvp_js_1.cvp.buildCvpChart({
            products,
            dailyFixedCost: params.dailyFixedCost,
            currentQty,
            currentRevenue: params.currentRevenue,
            currentProfit: params.currentProfit,
            rangeMultiplier: cfg.rangeMultiplier,
            breakevenPadding: cfg.breakevenPadding
        });
    }
    catch (e) {
        log.errorFrom(e, {
            module: 'domain.buildCvpChartView',
            productCount: products.length,
            currentQty
        });
        chart = cvp_js_1.cvp.buildCvpChart({
            products: [],
            dailyFixedCost: 0,
            currentQty: 0,
            currentRevenue: 0,
            currentProfit: 0,
            rangeMultiplier: cfg.rangeMultiplier,
            breakevenPadding: cfg.breakevenPadding
        });
    }
    const visible = chart.visible;
    const hasBreakeven = chart.breakeven.reachable;
    const metrics = [
        {
            label: cfg.breakevenQtyLabel,
            value: hasBreakeven ? `${chart.breakeven.qty} 件` : '—',
            emphasis: false
        },
        {
            label: cfg.breakevenRevenueLabel,
            value: hasBreakeven ? format_js_1.fmt.money(chart.breakeven.revenue) : '—',
            emphasis: false
        },
        {
            label: cfg.avgPriceLabel,
            value: format_js_1.fmt.money(chart.unitPrice),
            emphasis: false
        },
        {
            label: cfg.variableCostLabel,
            value: format_js_1.fmt.money(chart.unitVariableCost),
            emphasis: false
        },
        {
            label: cfg.contributionLabel,
            value: format_js_1.fmt.money(chart.contributionMargin),
            emphasis: chart.contributionMargin <= 0
        },
        {
            label: cfg.currentQtyLabel,
            value: `${chart.currentQty} 件`,
            emphasis: false
        },
        {
            label: cfg.currentProfitLabel,
            value: format_js_1.fmt.signedMoney(chart.currentProfit),
            emphasis: chart.currentProfit < 0
        }
    ];
    return {
        visible,
        title: params.title,
        sectionTitle: params.sectionTitle,
        emptyText: cfg.emptyText,
        emptyActionText: cfg.emptyActionText,
        emptyActionUrl: cfg.emptyActionUrl,
        legends: [
            { label: cfg.revenueLegend, color: cfg.revenueLineColor },
            { label: cfg.costLegend, color: cfg.costLineColor },
            { label: cfg.currentLegend, color: cfg.currentLineColor }
        ],
        metrics,
        hasBreakeven,
        breakevenQtyText: hasBreakeven ? String(chart.breakeven.qty) : '',
        breakevenRevenueText: hasBreakeven ? format_js_1.fmt.money(chart.breakeven.revenue) : '',
        breakevenPointText: hasBreakeven
            ? `(${chart.breakeven.qty} 件, ${format_js_1.fmt.money(chart.breakeven.revenue)})`
            : '',
        noBreakevenText: cfg.noBreakevenText,
        currentQtyText: String(chart.currentQty),
        maxQty: chart.maxQty,
        maxAmount: chart.maxAmount,
        unitPrice: chart.unitPrice,
        unitVariableCost: chart.unitVariableCost,
        dailyFixedCost: chart.dailyFixedCost,
        currentQty: chart.currentQty,
        currentRevenue: chart.currentRevenue,
        currentProfit: chart.currentProfit,
        breakevenQty: chart.breakeven.qty,
        breakevenRevenue: chart.breakeven.revenue,
        note: params.note
    };
}
/**
 * 读取整店本量利图视图
 *
 * 整店口径：所有有销量的产品按销量加权合成一条收入线与一条成本线。
 * @returns 整店本量利图视图
 */
function getCvpChartView() {
    const data = storage_js_1.store.get();
    const cfg = config_js_1.APP_CONFIG.cvp;
    const dailyFixedCost = calc_js_1.calc.getDailyFixedCost(data.expenses, data.days);
    const currentRevenue = (0, calc_js_1.round2)(data.products.reduce((sum, p) => {
        if (!p || p.sales <= 0)
            return sum;
        return sum + Math.max(0, Math.round((0, calc_js_1.num)(p.sales))) * (0, calc_js_1.num)(p.price);
    }, 0));
    // 当前净利：直接调用算法层，避免从文案反解数值
    const profitItems = calc_js_1.calc.getProfitDistribution(data.products, calc_js_1.calc.getApportionPerItem(dailyFixedCost, data.estimatedDailyOutput));
    const currentProfit = (0, calc_js_1.round2)(profitItems.reduce((sum, item) => sum + item.netProfit, 0));
    log.debug('整店本量利图数据', {
        module: 'domain.getCvpChartView',
        dailyFixedCost,
        currentRevenue,
        currentProfit
    });
    return buildCvpChartView({
        products: data.products,
        dailyFixedCost,
        currentRevenue,
        currentProfit,
        title: cfg.title,
        sectionTitle: cfg.sectionTitle,
        note: cfg.note
    });
}
/**
 * 读取单品本量利图视图
 *
 * 单品口径：假设全店只卖该单品，由其承担全部每日固定成本。
 * @param productId 产品 ID
 * @returns 单品本量利图视图
 */
function getProductCvpChartView(productId) {
    const data = storage_js_1.store.get();
    const cfg = config_js_1.APP_CONFIG.cvp;
    const product = data.products.find((p) => String(p.id) === String(productId));
    if (!product) {
        throw (0, errors_js_1.createAppError)(errors_js_1.ErrorCode.NotFound, '产品不存在', {
            id: productId,
            module: 'domain.getProductCvpChartView'
        });
    }
    const dailyFixedCost = calc_js_1.calc.getDailyFixedCost(data.expenses, data.days);
    const qty = Math.max(0, Math.round((0, calc_js_1.num)(product.sales)));
    const currentRevenue = (0, calc_js_1.round2)(qty * (0, calc_js_1.num)(product.price));
    const currentProfit = (0, calc_js_1.round2)(currentRevenue - qty * (0, calc_js_1.num)(product.materialCost) - dailyFixedCost);
    return buildCvpChartView({
        products: [product],
        dailyFixedCost,
        currentRevenue,
        currentProfit,
        title: config_js_1.APP_CONFIG.cvp.productSectionTitle,
        sectionTitle: `${product.name}`,
        note: cfg.productNote
    });
}
/**
 * 读取利润页视图数据
 * @returns 利润页视图数据
 */
function getProfitView() {
    const data = storage_js_1.store.get();
    const overview = calc_js_1.calc.calcDailyOverview({
        products: data.products,
        expenses: data.expenses,
        days: data.days,
        estimatedDailyOutput: data.estimatedDailyOutput,
        mode: enums_js_1.SaleMode.Table,
        quickRevenue: 0
    });
    const historyView = (data.history || []).map((h) => {
        const hasSnapshot = history_js_1.history.hasSnapshot(h);
        return {
            id: h.id,
            date: h.date,
            docName: document_name_js_1.documentName.resolveDocName(h, data.storeName),
            revenue: format_js_1.fmt.money(h.revenue),
            profit: format_js_1.fmt.signedMoney(h.netProfit),
            profitClass: (0, calc_js_1.num)(h.netProfit) >= 0 ? 'success' : 'danger',
            hasSnapshot,
            loadHint: hasSnapshot
                ? config_js_1.APP_CONFIG.history.ledgerLoadText
                : config_js_1.APP_CONFIG.history.ledgerSummaryText,
            detailHint: hasSnapshot
                ? config_js_1.APP_CONFIG.history.ledgerDetailText
                : config_js_1.APP_CONFIG.history.ledgerSummaryText
        };
    });
    return {
        history: historyView,
        historyEmpty: historyView.length === 0,
        longPressHint: config_js_1.APP_CONFIG.document.longPressHint,
        margins: buildMarginSummary(overview.revenue, (0, calc_js_1.round2)(overview.revenue - overview.variableCost), overview.netProfit),
        distribution: buildProfitDistributionView(data),
        analysis: buildAnalysisView(overview, data.products),
        cvp: getCvpChartView()
    };
}
/**
 * 读取固定成本视图数据
 * @param accordionOpen 折叠面板当前是否展开
 * @returns 产品目录页固定成本卡片视图
 */
function getExpenseView(accordionOpen = false) {
    const data = storage_js_1.store.get();
    const monthlyFixed = data.expenses.reduce((sum, item) => sum + (0, calc_js_1.num)(item.amount), 0);
    const dailyFixed = calc_js_1.calc.getDailyFixedCost(data.expenses, data.days);
    return {
        accordionOpen,
        accordionArrow: accordionOpen
            ? config_js_1.APP_CONFIG.ui.fixedCostOpen
            : config_js_1.APP_CONFIG.ui.fixedCostClosed,
        expenses: data.expenses.map((e) => {
            const isDepreciation = e.kind === 'depreciation';
            return {
                id: e.id,
                name: e.name,
                kind: e.kind,
                isDepreciation,
                amount: format_js_1.fmt.plain(e.amount),
                originalCost: isDepreciation ? format_js_1.fmt.plain(e.originalCost) : '',
                years: isDepreciation ? String(e.years) : '',
                monthlyAmountText: format_js_1.fmt.money(e.amount)
            };
        }),
        newExpName: '',
        newExpAmount: '',
        days: String(data.days),
        estimatedDailyOutput: String(data.estimatedDailyOutput),
        dailyFixedText: format_js_1.fmt.money(dailyFixed),
        monthlyFixedText: format_js_1.fmt.money(monthlyFixed)
    };
}
/**
 * 读取文档选择视图
 *
 * 启动时用于让用户选择「载入某个历史文档」或「新建空白文档」。
 *
 * @returns 文档选择弹层视图
 */
function getDocumentPickerView() {
    const cfg = config_js_1.APP_CONFIG.document;
    const data = storage_js_1.store.get();
    const activeId = data.activeDocId;
    const documents = (data.history || []).map((h) => {
        const hasSnapshot = history_js_1.history.hasSnapshot(h);
        return {
            id: h.id,
            date: h.date,
            docName: document_name_js_1.documentName.resolveDocName(h, data.storeName),
            revenue: format_js_1.fmt.money(h.revenue),
            profit: format_js_1.fmt.signedMoney(h.netProfit),
            profitClass: (0, calc_js_1.num)(h.netProfit) >= 0 ? 'success' : 'danger',
            active: activeId !== undefined && String(activeId) === String(h.id),
            hasSnapshot
        };
    });
    return {
        title: cfg.pickerTitle,
        subtitle: cfg.pickerSubtitle,
        documents,
        emptyText: cfg.emptyText,
        createText: cfg.createText,
        loadText: cfg.loadText
    };
}
/**
 * 新建空白文档
 *
 * 只清零各产品销量，保留产品目录、配方、售价、固定开支与营业参数；
 * 清空当前文档指针，之后保存归档会按日期生成一条新记录。
 *
 * @returns 新建后的售卖页视图
 */
function createNewDocument() {
    try {
        storage_js_1.store.update((d) => {
            d.products.forEach((product) => {
                product.sales = 0;
            });
            d.activeDocId = undefined;
            d.draftDocName = undefined;
            return d;
        });
    }
    catch (e) {
        log.errorFrom(e, { module: 'domain.createNewDocument' });
        throw e;
    }
    return getSaleView(enums_js_1.SaleMode.Table, 0);
}
/**
 * 读取店名设置项
 *
 * @returns 店名视图（含输入态文本、占位与说明文案）
 */
function getStoreNameView() {
    const cfg = config_js_1.APP_CONFIG.store;
    const data = storage_js_1.store.get();
    return {
        storeName: data.storeName || '',
        label: cfg.nameLabel,
        placeholder: cfg.namePlaceholder,
        hint: cfg.nameHint
    };
}
/**
 * 保存店名
 *
 * 店名会参与文档名称生成（{店名}{日期}营收）。
 * 未归档的新建文档会同步刷新其预生成名称；
 * 已归档文档的名称保持不变（历史文档名不应被店名变更追溯影响）。
 *
 * @param name 店名
 * @returns 保存后的店名视图
 * @throws AppError ValidationFailed 店名超长
 */
function setStoreName(name) {
    const cfg = config_js_1.APP_CONFIG.store;
    const trimmed = String(name === undefined || name === null ? '' : name)
        .replace(/\s+/g, ' ')
        .trim();
    if (trimmed.length > cfg.maxNameLength) {
        throw (0, errors_js_1.createAppError)(errors_js_1.ErrorCode.ValidationFailed, '店名超长', {
            length: trimmed.length,
            max: cfg.maxNameLength
        });
    }
    try {
        storage_js_1.store.update((d) => {
            d.storeName = trimmed;
            // 未归档文档没有自定义名称时，跟随新店名重新预生成
            if (!d.activeDocId && !String(d.draftDocName || '').trim()) {
                d.draftDocName = undefined;
            }
            return d;
        });
    }
    catch (e) {
        log.errorFrom(e, { module: 'domain.setStoreName', length: trimmed.length });
        throw e;
    }
    return getStoreNameView();
}
/**
 * 重命名当前文档
 *
 * 已归档文档：覆盖该归档记录的 docName；
 * 未归档文档：写入 draftDocName，保存归档时生效。
 *
 * @param name 新名称
 * @returns 重命名后的售卖页视图
 * @throws AppError ValidationFailed 名称为空
 */
function renameDocument(name) {
    const normalized = document_name_js_1.documentName.normalizeDocName(name);
    if (!normalized) {
        throw (0, errors_js_1.createAppError)(errors_js_1.ErrorCode.ValidationFailed, '文档名称不能为空', { name });
    }
    try {
        storage_js_1.store.update((d) => {
            const active = d.activeDocId
                ? d.history.find((h) => String(h.id) === String(d.activeDocId))
                : undefined;
            if (active) {
                active.docName = normalized;
            }
            else {
                d.draftDocName = normalized;
            }
            return d;
        });
    }
    catch (e) {
        log.errorFrom(e, { module: 'domain.renameDocument', name: normalized });
        throw e;
    }
    return getSaleView(enums_js_1.SaleMode.Table, 0);
}
/**
 * 另存为新文档
 *
 * 以当前数据另生成一条归档记录（不复用当前文档 ID、不覆盖原文档），
 * 并把新记录设为当前操作文档。名称按「店名 + 当天日期 + 营收」生成。
 * 记录的营收、净利、销量等指标与当前经营数据一致，供文档列表与历史明细展示。
 *
 * @param mode         记账模式
 * @param quickRevenue 方案B 录入的当日总营收
 * @returns 另存为后的售卖页视图
 */
function saveDocumentAs(mode = enums_js_1.SaleMode.Table, quickRevenue = 0) {
    try {
        const data = storage_js_1.store.get();
        const overview = calc_js_1.calc.calcDailyOverview({
            products: data.products,
            expenses: data.expenses,
            days: data.days,
            estimatedDailyOutput: data.estimatedDailyOutput,
            mode,
            quickRevenue
        });
        const today = format_js_1.fmt.date();
        const record = {
            id: format_js_1.fmt.uid(),
            date: today,
            docName: document_name_js_1.documentName.buildDocName(today, data.storeName),
            revenue: (0, calc_js_1.round2)(overview.revenue),
            netProfit: (0, calc_js_1.round2)(overview.netProfit),
            dailyFixed: (0, calc_js_1.round2)(overview.dailyFixed),
            variableCost: (0, calc_js_1.round2)(overview.variableCost),
            breakeven: (0, calc_js_1.round2)(overview.breakevenLine),
            mode: overview.mode,
            totalQty: overview.totalQty,
            snapshot: history_js_1.history.buildSnapshot(data, quickRevenue)
        };
        storage_js_1.store.update((d) => {
            d.history.unshift(record);
            d.activeDocId = record.id;
            d.draftDocName = undefined;
            return d;
        });
        log.info('已另存为新文档', { recordId: record.id, docName: record.docName });
    }
    catch (e) {
        log.errorFrom(e, { module: 'domain.saveDocumentAs' });
        throw e;
    }
    return getSaleView(enums_js_1.SaleMode.Table, 0);
}
/**
 * 删除一条历史归档
 *
 * 删除后该归档不可恢复；若删除的是当前操作文档，当前文档指针置空，
 * 后续保存归档会按日期生成新记录。
 *
 * @param id 历史记录 ID
 * @returns 删除后的历史条目数量
 * @throws AppError NotFound 记录不存在
 */
function removeHistoryRecord(id) {
    try {
        storage_js_1.store.update((d) => {
            const index = d.history.findIndex((h) => String(h.id) === String(id));
            if (index < 0) {
                throw (0, errors_js_1.createAppError)(errors_js_1.ErrorCode.NotFound, '历史记录不存在', { id });
            }
            d.history.splice(index, 1);
            if (String(d.activeDocId) === String(id)) {
                d.activeDocId = undefined;
            }
            return d;
        });
    }
    catch (e) {
        log.errorFrom(e, { module: 'domain.removeHistoryRecord', id });
        throw e;
    }
    return storage_js_1.store.get().history.length;
}
/**
 * 读取单条历史账本明细
 *
 * 有快照的记录会还原归档当日的商品成本、售价、销量与店面成本；
 * 旧版本记录没有快照时降级为「仅汇总」，由视图里的 legacyTip 提示。
 *
 * @param id 历史记录 ID
 * @returns 可直接渲染的明细视图
 * @throws AppError NotFound 记录不存在
 */
function getHistoryDetail(id) {
    try {
        const data = storage_js_1.store.get();
        const record = (data.history || []).find((h) => String(h.id) === String(id));
        if (!record) {
            throw (0, errors_js_1.createAppError)(errors_js_1.ErrorCode.NotFound, '历史记录不存在', { id });
        }
        return history_js_1.history.buildHistoryDetail(record);
    }
    catch (e) {
        log.errorFrom(e, { module: 'domain.getHistoryDetail', id });
        throw e;
    }
}
/**
 * 按快照深拷贝单个商品
 * @param src 历史商品快照
 * @returns 可写入当前产品目录的独立副本
 */
function cloneSnapshotProduct(src) {
    return {
        id: src.id,
        name: String(src.name || ''),
        batch: {
            output: Math.max(0, (0, calc_js_1.num)(src.batch && src.batch.output)),
            materials: (src.batch && Array.isArray(src.batch.materials) ? src.batch.materials : []).map((m) => ({ name: String(m.name || ''), amount: (0, calc_js_1.round2)((0, calc_js_1.num)(m.amount)) }))
        },
        unitMaterials: (src.unitMaterials || []).map((m) => ({
            name: String(m.name || ''),
            amount: (0, calc_js_1.round2)((0, calc_js_1.num)(m.amount))
        })),
        lossRate: Math.max(0, (0, calc_js_1.num)(src.lossRate)),
        materialCost: (0, calc_js_1.round2)((0, calc_js_1.num)(src.materialCost)),
        price: (0, calc_js_1.round2)((0, calc_js_1.num)(src.price)),
        sales: Math.max(0, Math.round((0, calc_js_1.num)(src.sales))),
        pricingPlans: (src.pricingPlans || []).map((p) => ({
            id: p.id,
            name: String(p.name || ''),
            price: (0, calc_js_1.round2)((0, calc_js_1.num)(p.price)),
            kind: p.kind
        }))
    };
}
/**
 * 把一条历史快照加载为当前模拟数据
 *
 * 覆盖规则：
 * - 快照内产品完整恢复名称、配方、损耗、成本、售价、价格方案与销量；
 * - 快照内已删除的产品按快照重建；
 * - 当前目录中快照没有的产品保留，但销量清零；
 * - 固定开支整组替换，营业天数 / 预估产量 / 目标毛利率同步恢复。
 *
 * @param id 历史记录 ID
 * @returns 恢复结果概要（供页面提示）
 * @throws AppError NotFound 记录不存在
 * @throws AppError ValidationFailed 记录由旧版本归档、没有快照
 */
function loadHistorySimulation(id) {
    try {
        const data = storage_js_1.store.get();
        const record = (data.history || []).find((h) => String(h.id) === String(id));
        if (!record) {
            throw (0, errors_js_1.createAppError)(errors_js_1.ErrorCode.NotFound, '历史记录不存在', { id });
        }
        const snapshot = record.snapshot;
        if (!snapshot) {
            throw (0, errors_js_1.createAppError)(errors_js_1.ErrorCode.ValidationFailed, '该历史记录没有可加载的模拟快照', {
                id,
                date: record.date
            });
        }
        let restoredCount = 0;
        let createdCount = 0;
        let zeroedCount = 0;
        storage_js_1.store.update((current) => {
            const snapshotById = new Map((snapshot.products || []).map((p) => [String(p.id), p]));
            const currentIds = new Set(current.products.map((p) => String(p.id)));
            current.products = current.products.map((product) => {
                const snap = snapshotById.get(String(product.id));
                if (!snap) {
                    if ((0, calc_js_1.num)(product.sales) > 0)
                        zeroedCount += 1;
                    return Object.assign({}, product, { sales: 0 });
                }
                restoredCount += 1;
                return cloneSnapshotProduct(snap);
            });
            (snapshot.products || []).forEach((snap) => {
                if (!currentIds.has(String(snap.id))) {
                    current.products.push(cloneSnapshotProduct(snap));
                    createdCount += 1;
                }
            });
            current.expenses = (snapshot.expenses || []).map((e) => (0, expense_js_1.normalizeExpense)(e));
            current.days = snapshot.days > 0 ? snapshot.days : config_js_1.APP_CONFIG.business.days;
            current.estimatedDailyOutput =
                snapshot.estimatedDailyOutput > 0
                    ? snapshot.estimatedDailyOutput
                    : config_js_1.APP_CONFIG.business.estimatedDailyOutput;
            current.targetMargin =
                snapshot.targetMargin >= 0 && snapshot.targetMargin < 1
                    ? snapshot.targetMargin
                    : config_js_1.APP_CONFIG.business.targetMargin;
            // 载入的文档成为当前操作文档，之后保存归档会覆盖它
            current.activeDocId = record.id;
            return current;
        });
        const result = {
            id: record.id,
            date: record.date,
            restoredCount,
            createdCount,
            zeroedCount,
            expenseCount: (snapshot.expenses || []).length
        };
        log.info('已加载历史模拟数据', {
            id: result.id,
            date: result.date,
            restoredCount: result.restoredCount,
            createdCount: result.createdCount,
            zeroedCount: result.zeroedCount,
            expenseCount: result.expenseCount
        });
        return result;
    }
    catch (e) {
        log.errorFrom(e, { module: 'domain.loadHistorySimulation', id });
        throw e;
    }
}
/**
 * 新增固定开支
 * @param name   项目名称
 * @param amount 每月金额
 * @returns 更新后的固定成本视图
 */
function addExpense(name, amount) {
    const trimmed = String(name || '').trim();
    const value = (0, calc_js_1.num)(amount);
    if (!trimmed) {
        throw (0, errors_js_1.createAppError)(errors_js_1.ErrorCode.ValidationFailed, '开支项目名称不能为空', { name });
    }
    if (value <= 0) {
        throw (0, errors_js_1.createAppError)(errors_js_1.ErrorCode.ValidationFailed, '开支金额必须大于 0', { name: trimmed, amount });
    }
    try {
        storage_js_1.store.update((data) => {
            data.expenses.push({
                id: format_js_1.fmt.uid(),
                name: trimmed,
                kind: 'monthly',
                amount: (0, calc_js_1.round2)(value)
            });
            return data;
        });
    }
    catch (e) {
        log.errorFrom(e, { module: 'domain.addExpense', name: trimmed });
        throw e;
    }
    return getExpenseView(true);
}
/**
 * 修改固定开支
 * @param id    开支 ID
 * @param patch 待修改字段（name / amount）
 * @returns 更新后的固定成本视图
 */
function updateExpense(id, patch) {
    try {
        storage_js_1.store.update((data) => {
            const target = data.expenses.find((e) => String(e.id) === String(id));
            if (!target) {
                throw (0, errors_js_1.createAppError)(errors_js_1.ErrorCode.NotFound, '开支项不存在', { id });
            }
            if (patch.name !== undefined) {
                target.name = String(patch.name);
            }
            if (patch.amount !== undefined) {
                if (target.kind === 'depreciation') {
                    throw (0, errors_js_1.createAppError)(errors_js_1.ErrorCode.ValidationFailed, '设备折旧的月金额由原值和年限自动计算', { id, amount: patch.amount });
                }
                target.amount = (0, calc_js_1.round2)((0, calc_js_1.num)(patch.amount));
            }
            return data;
        });
    }
    catch (e) {
        log.errorFrom(e, { module: 'domain.updateExpense', id, patch });
        throw e;
    }
    return getExpenseView(true);
}
/**
 * 删除固定开支
 * @param id 开支 ID
 * @returns 更新后的固定成本视图
 */
function removeExpense(id) {
    try {
        storage_js_1.store.update((data) => {
            const before = data.expenses.length;
            data.expenses = data.expenses.filter((e) => String(e.id) !== String(id));
            if (data.expenses.length === before) {
                throw (0, errors_js_1.createAppError)(errors_js_1.ErrorCode.NotFound, '开支项不存在', { id });
            }
            return data;
        });
    }
    catch (e) {
        log.errorFrom(e, { module: 'domain.removeExpense', id });
        throw e;
    }
    return getExpenseView(true);
}
/**
 * 设备折旧实时预览
 *
 * 页面新增折旧项时调用，只做展示，不写存储。
 *
 * @param originalCost 设备原值（元）
 * @param years        使用年限（年）
 * @returns 月折旧文案与合法性
 */
function getDepreciationPreview(originalCost, years) {
    const monthly = (0, expense_js_1.monthlyDepreciation)(originalCost, years);
    return {
        monthlyText: format_js_1.fmt.money(monthly),
        valid: monthly > 0
    };
}
/**
 * 校验设备折旧入参
 * @param name         设备名称
 * @param originalCost 设备原值（元）
 * @param years        使用年限（年）
 * @returns 去除首尾空白的设备名称
 */
function validateDepreciationInput(name, originalCost, years) {
    const cfg = config_js_1.APP_CONFIG.depreciation;
    const trimmed = String(name || '').trim();
    const cost = (0, calc_js_1.num)(originalCost);
    const life = (0, calc_js_1.num)(years);
    if (!trimmed) {
        throw (0, errors_js_1.createAppError)(errors_js_1.ErrorCode.ValidationFailed, '设备名称不能为空', { name });
    }
    if (cost <= 0 || cost > cfg.maxOriginalCost) {
        throw (0, errors_js_1.createAppError)(errors_js_1.ErrorCode.ValidationFailed, '设备原值必须在有效范围内', {
            name: trimmed,
            originalCost,
            maxOriginalCost: cfg.maxOriginalCost
        });
    }
    if (life <= 0 || life > cfg.maxYears) {
        throw (0, errors_js_1.createAppError)(errors_js_1.ErrorCode.ValidationFailed, '使用年限必须在有效范围内', {
            name: trimmed,
            years,
            maxYears: cfg.maxYears
        });
    }
    if ((0, expense_js_1.monthlyDepreciation)(cost, life) <= 0) {
        throw (0, errors_js_1.createAppError)(errors_js_1.ErrorCode.ValidationFailed, '月折旧金额不足 0.01 元', {
            name: trimmed,
            originalCost: cost,
            years: life
        });
    }
    return trimmed;
}
/**
 * 新增设备折旧项
 *
 * 月折旧 = 设备原值 ÷ 使用年限 ÷ 12，自动计入每月固定成本。
 *
 * @param name         设备名称，如「压面机」
 * @param originalCost 设备原值（元）
 * @param years        使用年限（年）
 * @returns 更新后的固定成本视图
 */
function addDepreciationExpense(name, originalCost, years) {
    const trimmed = validateDepreciationInput(name, originalCost, years);
    try {
        storage_js_1.store.update((data) => {
            data.expenses.push((0, expense_js_1.normalizeExpense)({
                id: format_js_1.fmt.uid(),
                name: trimmed,
                kind: 'depreciation',
                originalCost: (0, calc_js_1.num)(originalCost),
                years: (0, calc_js_1.num)(years)
            }));
            return data;
        });
    }
    catch (e) {
        log.errorFrom(e, {
            module: 'domain.addDepreciationExpense',
            name: trimmed,
            originalCost,
            years
        });
        throw e;
    }
    return getExpenseView(true);
}
/**
 * 修改设备折旧项
 *
 * 修改原值或年限后自动重算月折旧，并保持固定成本汇总同步。
 *
 * @param id    开支 ID
 * @param patch 待修改字段（name / originalCost / years）
 * @returns 更新后的固定成本视图
 */
function updateDepreciationExpense(id, patch) {
    try {
        storage_js_1.store.update((data) => {
            const target = data.expenses.find((e) => String(e.id) === String(id));
            if (!target) {
                throw (0, errors_js_1.createAppError)(errors_js_1.ErrorCode.NotFound, '开支项不存在', { id });
            }
            if (target.kind !== 'depreciation') {
                throw (0, errors_js_1.createAppError)(errors_js_1.ErrorCode.ValidationFailed, '该开支项不是设备折旧', {
                    id,
                    kind: target.kind
                });
            }
            const nextName = patch.name !== undefined ? patch.name : target.name;
            const nextCost = patch.originalCost !== undefined ? patch.originalCost : target.originalCost;
            const nextYears = patch.years !== undefined ? patch.years : target.years;
            const trimmed = validateDepreciationInput(nextName, nextCost || 0, nextYears || 0);
            target.name = trimmed;
            target.originalCost = (0, calc_js_1.round2)((0, calc_js_1.num)(nextCost));
            target.years = (0, calc_js_1.num)(nextYears);
            target.amount = (0, expense_js_1.monthlyDepreciation)(target.originalCost, target.years);
            return data;
        });
    }
    catch (e) {
        log.errorFrom(e, { module: 'domain.updateDepreciationExpense', id, patch });
        throw e;
    }
    return getExpenseView(true);
}
/**
 * 修改经营配置
 * @param patch 待修改字段（days / estimatedDailyOutput / targetMargin）
 * @returns 更新后的固定成本视图
 */
function updateConfig(patch) {
    try {
        storage_js_1.store.update((data) => {
            if (patch.days !== undefined) {
                const d = Math.round((0, calc_js_1.num)(patch.days));
                data.days = d > 0 ? d : config_js_1.APP_CONFIG.business.days;
            }
            if (patch.estimatedDailyOutput !== undefined) {
                const q = (0, calc_js_1.num)(patch.estimatedDailyOutput);
                data.estimatedDailyOutput = q > 0 ? q : config_js_1.APP_CONFIG.business.estimatedDailyOutput;
            }
            if (patch.targetMargin !== undefined) {
                const m = (0, calc_js_1.num)(patch.targetMargin);
                data.targetMargin = m >= 0 && m < 1 ? m : config_js_1.APP_CONFIG.business.targetMargin;
            }
            return data;
        });
    }
    catch (e) {
        log.errorFrom(e, { module: 'domain.updateConfig', patch });
        throw e;
    }
    return getExpenseView(true);
}
/** 领域服务聚合导出 */
exports.domain = {
    getSaleView,
    stepSales,
    updateProductSales,
    archiveDailyRecord,
    getProductListView,
    getProductDraft,
    getDirectCostPreview,
    getPricingPreview,
    saveProduct,
    removeProduct,
    getProfitView,
    getExpenseView,
    getHistoryDetail,
    loadHistorySimulation,
    createNewDocument,
    removeHistoryRecord,
    getDocumentPickerView,
    getStoreNameView,
    setStoreName,
    renameDocument,
    saveDocumentAs,
    getProfitDistributionView,
    getCvpChartView,
    getProductCvpChartView,
    addExpense,
    updateExpense,
    removeExpense,
    getDepreciationPreview,
    addDepreciationExpense,
    updateDepreciationExpense,
    updateConfig
};
exports.default = exports.domain;
