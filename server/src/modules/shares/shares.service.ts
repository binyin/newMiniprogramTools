import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';
import type { AuthUser } from '../../common/decorators/auth-user.js';
import { ApiErrorCode, buildApiError } from '../../common/dto/api-error.js';
import { StructuredLogger } from '../../common/logger/structured-logger.js';
import { ConfigService } from '../config/config.service.js';
import { User } from '../users/entities/user.entity.js';
import { ShareRecord } from './entities/share-record.entity.js';

/** 配置键：分享奖励额度。 */
const SHARE_REWARD_BONUS_KEY = 'share_reward_bonus';
/** 兜底分享奖励额度（R118，现状 SHARE_REWARD_BONUS）。 */
const FALLBACK_SHARE_REWARD_BONUS = 5;
/** shareId 长度与字符集约束（与现状 validateShareId 一致）。 */
const SHARE_ID_MIN_LENGTH = 16;
const SHARE_ID_MAX_LENGTH = 64;
const SHARE_ID_PATTERN = /^[a-zA-Z0-9_-]+$/;
/** openid 最短长度（与现状 validateOpenid 一致）。 */
const OPENID_MIN_LENGTH = 20;
/** voiceId 契约：32 位 hex（spec §3.3）。 */
const VOICE_ID_PATTERN = /^[a-f0-9]{32}$/i;
/** prompt 落库截断长度（R120）。 */
const PROMPT_MAX_LENGTH = 40;
/** 日志里 shareId 的最大展示长度（避免日志被超长输入撑爆）。 */
const LOG_SHARE_ID_MAX_LENGTH = 16;
/** 参数非法时日志里 value 的最大展示长度。 */
const LOG_VALUE_MAX_LENGTH = 64;
/** MySQL 唯一键冲突错误码。 */
const MYSQL_DUPLICATE_ENTRY_ERRNO = 1062;
const MYSQL_DUPLICATE_ENTRY_CODE = 'ER_DUP_ENTRY';

/** 文案逐字沿用现状云函数（R113/R114/R119/R115）。 */
const MSG_INVALID_SHARE_ID = 'shareId 格式错误';
const MSG_INVALID_OPENID = 'openid 格式错误';
const MSG_INVALID_VOICE_ID = 'voiceId 格式错误';
const MSG_ALREADY_CLAIMED = '已领取';

/**
 * 分享方每次分享成功 +bonus（R117）。
 * 带 `app_id` 条件，防跨应用误加。
 */
const GRANT_FROM_SQL =
  'UPDATE users SET daily_quota = daily_quota + ?, updated_at = ? ' +
  'WHERE id = ? AND app_id = ?';

/**
 * 接收方一辈子只发一次（R116）：条件 UPDATE 原子判定 + 发放。
 * `received_share_reward_at IS NULL` 同时充当幂等条件，禁止先 SELECT 再 UPDATE。
 */
const GRANT_RECEIVER_SQL =
  'UPDATE users SET daily_quota = daily_quota + ?, received_share_reward_at = ?, updated_at = ? ' +
  'WHERE id = ? AND app_id = ? AND received_share_reward_at IS NULL';

/** 领取入参；字段类型不可信，服务侧统一做运行时校验。 */
export interface ShareClaimPayload {
  shareId?: unknown;
  fromOpenid?: unknown;
  prompt?: unknown;
  voiceUri?: unknown;
  voiceId?: unknown;
}

/** 领取结果（控制器在外层加 code:0）。 */
export interface ShareClaimResult {
  fromAdded: number;
  toAdded: number;
  isNewReceiver: boolean;
}

/** 校验并规范化后的领取入参。 */
interface ClaimInput {
  shareId: string;
  fromOpenid: string;
  prompt: string;
  voiceUri: string | null;
  voiceId: string | null;
}

/**
 * 分享奖励服务：`POST /shares/claim`。
 *
 * 防重放与「只发一次」都靠数据库原子语义（R115/R116）：
 * 1. 事务内先插 `share_records`，由 `(app_id, share_id)` 唯一索引挡重放；
 * 2. 分享方按 openid 定位，存在则无条件 +bonus（R117）；
 * 3. 接收方只认 token 用户，用条件 UPDATE 判定并发放（R116）。
 *
 * 重复领取返回 409 `{code:-4}`（R115，刻意偏离现状 -2）。
 */
@Injectable()
export class SharesService {
  constructor(
    private readonly config: ConfigService,
    private readonly dataSource: DataSource,
    private readonly logger: StructuredLogger,
  ) {}

  /** 领取一次分享奖励；重复 shareId → 409，其余参数问题 → 400。 */
  async claim(user: AuthUser, payload: ShareClaimPayload): Promise<ShareClaimResult> {
    const input = this.validatePayload(user, payload);
    const bonus = await this.loadBonus(user.appId);
    try {
      const result = await this.dataSource.transaction((manager) =>
        this.applyClaim(manager, user, input, bonus),
      );
      this.logger.info({
        where: 'shares.claim',
        what: 'claim success',
        context: {
          appId: user.appId,
          openid: user.openid,
          shareId: shortShareId(input.shareId),
          fromOpenid: input.fromOpenid,
          bonus,
          ...result,
        },
        result,
        appId: user.appId,
        openid: user.openid,
      });
      return result;
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        this.logger.info({
          where: 'shares.claim',
          what: 'claim already claimed',
          context: {
            appId: user.appId,
            openid: user.openid,
            shareId: shortShareId(input.shareId),
          },
          appId: user.appId,
          openid: user.openid,
        });
        throw new ConflictException(buildApiError(ApiErrorCode.CONFLICT, MSG_ALREADY_CLAIMED));
      }
      this.logger.error({
        where: 'shares.claim',
        what: 'claim failed',
        context: {
          appId: user.appId,
          openid: user.openid,
          shareId: shortShareId(input.shareId),
          fromOpenid: input.fromOpenid,
        },
        error,
        appId: user.appId,
        openid: user.openid,
      });
      throw error;
    }
  }

  /** 校验顺序：shareId（R113）→ fromOpenid（R114）→ voiceId（R119）。 */
  private validatePayload(user: AuthUser, payload: ShareClaimPayload): ClaimInput {
    const shareId = isValidShareId(payload.shareId)
      ? payload.shareId
      : this.rejectParam(user, 'shareId', payload.shareId, MSG_INVALID_SHARE_ID);
    const fromOpenid = isValidOpenid(payload.fromOpenid)
      ? payload.fromOpenid
      : this.rejectParam(user, 'fromOpenid', payload.fromOpenid, MSG_INVALID_OPENID);
    return {
      shareId,
      fromOpenid,
      prompt: String(payload.prompt || '').slice(0, PROMPT_MAX_LENGTH),
      voiceUri: readOptionalString(payload.voiceUri),
      voiceId: this.readVoiceId(user, payload.voiceId),
    };
  }

  /** voiceId 可选：空串视为未提供；提供了就必须是 32 位 hex（R119）。 */
  private readVoiceId(user: AuthUser, raw: unknown): string | null {
    if (raw === undefined || raw === null || raw === '') return null;
    if (typeof raw === 'string' && VOICE_ID_PATTERN.test(raw)) return raw;
    return this.rejectParam(user, 'voiceId', raw, MSG_INVALID_VOICE_ID);
  }

  /** 参数非法：告警 + 400 统一信封。 */
  private rejectParam(user: AuthUser, field: string, value: unknown, message: string): never {
    this.logger.warn({
      where: 'shares.claim',
      what: '参数校验失败',
      context: {
        appId: user.appId,
        openid: user.openid,
        field,
        value: previewValue(value),
      },
      appId: user.appId,
      openid: user.openid,
    });
    throw new BadRequestException(buildApiError(ApiErrorCode.PARAM_ERROR, message));
  }

  /** 读分享奖励额度；缺失 / 非整数 / ≤0 时告警并兜底 5（R118）。 */
  private async loadBonus(appId: string): Promise<number> {
    const raw = await this.config.getValue(appId, SHARE_REWARD_BONUS_KEY);
    const value = Number(raw);
    if (raw !== null && Number.isInteger(value) && value > 0) return value;
    this.logger.warn({
      where: 'shares.loadBonus',
      what: '分享奖励额度配置缺失或非法，使用兜底值',
      context: { appId, key: SHARE_REWARD_BONUS_KEY, raw },
      result: FALLBACK_SHARE_REWARD_BONUS,
      appId,
    });
    return FALLBACK_SHARE_REWARD_BONUS;
  }

  /**
   * 事务体：插记录 → 分享方加额度 → 接收方条件发放。
   * 任一步失败都会整体回滚（记录、双方额度、首次时间全不变）。
   */
  private async applyClaim(
    manager: EntityManager,
    user: AuthUser,
    input: ClaimInput,
    bonus: number,
  ): Promise<ShareClaimResult> {
    const fromUser = await manager.findOne(User, {
      where: { appId: user.appId, openid: input.fromOpenid },
    });
    const now = new Date();
    await manager.insert(ShareRecord, {
      appId: user.appId,
      shareId: input.shareId,
      fromUserId: fromUser?.id ?? null,
      toUserId: user.id,
      prompt: input.prompt,
      voiceUri: input.voiceUri,
      voiceId: input.voiceId,
    });
    const fromAdded = await this.grantFrom(manager, user, input.fromOpenid, fromUser, bonus, now);
    const isNewReceiver = await this.grantReceiver(manager, user, bonus, now);
    return { fromAdded, toAdded: isNewReceiver ? bonus : 0, isNewReceiver };
  }

  /** R117：分享方存在则无条件 +bonus；不存在只告警，不阻断接收方发放。 */
  private async grantFrom(
    manager: EntityManager,
    user: AuthUser,
    fromOpenid: string,
    fromUser: User | null,
    bonus: number,
    now: Date,
  ): Promise<number> {
    if (!fromUser) {
      this.logger.warn({
        where: 'shares.claim',
        what: 'from user not found',
        context: { appId: user.appId, openid: user.openid, fromOpenid },
        appId: user.appId,
        openid: user.openid,
      });
      return 0;
    }
    const affected = readAffectedRows(
      await manager.query(GRANT_FROM_SQL, [bonus, now, fromUser.id, user.appId]),
    );
    if (affected === 1) return bonus;
    this.logger.warn({
      where: 'shares.claim',
      what: 'from quota update missed',
      context: { appId: user.appId, fromOpenid, fromUserId: fromUser.id },
      appId: user.appId,
    });
    return 0;
  }

  /** R116：条件 UPDATE 影响 1 行才算新接收方（同时完成判定与发放，避免并发重复发奖）。 */
  private async grantReceiver(
    manager: EntityManager,
    user: AuthUser,
    bonus: number,
    now: Date,
  ): Promise<boolean> {
    const affected = readAffectedRows(
      await manager.query(GRANT_RECEIVER_SQL, [bonus, now, now, user.id, user.appId]),
    );
    return affected === 1;
  }
}

/** 现状 validateShareId：字符串 + 长度 16-64 + 仅字母数字下划线连字符。 */
function isValidShareId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length >= SHARE_ID_MIN_LENGTH &&
    value.length <= SHARE_ID_MAX_LENGTH &&
    SHARE_ID_PATTERN.test(value)
  );
}

/** 现状 validateOpenid：字符串且长度 ≥ 20。 */
function isValidOpenid(value: unknown): value is string {
  return typeof value === 'string' && value.length >= OPENID_MIN_LENGTH;
}

/** 可选字符串：空串 / 非字符串一律按未提供（null）处理（R120）。 */
function readOptionalString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/** 日志展示用：shareId 截断，避免超长输入撑爆日志。 */
function shortShareId(shareId: string): string {
  return shareId.slice(0, LOG_SHARE_ID_MAX_LENGTH);
}

/** 日志展示用：字符串截断，非字符串只记类型名（避免循环引用）。 */
function previewValue(value: unknown): unknown {
  return typeof value === 'string' ? value.slice(0, LOG_VALUE_MAX_LENGTH) : typeof value;
}

/** 唯一键冲突判定：兼容 mysql2 原始错误与 TypeORM 的 driverError 包装。 */
function isDuplicateKeyError(error: unknown): boolean {
  return isDuplicateCandidate(error) || isDuplicateCandidate(readDriverError(error));
}

function readDriverError(error: unknown): unknown {
  if (!error || typeof error !== 'object') return null;
  return (error as { driverError?: unknown }).driverError ?? null;
}

function isDuplicateCandidate(candidate: unknown): boolean {
  if (!candidate || typeof candidate !== 'object') return false;
  const { errno, code, message } = candidate as {
    errno?: unknown;
    code?: unknown;
    message?: unknown;
  };
  if (errno === MYSQL_DUPLICATE_ENTRY_ERRNO) return true;
  if (code === MYSQL_DUPLICATE_ENTRY_CODE) return true;
  return typeof message === 'string' && message.includes('Duplicate entry');
}

/** 从 mysql2 的 UPDATE 结果取影响行数，兼容数组形态。 */
function readAffectedRows(result: unknown): number {
  const header = Array.isArray(result) ? result[0] : result;
  if (header && typeof header === 'object' && 'affectedRows' in header) {
    return Number((header as { affectedRows: unknown }).affectedRows);
  }
  return 0;
}
