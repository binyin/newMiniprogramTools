import { describe, expect, it, vi } from 'vitest';
import type { Repository } from 'typeorm';
import type { ConfigService } from '../config/config.service.js';
import type { StructuredLogger } from '../../common/logger/structured-logger.js';
import type { ClientLog } from '../logs/entities/client-log.entity.js';
import type { RedeemCode } from '../redeem/entities/redeem-code.entity.js';
import type { RedeemService } from '../redeem/redeem.service.js';
import type { User } from '../users/entities/user.entity.js';
import { AdminService, isRedeemCodeType } from './admin.service.js';

const APP_ID = 'wx_test_app';
const EXPIRED_AT = new Date('2026-12-31T00:00:00.000Z');

/** 构造假依赖；各 Repository 方法都可用 mockResolvedValueOnce 覆盖返回值。 */
function build() {
  const clientLogRepo = {
    findAndCount: vi.fn().mockResolvedValue([[], 0]),
  };
  const userRepo = {
    count: vi.fn().mockResolvedValue(0),
  };
  const redeemCodeRepo = {
    count: vi.fn().mockResolvedValue(0),
    find: vi.fn().mockResolvedValue([]),
  };
  const config = { setValue: vi.fn().mockResolvedValue(undefined) };
  const redeem = { generateCodes: vi.fn().mockResolvedValue([]) };
  const logger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  } as unknown as StructuredLogger;
  const service = new AdminService(
    clientLogRepo as unknown as Repository<ClientLog>,
    userRepo as unknown as Repository<User>,
    redeemCodeRepo as unknown as Repository<RedeemCode>,
    config as unknown as ConfigService,
    redeem as unknown as RedeemService,
    logger,
  );
  return { service, clientLogRepo, userRepo, redeemCodeRepo, config, redeem, logger };
}

describe('AdminService.stats', () => {
  it('返回该 appId 的用户数 / 会员数，以及全表兑换码总数 / 未使用数', async () => {
    const { service, userRepo, redeemCodeRepo } = build();
    userRepo.count.mockResolvedValueOnce(10).mockResolvedValueOnce(4);
    redeemCodeRepo.count.mockResolvedValueOnce(100).mockResolvedValueOnce(30);

    const result = await service.stats(APP_ID);

    expect(result).toEqual({ users: 10, members: 4, codes: 100, unusedCodes: 30 });
    expect(userRepo.count).toHaveBeenNthCalledWith(1, { where: { appId: APP_ID } });
    const memberWhere = userRepo.count.mock.calls[1][0].where;
    expect(memberWhere).toMatchObject({ appId: APP_ID, membershipType: 1 });
    expect(memberWhere.membershipExpireDate).toBeDefined();
    // 兑换码统计是全表口径：不带 appId（count 无参调用）
    expect(redeemCodeRepo.count.mock.calls[0]).toEqual([]);
    expect(redeemCodeRepo.count).toHaveBeenNthCalledWith(2, { where: { status: 0 } });
  });
});

describe('AdminService.queryLogs', () => {
  it('缺省分页 page=1、pageSize=50，按 created_at 倒序', async () => {
    const { service, clientLogRepo } = build();
    clientLogRepo.findAndCount.mockResolvedValueOnce([[], 0]);

    const result = await service.queryLogs({});

    expect(result).toEqual({ total: 0, items: [] });
    expect(clientLogRepo.findAndCount).toHaveBeenCalledWith({
      where: {},
      order: { createdAt: 'DESC' },
      skip: 0,
      take: 50,
    });
  });

  it('pageSize 上限 200、page<1 归 1，page 越界按页偏移', async () => {
    const { service, clientLogRepo } = build();

    await service.queryLogs({ page: 0, pageSize: 500 });

    expect(clientLogRepo.findAndCount).toHaveBeenLastCalledWith(
      expect.objectContaining({ skip: 0, take: 200 }),
    );

    await service.queryLogs({ page: 3, pageSize: 25 });

    expect(clientLogRepo.findAndCount).toHaveBeenLastCalledWith(
      expect.objectContaining({ skip: 50, take: 25 }),
    );
  });

  it('非法数字（NaN）回落到默认值', async () => {
    const { service, clientLogRepo } = build();

    await service.queryLogs({ page: Number.NaN, pageSize: Number.NaN });

    expect(clientLogRepo.findAndCount).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 0, take: 50 }),
    );
  });

  it('appId / level 过滤条件进入 where', async () => {
    const { service, clientLogRepo } = build();

    await service.queryLogs({ appId: APP_ID, level: 'ERROR', page: 2, pageSize: 10 });

    expect(clientLogRepo.findAndCount).toHaveBeenCalledWith({
      where: { appId: APP_ID, level: 'ERROR' },
      order: { createdAt: 'DESC' },
      skip: 10,
      take: 10,
    });
  });
});

describe('isRedeemCodeType', () => {
  it('只接受 MONTH / QUARTER / YEAR，拒绝原型链键', () => {
    expect(['MONTH', 'QUARTER', 'YEAR'].every((type) => isRedeemCodeType(type))).toBe(true);
    expect(isRedeemCodeType('toString')).toBe(false);
    expect(isRedeemCodeType('month')).toBe(false);
    expect(isRedeemCodeType(123)).toBe(false);
  });
});

describe('AdminService.generateRedeemCodes', () => {
  it('自己生成 batchId 并透传给 RedeemService，返回 batchId + codes', async () => {
    const { service, redeem } = build();
    redeem.generateCodes.mockResolvedValueOnce(['AAAAAAAAAAAA', 'BBBBBBBBBBBB']);

    const result = await service.generateRedeemCodes({
      type: 'MONTH',
      count: 2,
      expiredAt: EXPIRED_AT,
    });

    expect(result.batchId).toMatch(/^batch_\d+_[0-9a-f]{8}$/);
    expect(result.codes).toEqual(['AAAAAAAAAAAA', 'BBBBBBBBBBBB']);
    expect(redeem.generateCodes).toHaveBeenCalledWith({
      type: 'MONTH',
      count: 2,
      expiredAt: EXPIRED_AT,
      batchId: result.batchId,
    });
  });
});

describe('AdminService.queryRedeemCodes', () => {
  it('返回 total / used / unused / items，且 total === used + unused', async () => {
    const { service, redeemCodeRepo } = build();
    const items = [{ id: 1 }, { id: 2 }];
    redeemCodeRepo.count.mockImplementation(async ({ where }: { where: { status: number } }) =>
      where.status === 1 ? 7 : 3,
    );
    redeemCodeRepo.find.mockResolvedValueOnce(items);

    const result = await service.queryRedeemCodes({ batchId: 'batch_1_abcd1234' });

    expect(result).toEqual({ total: 10, used: 7, unused: 3, items });
    expect(result.total).toBe(result.used + result.unused);
    expect(redeemCodeRepo.find).toHaveBeenCalledWith({
      where: { batchId: 'batch_1_abcd1234' },
      order: { createdAt: 'DESC' },
      take: 200,
    });
  });

  it('status 过滤进入 used / unused / items 的 where', async () => {
    const { service, redeemCodeRepo } = build();

    await service.queryRedeemCodes({ status: 1 });

    expect(redeemCodeRepo.count).toHaveBeenNthCalledWith(1, {
      where: { status: 1 },
    });
    expect(redeemCodeRepo.find).toHaveBeenCalledWith(
      expect.objectContaining({ where: { status: 1 } }),
    );
  });
});

describe('AdminService.setConfig', () => {
  it('调用 ConfigService.setValue 并传 operator=admin，日志不记 value', async () => {
    const { service, config, logger } = build();

    await service.setConfig(APP_ID, 'welcome_text', 'hello', 'admin');

    expect(config.setValue).toHaveBeenCalledWith(APP_ID, 'welcome_text', 'hello', 'admin');
    const fields = (logger.info as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(fields.context).toEqual({ appId: APP_ID, key: 'welcome_text' });
    expect(fields.context).not.toHaveProperty('value');
  });
});
