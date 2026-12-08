import { Table, TableIndex, type MigrationInterface, type QueryRunner } from 'typeorm';
import type { TableColumnOptions, TableIndexOptions, TableOptions } from 'typeorm';

/**
 * 首个 migration：按 spec §6 建 12 张表（逐字落地，不增列、不删列、不改名列）。
 *
 * 手写而不是用 synchronize：synchronize 会按实体元数据反推 DDL，
 * 一旦实体与 spec 有偏差就会静默改表；这里把 DDL 固定下来，实体只负责读写。
 *
 * 不建任何 FOREIGN KEY：spec §6 只用「→ users.id」文字标注引用关系，
 * 引用完整性由应用层保证（只建普通索引）。
 */

/** 自增主键列（BIGINT PK AI）。 */
function primaryId(): TableColumnOptions {
  return {
    name: 'id',
    type: 'bigint',
    isPrimary: true,
    isGenerated: true,
    generationStrategy: 'increment',
  };
}

/**
 * 创建时间列（DATETIME(3)）。
 *
 * 必须带 `DEFAULT CURRENT_TIMESTAMP(3)`：TypeORM 的 CreateDateColumn 不自己塞值，
 * 靠 DB 列默认值兜底（见 InsertQueryBuilder 注释），缺了会报
 * "Field 'created_at' doesn't have a default value"。
 */
function createdAt(): TableColumnOptions {
  return {
    name: 'created_at',
    type: 'datetime',
    precision: 3,
    default: 'CURRENT_TIMESTAMP(3)',
  };
}

/**
 * 更新时间列（DATETIME(3)）。
 *
 * `ON UPDATE CURRENT_TIMESTAMP(3)` 同理必需：TypeORM 的 UPDATE 语句不写
 * updated_at，靠 DB 侧的 ON UPDATE 自动刷新。
 */
function updatedAt(): TableColumnOptions {
  return {
    name: 'updated_at',
    type: 'datetime',
    precision: 3,
    default: 'CURRENT_TIMESTAMP(3)',
    onUpdate: 'CURRENT_TIMESTAMP(3)',
  };
}

/** 12 张表的列定义。 */
const TABLES: TableOptions[] = [
  {
    name: 'mini_apps',
    engine: 'InnoDB',
    columns: [
      primaryId(),
      { name: 'app_id', type: 'varchar', length: '32' },
      { name: 'name', type: 'varchar', length: '64' },
      { name: 'app_secret_enc', type: 'varbinary', length: '512' },
      { name: 'enabled', type: 'tinyint', default: 1 },
      createdAt(),
      updatedAt(),
    ],
  },
  {
    name: 'users',
    engine: 'InnoDB',
    columns: [
      primaryId(),
      { name: 'app_id', type: 'varchar', length: '32' },
      { name: 'openid', type: 'varchar', length: '64' },
      { name: 'unionid', type: 'varchar', length: '64', isNullable: true },
      { name: 'phone', type: 'varchar', length: '20', isNullable: true },
      { name: 'membership_type', type: 'tinyint', default: 0 },
      { name: 'membership_expire_date', type: 'datetime', isNullable: true },
      { name: 'daily_quota', type: 'int', default: 5 },
      { name: 'daily_quota_date', type: 'date' },
      { name: 'received_share_reward_at', type: 'datetime', isNullable: true },
      createdAt(),
      updatedAt(),
    ],
  },
  {
    name: 'system_config',
    engine: 'InnoDB',
    columns: [
      primaryId(),
      { name: 'app_id', type: 'varchar', length: '32' },
      { name: 'config_key', type: 'varchar', length: '64' },
      { name: 'config_value', type: 'text' },
      { name: 'updated_by', type: 'varchar', length: '64', isNullable: true },
      createdAt(),
    ],
  },
  {
    name: 'daily_usage',
    engine: 'InnoDB',
    columns: [
      primaryId(),
      { name: 'app_id', type: 'varchar', length: '32' },
      { name: 'user_id', type: 'bigint' },
      { name: 'usage_date', type: 'date' },
      { name: 'story_count', type: 'int', default: 0 },
      { name: 'usage_details', type: 'json', isNullable: true },
      createdAt(),
      updatedAt(),
    ],
  },
  {
    name: 'redeem_codes',
    engine: 'InnoDB',
    columns: [
      primaryId(),
      { name: 'code', type: 'varchar', length: '32' },
      { name: 'instance_id', type: 'varchar', length: '4' },
      { name: 'check_digit', type: 'varchar', length: '4' },
      { name: 'batch_id', type: 'varchar', length: '64' },
      { name: 'type', type: 'enum', enum: ['MONTH', 'QUARTER', 'YEAR'] },
      { name: 'status', type: 'tinyint', default: 0 },
      { name: 'expired_at', type: 'datetime' },
      { name: 'redeemed_at', type: 'datetime', isNullable: true },
      { name: 'redeemed_user_id', type: 'bigint', isNullable: true },
      createdAt(),
    ],
  },
  {
    name: 'membership_history',
    engine: 'InnoDB',
    columns: [
      primaryId(),
      { name: 'app_id', type: 'varchar', length: '32' },
      { name: 'user_id', type: 'bigint' },
      { name: 'action', type: 'varchar', length: '32' },
      { name: 'from_expire_date', type: 'datetime', isNullable: true },
      { name: 'to_expire_date', type: 'datetime', isNullable: true },
      { name: 'code', type: 'varchar', length: '32', isNullable: true },
      { name: 'operator', type: 'varchar', length: '64' },
      createdAt(),
    ],
  },
  {
    name: 'code_audit_logs',
    engine: 'InnoDB',
    columns: [
      primaryId(),
      { name: 'app_id', type: 'varchar', length: '32' },
      { name: 'code_prefix', type: 'varchar', length: '16' },
      { name: 'code_full', type: 'varchar', length: '32' },
      { name: 'user_id', type: 'bigint', isNullable: true },
      { name: 'ip', type: 'varchar', length: '45' },
      { name: 'user_agent', type: 'varchar', length: '255' },
      { name: 'result', type: 'varchar', length: '32' },
      { name: 'reason', type: 'varchar', length: '255' },
      createdAt(),
      { name: 'expire_at', type: 'datetime' },
    ],
  },
  {
    name: 'custom_voice_roles',
    engine: 'InnoDB',
    columns: [
      { name: 'id', type: 'char', length: '32', isPrimary: true },
      { name: 'app_id', type: 'varchar', length: '32' },
      { name: 'user_id', type: 'bigint' },
      { name: 'name', type: 'varchar', length: '64' },
      { name: 'custom_name', type: 'varchar', length: '64' },
      { name: 'siliconflow_uri', type: 'varchar', length: '255' },
      { name: 'preview_text', type: 'varchar', length: '255', isNullable: true },
      { name: 'consent', type: 'tinyint', default: 1 },
      { name: 'shared_from_user_id', type: 'bigint', isNullable: true },
      createdAt(),
      updatedAt(),
    ],
  },
  {
    name: 'voice_consents',
    engine: 'InnoDB',
    columns: [
      primaryId(),
      { name: 'app_id', type: 'varchar', length: '32' },
      { name: 'user_id', type: 'bigint' },
      { name: 'consent_type', type: 'varchar', length: '32' },
      { name: 'granted_at', type: 'datetime' },
      { name: 'revoked_at', type: 'datetime', isNullable: true },
      createdAt(),
    ],
  },
  {
    name: 'voice_audit_logs',
    engine: 'InnoDB',
    columns: [
      primaryId(),
      { name: 'app_id', type: 'varchar', length: '32' },
      { name: 'user_id', type: 'bigint' },
      { name: 'action', type: 'varchar', length: '32' },
      { name: 'voice_name', type: 'varchar', length: '64' },
      { name: 'voice_uri', type: 'varchar', length: '255' },
      { name: 'result', type: 'varchar', length: '32' },
      createdAt(),
    ],
  },
  {
    name: 'share_records',
    engine: 'InnoDB',
    columns: [
      primaryId(),
      { name: 'app_id', type: 'varchar', length: '32' },
      { name: 'share_id', type: 'varchar', length: '64' },
      { name: 'from_user_id', type: 'bigint', isNullable: true },
      { name: 'to_user_id', type: 'bigint', isNullable: true },
      { name: 'prompt', type: 'varchar', length: '255', isNullable: true },
      { name: 'voice_uri', type: 'varchar', length: '255', isNullable: true },
      { name: 'voice_id', type: 'varchar', length: '32', isNullable: true },
      createdAt(),
    ],
  },
  {
    name: 'client_logs',
    engine: 'InnoDB',
    columns: [
      primaryId(),
      { name: 'app_id', type: 'varchar', length: '32' },
      { name: 'openid', type: 'varchar', length: '64', isNullable: true },
      { name: 'level', type: 'enum', enum: ['INFO', 'WARN', 'ERROR', 'DEBUG'] },
      { name: 'module', type: 'varchar', length: '64' },
      { name: 'action', type: 'varchar', length: '64' },
      { name: 'context', type: 'json', isNullable: true },
      { name: 'error', type: 'json', isNullable: true },
      { name: 'client_info', type: 'json', isNullable: true },
      createdAt(),
      { name: 'expire_at', type: 'datetime' },
    ],
  },
];

/** 索引与唯一约束。 */
const INDEXES: { table: string; index: TableIndexOptions }[] = [
  { table: 'mini_apps', index: { name: 'uniq_mini_apps_app_id', columnNames: ['app_id'], isUnique: true } },
  {
    table: 'users',
    index: { name: 'uniq_users_app_id_openid', columnNames: ['app_id', 'openid'], isUnique: true },
  },
  {
    table: 'users',
    index: {
      name: 'idx_users_app_id_membership',
      columnNames: ['app_id', 'membership_type', 'membership_expire_date'],
    },
  },
  {
    table: 'system_config',
    index: { name: 'uniq_system_config_app_key', columnNames: ['app_id', 'config_key'], isUnique: true },
  },
  {
    table: 'daily_usage',
    index: {
      name: 'uniq_daily_usage_app_user_date',
      columnNames: ['app_id', 'user_id', 'usage_date'],
      isUnique: true,
    },
  },
  { table: 'redeem_codes', index: { name: 'uniq_redeem_codes_code', columnNames: ['code'], isUnique: true } },
  { table: 'redeem_codes', index: { name: 'idx_redeem_codes_batch_id', columnNames: ['batch_id'] } },
  {
    table: 'redeem_codes',
    index: { name: 'idx_redeem_codes_status_expired', columnNames: ['status', 'expired_at'] },
  },
  {
    table: 'redeem_codes',
    index: { name: 'idx_redeem_codes_redeemed_user', columnNames: ['redeemed_user_id'] },
  },
  {
    table: 'custom_voice_roles',
    index: { name: 'idx_custom_voice_roles_app_user', columnNames: ['app_id', 'user_id'] },
  },
  {
    table: 'voice_consents',
    index: {
      name: 'uniq_voice_consents_app_user_type',
      columnNames: ['app_id', 'user_id', 'consent_type'],
      isUnique: true,
    },
  },
  {
    table: 'share_records',
    index: { name: 'uniq_share_records_app_share', columnNames: ['app_id', 'share_id'], isUnique: true },
  },
  { table: 'client_logs', index: { name: 'idx_client_logs_app_created', columnNames: ['app_id', 'created_at'] } },
  { table: 'client_logs', index: { name: 'idx_client_logs_expire_at', columnNames: ['expire_at'] } },
];

/**
 * 倒序索引：MySQL 8 支持 `created_at DESC` 索引，但 TypeORM 的 TableIndex
 * 不支持列级排序方向，只能手写 SQL。实体侧声明同列元组即可
 * （synchronize:false，不会产生漂移）。
 */
const DESCENDING_INDEX_SQL = [
  'CREATE INDEX `idx_custom_voice_roles_app_user_created` ON `custom_voice_roles` (`app_id`, `user_id`, `created_at` DESC)',
];

export class InitSchema1700000000000 implements MigrationInterface {
  name = 'InitSchema1700000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    for (const table of TABLES) {
      await queryRunner.createTable(new Table(table), true);
    }
    for (const { table, index } of INDEXES) {
      await queryRunner.createIndex(table, new TableIndex(index));
    }
    for (const sql of DESCENDING_INDEX_SQL) {
      await queryRunner.query(sql);
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    for (const table of [...TABLES].reverse()) {
      await queryRunner.dropTable(table.name, true);
    }
  }
}
