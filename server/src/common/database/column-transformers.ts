import type { ValueTransformer } from 'typeorm';

/**
 * 业务日（DATE 列）共享 transformer。
 *
 * 背景：spec §6 的 `users.daily_quota_date` 与 `daily_usage.usage_date` 是
 * MySQL DATE 列，但业务侧口径是 `YYYY-MM-DD` 字符串（Asia/Shanghai 日历日，
 * 见 common/time/business-day.ts）。mysql2 读 DATE 列会返回 JS Date，
 * 直接暴露给业务层就会出现"Date 对象 vs 字符串"两套口径。
 *
 * 方向（TypeORM 约定）：
 * - `to`：实体 → 数据库，'YYYY-MM-DD' 字符串 → UTC 零点 Date；
 * - `from`：数据库 → 实体，Date（或驱动已转好的 'YYYY-MM-DD' 字符串）→ 'YYYY-MM-DD' 字符串。
 *
 * 配套要求：两列必须声明 `utc: true`，否则驱动会用进程本地时区拆解 mysql2 返回的
 * Date，在非 Asia/Shanghai 的机器上会整体偏移一天。
 */

/** 把 UTC 零点的 Date 格式化成 'YYYY-MM-DD'。 */
function formatUtcDate(value: Date): string {
  const year = String(value.getUTCFullYear()).padStart(4, '0');
  const month = String(value.getUTCMonth() + 1).padStart(2, '0');
  const day = String(value.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** 业务日 transformer：实体侧统一是 'YYYY-MM-DD' 字符串。 */
export const businessDateTransformer: ValueTransformer = {
  to(value: unknown): Date | null {
    if (value === null || value === undefined) return null;
    if (value instanceof Date) return value;
    if (typeof value === 'string') return new Date(`${value}T00:00:00.000Z`);
    throw new TypeError(`业务日必须是 'YYYY-MM-DD' 字符串或 Date，收到 ${typeof value}`);
  },

  from(value: unknown): string | null {
    if (value === null || value === undefined) return null;
    if (value instanceof Date) return formatUtcDate(value);
    if (typeof value === 'string') return value;
    throw new TypeError(`业务日必须是 'YYYY-MM-DD' 字符串或 Date，收到 ${typeof value}`);
  },
};
