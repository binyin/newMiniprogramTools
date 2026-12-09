import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import type { AuthUser } from '../../common/decorators/auth-user.js';
import { ApiErrorCode, buildApiError } from '../../common/dto/api-error.js';
import { StructuredLogger } from '../../common/logger/structured-logger.js';
import { getBusinessDate } from '../../common/time/business-day.js';
import { ConfigService } from '../config/config.service.js';
import { User } from '../users/entities/user.entity.js';
import { DailyUsage } from './entities/daily-usage.entity.js';

/** 配置键：免费用户当日配额。 */
const DEFAULT_DAILY_QUOTA_KEY = 'default_daily_quota';

/** 配置键：会员当日配额。 */
const MEMBER_DAILY_QUOTA_KEY = 'member_daily_quota';

/** 兜底：免费用户配额（R62）。 */
const FALLBACK_DEFAULT_DAILY_QUOTA = 5;

/** 兜底：会员配额（R71）。 */
const FALLBACK_MEMBER_DAILY_QUOTA = 999;

/** membership_type 的会员值。 */
const MEMBERSHIP_TYPE_MEMBER = 1;

/** 额度用尽文案（与客户端约定一致）。 */
const QUOTA_EXHAUSTED_MESSAGE = '今日额度已用完';

/** usage_details 单条 prompt 最大字符数（R75）。 */
const USAGE_PROMPT_MAX_LENGTH = 20;

/**
 * R76：单条原子扣减，同时处理跨天重置，永不超扣。
 *
 * 跨天时重置为配额值再减 1；同天仅当剩余 > 0 才减 1。
 * `daily_quota_date <> ? OR daily_quota > 0` 保证额度耗尽后影响 0 行。
 */
const CONSUME_SQL =
  'UPDATE users ' +
  'SET daily_quota = CASE WHEN daily_quota_date = ? THEN daily_quota - 1 ELSE ? - 1 END, ' +
  'daily_quota_date = ?, updated_at = ? ' +
  'WHERE id = ? AND app_id = ? AND (daily_quota_date <> ? OR daily_quota > 0)';

/**
 * R141：单条 upsert 原子累加审计明细；失败只记 warn，不阻断扣减。
 * prompt 已在入参侧截断到 20 字（R75）。
 */
const UPSERT_USAGE_SQL =
  'INSERT INTO daily_usage ' +
  '(app_id, user_id, usage_date, story_count, usage_details, created_at, updated_at) ' +
  'VALUES (?, ?, ?, 1, CAST(? AS JSON), ?, ?) ' +
  'ON DUPLICATE KEY UPDATE ' +
  'story_count = story_count + 1, ' +
  "usage_details = JSON_ARRAY_APPEND(COALESCE(usage_details, JSON_ARRAY()), '$', CAST(? AS JSON)), " +
  'updated_at = ?';

/** `POST /quota/consume` 返回体（控制器在外层加 code:0）。 */
export interface ConsumeResult {
  remaining_quota: number;
  membership_type: number;
  daily_quota: number;
}

/** 消费入参。 */
export interface ConsumePayload {
  storyId?: string;
  prompt?: string;
}

/**
 * 额度扣减服务：`users.daily_quota` 是唯一权威，扣减走单条原子 SQL。
 */
@Injectable()
export class QuotaService {
  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(DailyUsage) private readonly usage: Repository<DailyUsage>,
    private readonly config: ConfigService,
    private readonly logger: StructuredLogger,
  ) {}

  /** 原子扣减一次额度；额度不足抛 403。 */
  async consume(user: AuthUser, payload: ConsumePayload): Promise<ConsumeResult> {
    const row = await this.findUserOrThrow(user);
    // TODO(会员二期): 改为跨 app 统一会员权益，当前仍按 app_id 隔离
    const isMember = isActiveMember(row.membershipType, row.membershipExpireDate, new Date());
    const quotaValue = await this.resolveQuotaValue(user.appId, isMember);
    const today = getBusinessDate();
    const now = new Date();

    const affected = readAffectedRows(
      await this.users.query(CONSUME_SQL, [
        today,
        quotaValue,
        today,
        now,
        user.id,
        user.appId,
        today,
      ]),
    );
    if (affected === 0) {
      this.logger.warn({
        where: 'quota.consume',
        what: '额度不足，拒绝扣减',
        context: { appId: user.appId, openid: user.openid, storyId: payload.storyId ?? null },
        appId: user.appId,
        openid: user.openid,
      });
      throw new ForbiddenException(buildApiError(ApiErrorCode.PARAM_ERROR, QUOTA_EXHAUSTED_MESSAGE));
    }

    const remaining = await this.readRemaining(user);
    await this.recordUsage(user, payload, today);
    this.logger.info({
      where: 'quota.consume',
      what: 'success',
      context: {
        appId: user.appId,
        openid: user.openid,
        storyId: payload.storyId ?? null,
        remaining,
      },
      result: { remainingQuota: remaining, membershipType: row.membershipType },
      appId: user.appId,
      openid: user.openid,
    });
    return {
      remaining_quota: remaining,
      // R143：按是否有效会员派生 1/0，过期会员不得误报为会员（库内原值不动）。
      membership_type: isMember ? 1 : 0,
      daily_quota: quotaValue,
    };
  }

  /** R142：AuthUser 不含日期字段，必须按 id+appId 取最新行。 */
  private async findUserOrThrow(user: AuthUser): Promise<User> {
    const row = await this.users.findOne({ where: { id: user.id, appId: user.appId } });
    if (!row) {
      throw new NotFoundException(buildApiError(ApiErrorCode.NOT_FOUND, '用户不存在'));
    }
    return row;
  }

  /** 会员取会员配额，否则取免费配额。 */
  private resolveQuotaValue(appId: string, isMember: boolean): Promise<number> {
    return isMember
      ? this.readQuotaConfig(appId, MEMBER_DAILY_QUOTA_KEY, FALLBACK_MEMBER_DAILY_QUOTA)
      : this.readQuotaConfig(appId, DEFAULT_DAILY_QUOTA_KEY, FALLBACK_DEFAULT_DAILY_QUOTA);
  }

  /** 读配额配置；缺失或非有限正数时告警并用兜底值（R62/R71）。 */
  private async readQuotaConfig(appId: string, key: string, fallback: number): Promise<number> {
    const raw = await this.config.getValue(appId, key);
    const parsed = Number(raw);
    if (raw !== null && Number.isFinite(parsed) && parsed > 0) return parsed;
    this.logger.warn({
      where: 'quota.config',
      what: '配额配置缺失或非法，使用兜底值',
      context: { appId, key, raw },
      result: fallback,
      appId,
    });
    return fallback;
  }

  /** 读取更新后的当日剩余，仅用于回显（R76）。 */
  private async readRemaining(user: AuthUser): Promise<number> {
    const updated = await this.users.findOne({ where: { id: user.id, appId: user.appId } });
    return updated?.dailyQuota ?? 0;
  }

  /** R141：写 daily_usage 审计明细；失败只 warn，绝不阻断消费成功。 */
  private async recordUsage(user: AuthUser, payload: ConsumePayload, today: string): Promise<void> {
    const now = new Date();
    const detail = JSON.stringify({
      prompt: (payload.prompt ?? '').slice(0, USAGE_PROMPT_MAX_LENGTH),
      createdAt: now.toISOString(),
    });
    try {
      await this.usage.query(UPSERT_USAGE_SQL, [
        user.appId,
        user.id,
        today,
        detail,
        now,
        now,
        detail,
        now,
      ]);
    } catch (error) {
      this.logger.warn({
        where: 'quota.recordUsage',
        what: 'daily_usage 写入失败，不影响额度扣减',
        context: { appId: user.appId, openid: user.openid, storyId: payload.storyId ?? null },
        error,
        appId: user.appId,
        openid: user.openid,
      });
    }
  }
}

/** 会员判定：类型为 1 且到期时间在未来（R72）。 */
function isActiveMember(
  membershipType: number,
  expireDate: Date | null,
  now: Date,
): boolean {
  return (
    membershipType === MEMBERSHIP_TYPE_MEMBER &&
    expireDate !== null &&
    expireDate.getTime() > now.getTime()
  );
}

/** 从 mysql2 的 UPDATE 结果取影响行数，兼容数组形态。 */
function readAffectedRows(result: unknown): number {
  const header = Array.isArray(result) ? result[0] : result;
  if (header && typeof header === 'object' && 'affectedRows' in header) {
    return Number((header as { affectedRows: unknown }).affectedRows);
  }
  return 0;
}
