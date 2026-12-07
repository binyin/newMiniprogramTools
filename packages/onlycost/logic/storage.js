"use strict";
/**
 * ============================================================================
 * 本地数据仓库（微信 Storage）
 * ============================================================================
 *
 * 核心职责
 *   持久化全量店铺数据，是 logic-layer 的唯一数据真源。
 *   提供字段归一化与深拷贝隔离，保证外部无法意外篡改仓库内部状态。
 *
 * 输入
 *   - get()          : 无
 *   - set(data)      : 全量店铺数据
 *   - update(fn)     : 局部更新函数，接收当前数据、返回新数据（可原地修改）
 *   - reset()        : 无
 *   - clear()        : 无
 *
 * 输出
 *   导出 `store` 对象：
 *   - get()        返回深拷贝后的全量数据（结构已归一化）
 *   - set(data)    写入并返回归一化后的数据
 *   - update(fn)   局部更新并返回最新数据
 *   - reset()      恢复默认种子数据
 *   - clear()      清除本地存储，下次读取回落种子数据
 *   - KEY          存储键名
 *
 * 错误处理
 *   读取失败 → 记错误日志并回落默认种子数据，不抛异常（保证应用可启动）。
 *   写入失败 → 记错误日志，不抛异常（数据丢失由上层提示）。
 *
 * @packageDocumentation
 * ============================================================================
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.store = void 0;
exports.defaultData = defaultData;
exports.normalize = normalize;
exports.get = get;
exports.set = set;
exports.update = update;
exports.reset = reset;
exports.clear = clear;
const config_js_1 = require("./config.js");
const calc_js_1 = require("./calc.js");
const expense_js_1 = require("./expense.js");
const logger_js_1 = require("./logger.js");
const errors_js_1 = require("./errors.js");
const log = logger_js_1.logger.child('storage');
/**
 * 归一化损耗率
 * 缺省 / 非法 / 负数 → 默认 3%；超过上限则夹到 maxLossRate。
 */
function cloneLossRate(src) {
    const cfg = config_js_1.APP_CONFIG.costEntry;
    if (src === undefined || src === null || src === '')
        return cfg.defaultLossRate;
    const value = Number(src);
    if (!Number.isFinite(value) || value < 0)
        return cfg.defaultLossRate;
    return Math.min(value, cfg.maxLossRate);
}
/** 默认种子数据 */
function defaultData() {
    return {
        storeName: config_js_1.APP_CONFIG.document.defaultStoreName,
        expenses: config_js_1.DEFAULT_EXPENSES.map((e) => Object.assign({}, e)),
        days: config_js_1.APP_CONFIG.business.days,
        estimatedDailyOutput: config_js_1.APP_CONFIG.business.estimatedDailyOutput,
        targetMargin: config_js_1.APP_CONFIG.business.targetMargin,
        products: config_js_1.DEFAULT_PRODUCTS.map((p) => {
            const batch = {
                output: Number(p.batch && p.batch.output) || 0,
                materials: (p.batch && p.batch.materials ? p.batch.materials : []).map((m) => Object.assign({}, m))
            };
            const unitMaterials = (p.unitMaterials || []).map((m) => Object.assign({}, m));
            const lossRate = cloneLossRate(p.lossRate);
            return {
                id: p.id,
                name: p.name,
                batch,
                unitMaterials,
                lossRate,
                materialCost: (0, calc_js_1.getDirectCost)(batch, unitMaterials, lossRate).materialCost,
                price: p.price,
                sales: p.sales,
                pricingPlans: (p.pricingPlans || []).map((pl) => Object.assign({}, pl))
            };
        }),
        history: []
    };
}
/**
 * 深拷贝店铺名称
 *
 * 规则：去首尾空白；折叠内部连续空白；超长按配置截断；缺失回落空串。
 * @param src 原始店名
 * @returns 规范化后的店名
 */
function cloneStoreName(src) {
    const cfg = config_js_1.APP_CONFIG.store;
    const raw = String(src === undefined || src === null ? '' : src).replace(/\s+/g, ' ').trim();
    if (!raw)
        return '';
    return raw.slice(0, cfg.maxNameLength);
}
/** 深拷贝固定开支；设备折旧项按原值与年限重算月折旧 */
function cloneExpenses(src) {
    if (!Array.isArray(src))
        return defaultData().expenses;
    return src.map((e) => (0, expense_js_1.normalizeExpense)(e));
}
/** 深拷贝材料 */
function cloneMaterials(src) {
    if (!Array.isArray(src))
        return [];
    return src.map((m) => ({
        name: String((m && m.name) || ''),
        amount: Number((m && m.amount) || 0)
    }));
}
/**
 * 归一化批次配方
 * 旧数据没有 batch 字段时，返回「未启用批次」的空配方。
 */
function cloneBatch(src) {
    const raw = (src || {});
    return {
        output: Math.max(0, Number(raw.output) || 0),
        materials: cloneMaterials(raw.materials)
    };
}
/** 深拷贝价格方案 */
function clonePlans(src) {
    if (!Array.isArray(src))
        return [];
    return src.map((pl) => Object.assign({}, pl));
}
/**
 * 深拷贝产品
 *
 * 迁移规则：
 * - 有 unitMaterials → 直接用；
 * - 没有 unitMaterials 但有旧版 materials（每件金额）→ 迁移到 unitMaterials；
 * - 两者都没有 → 空数组；
 * - 没有 lossRate → 默认 3%。
 *
 * materialCost 是派生缓存，统一按「(批次摊分 + 单件) ÷ (1 − 损耗率)」重算，
 * 保证升级后全店成本口径一致。
 * 仅当材料明细为空时保留原 materialCost（按损耗折算），避免把只剩汇总值的老产品成本清零。
 */
function cloneProducts(src) {
    if (!Array.isArray(src))
        return defaultData().products;
    return src.map((p) => {
        const raw = (p || {});
        const unitMaterials = Array.isArray(raw.unitMaterials)
            ? cloneMaterials(raw.unitMaterials)
            : cloneMaterials(raw.materials);
        const batch = cloneBatch(raw.batch);
        const lossRate = cloneLossRate(raw.lossRate);
        const detail = (0, calc_js_1.getDirectCost)(batch, unitMaterials, lossRate);
        const storedCost = Math.max(0, Number((p && p.materialCost) || 0));
        const materialCost = detail.baseCost > 0
            ? detail.materialCost
            : (0, calc_js_1.getDirectCost)(null, [{ name: '', amount: storedCost }], lossRate).materialCost;
        return {
            id: (p && p.id),
            name: String((p && p.name) || ''),
            batch,
            unitMaterials,
            lossRate,
            materialCost,
            price: Number((p && p.price) || 0),
            sales: Math.max(0, Math.round(Number((p && p.sales) || 0))),
            pricingPlans: clonePlans(p && p.pricingPlans)
        };
    });
}
/**
 * 深拷贝历史账本中的商品快照
 * 旧记录若缺少明细字段，按空值兜底，保证读取方无需再做防御。
 */
function cloneHistoryProduct(src) {
    const raw = (src || {});
    return {
        id: (raw.id !== undefined ? raw.id : ''),
        name: String(raw.name || ''),
        batch: cloneBatch(raw.batch),
        unitMaterials: cloneMaterials(raw.unitMaterials),
        lossRate: cloneLossRate(raw.lossRate),
        materialCost: Math.max(0, Number(raw.materialCost) || 0),
        price: Math.max(0, Number(raw.price) || 0),
        sales: Math.max(0, Math.round(Number(raw.sales) || 0)),
        pricingPlans: clonePlans(raw.pricingPlans)
    };
}
/**
 * 深拷贝历史账本快照
 * @returns 无 snapshot 的旧记录返回 undefined，调用方按「仅汇总」降级
 */
function cloneHistorySnapshot(src) {
    if (!src || typeof src !== 'object')
        return undefined;
    const raw = src;
    const products = Array.isArray(raw.products) ? raw.products.map(cloneHistoryProduct) : [];
    const expenses = (Array.isArray(raw.expenses) ? raw.expenses : []).map((e) => (0, expense_js_1.normalizeExpense)(e));
    return {
        products,
        expenses,
        days: Number(raw.days) > 0 ? Number(raw.days) : config_js_1.APP_CONFIG.business.days,
        estimatedDailyOutput: Number(raw.estimatedDailyOutput) > 0
            ? Number(raw.estimatedDailyOutput)
            : config_js_1.APP_CONFIG.business.estimatedDailyOutput,
        targetMargin: typeof raw.targetMargin === 'number' && raw.targetMargin >= 0 && raw.targetMargin < 1
            ? raw.targetMargin
            : config_js_1.APP_CONFIG.business.targetMargin,
        quickRevenue: Math.max(0, Number(raw.quickRevenue) || 0)
    };
}
/**
 * 判断一条历史记录是否为「旧版另存为」写出的坏记录
 *
 * 旧版 saveDocumentAs 把 revenue / netProfit / dailyFixed / variableCost /
 * breakeven / totalQty 全部写死为 0，但快照里其实有销量与成本。
 * 判定条件（全部满足才算坏记录，避免误伤正常历史）：
 * - 存在快照；
 * - 汇总指标与销量全部为 0；
 * - 快照里至少有一个商品销量大于 0。
 */
function isLegacyZeroRecord(record, snapshot) {
    const metricsAreZero = record.revenue === 0 &&
        record.netProfit === 0 &&
        record.dailyFixed === 0 &&
        record.variableCost === 0 &&
        record.breakeven === 0 &&
        record.totalQty === 0;
    if (!metricsAreZero)
        return false;
    return snapshot.products.some((p) => p.sales > 0);
}
/**
 * 修复旧版另存为写出的空指标记录
 *
 * 依据快照重算营收、变动成本、每日固定成本、净利、保本线与销量，
 * 使历史明细与文档列表恢复正常显示。正常记录原样返回。
 */
function repairLegacyRecord(record, snapshot) {
    if (!isLegacyZeroRecord(record, snapshot))
        return record;
    try {
        const overview = (0, calc_js_1.calcDailyOverview)({
            products: snapshot.products,
            expenses: snapshot.expenses,
            days: snapshot.days,
            estimatedDailyOutput: snapshot.estimatedDailyOutput,
            mode: record.mode,
            quickRevenue: snapshot.quickRevenue
        });
        log.warn('检测到旧版另存为的空指标记录，已按快照重算', {
            recordId: record.id,
            date: record.date
        });
        return Object.assign({}, record, {
            revenue: overview.revenue,
            netProfit: overview.netProfit,
            dailyFixed: overview.dailyFixed,
            variableCost: overview.variableCost,
            breakeven: overview.breakevenLine,
            totalQty: overview.totalQty
        });
    }
    catch (e) {
        log.errorFrom(e, { module: 'storage.repairLegacyRecord', recordId: record.id });
        return record;
    }
}
/** 深拷贝历史账本（含可选的每日快照） */
function cloneHistory(src) {
    if (!Array.isArray(src))
        return [];
    return src.map((h) => {
        const raw = (h || {});
        const record = {
            id: (raw.id !== undefined ? raw.id : ''),
            date: String(raw.date || ''),
            revenue: Number(raw.revenue) || 0,
            netProfit: Number(raw.netProfit) || 0,
            dailyFixed: Number(raw.dailyFixed) || 0,
            variableCost: Number(raw.variableCost) || 0,
            breakeven: Number(raw.breakeven) || 0,
            mode: raw.mode === 'total' ? 'total' : 'table',
            totalQty: Math.max(0, Math.round(Number(raw.totalQty) || 0))
        };
        // 旧记录没有 docName 字段：保持缺省，由 documentName.resolveDocName 回算
        const docName = String(raw.docName || '').trim();
        if (docName)
            record.docName = docName;
        const snapshot = cloneHistorySnapshot(raw.snapshot);
        if (!snapshot)
            return record;
        return repairLegacyRecord(Object.assign(record, { snapshot }), snapshot);
    });
}
/**
 * 归一化：深合并默认结构 + 深拷贝
 * 旧版本存储数据缺字段时自动补齐，外部返回值无法反向污染仓库。
 * @param data 原始存储数据
 * @returns 结构完整且互不共享引用的数据
 */
function normalize(data) {
    const base = defaultData();
    if (!data || typeof data !== 'object')
        return base;
    const src = data;
    // 历史账本只归一化一次，避免重复克隆（重复克隆会重复触发旧记录修复日志）
    const history = cloneHistory(src.history);
    return {
        storeName: cloneStoreName(src.storeName),
        expenses: cloneExpenses(src.expenses),
        days: Number(src.days) > 0 ? Number(src.days) : base.days,
        estimatedDailyOutput: Number(src.estimatedDailyOutput) > 0 ? Number(src.estimatedDailyOutput) : base.estimatedDailyOutput,
        targetMargin: typeof src.targetMargin === 'number' && src.targetMargin >= 0 && src.targetMargin < 1
            ? src.targetMargin
            : base.targetMargin,
        products: cloneProducts(src.products),
        history,
        activeDocId: cloneActiveDocId(src.activeDocId, history),
        draftDocName: cloneDraftDocName(src.draftDocName)
    };
}
/**
 * 归一化未归档文档名称
 *
 * 规则：去首尾空白；折叠内部连续空白；超长截断；缺失回落 undefined（表示未自定义）。
 * @param src 原始名称
 * @returns 规范化后的名称或 undefined
 */
function cloneDraftDocName(src) {
    const cfg = config_js_1.APP_CONFIG.document;
    const raw = String(src === undefined || src === null ? '' : src).replace(/\s+/g, ' ').trim();
    if (!raw)
        return undefined;
    return raw.slice(0, cfg.maxNameLength);
}
/**
 * 归一化当前操作文档 ID
 *
 * 规则：
 * - 字段缺失（旧版本数据）→ 空，表示当前是未归档的新建文档；
 * - 字段存在但指向的历史记录已不存在 → 同样回落为空，避免悬空引用。
 *
 * @param src 原始 activeDocId
 * @param history 归一化后的历史账本
 * @returns 有效的当前文档 ID 或空值
 */
function cloneActiveDocId(src, history) {
    if (src === undefined || src === null || src === '')
        return undefined;
    const id = String(src);
    const exists = history.some((h) => String(h.id) === id);
    return exists ? src : undefined;
}
/** 迁移旧版独立小程序的存储键，成功返回原始数据 */
function migrateLegacy() {
    try {
        const legacy = wx.getStorageSync(config_js_1.LEGACY_STORAGE_KEY);
        if (legacy === '' || legacy === null || legacy === undefined)
            return null;
        wx.setStorageSync(config_js_1.STORAGE_KEY, legacy);
        wx.removeStorageSync(config_js_1.LEGACY_STORAGE_KEY);
        log.info('已迁移旧版本地数据', {
            from: config_js_1.LEGACY_STORAGE_KEY,
            to: config_js_1.STORAGE_KEY
        });
        return legacy;
    }
    catch (e) {
        log.errorFrom(e, {
            module: 'storage.migrateLegacy',
            from: config_js_1.LEGACY_STORAGE_KEY,
            to: config_js_1.STORAGE_KEY
        });
        return null;
    }
}
/** 读取原始存储内容，失败时回落默认值 */
function readRaw() {
    try {
        const raw = wx.getStorageSync(config_js_1.STORAGE_KEY);
        if (raw === '' || raw === null || raw === undefined)
            return migrateLegacy();
        return raw;
    }
    catch (e) {
        log.errorFrom(e, { module: 'storage.readRaw', key: config_js_1.STORAGE_KEY });
        return null;
    }
}
/**
 * 读取全量数据
 * 每次调用都重新读 Storage：既能感知外部清空，也能保证多页面数据一致。
 * 首次读取（存储为空）时会把默认种子数据落盘，保证本地状态稳定可预期。
 * @returns 归一化后的数据深拷贝
 */
function get() {
    const raw = readRaw();
    if (raw !== null) {
        try {
            return normalize(raw);
        }
        catch (e) {
            log.errorFrom(e, { module: 'storage.get.normalize', key: config_js_1.STORAGE_KEY });
            return defaultData();
        }
    }
    // 首次运行：落盘默认种子数据
    const seed = defaultData();
    try {
        wx.setStorageSync(config_js_1.STORAGE_KEY, seed);
        log.info('首次运行，已写入默认种子数据', { key: config_js_1.STORAGE_KEY });
    }
    catch (e) {
        log.errorFrom(e, { module: 'storage.get.seed', key: config_js_1.STORAGE_KEY });
    }
    return seed;
}
/**
 * 覆盖写入全量数据
 * @param data 待写入数据
 * @returns 归一化后的数据
 */
function set(data) {
    const normalized = normalize(data);
    try {
        wx.setStorageSync(config_js_1.STORAGE_KEY, normalized);
        return normalized;
    }
    catch (e) {
        log.errorFrom(e, { module: 'storage.set', key: config_js_1.STORAGE_KEY });
        throw (0, errors_js_1.createAppError)(errors_js_1.ErrorCode.StorageWriteFailed, '本地数据保存失败', { key: config_js_1.STORAGE_KEY }, e);
    }
}
/**
 * 局部更新
 * @param mutator 接收当前数据并返回新数据；返回 undefined 表示原地修改
 * @returns 更新后的数据
 */
function update(mutator) {
    const current = get();
    const next = mutator(current) || current;
    return set(next);
}
/**
 * 重置为默认种子数据
 * @returns 默认数据
 */
function reset() {
    try {
        return set(defaultData());
    }
    catch (e) {
        log.errorFrom(e, { module: 'storage.reset' });
        return defaultData();
    }
}
/**
 * 清空本地数据，下次读取回落默认种子数据
 * @returns null
 */
function clear() {
    try {
        wx.removeStorageSync(config_js_1.STORAGE_KEY);
        return null;
    }
    catch (e) {
        log.errorFrom(e, { module: 'storage.clear', key: config_js_1.STORAGE_KEY });
        return null;
    }
}
exports.store = {
    get,
    set,
    update,
    reset,
    clear,
    normalize,
    defaultData,
    KEY: config_js_1.STORAGE_KEY
};
exports.default = exports.store;
