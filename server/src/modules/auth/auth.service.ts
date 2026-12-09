import { ForbiddenException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { AppConfig } from '../../common/config/app.config.js';
import { CryptoService } from '../../common/crypto/crypto.service.js';
import type { AuthUser } from '../../common/decorators/auth-user.js';
import { ApiErrorCode, buildApiError } from '../../common/dto/api-error.js';
import { StructuredLogger } from '../../common/logger/structured-logger.js';
import { RedisService } from '../../common/redis/redis.service.js';
import { getBusinessDate } from '../../common/time/business-day.js';
import { WechatService } from '../../common/wechat/wechat.service.js';
import { SystemConfig } from '../config/entities/system-config.entity.js';
import { User } from '../users/entities/user.entity.js';
import { MiniApp } from './entities/mini-app.entity.js';

/** mini_apps.enabled 的启用值。 */
const ENABLED = 1;

/** 新用户默认会员类型：0 免费。 */
const FREE_MEMBERSHIP_TYPE = 0;

/** 秒/小时。 */
const SECONDS_PER_HOUR = 3600;

/** 配置键：token 有效期（小时）。 */
const TOKEN_EXPIRE_HOURS_KEY = 'token_expire_hours';

/** 配置键：新用户当日额度。 */
const DEFAULT_DAILY_QUOTA_KEY = 'default_daily_quota';

/** 关键路径兜底：T4 早于配置种子，system_config 可能为空（R62）。 */
const FALLBACK_TOKEN_EXPIRE_HOURS = 24;

/** 关键路径兜底：与实体默认值一致。 */
const FALLBACK_DAILY_QUOTA = 5;

/** 单活 token 键：auth:u:{appId}:{openid} → token。 */
const USER_TOKEN_KEY_PREFIX = 'auth:u';

/** 鉴权反查键：auth:t:{appId}:{token} → openid。 */
const TOKEN_OPENID_KEY_PREFIX = 'auth:t';

/** 登录成功返回体（控制器在它外面加 code:0）。 */
export interface LoginResult {
  openid: string;
  token: string;
  expires: string;
  expires_timestamp: number;
  isNewUser: boolean;
}

/** 建用户结果：user 用于组装会话，isNewUser 用于登录响应。 */
interface FindOrCreateResult {
  user: User;
  isNewUser: boolean;
}

/**
 * 认证服务：微信 code 换 openid、建用户、签发单活 token、token 反查会话。
 *
 * 所有 Redis 键都带 appId，保证多租户隔离（spec §4.3 / §6.10）。
 */
@Injectable()
export class AuthService {
  constructor(
    @InjectRepository(MiniApp) private readonly miniApps: Repository<MiniApp>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(SystemConfig) private readonly systemConfigs: Repository<SystemConfig>,
    private readonly wechat: WechatService,
    private readonly crypto: CryptoService,
    private readonly redis: RedisService,
    private readonly config: AppConfig,
    private readonly logger: StructuredLogger,
  ) {}

  async login(appId: string, code: string): Promise<LoginResult> {
    const miniApp = await this.miniApps.findOne({ where: { appId, enabled: ENABLED } });
    if (!miniApp) {
      throw new ForbiddenException(buildApiError(ApiErrorCode.PARAM_ERROR, '应用未启用'));
    }
    const appSecret = this.crypto.decryptSecret(
      miniApp.appSecretEnc,
      this.config.appSecretMasterKey,
    );
    const { openid, unionid } = await this.wechat.code2Session(appId, appSecret, code);
    const { user, isNewUser } = await this.findOrCreateUser(appId, openid, unionid);

    const ttlSeconds =
      (await this.readConfigNumber(
        appId,
        TOKEN_EXPIRE_HOURS_KEY,
        FALLBACK_TOKEN_EXPIRE_HOURS,
      )) * SECONDS_PER_HOUR;
    const token = this.crypto.randomToken();
    await this.rotateToken(appId, openid, token, ttlSeconds);

    const expiresTimestamp = Date.now() + ttlSeconds * 1000;
    this.logger.info({
      where: 'auth.login',
      what: 'success',
      context: { appId, openid, isNewUser },
      result: { userId: user.id, expiresTimestamp },
      appId,
      openid,
    });
    return {
      openid,
      token,
      expires: new Date(expiresTimestamp).toISOString(),
      expires_timestamp: expiresTimestamp,
      isNewUser,
    };
  }

  async resolveSession(appId: string, token: string): Promise<AuthUser | null> {
    if (!appId || !token) return null;
    const openid = await this.redis.get(this.tokenOpenidKey(appId, token));
    if (!openid) return null;
    const user = await this.users.findOne({ where: { appId, openid } });
    if (!user) return null;
    return {
      id: user.id,
      appId: user.appId,
      openid: user.openid,
      membershipType: user.membershipType,
      membershipExpireDate: user.membershipExpireDate ?? null,
      dailyQuota: user.dailyQuota,
    };
  }

  /** 查用户，不存在则建；并发撞唯一键时重查一次按已存在处理。 */
  private async findOrCreateUser(
    appId: string,
    openid: string,
    unionid: string | undefined,
  ): Promise<FindOrCreateResult> {
    const existing = await this.users.findOne({ where: { appId, openid } });
    if (existing) return { user: existing, isNewUser: false };

    const dailyQuota = await this.readConfigNumber(
      appId,
      DEFAULT_DAILY_QUOTA_KEY,
      FALLBACK_DAILY_QUOTA,
    );
    const created = this.users.create({
      appId,
      openid,
      unionid: unionid ?? null,
      membershipType: FREE_MEMBERSHIP_TYPE,
      dailyQuota,
      dailyQuotaDate: getBusinessDate(),
    });
    try {
      const saved = await this.users.save(created);
      return { user: saved, isNewUser: true };
    } catch (error) {
      const raced = await this.users.findOne({ where: { appId, openid } });
      if (!raced) throw error;
      this.logger.warn({
        where: 'auth.login',
        what: '并发建用户撞唯一键，按已存在用户处理',
        context: { appId, openid },
        appId,
        openid,
      });
      return { user: raced, isNewUser: false };
    }
  }

  /** 先删旧 token 的反查键，再写新 token 的两个键（单活语义）。 */
  private async rotateToken(
    appId: string,
    openid: string,
    token: string,
    ttlSeconds: number,
  ): Promise<void> {
    const oldToken = await this.redis.get(this.userTokenKey(appId, openid));
    if (oldToken) {
      await this.redis.del(this.tokenOpenidKey(appId, oldToken));
    }
    await this.redis.set(this.userTokenKey(appId, openid), token, ttlSeconds);
    await this.redis.set(this.tokenOpenidKey(appId, token), openid, ttlSeconds);
  }

  /** 读正整数配置；缺失/非法时告警并返回兜底值，禁止静默用 0（R62）。 */
  private async readConfigNumber(
    appId: string,
    key: string,
    fallback: number,
  ): Promise<number> {
    const row = await this.systemConfigs.findOne({ where: { appId, configKey: key } });
    if (row) {
      const parsed = Number(row.configValue);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
    this.logger.warn({
      where: 'auth.config',
      what: '配置缺失',
      context: { appId, key, raw: row?.configValue ?? null },
      result: fallback,
      appId,
    });
    return fallback;
  }

  private userTokenKey(appId: string, openid: string): string {
    return `${USER_TOKEN_KEY_PREFIX}:${appId}:${openid}`;
  }

  private tokenOpenidKey(appId: string, token: string): string {
    return `${TOKEN_OPENID_KEY_PREFIX}:${appId}:${token}`;
  }
}
