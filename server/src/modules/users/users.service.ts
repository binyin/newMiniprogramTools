import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import type { AuthUser } from '../../common/decorators/auth-user.js';
import { ApiErrorCode, buildApiError } from '../../common/dto/api-error.js';
import { StructuredLogger } from '../../common/logger/structured-logger.js';
import { getBusinessDate } from '../../common/time/business-day.js';
import { ConfigService } from '../config/config.service.js';
import { User } from './entities/user.entity.js';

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

/** `GET /users/me` 返回体（控制器在外层加 code:0）。 */
export interface MeResponse {
  allowed: boolean;
  reason?: string;
  membership_type: number;
  expire_date: string | null;
  daily_quota: number;
  remaining_quota: number;
}

/**
 * 用户信息服务：返回会员状态与当日额度。
 *
 * 额度唯一权威来源是 `users.daily_quota`（当日剩余），`daily_usage` 只做审计。
 * 「今天」按 Asia/Shanghai 业务日计算，跨天用带条件的单条 UPDATE 原子重置（R77）。
 */
@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly config: ConfigService,
    private readonly logger: StructuredLogger,
  ) {}

  /** 读取当前用户会员状态与额度，必要时先做跨天重置。 */
  async getMe(user: AuthUser): Promise<MeResponse> {
    const row = await this.findUserOrThrow(user);
    // TODO(会员二期): 改为跨 app 统一会员权益，当前仍按 app_id 隔离
    const isMember = isActiveMember(row.membershipType, row.membershipExpireDate, new Date());
    const quotaValue = await this.resolveQuotaValue(user.appId, isMember);
    const remaining = await this.resetIfNewDay(user, row, quotaValue);

    const response: MeResponse = {
      allowed: remaining > 0,
      // R143：按是否有效会员派生 1/0，过期会员不得误报为会员（库内原值不动）。
      membership_type: isMember ? 1 : 0,
      expire_date: isMember ? row.membershipExpireDate?.toISOString() ?? null : null,
      daily_quota: quotaValue,
      remaining_quota: remaining,
    };
    if (remaining <= 0) response.reason = QUOTA_EXHAUSTED_MESSAGE;
    return response;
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
      where: 'users.config',
      what: '配额配置缺失或非法，使用兜底值',
      context: { appId, key, raw },
      result: fallback,
      appId,
    });
    return fallback;
  }

  /** R77：跨天用带条件的单条 UPDATE 重置，影响 1 行即重置为配额值。 */
  private async resetIfNewDay(user: AuthUser, row: User, quotaValue: number): Promise<number> {
    const today = getBusinessDate();
    if (row.dailyQuotaDate === today) return row.dailyQuota;

    const now = new Date();
    const result = await this.users.query(
      'UPDATE users SET daily_quota = ?, daily_quota_date = ?, updated_at = ? ' +
        'WHERE id = ? AND app_id = ? AND daily_quota_date <> ?',
      [quotaValue, today, now, user.id, user.appId, today],
    );
    if (readAffectedRows(result) === 1) {
      this.logger.info({
        where: 'users.getMe',
        what: '跨天重置额度',
        context: { appId: user.appId, openid: user.openid, from: row.dailyQuotaDate, to: today },
        result: quotaValue,
        appId: user.appId,
        openid: user.openid,
      });
      return quotaValue;
    }
    // 并发下已被其它请求重置，沿用已查到的当日剩余。
    return row.dailyQuota;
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
