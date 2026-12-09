import { getBusinessDate } from '../common/time/business-day.js';
import type { RedeemCodeType } from '../modules/redeem/entities/redeem-code.entity.js';

/**
 * TCB → MySQL 存量迁移的纯映射函数。
 *
 * 这里只做「文档 → 行」的字段换算，不碰数据库、不碰网络，便于逐条单测。
 * 幂等落库、用户 openid → user_id 解析等有副作用的逻辑都在 migrate-from-tcb.ts。
 */

/** 一天毫秒数（兑换码 / 审计日志缺省保留期换算用）。 */
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** 数字时间戳小于该值视为「秒级」（毫秒级时间戳约 1.7e12）。 */
const SECONDS_TIMESTAMP_UPPER_BOUND = 1e11;

/** 兑换码审计日志缺省保留 365 天（与线上清理任务口径一致）。 */
const AUDIT_RETENTION_DAYS = 365;

/** 客户端日志缺省保留 30 天。 */
const CLIENT_LOG_RETENTION_DAYS = 30;

/** 额度缺省值：TCB 缺字段或非数字时兜底 0（不猜业务默认值）。 */
const FALLBACK_QUOTA = 0;

/** TCB 兑换码类型全集。 */
const REDEEM_TYPES: RedeemCodeType[] = ['MONTH', 'QUARTER', 'YEAR'];

/** 客户端日志合法级别。 */
const CLIENT_LOG_LEVELS = ['INFO', 'WARN', 'ERROR', 'DEBUG'] as const;

type ClientLogLevel = (typeof CLIENT_LOG_LEVELS)[number];

/**
 * 日期归一化：兼容 Date、ISO 字符串、数字时间戳、CloudBase `{ $date: ... }`。
 *
 * 无法解析时返回 null，绝不抛异常 —— 单条脏数据不应中断整批迁移。
 */
export function toDate(value: unknown): Date | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : new Date(value.getTime());
  }
  if (typeof value === 'number') return fromTimestamp(value);
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (/^\d+$/.test(trimmed)) return fromTimestamp(Number(trimmed));
    const parsed = new Date(trimmed);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  if (typeof value === 'object' && '$date' in value) {
    return toDate((value as { $date?: unknown }).$date);
  }
  return null;
}

/** 数字时间戳转 Date：秒级自动 ×1000。 */
function fromTimestamp(value: number): Date | null {
  if (!Number.isFinite(value)) return null;
  const ms = value < SECONDS_TIMESTAMP_UPPER_BOUND ? value * 1000 : value;
  const date = new Date(ms);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * 取未来到期日中的最大值；全为空或全在过去 → null。
 *
 * 过去的时间不算会员：迁移后过期会员按免费用户处理，与清理任务口径一致。
 */
export function pickMaxFutureExpireDate(
  dates: Array<Date | string | number | null | undefined>,
  now: Date = new Date(),
): Date | null {
  let max: Date | null = null;
  for (const value of dates) {
    const date = toDate(value);
    if (!date || date.getTime() <= now.getTime()) continue;
    if (!max || date.getTime() > max.getTime()) max = date;
  }
  return max;
}

/** llm_provider 归一：混元（tencent）已下线，统一走 deepseek；缺省 siliconflow。 */
export function normalizeLlmProvider(value?: string | null): string {
  if (!value) return 'siliconflow';
  return value === 'tencent' ? 'deepseek' : value;
}

/** 业务日归一：`YYYY-MM-DD` 原样保留；Date/时间戳按北京时间取日历日。 */
function resolveBusinessDate(value: unknown): string {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = toDate(value);
  return date ? getBusinessDate(date) : getBusinessDate();
}

/** users 表待写入行（字段名对齐 SQL 列名）。 */
export interface UserRow {
  app_id: string;
  openid: string;
  membership_type: number;
  membership_expire_date: Date | null;
  daily_quota: number;
  daily_quota_date: string;
  received_share_reward_at: Date | null;
}

/**
 * 映射用户：会员到期日取三种旧结构中的未来最大值，过期会员一律 type 0。
 *
 * `daily_quota` 非数字 → 0；`daily_quota_date` 为 Date 时按北京时间换算。
 */
export function mapUser(doc: any, appId: string): UserRow {
  const expire = pickMaxFutureExpireDate([
    doc?.membership_expire_date,
    doc?.standard_membership?.expire_date,
    doc?.max_membership?.expire_date,
  ]);
  const quota = Number(doc?.daily_quota);
  return {
    app_id: appId,
    openid: String(doc?._openid ?? doc?.openid ?? ''),
    membership_type: expire ? 1 : 0,
    membership_expire_date: expire,
    daily_quota: Number.isFinite(quota) ? quota : FALLBACK_QUOTA,
    daily_quota_date: resolveBusinessDate(doc?.daily_quota_date),
    received_share_reward_at: toDate(doc?.received_share_reward_at),
  };
}

/** system_config 表待写入行。 */
export interface SystemConfigRow {
  app_id: string;
  config_key: string;
  config_value: string;
}

/** 配置值转字符串：对象/数字/布尔直接 String，null/undefined → ''。 */
function configValueToString(value: unknown): string {
  if (typeof value === 'string') return value;
  return String(value ?? '');
}

/** 映射系统配置：`key` 缺省回退 `config_key`，llm_provider 做 tencent 归一并保留原值。 */
export function mapSystemConfig(doc: any, appId: string): SystemConfigRow {
  const configKey = String(doc?.key ?? doc?.config_key ?? '');
  const rawValue = configValueToString(doc?.value);
  return {
    app_id: appId,
    config_key: configKey,
    config_value: configKey === 'llm_provider' ? normalizeLlmProvider(rawValue) : rawValue,
  };
}

/** redeem_codes 表待写入行。 */
export interface RedeemCodeRow {
  code: string;
  instance_id: string;
  check_digit: string;
  batch_id: string;
  type: RedeemCodeType;
  status: number;
  expired_at: Date;
  redeemed_at: Date | null;
  redeemed_user_id: number | null;
}

/** 兑换码类型归一：未知值按 MONTH 处理，避免整行丢弃。 */
function normalizeRedeemType(value: unknown): RedeemCodeType {
  return REDEEM_TYPES.includes(value as RedeemCodeType) ? (value as RedeemCodeType) : 'MONTH';
}

/**
 * 映射兑换码：`redeemed_openid` 通过用户映射转 `redeemed_user_id`（映射不到 → null）。
 *
 * TCB 旧数据可能缺 `expired_at`，用纪元时间兜底（等价于立即过期）。
 */
export function mapRedeemCode(
  doc: any,
  appId: string,
  userIdByOpenid?: Map<string, number>,
): RedeemCodeRow {
  const redeemedOpenid = doc?.redeemed_openid ? String(doc.redeemed_openid) : '';
  const redeemedUserId = redeemedOpenid ? (userIdByOpenid?.get(redeemedOpenid) ?? null) : null;
  const status = Number(doc?.status);
  // 兑换码全局唯一，跨 appid 共用；appId 保留在签名里仅为了各 mapper 形式一致。
  return {
    code: String(doc?.code ?? ''),
    instance_id: String(doc?.instance_id ?? ''),
    check_digit: String(doc?.check_digit ?? ''),
    batch_id: String(doc?.batch_id ?? ''),
    type: normalizeRedeemType(doc?.type),
    status: Number.isFinite(status) && status === 1 ? 1 : 0,
    expired_at: toDate(doc?.expired_at) ?? new Date(0),
    redeemed_at: toDate(doc?.redeemed_at),
    redeemed_user_id: redeemedUserId,
  };
}

/** voice_consents 表待写入行。 */
export interface VoiceConsentRow {
  app_id: string;
  user_id: number;
  consent_type: string;
  granted_at: Date;
}

/** custom_voice_roles 表待写入行。 */
export interface CustomVoiceRoleRow {
  id: string;
  app_id: string;
  user_id: number;
  name: string;
  custom_name: string;
  siliconflow_uri: string;
  preview_text: string | null;
  consent: number;
  created_at: Date;
}

/** 音色映射结果：普通角色产出 row，同意记录产出 consent，二者互斥。 */
export interface CustomVoiceRoleMapping {
  row: CustomVoiceRoleRow | null;
  consent: VoiceConsentRow | null;
}

/**
 * 映射自定义音色。
 *
 * `name === '__consent_record__'` 是历史同意记录 → 转 `voice_consents` 一行，
 * 不产出角色行（避免污染角色列表、占用角色配额）。
 * 用户映射不到时两者都跳过（主流程计入 skipped）。
 */
export function mapCustomVoiceRole(
  doc: any,
  appId: string,
  userIdByOpenid: Map<string, number>,
): CustomVoiceRoleMapping {
  const userId = userIdByOpenid.get(String(doc?._openid ?? ''));
  if (userId === undefined) return { row: null, consent: null };
  const createdAt = toDate(doc?.created_at) ?? new Date();
  if (doc?.name === '__consent_record__') {
    return {
      row: null,
      consent: { app_id: appId, user_id: userId, consent_type: 'voice_clone', granted_at: createdAt },
    };
  }
  return {
    row: {
      id: String(doc?._id ?? ''),
      app_id: appId,
      user_id: userId,
      name: String(doc?.name ?? ''),
      custom_name: String(doc?.custom_name ?? ''),
      siliconflow_uri: String(doc?.siliconflow_uri ?? ''),
      preview_text: doc?.preview_text === null || doc?.preview_text === undefined ? null : String(doc.preview_text),
      consent: doc?.consent === false || doc?.consent === 0 ? 0 : 1,
      created_at: createdAt,
    },
    consent: null,
  };
}

/** share_records 表待写入行。 */
export interface ShareRecordRow {
  app_id: string;
  share_id: string;
  from_user_id: number | null;
  to_user_id: number | null;
  prompt: string | null;
  voice_uri: string | null;
  voice_id: string | null;
  created_at: Date;
}

/** 可空字符串归一。 */
function nullableString(value: unknown): string | null {
  return value === null || value === undefined || value === '' ? null : String(value);
}

/** 映射分享记录：TCB 的 `_id` 就是 shareId。 */
export function mapShareRecord(
  doc: any,
  appId: string,
  userIdByOpenid: Map<string, number>,
): ShareRecordRow | null {
  const shareId = String(doc?._id ?? '');
  if (!shareId) return null;
  return {
    app_id: appId,
    share_id: shareId,
    from_user_id: userIdByOpenid.get(String(doc?.from_openid ?? '')) ?? null,
    to_user_id: userIdByOpenid.get(String(doc?.to_openid ?? '')) ?? null,
    prompt: nullableString(doc?.prompt),
    voice_uri: nullableString(doc?.voice_uri),
    voice_id: nullableString(doc?.voice_id),
    created_at: toDate(doc?.created_at) ?? new Date(),
  };
}

/** daily_usage 表待写入行。 */
export interface DailyUsageRow {
  app_id: string;
  user_id: number;
  usage_date: string;
  story_count: number;
  usage_details: unknown;
  created_at: Date;
}

/** 用量明细元素：`created_at` 统一转成 ISO `createdAt`。 */
function mapUsageDetails(value: unknown): unknown {
  if (!Array.isArray(value)) return null;
  return value.map((item) => {
    if (!item || typeof item !== 'object') return item;
    const record = item as { prompt?: unknown; created_at?: unknown; createdAt?: unknown };
    const createdAt = toDate(record.created_at ?? record.createdAt);
    return {
      prompt: String(record.prompt ?? ''),
      createdAt: createdAt ? createdAt.toISOString() : null,
    };
  });
}

/** 映射每日用量；用户映射不到 → null（主流程计入 skipped）。 */
export function mapDailyUsage(
  doc: any,
  appId: string,
  userIdByOpenid: Map<string, number>,
): DailyUsageRow | null {
  const userId = userIdByOpenid.get(String(doc?._openid ?? ''));
  if (userId === undefined) return null;
  const storyCount = Number(doc?.story_count);
  return {
    app_id: appId,
    user_id: userId,
    usage_date: resolveBusinessDate(doc?.date),
    story_count: Number.isFinite(storyCount) ? Math.trunc(storyCount) : 0,
    usage_details: mapUsageDetails(doc?.usage_details),
    created_at: toDate(doc?.created_at) ?? new Date(),
  };
}

/** membership_history 表待写入行。 */
export interface MembershipHistoryRow {
  app_id: string;
  user_id: number;
  action: string;
  from_expire_date: null;
  to_expire_date: Date | null;
  code: string | null;
  operator: string;
  created_at: Date;
}

/** 映射会员历史：TCB 无 `from_expire_date`，固定 null。 */
export function mapMembershipHistory(
  doc: any,
  appId: string,
  userIdByOpenid: Map<string, number>,
): MembershipHistoryRow | null {
  const userId = userIdByOpenid.get(String(doc?._openid ?? ''));
  if (userId === undefined) return null;
  return {
    app_id: appId,
    user_id: userId,
    action: String(doc?.action ?? ''),
    from_expire_date: null,
    to_expire_date: toDate(doc?.to_expire_date),
    code: nullableString(doc?.code),
    operator: String(doc?.operator ?? 'system'),
    created_at: toDate(doc?.created_at) ?? new Date(),
  };
}

/** code_audit_logs 表待写入行。 */
export interface CodeAuditLogRow {
  app_id: string;
  code_prefix: string;
  code_full: string;
  user_id: number | null;
  ip: string;
  user_agent: string;
  result: string;
  reason: string;
  created_at: Date;
  expire_at: Date;
}

/** 映射兑换审计：时间字段优先 timestamp / server_time（TCB 无 created_at）。 */
export function mapCodeAuditLog(
  doc: any,
  appId: string,
  userIdByOpenid: Map<string, number>,
): CodeAuditLogRow {
  const codeFull = String(doc?.code_full ?? '');
  const createdAt =
    toDate(doc?.timestamp) ?? toDate(doc?.server_time) ?? toDate(doc?.created_at) ?? new Date();
  return {
    app_id: appId,
    code_prefix: String(doc?.code_prefix ?? codeFull.slice(0, 4)),
    code_full: codeFull,
    user_id: userIdByOpenid.get(String(doc?.openid ?? '')) ?? null,
    ip: String(doc?.ip ?? ''),
    user_agent: String(doc?.user_agent ?? ''),
    result: String(doc?.result ?? ''),
    reason: String(doc?.reason ?? ''),
    created_at: createdAt,
    expire_at: toDate(doc?.expire_at) ?? new Date(createdAt.getTime() + AUDIT_RETENTION_DAYS * MS_PER_DAY),
  };
}

/** voice_audit_logs 表待写入行。 */
export interface VoiceAuditLogRow {
  app_id: string;
  user_id: number;
  action: string;
  voice_name: string;
  voice_uri: string;
  result: string;
  created_at: Date;
}

/** 映射音色审计；用户映射不到 → null（user_id 非空）。 */
export function mapVoiceAuditLog(
  doc: any,
  appId: string,
  userIdByOpenid: Map<string, number>,
): VoiceAuditLogRow | null {
  const userId = userIdByOpenid.get(String(doc?._openid ?? ''));
  if (userId === undefined) return null;
  return {
    app_id: appId,
    user_id: userId,
    action: String(doc?.action ?? ''),
    voice_name: String(doc?.voice_name ?? ''),
    voice_uri: String(doc?.voice_uri ?? ''),
    result: String(doc?.result ?? ''),
    created_at: toDate(doc?.created_at) ?? new Date(),
  };
}

/** client_logs 表待写入行。 */
export interface ClientLogRow {
  app_id: string;
  openid: string | null;
  level: ClientLogLevel;
  module: string;
  action: string;
  context: unknown;
  error: unknown;
  client_info: unknown;
  created_at: Date;
  expire_at: Date;
}

/** 日志级别归一：未知值按 INFO。 */
function normalizeLogLevel(value: unknown): ClientLogLevel {
  const upper = String(value ?? '').toUpperCase() as ClientLogLevel;
  return CLIENT_LOG_LEVELS.includes(upper) ? upper : 'INFO';
}

/** 映射客户端日志（可选迁移，默认跳过）。 */
export function mapClientLog(doc: any, appId: string): ClientLogRow {
  const createdAt = toDate(doc?.created_at) ?? new Date();
  return {
    app_id: appId,
    openid: nullableString(doc?._openid ?? doc?.openid),
    level: normalizeLogLevel(doc?.level),
    module: String(doc?.module ?? ''),
    action: String(doc?.action ?? ''),
    context: doc?.context ?? null,
    error: doc?.error ?? null,
    client_info: doc?.client_info ?? null,
    created_at: createdAt,
    expire_at: toDate(doc?.expire_at) ?? new Date(createdAt.getTime() + CLIENT_LOG_RETENTION_DAYS * MS_PER_DAY),
  };
}
