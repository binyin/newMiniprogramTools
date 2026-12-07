"use strict";
/**
 * date.util.ts - 日期格式化工具
 *
 * 职责:
 *   1. 截断 ISO 时间字符串到 yyyy-mm-dd（去除时分秒）
 *   2. 兼容 null / undefined / 非 ISO 字符串输入
 *
 * 用途:
 *   - 会员到期日显示：settings.wxml 不展示时分秒，避免泄露精确时间
 *   - 任何"只关心日期"的前端展示场景
 *
 * 协作方:
 *   - settings.js → setData 前调用 toDateOnly
 *   - 其他需要日期格式化的页面
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.toDateOnly = toDateOnly;
function toDateOnly(value) {
    if (!value)
        return null;
    const str = String(value);
    const idx = str.indexOf('T');
    return idx > 0 ? str.slice(0, idx) : str;
}
