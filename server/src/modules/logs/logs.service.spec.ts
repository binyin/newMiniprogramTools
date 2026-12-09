import { BadRequestException } from '@nestjs/common';
import type { Repository } from 'typeorm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StructuredLogger } from '../../common/logger/structured-logger.js';
import type { ClientLog } from './entities/client-log.entity.js';
import { LogsService, type LogEntryInput } from './logs.service.js';

const APP_ID = 'wx_test_app';
const OPENID = 'o_test_openid_000000000001';
const MS_PER_DAY = 86_400_000;
const RETENTION_DAYS = 30;
const FIXED_NOW = new Date('2026-03-01T00:00:00.000Z');

function makeEntry(overrides: Partial<LogEntryInput> = {}): LogEntryInput {
  return {
    level: 'INFO',
    module: 'player',
    action: 'play',
    timestamp: '2026-03-01T00:00:00.000Z',
    ...overrides,
  };
}

/** 假 Repository + 静默 logger，insert 捕获实际写入行。 */
function build(options: { insertError?: Error } = {}) {
  const insert = options.insertError
    ? vi.fn().mockRejectedValue(options.insertError)
    : vi.fn().mockResolvedValue({ identifiers: [], generatedMaps: [], raw: [] });
  const logger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  } as unknown as StructuredLogger;
  const service = new LogsService(
    { insert } as unknown as Repository<ClientLog>,
    logger,
  );
  return { service, insert, logger };
}

/** 取出第 `callIndex` 次 insert 调用的行数组。 */
function insertedRows(
  insert: ReturnType<typeof vi.fn>,
  callIndex = 0,
): Array<Record<string, unknown>> {
  return insert.mock.calls[callIndex][0] as Array<Record<string, unknown>>;
}

async function capture(fn: () => Promise<unknown>): Promise<unknown> {
  try {
    await fn();
  } catch (error) {
    return error;
  }
  throw new Error('预期抛出异常，但没有');
}

afterEach(() => {
  vi.useRealTimers();
});

describe('LogsService.append 逐条校验', () => {
  it('非法 level（TRACE）跳过该条，其余正常写入，count=实际写入数', async () => {
    const { service, insert } = build();

    const count = await service.append(APP_ID, OPENID, [
      makeEntry(),
      makeEntry({ level: 'TRACE' as LogEntryInput['level'] }),
      makeEntry({ action: 'pause' }),
    ]);

    expect(count).toBe(2);
    expect(insertedRows(insert)).toHaveLength(2);
    expect(insertedRows(insert).map((row) => row.action)).toEqual(['play', 'pause']);
  });

  it.each([
    ['module', { module: undefined }],
    ['module 空串', { module: '' }],
    ['module 纯空白', { module: '   ' }],
    ['action', { action: undefined }],
    ['action 空串', { action: '' }],
    ['timestamp', { timestamp: undefined }],
    ['timestamp 空串', { timestamp: '' }],
  ])('缺 %s 的条目跳过', async (_label, broken) => {
    const { service, insert } = build();

    const count = await service.append(APP_ID, OPENID, [
      makeEntry(),
      makeEntry(broken as Partial<LogEntryInput>),
    ]);

    expect(count).toBe(1);
    expect(insertedRows(insert)).toHaveLength(1);
  });

  it('非对象条目（null / 字符串 / 数字）跳过', async () => {
    const { service, insert } = build();

    const count = await service.append(APP_ID, OPENID, [
      null as unknown as LogEntryInput,
      'bad' as unknown as LogEntryInput,
      42 as unknown as LogEntryInput,
      makeEntry(),
    ]);

    expect(count).toBe(1);
    expect(insertedRows(insert)).toHaveLength(1);
  });

  it('全部非法 → 400 no valid log entries，且不调用 insert', async () => {
    const { service, insert } = build();

    const error = await capture(() =>
      service.append(APP_ID, OPENID, [makeEntry({ level: 'TRACE' as LogEntryInput['level'] })]),
    );

    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getStatus()).toBe(400);
    expect((error as BadRequestException).getResponse()).toMatchObject({
      code: -1,
      error: 'no valid log entries',
    });
    expect(insert).not.toHaveBeenCalled();
  });

  it('空数组 → 400 no valid log entries', async () => {
    const { service, insert } = build();

    const error = await capture(() => service.append(APP_ID, OPENID, []));

    expect(error).toBeInstanceOf(BadRequestException);
    expect(insert).not.toHaveBeenCalled();
  });
});

describe('LogsService.append 落库字段', () => {
  it('expireAt 整批 = 当前时间 + 30 天', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
    const { service, insert } = build();

    await service.append(APP_ID, OPENID, [makeEntry(), makeEntry({ action: 'pause' })]);

    const rows = insertedRows(insert);
    const expected = FIXED_NOW.getTime() + RETENTION_DAYS * MS_PER_DAY;
    expect(rows.map((row) => (row.expireAt as Date).getTime())).toEqual([expected, expected]);
  });

  it('openid 透传入库；未登录时为 null', async () => {
    const { service, insert } = build();

    await service.append(APP_ID, OPENID, [makeEntry()]);
    await service.append(APP_ID, null, [makeEntry()]);

    expect(insert).toHaveBeenCalledTimes(2);
    expect(insertedRows(insert, 0)[0].openid).toBe(OPENID);
    expect(insertedRows(insert, 1)[0].openid).toBeNull();
  });

  it('忽略条目自报的 openid，只用入参 openid', async () => {
    const { service, insert } = build();

    await service.append(APP_ID, OPENID, [
      makeEntry({ openid: 'o_attacker_openid_000000001' } as Partial<LogEntryInput>),
    ]);

    expect(insertedRows(insert)[0].openid).toBe(OPENID);
  });

  it('module / action 去空白后截断到 64 字符', async () => {
    const { service, insert } = build();

    await service.append(APP_ID, OPENID, [
      makeEntry({ module: `  ${'m'.repeat(80)}  `, action: 'a'.repeat(80) }),
    ]);

    const row = insertedRows(insert)[0];
    expect(row.module).toBe('m'.repeat(64));
    expect(row.action).toBe('a'.repeat(64));
  });

  it('context 缺省 {}、error 缺省 null、client_info 缺省 {}，显式值原样保留', async () => {
    const { service, insert } = build();

    await service.append(APP_ID, OPENID, [makeEntry()]);
    await service.append(APP_ID, OPENID, [
      makeEntry({
        context: { page: 'home' },
        error: { message: 'boom' },
        client_info: { platform: 'ios' },
      }),
    ]);

    const rows = insertedRows(insert, 0);
    const explicitRow = insertedRows(insert, 1)[0];
    expect(rows[0]).toMatchObject({ context: {}, error: null, clientInfo: {} });
    expect(explicitRow).toMatchObject({
      context: { page: 'home' },
      error: { message: 'boom' },
      clientInfo: { platform: 'ios' },
    });
  });

  it('timestamp 只校验不落库（实体无该列）', async () => {
    const { service, insert } = build();

    await service.append(APP_ID, OPENID, [makeEntry()]);

    const row = insertedRows(insert)[0];
    expect(row).not.toHaveProperty('timestamp');
    expect(row).toMatchObject({ appId: APP_ID, level: 'INFO' });
  });

  it('有效条目一次性 insert，而不是逐条写', async () => {
    const { service, insert } = build();

    await service.append(APP_ID, OPENID, [makeEntry(), makeEntry({ action: 'pause' })]);

    expect(insertedRows(insert)).toHaveLength(2);
  });

  it('insert 失败原样抛出并记 error 日志', async () => {
    const boom = new Error('db down');
    const { service, logger } = build({ insertError: boom });

    const error = await capture(() => service.append(APP_ID, OPENID, [makeEntry()]));

    expect(error).toBe(boom);
    expect(logger.error).toHaveBeenCalled();
  });
});
