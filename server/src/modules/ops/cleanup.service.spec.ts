import type { DataSource } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import type { StructuredLogger } from '../../common/logger/structured-logger.js';
import { CleanupService } from './cleanup.service.js';

/** 固定参考时刻，避免测试受运行时间影响。 */
const NOW = new Date('2026-06-01T00:00:00.000Z');

/** 假 query：handler 按 SQL 决定返回的 affectedRows。 */
type QueryHandler = (sql: string, params: unknown[]) => unknown;

function build(handler: QueryHandler) {
  const query = vi.fn(handler);
  const logger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  } as unknown as StructuredLogger;
  const service = new CleanupService({ query } as unknown as DataSource, logger);
  return { service, query, logger };
}

/** 取出所有调用中的 SQL 列表。 */
function calledSql(query: ReturnType<typeof vi.fn>): string[] {
  return query.mock.calls.map((call) => String(call[0]));
}

describe('CleanupService.runOnce 清理四类过期数据', () => {
  it('分别清理 client_logs / code_audit_logs / redeem_codes，并降级过期会员', async () => {
    const { service, query } = build((sql) => {
      if (sql.includes('client_logs')) return { affectedRows: 2 };
      if (sql.includes('code_audit_logs')) return { affectedRows: 3 };
      if (sql.includes('redeem_codes')) return { affectedRows: 4 };
      if (sql.includes('users')) return { affectedRows: 5 };
      return { affectedRows: 0 };
    });

    const result = await service.runOnce(NOW);

    expect(result).toEqual({
      clientLogs: 2,
      codeAuditLogs: 3,
      expiredCodes: 4,
      expiredMembers: 5,
    });
    const sqls = calledSql(query);
    expect(sqls.some((sql) => /DELETE FROM client_logs[\s\S]*expire_at < \?/i.test(sql))).toBe(true);
    expect(sqls.some((sql) => /DELETE FROM code_audit_logs[\s\S]*expire_at < \?/i.test(sql))).toBe(
      true,
    );
    expect(
      sqls.some((sql) => /DELETE FROM redeem_codes[\s\S]*status = 0[\s\S]*expired_at < \?/i.test(sql)),
    ).toBe(true);
    expect(
      sqls.some((sql) =>
        /UPDATE users[\s\S]*membership_type = 0[\s\S]*membership_expire_date = NULL/i.test(sql),
      ),
    ).toBe(true);
    // 所有清理都用同一个 now 作为参数
    for (const call of query.mock.calls) expect(call[1]).toEqual([NOW]);
  });

  it('每批 500 条循环：先 500 再 100，共删 600 条', async () => {
    let clientLogCalls = 0;
    const { service, query } = build((sql) => {
      if (sql.includes('client_logs')) {
        clientLogCalls += 1;
        return { affectedRows: clientLogCalls === 1 ? 500 : 100 };
      }
      return { affectedRows: 0 };
    });

    const result = await service.runOnce(NOW);

    expect(result.clientLogs).toBe(600);
    const clientLogSqls = calledSql(query).filter((sql) => sql.includes('client_logs'));
    expect(clientLogSqls).toHaveLength(2);
    expect(clientLogSqls[0]).toMatch(/LIMIT 500/);
    expect(clientLogSqls[1]).toMatch(/LIMIT 500/);
  });

  it('会员降级 SQL 不含 daily_quota / daily_quota_date', async () => {
    const { service, query } = build(() => ({ affectedRows: 0 }));

    await service.runOnce(NOW);

    const userSql = calledSql(query).find((sql) => sql.includes('UPDATE users'));
    expect(userSql).toBeDefined();
    expect(userSql).not.toMatch(/daily_quota/i);
    expect(userSql).toMatch(/membership_expire_date IS NOT NULL/i);
  });

  it('任一清理任务失败只记 error 日志，不影响其余任务，runOnce 不抛错', async () => {
    const boom = new Error('audit table locked');
    const { service, query, logger } = build((sql) => {
      if (sql.includes('code_audit_logs')) throw boom;
      if (sql.includes('client_logs')) return { affectedRows: 7 };
      if (sql.includes('redeem_codes')) return { affectedRows: 2 };
      if (sql.includes('users')) return { affectedRows: 1 };
      return { affectedRows: 0 };
    });

    const result = await service.runOnce(NOW);

    expect(result).toEqual({
      clientLogs: 7,
      codeAuditLogs: 0,
      expiredCodes: 2,
      expiredMembers: 1,
    });
    expect(logger.error).toHaveBeenCalledTimes(1);
    const errorFields = (logger.error as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(errorFields.context).toMatchObject({ task: 'codeAuditLogs' });
    expect(errorFields.error).toBe(boom);
    // 失败任务之后的任务仍然执行
    expect(calledSql(query).some((sql) => sql.includes('users'))).toBe(true);
  });

  it('开始与结束各打一条 info 日志，结束日志带四个计数', async () => {
    const { service, logger } = build((sql) => {
      if (sql.includes('client_logs')) return { affectedRows: 1 };
      if (sql.includes('code_audit_logs')) return { affectedRows: 2 };
      if (sql.includes('redeem_codes')) return { affectedRows: 3 };
      if (sql.includes('users')) return { affectedRows: 4 };
      return { affectedRows: 0 };
    });

    await service.runOnce(NOW);

    const infos = (logger.info as ReturnType<typeof vi.fn>).mock.calls.map((call) => call[0]);
    const start = infos.find((fields) => fields.what === 'start');
    const done = infos.find((fields) => fields.what === 'done');
    expect(start).toMatchObject({ where: 'cleanup.run', context: { now: NOW.toISOString() } });
    expect(done).toMatchObject({
      where: 'cleanup.run',
      result: { clientLogs: 1, codeAuditLogs: 2, expiredCodes: 3, expiredMembers: 4 },
    });
  });
});
