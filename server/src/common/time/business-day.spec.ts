import { describe, expect, it } from 'vitest';
import { getBusinessDate, getBusinessDayStart } from './business-day.js';

/**
 * §6.11：业务日按 Asia/Shanghai 计算。
 * 数据库存 UTC，但配额重置 / 兑换码过期 / 日志归档都用北京时间口径，
 * 修复现状 `toISOString().slice(0, 10)` 造成的 8 小时偏移。
 */
describe('业务日（Asia/Shanghai）', () => {
  it('UTC 23:59 仍算北京当天（UTC 15:59 = 北京 23:59）', () => {
    expect(getBusinessDate(new Date('2026-12-08T15:59:59Z'))).toBe('2026-12-08');
  });

  it('UTC 16:00 已跨到北京次日（UTC 16:00 = 北京次日 00:00）', () => {
    expect(getBusinessDate(new Date('2026-12-08T16:00:00Z'))).toBe('2026-12-09');
  });

  it('UTC 日期与业务日不一致时以业务日为准（现状缺陷点）', () => {
    // UTC 还是 12-08，北京已经是 12-09
    expect(getBusinessDate(new Date('2026-12-08T23:30:00Z'))).toBe('2026-12-09');
  });

  it('业务日起点 = 北京 00:00 对应的 UTC 时刻', () => {
    expect(getBusinessDayStart(new Date('2026-12-08T16:00:00Z'))).toEqual(
      new Date('2026-12-08T16:00:00Z'),
    );
  });

  it('业务日起点自身仍属于同一业务日（幂等，可反复取起点）', () => {
    const now = new Date('2026-12-08T16:00:00Z');
    const start = getBusinessDayStart(now);
    expect(getBusinessDate(start)).toBe(getBusinessDate(now));
    expect(start.toISOString()).toBe('2026-12-08T16:00:00.000Z');
  });
});
