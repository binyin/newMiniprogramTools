import { join } from 'node:path';
import type { DataSourceOptions } from 'typeorm';
import { MiniApp } from '../../modules/auth/entities/mini-app.entity.js';
import { SystemConfig } from '../../modules/config/entities/system-config.entity.js';
import { ClientLog } from '../../modules/logs/entities/client-log.entity.js';
import { DailyUsage } from '../../modules/quota/entities/daily-usage.entity.js';
import { CodeAuditLog } from '../../modules/redeem/entities/code-audit-log.entity.js';
import { MembershipHistory } from '../../modules/redeem/entities/membership-history.entity.js';
import { RedeemCode } from '../../modules/redeem/entities/redeem-code.entity.js';
import { ShareRecord } from '../../modules/shares/entities/share-record.entity.js';
import { User } from '../../modules/users/entities/user.entity.js';
import { CustomVoiceRole } from '../../modules/voices/entities/custom-voice-role.entity.js';
import { VoiceAuditLog } from '../../modules/voices/entities/voice-audit-log.entity.js';
import { VoiceConsent } from '../../modules/voices/entities/voice-consent.entity.js';
import { parseEnv } from '../config/env.schema.js';

/**
 * 全部 12 个实体（spec §6 的 12 张表）。
 *
 * 漏掉任何一个 → 对应表的 `Repository<T>` 注入失败（Nest 启动即报错）。
 * 新增实体时这里和 migration 必须同步改。
 */
export const ALL_ENTITIES = [
  MiniApp,
  User,
  SystemConfig,
  DailyUsage,
  RedeemCode,
  MembershipHistory,
  CodeAuditLog,
  CustomVoiceRole,
  VoiceConsent,
  VoiceAuditLog,
  ShareRecord,
  ClientLog,
];

/**
 * 构造 TypeORM 连接参数（唯一 options 来源）。
 *
 * 必须是**惰性工厂**：模块顶层调用 `parseEnv(process.env)` 会踩 import 顺序坑 ——
 * `@nestjs/config` 的 dotenv 加载发生在 import `config.module.js` 的同步段，
 * 顶层求值会因为环境变量还没加载完而抛「环境变量校验失败」，启动即崩。
 * 所以这里在函数体内求值，Nest 侧与 CLI 侧共用同一份 options。
 */
export function buildDataSourceOptions(): DataSourceOptions {
  const env = parseEnv(process.env);
  return {
    type: 'mysql',
    host: env.DB_HOST,
    port: env.DB_PORT,
    username: env.DB_USER,
    password: env.DB_PASSWORD,
    database: env.DB_NAME,
    // BIGINT 主键按 JS number 返回：与实体 `id: number` 声明一致
    // （TypeORM 默认 supportBigNumbers=true，会把 bigint 当字符串返回）
    supportBigNumbers: false,
    // MySQL 8 默认 caching_sha2_password：mysql2 默认拒绝「无 TLS 传输服务端 RSA 公钥」，
    // 必须显式允许，否则握手直接失败。extra 是 TypeORM 透传给 mysql2 的兜底口子。
    extra: { allowPublicKeyRetrieval: env.DB_ALLOW_PUBLIC_KEY_RETRIEVAL },
    entities: ALL_ENTITIES,
    migrations: [join(import.meta.dirname, '../../database/migrations/**/*.{js,ts}')],
    migrationsRun: false,
    synchronize: false,
    // 数据库统一存 UTC；业务日口径按 Asia/Shanghai，见 common/time/business-day.ts
    timezone: 'Z',
    migrationsTransactionMode: 'all',
    charset: 'utf8mb4',
    logging: false,
  };
}
