import type { Repository } from 'typeorm';
import type { RedeemCode, RedeemCodeType } from './entities/redeem-code.entity.js';
import { TYPE_DAYS, buildCodeBatch, type CodeBatch } from './redeem-code.util.js';

/** 待落库的兑换码行（字段名对齐 redeem_codes 实体）。 */
export interface RedeemCodeRow {
  code: string;
  instanceId: string;
  checkDigit: string;
  batchId: string;
  type: RedeemCodeType;
  /** 0 未使用 / 1 已使用。 */
  status: number;
  expiredAt: Date;
  redeemedAt: null;
  redeemedUserId: null;
}

/** 发码入参。 */
export interface GenerateBatchInput {
  type: RedeemCodeType;
  count: number;
  /** 到期时间；给了就优先用它（与 `days` 二选一）。 */
  expiredAt?: Date;
  /** 有效天数；缺省取 `TYPE_DAYS[type]`（再缺省 30）。 */
  days?: number;
  /** 批次号；缺省自动生成 `batch_{ts}_{hex4}`。 */
  batchId?: string;
}

/** 一批兑换码的生成与落库结果。 */
export interface GenerateBatchResult extends CodeBatch {
  /** 实际写入行数。 */
  inserted: number;
  /** 因 `code` 已存在而跳过的行数。 */
  skipped: number;
}

/** 一天毫秒数。 */
const MS_PER_DAY = 24 * 60 * 60 * 1000;
/** 未知类型时的兜底天数（现状 `TYPE_DAYS[type] || 30`）。 */
const FALLBACK_TYPE_DAYS = 30;

/**
 * 到期时间：给了就用给的，否则 now + 天数（缺省 `TYPE_DAYS[type]`，再缺省 30）。
 *
 * 服务端与 CLI 共用同一口径，避免两边算出不同的到期日。
 */
export function resolveExpiredAt(
  type: RedeemCodeType,
  days?: number,
  expiredAt?: Date,
  now: Date = new Date(),
): Date {
  if (expiredAt) return expiredAt;
  const span = days ?? TYPE_DAYS[type] ?? FALLBACK_TYPE_DAYS;
  return new Date(now.getTime() + span * MS_PER_DAY);
}

/**
 * 生成一批兑换码并组装成待落库的行。
 *
 * 落库字段照搬现状 generateCodes：`instance_id = code.slice(0,2)`、
 * `check_digit = code.slice(-2)`、`status = 0`；同一批次共用同一实例 ID。
 */
export function buildBatchRows(input: GenerateBatchInput): {
  batch: CodeBatch;
  rows: RedeemCodeRow[];
} {
  const batch = buildCodeBatch(input.count, input.batchId);
  const expiredAt = resolveExpiredAt(input.type, input.days, input.expiredAt);
  const rows = batch.codes.map((code) => ({
    code,
    instanceId: code.slice(0, 2),
    checkDigit: code.slice(-2),
    batchId: batch.batchId,
    type: input.type,
    status: 0,
    expiredAt,
    redeemedAt: null,
    redeemedUserId: null,
  }));
  return { batch, rows };
}

/**
 * 按 `code` 幂等落库：已存在的码跳过，不报错（R111）。
 *
 * 用 `INSERT IGNORE`（TypeORM `orIgnore()`）单语句实现：
 * `redeem_codes.code` 上有唯一索引，重复码被数据库直接忽略。
 */
export async function generateCodeBatch(
  repository: Repository<RedeemCode>,
  input: GenerateBatchInput,
): Promise<GenerateBatchResult> {
  const { batch, rows } = buildBatchRows(input);
  if (rows.length === 0) {
    return { ...batch, inserted: 0, skipped: 0 };
  }
  const result = await repository
    .createQueryBuilder()
    .insert()
    .values(rows)
    .orIgnore()
    .execute();
  const inserted = readAffectedRows(result.raw);
  return { ...batch, inserted, skipped: rows.length - inserted };
}

/** 从 mysql2 的 INSERT 结果取影响行数，兼容数组形态。 */
function readAffectedRows(result: unknown): number {
  const header = Array.isArray(result) ? result[0] : result;
  if (header && typeof header === 'object' && 'affectedRows' in header) {
    return Number((header as { affectedRows: unknown }).affectedRows);
  }
  return 0;
}
