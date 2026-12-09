import {
  BadRequestException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
// DataSource 必须用值导入：emitDecoratorMetadata 依赖运行时构造函数引用来生成 DI token，
// `import type` 会让它退化成 Function，Nest 解析不到依赖。
import { DataSource, type EntityManager, type Repository } from 'typeorm';
import type { AuthUser } from '../../common/decorators/auth-user.js';
import { ApiErrorCode, buildApiError } from '../../common/dto/api-error.js';
import { StructuredLogger } from '../../common/logger/structured-logger.js';
import { RateLimitService } from '../../common/rate-limit/rate-limit.service.js';
import { getBusinessDate } from '../../common/time/business-day.js';
import { User } from '../users/entities/user.entity.js';
import { CodeAuditLog } from './entities/code-audit-log.entity.js';
import { MembershipHistory } from './entities/membership-history.entity.js';
import { RedeemCode, type RedeemCodeType } from './entities/redeem-code.entity.js';
import { generateCodeBatch } from './redeem-code-batch.js';
import { TYPE_DAYS, verifyCheckDigit } from './redeem-code.util.js';

/** 限流场景名。 */
const RATE_LIMIT_SCOPE = 'redeem';
/** 单 IP 每分钟最大尝试次数（现状 IP_MAX_ATTEMPTS）。 */
const IP_MAX_ATTEMPTS = 5;
/** 单 openid 每分钟最大尝试次数（现状 OPENID_MAX_ATTEMPTS）。 */
const OPENID_MAX_ATTEMPTS = 3;
/** 限流窗口（秒）。 */
const WINDOW_SECONDS = 60;
/** 超限锁定时长（秒）：现状 RATE_LIMIT_LOCK = 10 分钟。 */
const LOCK_SECONDS = 600;
/** 超限统一文案。 */
const RATE_LIMITED_MESSAGE = '操作太频繁，请稍后再试';

/** 会员类型：1 = 会员。 */
const MEMBERSHIP_TYPE_MEMBER = 1;
/** 一天毫秒数。 */
const MS_PER_DAY = 24 * 60 * 60 * 1000;
/** 未知类型时的兜底天数（现状 `TYPE_DAYS[type] || 30`）。 */
const FALLBACK_TYPE_DAYS = 30;
/** 审计日志保留天数。 */
const AUDIT_RETENTION_DAYS = 365;
/** `code_audit_logs.code_full` 列宽。 */
const CODE_FULL_MAX_LENGTH = 32;

/** 兑换失败文案（逐字照搬现状云函数）。 */
const MSG_INVALID_FORMAT = '兑换码格式错误';
const MSG_INVALID_OR_USED = '兑换码无效或已被使用';
const MSG_ALREADY_MINE = '该码已被您兑换过';
const MSG_ALREADY_USED = '兑换码已被使用';
const MSG_EXPIRED = '兑换码已过期';
/** 兑换成功文案。 */
const MSG_SUCCESS = '兑换成功';
/** 用户不存在文案。 */
const MSG_USER_MISSING = '用户不存在';

/** 发码数量上限（防止一次写入过多行）。 */
const MAX_GENERATE_COUNT = 1000;

/** 兑换上下文（IP / UA，供审计留痕）。 */
export interface RedeemContext {
  ip: string;
  userAgent: string;
}

/** 兑换成功结果。 */
export interface RedeemResult {
  message: string;
  membership_type: number;
  expire_date: string;
}

/** 发码入参。 */
export interface GenerateCodesInput {
  type: RedeemCodeType;
  count: number;
  /** 有效天数；缺省取 `TYPE_DAYS[type]`。 */
  days?: number;
  /** 到期时间；给了就优先用它（与 `days` 二选一）。 */
  expiredAt?: Date;
  /** 批次号；缺省自动生成 `batch_{ts}_{hex4}`。 */
  batchId?: string;
}

/**
 * 兑换码服务：会员兑换 + 发码。
 *
 * 兑换（R109/R110/R112）：
 * 1. 事务外双层限流（IP 5 次/60s + openid 3 次/60s，超限锁 10 分钟）；
 * 2. 规范化 + 校验位校验；
 * 3. 事务内 `SELECT ... FOR UPDATE` 锁兑换码行，校验「不存在 / 已用 / 已过期」；
 * 4. 延长会员到期日并标记码已使用；
 * 5. 事务提交后再写会员历史与兑换审计（失败只记日志不阻断）。
 */
@Injectable()
export class RedeemService {
  constructor(
    @InjectRepository(RedeemCode)
    private readonly codeRepo: Repository<RedeemCode>,
    @InjectRepository(MembershipHistory)
    private readonly historyRepo: Repository<MembershipHistory>,
    @InjectRepository(CodeAuditLog)
    private readonly auditRepo: Repository<CodeAuditLog>,
    private readonly dataSource: DataSource,
    private readonly rateLimit: RateLimitService,
    private readonly logger: StructuredLogger,
  ) {}

  /**
   * 兑换会员码。
   *
   * 成功只改 `membership_type` 与 `membership_expire_date`（R107）：
   * 额度以 `users.daily_quota` 为唯一权威来源，兑换不碰额度字段。
   */
  async redeem(
    user: AuthUser,
    rawCode: string,
    ctx: RedeemContext,
  ): Promise<RedeemResult> {
    const code = normalizeCode(rawCode);
    // 先做廉价的格式校验（不查库、不消耗限流次数），与现状云函数顺序一致
    this.assertFormat(code);
    await this.enforceRateLimit(user, code, ctx);
    const expireDate = await this.redeemWithAudit(user, code, ctx);
    await this.writeMembershipHistory(user, code, expireDate);
    await this.writeAudit(user, code, ctx, 'success', `有效期至${getBusinessDate(expireDate)}`);
    this.logger.info({
      where: 'redeem.redeem',
      what: 'success',
      context: {
        appId: user.appId,
        openid: user.openid,
        expireDate: expireDate.toISOString(),
      },
      appId: user.appId,
      openid: user.openid,
    });
    return {
      message: MSG_SUCCESS,
      membership_type: MEMBERSHIP_TYPE_MEMBER,
      expire_date: expireDate.toISOString(),
    };
  }

  /**
   * 批量生成兑换码（按 `code` 幂等：已存在则跳过）。
   *
   * 同一批次共用同一实例 ID；批次号缺省 `batch_{ts}_{hex4}`。
   */
  async generateCodes(input: GenerateCodesInput): Promise<string[]> {
    this.assertGenerateInput(input);
    const result = await generateCodeBatch(this.codeRepo, {
      type: input.type,
      count: input.count,
      expiredAt: input.expiredAt,
      days: input.days,
      batchId: input.batchId,
    });
    this.logger.info({
      where: 'redeem.generateCodes',
      what: 'generated',
      context: {
        batchId: result.batchId,
        instanceId: result.instanceId,
        type: input.type,
        count: input.count,
        inserted: result.inserted,
        skipped: result.skipped,
      },
      appId: 'system',
    });
    return result.codes;
  }

  /** 发码入参校验：类型合法 + 数量 1–1000。 */
  private assertGenerateInput(input: GenerateCodesInput): void {
    if (!(input.type in TYPE_DAYS)) {
      throw new BadRequestException(
        buildApiError(ApiErrorCode.PARAM_ERROR, `未知兑换码类型：${input.type}`),
      );
    }
    if (!Number.isInteger(input.count) || input.count < 1 || input.count > MAX_GENERATE_COUNT) {
      throw new BadRequestException(
        buildApiError(ApiErrorCode.PARAM_ERROR, `发码数量必须是 1-${MAX_GENERATE_COUNT} 的整数`),
      );
    }
  }

  /** 双层限流：先 IP 再 openid；任一超限抛 429（带 retry_after）。 */
  private async enforceRateLimit(
    user: AuthUser,
    code: string,
    ctx: RedeemContext,
  ): Promise<void> {
    const byIp = await this.rateLimit.check({
      appId: user.appId,
      scope: RATE_LIMIT_SCOPE,
      id: `ip:${ctx.ip}`,
      limit: IP_MAX_ATTEMPTS,
      windowSeconds: WINDOW_SECONDS,
      lockSeconds: LOCK_SECONDS,
    });
    if (!byIp.allowed) throw await this.rateLimited(user, code, ctx);
    const byOpenid = await this.rateLimit.check({
      appId: user.appId,
      scope: RATE_LIMIT_SCOPE,
      id: `openid:${user.openid}`,
      limit: OPENID_MAX_ATTEMPTS,
      windowSeconds: WINDOW_SECONDS,
      lockSeconds: LOCK_SECONDS,
    });
    if (!byOpenid.allowed) throw await this.rateLimited(user, code, ctx);
  }

  /** 429 业务错误（现状用 code:-1，新协议改 429 + retry_after）。 */
  private async rateLimited(
    user: AuthUser,
    code: string,
    ctx: RedeemContext,
  ): Promise<HttpException> {
    this.logger.warn({
      where: 'redeem.redeem',
      what: '限流锁定',
      context: { appId: user.appId, openid: user.openid, ip: ctx.ip },
      appId: user.appId,
      openid: user.openid,
    });
    await this.writeAudit(user, code, ctx, 'failed', RATE_LIMITED_MESSAGE);
    return new HttpException(
      buildApiError(ApiErrorCode.RATE_LIMITED, RATE_LIMITED_MESSAGE, LOCK_SECONDS),
      429,
    );
  }

  /** 格式校验：长度 / 字符集 / 校验位。 */
  private assertFormat(code: string): void {
    if (verifyCheckDigit(code)) return;
    throw new BadRequestException(
      buildApiError(ApiErrorCode.PARAM_ERROR, MSG_INVALID_FORMAT),
    );
  }

  /** 跑事务；失败时补写失败审计（事务外，不阻断）。 */
  private async redeemWithAudit(
    user: AuthUser,
    code: string,
    ctx: RedeemContext,
  ): Promise<Date> {
    try {
      return await this.dataSource.transaction(async (manager) => {
        const record = await this.lockCode(manager, code);
        const usable = this.assertRedeemable(record, user);
        const now = new Date();
        const expireDate = await this.extendMembership(manager, user, usable, now);
        await this.markCodeUsed(manager, usable, user, now);
        return expireDate;
      });
    } catch (error) {
      await this.writeAudit(user, code, ctx, 'failed', extractReason(error));
      throw error;
    }
  }

  /** `SELECT ... FOR UPDATE` 锁住兑换码行（R158：码全局唯一，按 code 查）。 */
  private async lockCode(
    manager: EntityManager,
    code: string,
  ): Promise<RedeemCode | null> {
    return manager
      .getRepository(RedeemCode)
      .createQueryBuilder('rc')
      .where({ code })
      .setLock('pessimistic_write')
      .getOne();
  }

  /** 校验码可用性；不通过抛 400（事务回滚）。返回通过校验的码行。 */
  private assertRedeemable(record: RedeemCode | null, user: AuthUser): RedeemCode {
    if (!record) {
      throw new BadRequestException(
        buildApiError(ApiErrorCode.PARAM_ERROR, MSG_INVALID_OR_USED),
      );
    }
    if (record.status === 1) {
      const message =
        record.redeemedUserId === user.id ? MSG_ALREADY_MINE : MSG_ALREADY_USED;
      throw new BadRequestException(buildApiError(ApiErrorCode.PARAM_ERROR, message));
    }
    if (record.expiredAt.getTime() < Date.now()) {
      throw new BadRequestException(buildApiError(ApiErrorCode.PARAM_ERROR, MSG_EXPIRED));
    }
    return record;
  }

  /** 延长会员到期日：基线取 max(现有到期, now)，再加本码天数（R107：不碰额度）。 */
  private async extendMembership(
    manager: EntityManager,
    user: AuthUser,
    record: RedeemCode,
    now: Date,
  ): Promise<Date> {
    const users = manager.getRepository(User);
    const row = await users
      .createQueryBuilder('u')
      .where({ id: user.id, appId: user.appId })
      .setLock('pessimistic_write')
      .getOne();
    if (!row) {
      throw new NotFoundException(
        buildApiError(ApiErrorCode.NOT_FOUND, MSG_USER_MISSING),
      );
    }
    const days = TYPE_DAYS[record.type] ?? FALLBACK_TYPE_DAYS;
    const current = row.membershipExpireDate?.getTime() ?? 0;
    const base = current > now.getTime() ? current : now.getTime();
    const expireDate = new Date(base + days * MS_PER_DAY);
    await users.update(
      { id: user.id, appId: user.appId },
      { membershipType: MEMBERSHIP_TYPE_MEMBER, membershipExpireDate: expireDate },
    );
    return expireDate;
  }

  /** 标记兑换码已使用。 */
  private async markCodeUsed(
    manager: EntityManager,
    record: RedeemCode,
    user: AuthUser,
    now: Date,
  ): Promise<void> {
    await manager.getRepository(RedeemCode).update(
      { id: record.id },
      { status: 1, redeemedAt: now, redeemedUserId: user.id },
    );
  }

  /** 写会员变更历史；失败只记日志不阻断（R112/R159）。 */
  private async writeMembershipHistory(
    user: AuthUser,
    code: string,
    expireDate: Date,
  ): Promise<void> {
    try {
      await this.historyRepo.insert({
        appId: user.appId,
        userId: user.id,
        action: 'redeem',
        fromExpireDate: null,
        toExpireDate: expireDate,
        code,
        operator: 'system',
      });
    } catch (error) {
      this.logger.warn({
        where: 'redeem.writeMembershipHistory',
        what: '会员历史写入失败，不阻断兑换',
        context: { appId: user.appId, openid: user.openid },
        error,
        appId: user.appId,
        openid: user.openid,
      });
    }
  }

  /** 写兑换审计（成功/失败都留痕）；失败只记日志不阻断（R112/R157）。 */
  private async writeAudit(
    user: AuthUser,
    code: string,
    ctx: RedeemContext,
    result: string,
    reason: string,
  ): Promise<void> {
    try {
      await this.auditRepo.insert({
        appId: user.appId,
        codePrefix: maskCode(code),
        codeFull: code.slice(0, CODE_FULL_MAX_LENGTH),
        userId: user.id,
        ip: ctx.ip || 'unknown',
        userAgent: ctx.userAgent || 'unknown',
        result,
        reason,
        expireAt: new Date(Date.now() + AUDIT_RETENTION_DAYS * MS_PER_DAY),
      });
    } catch (error) {
      this.logger.warn({
        where: 'redeem.writeAudit',
        what: '兑换审计写入失败，不阻断兑换',
        context: { appId: user.appId, openid: user.openid, result },
        error,
        appId: user.appId,
        openid: user.openid,
      });
    }
  }
}

/** 规范化兑换码：去空白 + 转大写。 */
function normalizeCode(raw: string): string {
  return (raw ?? '').trim().toUpperCase();
}

/** 审计用的打码前缀：前 4 位 + **** + 后 2 位。 */
function maskCode(code: string): string {
  return `${code.slice(0, 4)}****${code.slice(-2)}`;
}

/** 从异常里取用户可读原因；非业务异常统一记「兑换失败」。 */
function extractReason(error: unknown): string {
  if (error instanceof HttpException) {
    const response = error.getResponse();
    if (typeof response === 'object' && response !== null) {
      const message = (response as { error?: unknown }).error;
      if (typeof message === 'string') return message;
    }
  }
  return '兑换失败';
}
