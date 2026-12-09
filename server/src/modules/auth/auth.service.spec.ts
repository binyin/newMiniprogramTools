import { ForbiddenException } from '@nestjs/common';
import type { Repository } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '../../common/config/app.config.js';
import { CryptoService, encryptSecret } from '../../common/crypto/crypto.service.js';
import type { AuthUser } from '../../common/decorators/auth-user.js';
import { StructuredLogger } from '../../common/logger/structured-logger.js';
import type { RedisService } from '../../common/redis/redis.service.js';
import { getBusinessDate } from '../../common/time/business-day.js';
import type { SystemConfig } from '../config/entities/system-config.entity.js';
import { User } from '../users/entities/user.entity.js';
import type { WechatService } from '../../common/wechat/wechat.service.js';
import { AuthService } from './auth.service.js';
import { MiniApp } from './entities/mini-app.entity.js';

const APP_ID = 'wx_test_app';
const OTHER_APP_ID = 'wx_other_app';
const OPENID = 'o_test_openid';
const APP_SECRET = 'test-app-secret';
const MASTER_KEY = Buffer.alloc(32, 7);
const DAY_SECONDS = 24 * 60 * 60;

/** 内存假 Redis：记录 TTL，支持登录/鉴权用到的 get/set/del/ttl。 */
class FakeRedis {
  readonly store = new Map<string, { value: string; expireAt: number }>();

  async get(key: string): Promise<string | null> {
    return this.live(key)?.value ?? null;
  }

  async set(key: string, value: string, ttlSeconds: number): Promise<void> {
    this.store.set(key, { value, expireAt: Date.now() + ttlSeconds * 1000 });
  }

  async del(key: string): Promise<void> {
    this.store.delete(key);
  }

  async ttl(key: string): Promise<number> {
    const entry = this.live(key);
    if (!entry) return -2;
    return Math.max(0, Math.floor((entry.expireAt - Date.now() + 500) / 1000));
  }

  private live(key: string): { value: string; expireAt: number } | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (entry.expireAt <= Date.now()) {
      this.store.delete(key);
      return undefined;
    }
    return entry;
  }
}

/** 假 users 表：只实现登录链路用到的 findOne/create/save。 */
class FakeUserRepository {
  readonly users: User[] = [];
  private nextId = 1;

  async findOne(options: { where: { appId: string; openid: string } }): Promise<User | null> {
    const { appId, openid } = options.where;
    return this.users.find((user) => user.appId === appId && user.openid === openid) ?? null;
  }

  create(data: Partial<User>): User {
    return { ...data } as User;
  }

  async save(user: User): Promise<User> {
    if (!user.id) {
      user.id = this.nextId;
      this.nextId += 1;
      this.users.push(user);
    }
    return user;
  }
}

/** 假 mini_apps 表：findOne 只认启用状态的记录。 */
class FakeMiniAppRepository {
  miniApp: MiniApp | null;

  constructor(miniApp: MiniApp | null) {
    this.miniApp = miniApp;
  }

  async findOne(options: { where: { appId: string } }): Promise<MiniApp | null> {
    if (!this.miniApp || this.miniApp.enabled !== 1) return null;
    return this.miniApp.appId === options.where.appId ? this.miniApp : null;
  }
}

/** 假 system_config 表：按 configKey 取配置值。 */
class FakeSystemConfigRepository {
  readonly values = new Map<string, string>();

  async findOne(options: {
    where: { appId: string; configKey: string };
  }): Promise<Pick<SystemConfig, 'configValue'> | null> {
    const value = this.values.get(options.where.configKey);
    return value === undefined ? null : { configValue: value };
  }
}

/** 静默日志器：测试输出保持干净。 */
function silentLogger(): StructuredLogger {
  return new StructuredLogger({ component: 'auth-test' }, 'error', () => {});
}

interface Harness {
  service: AuthService;
  redis: FakeRedis;
  users: FakeUserRepository;
  miniApps: FakeMiniAppRepository;
  systemConfigs: FakeSystemConfigRepository;
  wechat: { code2Session: ReturnType<typeof vi.fn> };
}

/** 组装 AuthService 及其全部内存替身。 */
function createHarness(options: { enabled?: number; userRepo?: FakeUserRepository } = {}): Harness {
  const redis = new FakeRedis();
  const users = options.userRepo ?? new FakeUserRepository();
  const miniApp = {
    id: 1,
    appId: APP_ID,
    name: '测试应用',
    appSecretEnc: encryptSecret(APP_SECRET, MASTER_KEY),
    enabled: options.enabled ?? 1,
    createdAt: new Date(),
    updatedAt: new Date(),
  } as MiniApp;
  const miniApps = new FakeMiniAppRepository(miniApp);
  const systemConfigs = new FakeSystemConfigRepository();
  const wechat = { code2Session: vi.fn(async () => ({ openid: OPENID })) };
  const crypto = new CryptoService();
  const config = { appSecretMasterKey: MASTER_KEY } as AppConfig;

  const service = new AuthService(
    miniApps as unknown as Repository<MiniApp>,
    users as unknown as Repository<User>,
    systemConfigs as unknown as Repository<SystemConfig>,
    wechat as unknown as WechatService,
    crypto,
    redis as unknown as RedisService,
    config,
    silentLogger(),
  );

  return { service, redis, users, miniApps, systemConfigs, wechat };
}

describe('登录：单活 token', () => {
  it('连续登录两次 token 不同，旧 token 的 auth:t 键被删除', async () => {
    const { service, redis } = createHarness();

    const first = await service.login(APP_ID, 'code-1');
    const second = await service.login(APP_ID, 'code-1');

    expect(first.token).not.toBe(second.token);
    expect(redis.store.has(`auth:t:${APP_ID}:${first.token}`)).toBe(false);
    expect(await redis.get(`auth:u:${APP_ID}:${OPENID}`)).toBe(second.token);
  });

  it('首次登录 isNewUser=true，再次登录 false', async () => {
    const { service } = createHarness();

    const first = await service.login(APP_ID, 'code-1');
    const second = await service.login(APP_ID, 'code-1');

    expect(first.isNewUser).toBe(true);
    expect(second.isNewUser).toBe(false);
  });

  it('token TTL 等于 token_expire_hours（缺省 24h）', async () => {
    const { service, redis } = createHarness();

    const result = await service.login(APP_ID, 'code-1');

    expect(await redis.ttl(`auth:t:${APP_ID}:${result.token}`)).toBe(DAY_SECONDS);
  });

  it('system_config 覆盖 token_expire_hours 时按配置设置 TTL', async () => {
    const { service, redis, systemConfigs } = createHarness();
    systemConfigs.values.set('token_expire_hours', '2');

    const result = await service.login(APP_ID, 'code-1');

    expect(await redis.ttl(`auth:t:${APP_ID}:${result.token}`)).toBe(2 * 60 * 60);
  });
});

describe('登录：新用户与配置兜底', () => {
  it('新用户写入业务日与 default_daily_quota（缺省 5）', async () => {
    const { service, users } = createHarness();

    await service.login(APP_ID, 'code-1');

    expect(users.users).toHaveLength(1);
    expect(users.users[0]).toMatchObject({
      appId: APP_ID,
      openid: OPENID,
      membershipType: 0,
      dailyQuota: 5,
      dailyQuotaDate: getBusinessDate(),
    });
  });

  it('mini_apps 查不到或未启用 → 403 应用未启用', async () => {
    const { service } = createHarness({ enabled: 0 });

    await expect(service.login(APP_ID, 'code-1')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('并发登录撞唯一键时重查一次，按已存在用户处理', async () => {
    const users = new FakeUserRepository();
    const originalSave = users.save.bind(users);
    let attempted = false;
    users.save = async (user: User): Promise<User> => {
      if (!attempted) {
        attempted = true;
        // 模拟另一个并发请求已插入同一 (appId, openid)
        await originalSave(user);
        throw new Error('ER_DUP_ENTRY: uniq_users_app_id_openid');
      }
      return originalSave(user);
    };
    const { service } = createHarness({ userRepo: users });

    const result = await service.login(APP_ID, 'code-1');

    expect(result.isNewUser).toBe(false);
    expect(users.users).toHaveLength(1);
  });
});

describe('鉴权反查 resolveSession', () => {
  it('新 token 返回完整 AuthUser，旧 token 立即失效', async () => {
    const { service } = createHarness();
    const first = await service.login(APP_ID, 'code-1');
    const second = await service.login(APP_ID, 'code-1');

    const authUser = await service.resolveSession(APP_ID, second.token);

    expect(authUser).toEqual<AuthUser>({
      id: 1,
      appId: APP_ID,
      openid: OPENID,
      membershipType: 0,
      membershipExpireDate: null,
      dailyQuota: 5,
    });
    expect(await service.resolveSession(APP_ID, first.token)).toBeNull();
  });

  it('用另一个 appId 查同一 token → null（不跨 appid）', async () => {
    const { service } = createHarness();
    const login = await service.login(APP_ID, 'code-1');

    expect(await service.resolveSession(OTHER_APP_ID, login.token)).toBeNull();
  });

  it('token 有效但用户不存在 → null', async () => {
    const { service, users } = createHarness();
    const login = await service.login(APP_ID, 'code-1');
    users.users.length = 0;

    expect(await service.resolveSession(APP_ID, login.token)).toBeNull();
  });
});
