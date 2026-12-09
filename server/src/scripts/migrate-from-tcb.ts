import 'dotenv/config';
import { DataSource } from 'typeorm';
import { buildDataSourceOptions } from '../common/database/data-source.js';
import {
  mapClientLog,
  mapCodeAuditLog,
  mapCustomVoiceRole,
  mapDailyUsage,
  mapMembershipHistory,
  mapRedeemCode,
  mapShareRecord,
  mapSystemConfig,
  mapUser,
  mapVoiceAuditLog,
} from './migrate-from-tcb.mapper.js';
import { connectTcb, errorMessage, fetchAll, readTcbEnv } from './tcb-cli-support.js';

/**
 * TCB（微信云开发）→ MySQL 一次性存量迁移脚本。
 *
 * 特性：
 * - 按自然键幂等 upsert，可重复执行；
 * - 没有自然唯一键的历史表按稳定元组查重后跳过（不给 schema 加唯一索引）；
 * - `auth_tokens` / `code_rate_limits` 不迁移；`client_logs` 默认跳过（--include-logs 才迁）；
 * - 每表打印 read / written / skipped。
 *
 * 用法：npm run migrate:tcb [-- --include-logs]
 * 凭证：TCB_ENV_ID / TCB_SECRET_ID / TCB_SECRET_KEY（见 server/.env.example）。
 */

/** 单表迁移计数。 */
interface TableStats {
  table: string;
  read: number;
  written: number;
  skipped: number;
}

/** 用户迁移结果：统计 + openid → user_id 映射（后续表依赖）。 */
interface UserMigration {
  stats: TableStats;
  openidMap: Map<string, number>;
}

/** 音色迁移结果：角色与授权分开计数。 */
interface VoiceMigration {
  roles: TableStats;
  consents: TableStats;
}

/** users：按 `(app_id, openid)` upsert，`LAST_INSERT_ID(id)` 拿回已有行 id。 */
const USERS_UPSERT_SQL =
  'INSERT INTO users (app_id, openid, membership_type, membership_expire_date, daily_quota, ' +
  'daily_quota_date, received_share_reward_at) VALUES (?, ?, ?, ?, ?, ?, ?) ' +
  'ON DUPLICATE KEY UPDATE membership_type = VALUES(membership_type), ' +
  'membership_expire_date = VALUES(membership_expire_date), daily_quota = VALUES(daily_quota), ' +
  'daily_quota_date = VALUES(daily_quota_date), ' +
  'received_share_reward_at = VALUES(received_share_reward_at), id = LAST_INSERT_ID(id)';

/** system_config：按 `(app_id, config_key)` upsert。 */
const CONFIG_UPSERT_SQL =
  'INSERT INTO system_config (app_id, config_key, config_value) VALUES (?, ?, ?) ' +
  'ON DUPLICATE KEY UPDATE config_value = VALUES(config_value)';

/** redeem_codes：按全局唯一 `code` upsert。 */
const REDEEM_UPSERT_SQL =
  'INSERT INTO redeem_codes (code, instance_id, check_digit, batch_id, type, status, ' +
  'expired_at, redeemed_at, redeemed_user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ' +
  'ON DUPLICATE KEY UPDATE instance_id = VALUES(instance_id), check_digit = VALUES(check_digit), ' +
  'batch_id = VALUES(batch_id), type = VALUES(type), status = VALUES(status), ' +
  'expired_at = VALUES(expired_at), redeemed_at = VALUES(redeemed_at), ' +
  'redeemed_user_id = VALUES(redeemed_user_id)';

/** share_records：按 `(app_id, share_id)` upsert。 */
const SHARE_UPSERT_SQL =
  'INSERT INTO share_records (app_id, share_id, from_user_id, to_user_id, prompt, voice_uri, ' +
  'voice_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ' +
  'ON DUPLICATE KEY UPDATE from_user_id = VALUES(from_user_id), to_user_id = VALUES(to_user_id), ' +
  'prompt = VALUES(prompt), voice_uri = VALUES(voice_uri), voice_id = VALUES(voice_id)';

/** daily_usage：按 `(app_id, user_id, usage_date)` upsert。 */
const USAGE_UPSERT_SQL =
  'INSERT INTO daily_usage (app_id, user_id, usage_date, story_count, usage_details, created_at) ' +
  'VALUES (?, ?, ?, ?, CAST(? AS JSON), ?) ' +
  'ON DUPLICATE KEY UPDATE story_count = VALUES(story_count), ' +
  'usage_details = VALUES(usage_details)';

/** custom_voice_roles：按主键 id（TCB `_id`）upsert。 */
const VOICE_ROLE_UPSERT_SQL =
  'INSERT INTO custom_voice_roles (id, app_id, user_id, name, custom_name, siliconflow_uri, ' +
  'preview_text, consent, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ' +
  'ON DUPLICATE KEY UPDATE user_id = VALUES(user_id), name = VALUES(name), ' +
  'custom_name = VALUES(custom_name), siliconflow_uri = VALUES(siliconflow_uri), ' +
  'preview_text = VALUES(preview_text), consent = VALUES(consent)';

/** voice_consents：按 `(app_id, user_id, consent_type)` upsert。 */
const CONSENT_UPSERT_SQL =
  'INSERT INTO voice_consents (app_id, user_id, consent_type, granted_at, created_at) ' +
  'VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE granted_at = VALUES(granted_at)';

/** membership_history 插入（无自然唯一键，先查重）。 */
const HISTORY_INSERT_SQL =
  'INSERT INTO membership_history (app_id, user_id, action, from_expire_date, to_expire_date, ' +
  'code, operator, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)';

/** code_audit_logs 插入（无自然唯一键，先查重）。 */
const AUDIT_INSERT_SQL =
  'INSERT INTO code_audit_logs (app_id, code_prefix, code_full, user_id, ip, user_agent, result, ' +
  'reason, created_at, expire_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)';

/** voice_audit_logs 插入（无自然唯一键，先查重）。 */
const VOICE_AUDIT_INSERT_SQL =
  'INSERT INTO voice_audit_logs (app_id, user_id, action, voice_name, voice_uri, result, ' +
  'created_at) VALUES (?, ?, ?, ?, ?, ?, ?)';

/** client_logs 插入（可选迁移；先按稳定元组查重保证重跑幂等）。 */
const CLIENT_LOG_INSERT_SQL =
  'INSERT INTO client_logs (app_id, openid, level, module, action, context, error, client_info, ' +
  'created_at, expire_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)';

/** 新建计数。 */
function createStats(table: string, read = 0): TableStats {
  return { table, read, written: 0, skipped: 0 };
}

/** 打印单表计数。 */
function printStats(stats: TableStats): void {
  console.log(
    `${stats.table.padEnd(22)} read=${stats.read} written=${stats.written} skipped=${stats.skipped}`,
  );
}

/** 查重：存在则返回 true。 */
async function exists(ds: DataSource, sql: string, params: unknown[]): Promise<boolean> {
  const rows: unknown[] = await ds.query(sql, params);
  return Array.isArray(rows) && rows.length > 0;
}

/** 执行写语句并返回受影响信息（mysql2 ResultSetHeader）。 */
async function insertRow(ds: DataSource, sql: string, params: unknown[]): Promise<any> {
  return ds.query(sql, params);
}

/** users：先建 openid → user_id 映射，供后续所有表引用。 */
async function migrateUsers(ds: DataSource, db: any, appId: string): Promise<UserMigration> {
  const docs = await fetchAll(db.collection('users'));
  const stats = createStats('users', docs.length);
  const openidMap = new Map<string, number>();
  for (const doc of docs) {
    const row = mapUser(doc, appId);
    if (!row.openid) {
      stats.skipped++;
      continue;
    }
    const result = await insertRow(ds, USERS_UPSERT_SQL, [
      row.app_id,
      row.openid,
      row.membership_type,
      row.membership_expire_date,
      row.daily_quota,
      row.daily_quota_date,
      row.received_share_reward_at,
    ]);
    openidMap.set(row.openid, Number(result?.insertId ?? 0));
    stats.written++;
  }
  return { stats, openidMap };
}

/** system_config：按 `(app_id, config_key)` upsert；空 key 跳过。 */
async function migrateSystemConfig(ds: DataSource, db: any, appId: string): Promise<TableStats> {
  const docs = await fetchAll(db.collection('system_config'));
  const stats = createStats('system_config', docs.length);
  for (const doc of docs) {
    const row = mapSystemConfig(doc, appId);
    if (!row.config_key) {
      stats.skipped++;
      continue;
    }
    await insertRow(ds, CONFIG_UPSERT_SQL, [row.app_id, row.config_key, row.config_value]);
    stats.written++;
  }
  return stats;
}

/** redeem_codes：按 code upsert；`redeemed_openid` 转 user_id。 */
async function migrateRedeemCodes(
  ds: DataSource,
  db: any,
  appId: string,
  openidMap: Map<string, number>,
): Promise<TableStats> {
  const docs = await fetchAll(db.collection('redeem_codes'));
  const stats = createStats('redeem_codes', docs.length);
  for (const doc of docs) {
    const row = mapRedeemCode(doc, appId, openidMap);
    if (!row.code) {
      stats.skipped++;
      continue;
    }
    await insertRow(ds, REDEEM_UPSERT_SQL, [
      row.code,
      row.instance_id,
      row.check_digit,
      row.batch_id,
      row.type,
      row.status,
      row.expired_at,
      row.redeemed_at,
      row.redeemed_user_id,
    ]);
    stats.written++;
  }
  return stats;
}

/** membership_history：按稳定元组查重后插入。 */
async function migrateMembershipHistory(
  ds: DataSource,
  db: any,
  appId: string,
  openidMap: Map<string, number>,
): Promise<TableStats> {
  const docs = await fetchAll(db.collection('membership_history'));
  const stats = createStats('membership_history', docs.length);
  for (const doc of docs) {
    const row = mapMembershipHistory(doc, appId, openidMap);
    if (!row) {
      stats.skipped++;
      continue;
    }
    const duplicated = await exists(
      ds,
      'SELECT 1 FROM membership_history WHERE app_id = ? AND user_id = ? AND action = ? ' +
        'AND code <=> ? AND created_at = ? LIMIT 1',
      [row.app_id, row.user_id, row.action, row.code, row.created_at],
    );
    if (duplicated) {
      stats.skipped++;
      continue;
    }
    await insertRow(ds, HISTORY_INSERT_SQL, [
      row.app_id,
      row.user_id,
      row.action,
      row.from_expire_date,
      row.to_expire_date,
      row.code,
      row.operator,
      row.created_at,
    ]);
    stats.written++;
  }
  return stats;
}

/** code_audit_logs：按 `(app_id, user_id, code_full, created_at)` 查重后插入。 */
async function migrateCodeAuditLogs(
  ds: DataSource,
  db: any,
  appId: string,
  openidMap: Map<string, number>,
): Promise<TableStats> {
  const docs = await fetchAll(db.collection('code_audit_logs'));
  const stats = createStats('code_audit_logs', docs.length);
  for (const doc of docs) {
    const row = mapCodeAuditLog(doc, appId, openidMap);
    const duplicated = await exists(
      ds,
      'SELECT 1 FROM code_audit_logs WHERE app_id = ? AND user_id <=> ? AND code_full = ? ' +
        'AND created_at = ? LIMIT 1',
      [row.app_id, row.user_id, row.code_full, row.created_at],
    );
    if (duplicated) {
      stats.skipped++;
      continue;
    }
    await insertRow(ds, AUDIT_INSERT_SQL, [
      row.app_id,
      row.code_prefix,
      row.code_full,
      row.user_id,
      row.ip,
      row.user_agent,
      row.result,
      row.reason,
      row.created_at,
      row.expire_at,
    ]);
    stats.written++;
  }
  return stats;
}

/** custom_voice_roles：普通角色 upsert；`__consent_record__` 转 voice_consents。 */
async function migrateVoiceRoles(
  ds: DataSource,
  db: any,
  appId: string,
  openidMap: Map<string, number>,
): Promise<VoiceMigration> {
  const docs = await fetchAll(db.collection('custom_voice_roles'));
  const roles = createStats('custom_voice_roles', docs.length);
  const consents = createStats('voice_consents');
  for (const doc of docs) {
    const mapped = mapCustomVoiceRole(doc, appId, openidMap);
    if (mapped.consent) {
      consents.read++;
      await insertRow(ds, CONSENT_UPSERT_SQL, [
        mapped.consent.app_id,
        mapped.consent.user_id,
        mapped.consent.consent_type,
        mapped.consent.granted_at,
        mapped.consent.granted_at,
      ]);
      consents.written++;
      continue;
    }
    if (!mapped.row || !mapped.row.id) {
      if (doc?.name === '__consent_record__') consents.skipped++;
      else roles.skipped++;
      continue;
    }
    const row = mapped.row;
    await insertRow(ds, VOICE_ROLE_UPSERT_SQL, [
      row.id,
      row.app_id,
      row.user_id,
      row.name,
      row.custom_name,
      row.siliconflow_uri,
      row.preview_text,
      row.consent,
      row.created_at,
      row.created_at,
    ]);
    roles.written++;
  }
  return { roles, consents };
}

/** voice_audit_logs：按 `(app_id, user_id, action, voice_name, created_at)` 查重后插入。 */
async function migrateVoiceAuditLogs(
  ds: DataSource,
  db: any,
  appId: string,
  openidMap: Map<string, number>,
): Promise<TableStats> {
  const docs = await fetchAll(db.collection('voice_audit_logs'));
  const stats = createStats('voice_audit_logs', docs.length);
  for (const doc of docs) {
    const row = mapVoiceAuditLog(doc, appId, openidMap);
    if (!row) {
      stats.skipped++;
      continue;
    }
    const duplicated = await exists(
      ds,
      'SELECT 1 FROM voice_audit_logs WHERE app_id = ? AND user_id = ? AND action = ? ' +
        'AND voice_name = ? AND created_at = ? LIMIT 1',
      [row.app_id, row.user_id, row.action, row.voice_name, row.created_at],
    );
    if (duplicated) {
      stats.skipped++;
      continue;
    }
    await insertRow(ds, VOICE_AUDIT_INSERT_SQL, [
      row.app_id,
      row.user_id,
      row.action,
      row.voice_name,
      row.voice_uri,
      row.result,
      row.created_at,
    ]);
    stats.written++;
  }
  return stats;
}

/** share_records：按 `(app_id, share_id)` upsert。 */
async function migrateShareRecords(
  ds: DataSource,
  db: any,
  appId: string,
  openidMap: Map<string, number>,
): Promise<TableStats> {
  const docs = await fetchAll(db.collection('share_records'));
  const stats = createStats('share_records', docs.length);
  for (const doc of docs) {
    const row = mapShareRecord(doc, appId, openidMap);
    if (!row) {
      stats.skipped++;
      continue;
    }
    await insertRow(ds, SHARE_UPSERT_SQL, [
      row.app_id,
      row.share_id,
      row.from_user_id,
      row.to_user_id,
      row.prompt,
      row.voice_uri,
      row.voice_id,
      row.created_at,
    ]);
    stats.written++;
  }
  return stats;
}

/** daily_usage：按 `(app_id, user_id, usage_date)` upsert，明细转 JSON。 */
async function migrateDailyUsage(
  ds: DataSource,
  db: any,
  appId: string,
  openidMap: Map<string, number>,
): Promise<TableStats> {
  const docs = await fetchAll(db.collection('daily_usage'));
  const stats = createStats('daily_usage', docs.length);
  for (const doc of docs) {
    const row = mapDailyUsage(doc, appId, openidMap);
    if (!row) {
      stats.skipped++;
      continue;
    }
    const details = row.usage_details === null ? null : JSON.stringify(row.usage_details);
    await insertRow(ds, USAGE_UPSERT_SQL, [
      row.app_id,
      row.user_id,
      row.usage_date,
      row.story_count,
      details,
      row.created_at,
    ]);
    stats.written++;
  }
  return stats;
}

/** client_logs：可选迁移，按稳定元组查重后插入（量大，默认不跑）。 */
async function migrateClientLogs(ds: DataSource, db: any, appId: string): Promise<TableStats> {
  const docs = await fetchAll(db.collection('client_logs'));
  const stats = createStats('client_logs', docs.length);
  for (const doc of docs) {
    const row = mapClientLog(doc, appId);
    const duplicated = await exists(
      ds,
      'SELECT 1 FROM client_logs WHERE app_id = ? AND openid <=> ? AND level = ? ' +
        'AND module = ? AND action = ? AND created_at = ? LIMIT 1',
      [row.app_id, row.openid, row.level, row.module, row.action, row.created_at],
    );
    if (duplicated) {
      stats.skipped++;
      continue;
    }
    await insertRow(ds, CLIENT_LOG_INSERT_SQL, [
      row.app_id,
      row.openid,
      row.level,
      row.module,
      row.action,
      row.context === null ? null : JSON.stringify(row.context),
      row.error === null ? null : JSON.stringify(row.error),
      row.client_info === null ? null : JSON.stringify(row.client_info),
      row.created_at,
      row.expire_at,
    ]);
    stats.written++;
  }
  return stats;
}

/** 打印不迁移 / 默认跳过的说明。 */
function printSkipNotice(includeLogs: boolean): void {
  console.log('跳过 auth_tokens / code_rate_limits：token 24h 短命，用户重新登录即可；限流表不迁移。');
  if (!includeLogs) {
    console.log('client_logs 默认跳过（数据量大）；需要时追加 --include-logs。');
  }
}

/** 顺序执行全部集合迁移并逐表打印计数。 */
async function runMigration(ds: DataSource, db: any, appId: string, includeLogs: boolean): Promise<void> {
  printSkipNotice(includeLogs);
  const users = await migrateUsers(ds, db, appId);
  printStats(users.stats);
  const openidMap = users.openidMap;

  printStats(await migrateSystemConfig(ds, db, appId));
  printStats(await migrateRedeemCodes(ds, db, appId, openidMap));
  printStats(await migrateMembershipHistory(ds, db, appId, openidMap));
  printStats(await migrateCodeAuditLogs(ds, db, appId, openidMap));
  const voices = await migrateVoiceRoles(ds, db, appId, openidMap);
  printStats(voices.roles);
  printStats(voices.consents);
  printStats(await migrateVoiceAuditLogs(ds, db, appId, openidMap));
  printStats(await migrateShareRecords(ds, db, appId, openidMap));
  printStats(await migrateDailyUsage(ds, db, appId, openidMap));
  if (includeLogs) printStats(await migrateClientLogs(ds, db, appId));
  console.log('迁移完成。建议随后执行 npm run reconcile 核对四项总量。');
}

/** 入口：凭证/SDK 缺失 → 清晰中文提示 + exit 1；正常流程最后释放连接。 */
async function main(): Promise<void> {
  const env = readTcbEnv();
  if (!env) {
    process.exitCode = 1;
    return;
  }
  const db = await connectTcb(env);
  if (!db) {
    process.exitCode = 1;
    return;
  }
  const includeLogs = process.argv.includes('--include-logs');
  const dataSource = new DataSource(buildDataSourceOptions());
  await dataSource.initialize();
  try {
    await runMigration(dataSource, db, env.appId, includeLogs);
  } finally {
    await dataSource.destroy();
  }
}

main().catch((error: unknown) => {
  console.error(`迁移失败：${errorMessage(error)}`);
  process.exitCode = 1;
});
