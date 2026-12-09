import 'dotenv/config';
import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { AppModule } from '../../src/app.module.js';
import { AppConfig } from '../../src/common/config/app.config.js';
import { AllExceptionsFilter } from '../../src/common/filters/all-exceptions.filter.js';
import { LoggingInterceptor } from '../../src/common/interceptors/logging.interceptor.js';
import { StructuredLogger } from '../../src/common/logger/structured-logger.js';
import { RedisService } from '../../src/common/redis/redis.service.js';
import { WechatService } from '../../src/common/wechat/wechat.service.js';
import { DEFAULT_MINI_APPS } from '../../src/database/seeds/seed-mini-apps.js';

/** 测试用户 openid 统一前缀：清理时只认这个前缀，绝不碰真实用户。 */
export const TEST_OPENID_PREFIX = 'o_e2e_';

/** 测试日志模块名：匿名日志没有 openid，靠 module 精确清理。 */
export const TEST_LOG_MODULE = 'e2e-smoke';

/** 全局接口前缀，与 main.ts 保持一致。 */
const API_PREFIX = '/api/v1';

/** 监听回环地址，避免测试端口暴露到公网。 */
const LISTEN_HOST = '127.0.0.1';

/** 子表删除顺序：先删引用 users.id 的业务表，再删 users 本身。 */
const USER_CHILD_TABLES = [
  'daily_usage',
  'membership_history',
  'code_audit_logs',
  'custom_voice_roles',
  'voice_consents',
  'voice_audit_logs',
] as const;

/** 微信打桩：把测试 code 映射成固定 openid。 */
export type OpenidResolver = (code: string) => string;

/** 单次请求参数。 */
export interface ApiRequestOptions {
  /** 登录 token；缺省不带 Authorization。 */
  token?: string;
  /** X-App-Id；传 null 表示刻意不带该头（用于断言 400）。 */
  appId?: string | null;
  /** X-Admin-Token。 */
  adminToken?: string;
  /** JSON 请求体。 */
  body?: unknown;
  /** 额外请求头。 */
  headers?: Record<string, string>;
}

/** 归一化后的响应。 */
export interface ApiResponse {
  status: number;
  body: Record<string, unknown> | null;
  /** 原始文本，用于扫描敏感字段。 */
  text: string;
}

/** E2E 上下文：应用、连接、请求助手。 */
export interface E2eContext {
  app: INestApplication;
  dataSource: DataSource;
  redis: RedisService;
  appId: string;
  adminToken: string;
  request(method: string, path: string, options?: ApiRequestOptions): Promise<ApiResponse>;
}

/**
 * 启动一个完整的 Nest 应用用于集成测试。
 *
 * 与 main.ts 保持同样的全局前缀、校验管道、异常过滤器与日志拦截器，
 * 否则测出来的响应形状与真实部署不一致。WechatService 用打桩替换，
 * 测试绝不访问真实微信接口。
 */
export async function createE2eApp(resolveOpenid: OpenidResolver): Promise<E2eContext> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(WechatService)
    .useValue({
      code2Session: async (_appId: string, _appSecret: string, code: string) => ({
        openid: resolveOpenid(code),
      }),
    })
    // 测试输出只保留断言结果：结构化日志是生产观测手段，E2E 里用空 sink 静音
    .overrideProvider(StructuredLogger)
    .useValue(new StructuredLogger({ component: 'e2e' }, 'error', () => undefined))
    .compile();

  const app = moduleRef.createNestApplication();
  // 框架日志与业务结构化日志都已静音，测试输出只保留断言结果
  app.useLogger(false);
  app.setGlobalPrefix(API_PREFIX.slice(1));
  app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true }));
  app.useGlobalFilters(
    new AllExceptionsFilter(app.get(HttpAdapterHost), app.get(StructuredLogger)),
  );
  app.useGlobalInterceptors(new LoggingInterceptor(app.get(StructuredLogger)));
  await app.listen(0, LISTEN_HOST);

  const baseUrl = resolveBaseUrl(app);
  const appId = DEFAULT_MINI_APPS[0].appId;
  const adminToken = app.get(AppConfig).adminToken;
  return {
    app,
    dataSource: app.get<DataSource>(DataSource),
    redis: app.get(RedisService),
    appId,
    adminToken,
    request: (method, path, options) => sendRequest(baseUrl, appId, method, path, options),
  };
}

/** 关闭应用（同时释放 Redis 与数据库连接）。 */
export async function closeE2eApp(context: E2eContext | undefined): Promise<void> {
  if (!context) return;
  await context.app.close();
}

/** 从监听实例取随机端口并拼出 API 基址。 */
function resolveBaseUrl(app: INestApplication): string {
  const server = app.getHttpServer() as {
    address(): { port: number } | string | null;
  };
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('E2E 应用未监听在预期端口');
  }
  return `http://${LISTEN_HOST}:${address.port}${API_PREFIX}`;
}

/** 统一发请求：默认带 X-App-Id，按需带 Bearer / 管理端 token。 */
async function sendRequest(
  baseUrl: string,
  defaultAppId: string,
  method: string,
  path: string,
  options: ApiRequestOptions = {},
): Promise<ApiResponse> {
  const headers: Record<string, string> = { ...options.headers };
  if (options.appId !== null) headers['X-App-Id'] = options.appId ?? defaultAppId;
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.adminToken) headers['X-Admin-Token'] = options.adminToken;

  let body: string | undefined;
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.body);
  }

  const response = await fetch(`${baseUrl}${path}`, { method, headers, body });
  const text = await response.text();
  return { status: response.status, body: parseJson(text), text };
}

/** 解析响应 JSON；非 JSON（如 TTS 二进制）返回 null。 */
function parseJson(text: string): Record<string, unknown> | null {
  if (!text) return null;
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * 清理本次测试产生的全部数据。
 *
 * 只按 openid 前缀 `o_e2e_` 与测试日志 module 精确删除，
 * 不删种子配置、不碰真实用户；Redis 只删测试用户的 auth:* 键。
 */
export async function cleanupTestData(context: E2eContext | undefined): Promise<void> {
  // beforeAll 启动失败时上下文为空，跳过清理避免掩盖真正的启动错误
  if (!context) return;
  const { dataSource, appId, redis } = context;
  const users = await dataSource.query(
    'SELECT id, openid FROM users WHERE app_id = ? AND openid LIKE ?',
    [appId, `${TEST_OPENID_PREFIX}%`],
  );

  await clearTestAuthKeys(redis, appId, users);
  const ids = users.map((row: { id: unknown }) => Number(row.id));
  if (ids.length > 0) {
    await deleteUserChildren(dataSource, appId, ids);
  }
  await dataSource.query(
    'DELETE FROM client_logs WHERE app_id = ? AND (openid LIKE ? OR module = ?)',
    [appId, `${TEST_OPENID_PREFIX}%`, TEST_LOG_MODULE],
  );
  await dataSource.query('DELETE FROM users WHERE app_id = ? AND openid LIKE ?', [
    appId,
    `${TEST_OPENID_PREFIX}%`,
  ]);
}

/** 删除测试用户相关的子表行（含分享记录的双向引用）。 */
async function deleteUserChildren(
  dataSource: DataSource,
  appId: string,
  ids: number[],
): Promise<void> {
  const placeholders = ids.map(() => '?').join(', ');
  for (const table of USER_CHILD_TABLES) {
    await dataSource.query(
      `DELETE FROM ${table} WHERE app_id = ? AND user_id IN (${placeholders})`,
      [appId, ...ids],
    );
  }
  await dataSource.query(
    `DELETE FROM share_records WHERE app_id = ? ` +
      `AND (from_user_id IN (${placeholders}) OR to_user_id IN (${placeholders}))`,
    [appId, ...ids, ...ids],
  );
}

/** 删除测试用户的两类会话键，先按用户键反查 token 再删反查键。 */
async function clearTestAuthKeys(
  redis: RedisService,
  appId: string,
  users: Array<{ openid: string }>,
): Promise<void> {
  for (const user of users) {
    const userTokenKey = `auth:u:${appId}:${user.openid}`;
    const token = await redis.get(userTokenKey);
    if (token) await redis.del(`auth:t:${appId}:${token}`);
    await redis.del(userTokenKey);
  }
}
