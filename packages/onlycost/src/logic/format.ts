/**
 * ============================================================================
 * 展示层格式化工具
 * ============================================================================
 *
 * 核心职责
 *   将数值与日期转换为界面可直接展示的文本。所有金额、百分比、日期的
 *   展示口径统一收口于此，避免各页面出现不一致的格式。
 *
 * 输入
 *   - money(v)                  : 任意数值
 *   - plain(v)                  : 任意数值
 *   - percent(v, digits?)       : 任意数值、可选小数位
 *   - signedMoney(v)            : 任意数值
 *   - date(d?)                  : Date | 时间戳 | 可解析字符串
 *   - uid()                     : 无
 *
 * 输出
 *   导出上述函数，均返回字符串（uid 返回 ID 字符串）。
 *
 * @packageDocumentation
 * ============================================================================
 */

import { APP_CONFIG } from './config.js';
import { logger } from './logger.js';

const log = logger.child('format');

/** 安全数值 */
function safeNum(v: unknown): number {
  const n = Number(v);
  return isNaN(n) || !isFinite(n) ? 0 : n;
}

/**
 * 金额格式化：带千分位与货币符号
 * @param v 数值
 * @returns 如 `￥1,234.50`
 */
export function money(v: unknown): string {
  const safe = safeNum(v);
  const decimals = APP_CONFIG.business.moneyDecimals;
  const fixed = safe.toFixed(decimals);
  const parts = fixed.split('.');
  const withSep = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `￥${withSep}.${parts[1]}`;
}

/**
 * 纯数字格式化：用于 input value 回填
 * @param v 数值
 * @returns 如 `1234.50`
 */
export function plain(v: unknown): string {
  const safe = safeNum(v);
  return String(Math.round(safe * 100) / 100);
}

/**
 * 百分比格式化
 * @param v      数值（单位：%）
 * @param digits 小数位，默认取配置值
 * @returns 如 `52.0%`
 */
export function percent(v: unknown, digits: number = APP_CONFIG.business.percentDecimals): string {
  const safe = safeNum(v);
  return `${safe.toFixed(digits)}%`;
}

/**
 * 带符号金额：突出盈亏方向
 * @param v 数值
 * @returns 如 `+￥12.00` / `-￥12.00`
 */
export function signedMoney(v: unknown): string {
  const safe = safeNum(v);
  return `${safe >= 0 ? '+' : '-'}${money(Math.abs(safe))}`;
}

/**
 * 日期格式化
 * @param d 日期对象 / 时间戳 / 可解析字符串，缺省为当前时间
 * @returns 如 `2026-10-27`
 */
export function date(d?: Date | number | string): string {
  try {
    const dt = d instanceof Date ? d : d === undefined ? new Date() : new Date(d);
    if (isNaN(dt.getTime())) {
      log.warn('日期无法解析，回落为当前日期', { input: d });
      return date(new Date());
    }
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const day = String(dt.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  } catch (e) {
    log.errorFrom(e, { input: d, module: 'format.date' });
    return date(new Date());
  }
}

/**
 * 生成唯一 ID
 * @returns 字符串 ID
 */
export function uid(): string {
  return `${Date.now()}${Math.floor(Math.random() * 1000)}`;
}

/** 格式化工具聚合导出，供 `import { fmt } from '.../format'` 方式调用。 */
export const fmt = {
  money,
  plain,
  percent,
  signedMoney,
  date,
  uid
};

export default fmt;
