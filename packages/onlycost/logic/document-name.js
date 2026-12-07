"use strict";
/**
 * ============================================================================
 * 文档名称生成与校验
 * ============================================================================
 *
 * 核心职责
 *   按统一规则生成、规范化、校验「文档名称」，并为历史归档记录提供
 *   回算能力（旧版本记录没有 docName 字段时按规则回算）。
 *
 *   名称生成规则：
 *     - 默认：`{日期}营收`，如 `2026-11-10营收`
 *     - 设置了店名：`{店名}{日期}营收`，如 `馒头店2026-11-10营收`
 *
 * 输入
 *   - buildDocName(date, storeName)  : 归档日期、店名
 *   - normalizeDocName(name)         : 用户输入的原始名称
 *   - resolveDocName(record, storeName): 历史记录 → 展示用名称（含旧记录回算）
 *
 * 输出
 *   - 名称字符串（统一 trim、去首尾空白、限长）
 *
 * 依赖
 *   config（文案与长度限制）、logger（异常日志）
 *
 * @packageDocumentation
 * ============================================================================
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.documentName = void 0;
exports.buildDocName = buildDocName;
exports.normalizeDocName = normalizeDocName;
exports.resolveDocName = resolveDocName;
const config_js_1 = require("./config.js");
const logger_js_1 = require("./logger.js");
const log = logger_js_1.logger.child('document-name');
/**
 * 生成默认文档名称
 *
 * @param date      归档日期（YYYY-MM-DD）；为空时按当前日期
 * @param storeName 店名；为空则不拼前缀
 * @returns 文档名称，如 `2026-11-10营收` / `馒头店2026-11-10营收`
 */
function buildDocName(date, storeName) {
    const cfg = config_js_1.APP_CONFIG.document;
    const day = String(date || '').trim();
    const shop = String(storeName || '').trim();
    const prefix = shop ? `${shop}${cfg.nameSeparator}` : '';
    return `${prefix}${day}${cfg.nameRevenueSuffix}`;
}
/**
 * 规范化用户输入的文档名称
 *
 * 规则：去掉首尾空白；折叠内部连续空白；超长截断。
 * 空名称视为非法（返回空串，由调用方给出提示）。
 *
 * @param name 原始名称
 * @returns 规范化后的名称；非法时为空串
 */
function normalizeDocName(name) {
    try {
        const cfg = config_js_1.APP_CONFIG.document;
        const raw = String(name === undefined || name === null ? '' : name).replace(/\s+/g, ' ').trim();
        if (!raw)
            return '';
        return raw.slice(0, cfg.maxNameLength);
    }
    catch (e) {
        log.errorFrom(e, { module: 'document-name.normalizeDocName', name });
        return '';
    }
}
/**
 * 解析归档记录的展示名称
 *
 * 旧版本归档记录没有 docName 字段：按「店名 + 日期 + 营收」规则回算，
 * 保证历史账本与文档选择页不会出现空标题。
 *
 * @param record    归档记录（docName 可缺省）
 * @param storeName 当前店名
 * @returns 展示名称
 */
function resolveDocName(record, storeName) {
    const explicit = String(record && record.docName ? record.docName : '').trim();
    if (explicit)
        return explicit;
    return buildDocName(String(record && record.date ? record.date : ''), storeName);
}
exports.documentName = {
    buildDocName,
    normalizeDocName,
    resolveDocName
};
exports.default = exports.documentName;
