"use strict";
/**
 * ============================================================================
 * 运行时枚举与常量 —— logic-layer 与 ui-layer 共享
 * ============================================================================
 *
 * 核心职责
 *   承载需要在运行时真正存在的值（枚举）。纯类型声明放在 types/index.d.ts，
 *   但 TypeScript 的 `.d.ts` 无法产出运行时对象，因此枚举必须放在本文件中。
 *
 * 输入
 *   无（静态枚举）
 *
 * 输出
 *   导出：
 *   - SaleMode         : 记账模式（方案A 单品明细 / 方案B 总账）
 *   - PricingPlanKind  : 价格方案类型（常规正价 / 促销特价 / 套餐价）
 *
 * @packageDocumentation
 * ============================================================================
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.PricingPlanKind = exports.SaleMode = void 0;
/** 记账模式 */
var SaleMode;
(function (SaleMode) {
    /** 方案A：按单品明细打单 */
    SaleMode["Table"] = "table";
    /** 方案B：查收钱吧总营收 */
    SaleMode["Total"] = "total";
})(SaleMode || (exports.SaleMode = SaleMode = {}));
/** 价格方案类型 */
var PricingPlanKind;
(function (PricingPlanKind) {
    /** 常规正价 */
    PricingPlanKind["Regular"] = "regular";
    /** 促销特价 */
    PricingPlanKind["Promotion"] = "promotion";
    /** 套餐价 */
    PricingPlanKind["Combo"] = "combo";
})(PricingPlanKind || (exports.PricingPlanKind = PricingPlanKind = {}));
