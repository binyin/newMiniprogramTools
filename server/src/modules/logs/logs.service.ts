import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { QueryDeepPartialEntity, Repository } from 'typeorm';
import { ApiErrorCode, buildApiError } from '../../common/dto/api-error.js';
import { StructuredLogger } from '../../common/logger/structured-logger.js';
import { ClientLog, type ClientLogLevel } from './entities/client-log.entity.js';

export type { ClientLogLevel };

/** 客户端上报的单条日志（字段可缺省 / 类型都不可信）。 */
export interface LogEntryInput {
  level: 'INFO' | 'WARN' | 'ERROR' | 'DEBUG';
  module: string;
  action: string;
  timestamp: string;
  context?: unknown;
  error?: unknown;
  client_info?: unknown;
}

/** 允许的日志级别。 */
const VALID_LEVELS: readonly ClientLogLevel[] = ['INFO', 'WARN', 'ERROR', 'DEBUG'];

/** 日志保留天数（spec §6.9）。 */
const RETENTION_DAYS = 30;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** module / action 列宽（VARCHAR(64)）。 */
const MAX_FIELD_LENGTH = 64;

/** 校验通过后待落库的行。 */
interface ClientLogRow {
  appId: string;
  openid: string | null;
  level: ClientLogLevel;
  module: string;
  action: string;
  context: unknown;
  error: unknown;
  clientInfo: unknown;
  expireAt: Date;
}

/**
 * 客户端日志服务：`POST /logs` 的落库侧。
 *
 * 逐条校验、非法条目跳过（与现状 uploadLog 一致，不因单条非法整批失败）；
 * 只把校验通过的行一次性 `insert`，`expire_at` 整批共用 now + 30 天。
 */
@Injectable()
export class LogsService {
  constructor(
    @InjectRepository(ClientLog) private readonly repository: Repository<ClientLog>,
    private readonly logger: StructuredLogger,
  ) {}

  /** 校验并批量写入；没有任何有效条目 → 400 `no valid log entries`。 */
  async append(appId: string, openid: string | null, logs: LogEntryInput[]): Promise<number> {
    const expireAt = new Date(Date.now() + RETENTION_DAYS * MS_PER_DAY);
    const rows: ClientLogRow[] = [];
    for (const entry of logs) {
      const row = normalizeEntry(entry, appId, openid, expireAt);
      if (row) rows.push(row);
    }
    if (rows.length === 0) {
      throw new BadRequestException(buildApiError(ApiErrorCode.PARAM_ERROR, 'no valid log entries'));
    }
    try {
      // simple-json 列允许任意 JSON，TypeORM 的 unknown 映射类型无法表达，故在此收口。
      await this.repository.insert(rows as unknown as QueryDeepPartialEntity<ClientLog>[]);
    } catch (error) {
      this.logger.error({
        where: 'logs.append',
        what: 'insert failed',
        context: { appId, openid, count: rows.length },
        error,
        appId,
        openid: openid ?? undefined,
      });
      throw error;
    }
    this.logger.info({
      where: 'logs.append',
      what: 'insert success',
      context: { appId, openid, count: rows.length },
      result: { count: rows.length },
      appId,
      openid: openid ?? undefined,
    });
    return rows.length;
  }
}

/** 逐条校验 + 归一化；非法条目返回 null（调用方 continue）。 */
function normalizeEntry(
  entry: unknown,
  appId: string,
  openid: string | null,
  expireAt: Date,
): ClientLogRow | null {
  if (!entry || typeof entry !== 'object') return null;
  const input = entry as Partial<LogEntryInput>;
  if (!isValidLevel(input.level)) return null;
  if (!isNonEmptyString(input.module)) return null;
  if (!isNonEmptyString(input.action)) return null;
  if (!isNonEmptyString(input.timestamp)) return null;
  return {
    appId,
    openid,
    level: input.level,
    module: input.module.trim().slice(0, MAX_FIELD_LENGTH),
    action: input.action.trim().slice(0, MAX_FIELD_LENGTH),
    context: input.context ?? {},
    error: input.error ?? null,
    clientInfo: input.client_info ?? {},
    expireAt,
  };
}

function isValidLevel(level: unknown): level is ClientLogLevel {
  return VALID_LEVELS.includes(level as ClientLogLevel);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}
