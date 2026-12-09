import { Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { DataSource } from 'typeorm';
import { StructuredLogger } from '../../common/logger/structured-logger.js';

/** 单批清理行数上限：避免一条 DELETE 长时间锁表。 */
const BATCH_SIZE = 500;

/** 每次清理的条数统计。 */
export interface CleanupResult {
  clientLogs: number;
  codeAuditLogs: number;
  expiredCodes: number;
  expiredMembers: number;
}

/** 单条清理 SQL 及参数。 */
interface CleanupTask {
  name: keyof CleanupResult;
  sql: string;
}

/** 四类清理任务（顺序即执行顺序）。 */
const CLEANUP_TASKS: readonly CleanupTask[] = [
  {
    name: 'clientLogs',
    sql: 'DELETE FROM client_logs WHERE expire_at < ? LIMIT 500',
  },
  {
    name: 'codeAuditLogs',
    sql: 'DELETE FROM code_audit_logs WHERE expire_at < ? LIMIT 500',
  },
  {
    name: 'expiredCodes',
    sql: 'DELETE FROM redeem_codes WHERE status = 0 AND expired_at < ? LIMIT 500',
  },
  {
    name: 'expiredMembers',
    // 只降级会员标记与到期日；daily_quota / daily_quota_date 由额度逻辑自行维护，绝不能动。
    sql:
      'UPDATE users SET membership_type = 0, membership_expire_date = NULL ' +
      'WHERE membership_type = 1 AND membership_expire_date IS NOT NULL ' +
      'AND membership_expire_date < ? LIMIT 500',
  },
];

/**
 * 每日清理任务：北京时间 03:00 清理过期数据。
 *
 * 登录会话 / 兑换限流已由 Redis TTL 接管，这里只清 MySQL 四类：
 * `client_logs`、`code_audit_logs`、未使用且过期的 `redeem_codes`、过期会员降级。
 * 每个任务独立 try-catch：单个失败只记 error 日志，不影响其余任务。
 *
 * Docker 默认 UTC，cron 必须显式指定 Asia/Shanghai，否则会在北京时间 11:00 才执行。
 */
@Injectable()
export class CleanupService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly logger: StructuredLogger,
  ) {}

  /**
   * 执行一轮清理（cron 无参调用；测试可传入固定 now）。
   *
   * @returns 四类数据各自的清理条数（失败的任务记 0）
   */
  @Cron('0 0 3 * * *', { waitForCompletion: true, timeZone: 'Asia/Shanghai' })
  async runOnce(now: Date = new Date()): Promise<CleanupResult> {
    this.logger.info({
      where: 'cleanup.run',
      what: 'start',
      context: { now: now.toISOString() },
    });
    const result: CleanupResult = {
      clientLogs: 0,
      codeAuditLogs: 0,
      expiredCodes: 0,
      expiredMembers: 0,
    };
    for (const task of CLEANUP_TASKS) {
      result[task.name] = await this.runTask(task, now);
    }
    this.logger.info({ where: 'cleanup.run', what: 'done', result });
    return result;
  }

  /** 跑单个清理任务；失败记 error 日志并返回 0，绝不向上抛。 */
  private async runTask(task: CleanupTask, now: Date): Promise<number> {
    try {
      return await this.deleteInBatches(task.sql, [now]);
    } catch (error) {
      this.logger.error({
        where: 'cleanup.run',
        what: 'task failed',
        context: {
          task: task.name,
          message: error instanceof Error ? error.message : String(error),
        },
        error,
      });
      return 0;
    }
  }

  /** 循环执行同一批 SQL，直到单批影响行数少于 BATCH_SIZE。 */
  private async deleteInBatches(sql: string, params: unknown[]): Promise<number> {
    let total = 0;
    for (;;) {
      const raw: unknown = await this.dataSource.query(sql, params);
      const affected = readAffectedRows(raw);
      total += affected;
      if (affected < BATCH_SIZE) return total;
    }
  }
}

/** 从驱动返回结果里读 affectedRows，兼容对象与 `[result, fields]` 两种形态。 */
function readAffectedRows(raw: unknown): number {
  if (Array.isArray(raw)) return readAffectedRows(raw[0]);
  if (!raw || typeof raw !== 'object') return 0;
  const affected = (raw as { affectedRows?: unknown }).affectedRows;
  return typeof affected === 'number' ? affected : 0;
}
