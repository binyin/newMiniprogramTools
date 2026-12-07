"use strict";
/**
 * voice-name-validator.ts - 前端角色名校验
 *
 * 单一职责: 校验用户输入的角色名是否符合产品规则
 * 与 cloudfunctions/voice-manager/voice-name.js 中的 validateDisplayName
 * 保持规则一致（云函数为防御性兜底）
 *
 * 规则（产品决策 2026-06-21）:
 * - 中文 ≤ 8 个汉字
 * - 英文 ≤ 20 个字符
 * - 包含中英文混排时按"严格"策略（取最严限制）
 *
 * 显示用截断: 超过4个汉字在UI上截断为"前4字+..."
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.NAME_RULE = void 0;
exports.getNameLength = getNameLength;
exports.validateRoleName = validateRoleName;
exports.truncateRoleNameForDisplay = truncateRoleNameForDisplay;
const NAME_RULE = {
    MAX_CHINESE_CHARS: 8,
    MAX_ENGLISH_CHARS: 20,
    DISPLAY_MAX_CHARS: 4
};
exports.NAME_RULE = NAME_RULE;
const CHINESE_REGEX = /[\u4e00-\u9fa5]/;
function getNameLength(name) {
    if (!name)
        return 0;
    return [...name].length;
}
function validateRoleName(name) {
    if (typeof name !== 'string') {
        return { valid: false, error: '请输入角色名称' };
    }
    const trimmed = name.trim();
    if (!trimmed) {
        return { valid: false, error: '请输入角色名称' };
    }
    const length = getNameLength(trimmed);
    const hasChinese = CHINESE_REGEX.test(trimmed);
    const limit = hasChinese ? NAME_RULE.MAX_CHINESE_CHARS : NAME_RULE.MAX_ENGLISH_CHARS;
    if (length > limit) {
        const max = hasChinese ? NAME_RULE.MAX_CHINESE_CHARS : NAME_RULE.MAX_ENGLISH_CHARS;
        const unit = hasChinese ? '个汉字' : '个字符';
        return { valid: false, error: `角色名称最多${max}${unit}`, length, kind: hasChinese ? 'chinese' : 'english' };
    }
    return { valid: true, length, kind: hasChinese ? 'chinese' : 'english' };
}
function truncateRoleNameForDisplay(name, maxChars = NAME_RULE.DISPLAY_MAX_CHARS) {
    if (!name)
        return '';
    const chars = [...name];
    if (chars.length <= maxChars)
        return name;
    return chars.slice(0, maxChars).join('') + '...';
}
