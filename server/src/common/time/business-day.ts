/**
 * §6.11 业务日与时区。
 *
 * 数据库统一存 UTC，但"今天"的口径按北京时间（Asia/Shanghai）计算：
 * 配额重置、日志归档、兑换码过期判断都用业务日，修复现状用
 * `toISOString().slice(0, 10)` 取 UTC 日期造成的 8 小时偏移。
 */

/** 业务日时区，全服统一，不走环境变量（避免部署环境漂移导致口径不一致）。 */
export const BUSINESS_TIME_ZONE = 'Asia/Shanghai';

/** 北京时间相对 UTC 的偏移（东八区），中国不实行夏令时，固定 +08:00。 */
const BUSINESS_UTC_OFFSET = '+08:00';

/**
 * en-CA 区域格式的日期输出就是 `YYYY-MM-DD`（零填充、顺序固定），
 * 不像 toLocaleDateString 那样受运行环境默认区域影响。
 */
const businessDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: BUSINESS_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * 取业务日字符串，格式 `YYYY-MM-DD`（Asia/Shanghai 日历日）。
 *
 * @param now 参考时刻，缺省取当前时间
 */
export function getBusinessDate(now: Date = new Date()): string {
  return businessDateFormatter.format(now);
}

/**
 * 取业务日的起始时刻：北京时间当日 00:00 对应的 UTC 时刻。
 * 用于"当天 00:00 起算"的区间查询上界/下界。
 *
 * @param now 参考时刻，缺省取当前时间
 */
export function getBusinessDayStart(now: Date = new Date()): Date {
  const businessDate = getBusinessDate(now);
  return new Date(`${businessDate}T00:00:00${BUSINESS_UTC_OFFSET}`);
}
