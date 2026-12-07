"use strict";
/**
 * ============================================================================
 * 固定开支与设备折旧
 * ============================================================================
 *
 * 核心职责
 *   统一固定开支的月金额口径。普通开支直接使用录入的月金额；设备折旧
 *   由「设备原值 ÷ 使用年限 ÷ 12」折算为月折旧，再进入固定成本汇总。
 *   历史数据缺失计算方式时一律按普通月开支处理，保证向后兼容。
 *
 * 输入
 *   - monthlyDepreciation(originalCost, years) : 设备原值（元）、使用年限（年）
 *   - normalizeExpense(raw)                    : 任意来源的固定开支原始数据
 *
 * 输出
 *   月折旧金额（元，向下取整到分）与结构完整的 FixedExpense。
 *
 * 计算口径
 *   月折旧向下取整到分，与 600 元 / 3 年 = 16.66 元/月 的业务口径一致，
 *   避免把设备成本估高。非法原值或年限一律返回 0。
 *
 * @packageDocumentation
 * ============================================================================
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.expense = void 0;
exports.monthlyDepreciation = monthlyDepreciation;
exports.normalizeExpense = normalizeExpense;
const config_js_1 = require("./config.js");
const calc_js_1 = require("./calc.js");
/**
 * 计算月折旧
 *
 * 公式：月折旧 = 设备原值 ÷ (使用年限 × 12)，向下取整到分。
 *
 * @param originalCost 设备原值（元）
 * @param years        使用年限（年，> 0）
 * @returns 月折旧（元）；非法输入返回 0
 */
function monthlyDepreciation(originalCost, years) {
    const cost = (0, calc_js_1.num)(originalCost);
    const life = (0, calc_js_1.num)(years);
    if (cost <= 0 || life <= 0)
        return 0;
    const factor = Math.pow(10, config_js_1.APP_CONFIG.business.moneyDecimals);
    // 加极小量消除浮点误差，再向下取整，确保 600 / 36 得到 16.66 而不是 16.67
    return Math.floor((cost / (life * 12)) * factor + 1e-9) / factor;
}
/**
 * 归一化固定开支
 *
 * 规则：
 * - kind 缺失或非法 → 'monthly'（兼容旧数据）；
 * - 普通开支：amount 取非负值并保留两位小数；
 * - 设备折旧：保留原值与年限，amount 始终按公式重算，忽略外部传入的 amount。
 *
 * @param raw 任意来源的固定开支数据
 * @returns 结构完整、金额口径一致的固定开支
 */
function normalizeExpense(raw) {
    const source = raw || {};
    const id = source.id !== undefined ? source.id : '';
    const name = String(source.name || '');
    if (source.kind !== 'depreciation') {
        return {
            id,
            name,
            kind: 'monthly',
            amount: (0, calc_js_1.round2)(Math.max(0, (0, calc_js_1.num)(source.amount)))
        };
    }
    const originalCost = (0, calc_js_1.round2)(Math.max(0, (0, calc_js_1.num)(source.originalCost)));
    const years = Math.max(0, (0, calc_js_1.num)(source.years));
    return {
        id,
        name,
        kind: 'depreciation',
        originalCost,
        years,
        amount: monthlyDepreciation(originalCost, years)
    };
}
/** 固定开支工具聚合导出 */
exports.expense = {
    monthlyDepreciation,
    normalizeExpense
};
exports.default = exports.expense;
