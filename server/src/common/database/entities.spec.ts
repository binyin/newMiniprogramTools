import { getMetadataArgsStorage } from 'typeorm';
import { describe, expect, it } from 'vitest';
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

/** 索引的列名口径（snake_case）与唯一性。 */
interface IndexShape {
  columns: string[];
  unique: boolean;
}

/**
 * 取实体上的索引元数据，并把属性名换算成数据库列名。
 *
 * 实体属性是 camelCase、列名是 snake_case，索引声明用的是属性名，
 * 断言必须落在列名口径上，否则测不出"列名写错"这类错误。
 */
function indexesOf(target: Function): IndexShape[] {
  const storage = getMetadataArgsStorage();
  const columnNameByProperty = new Map(
    storage
      .filterColumns(target)
      .map((column) => [column.propertyName, column.options.name ?? column.propertyName]),
  );
  return storage.filterIndices(target).map((index) => ({
    columns: (index.columns as string[]).map((property) => columnNameByProperty.get(property) ?? property),
    unique: index.unique === true,
  }));
}

/** 取实体上的列元数据。 */
function columnsOf(target: Function): ReturnType<typeof getMetadataArgsStorage>['columns'] {
  return getMetadataArgsStorage().filterColumns(target);
}

describe('CustomVoiceRole 主键', () => {
  it('是 char(32) 而不是自增数字', () => {
    const columns = columnsOf(CustomVoiceRole);
    const primary = columns.find((column) => column.options.primary === true);

    expect(primary?.propertyName).toBe('id');
    expect(primary?.options.type).toBe('char');
    expect(primary?.options.length).toBe(32);
    // 自增主键会进 generations 注册表；这里必须没有
    expect(getMetadataArgsStorage().generations.some((item) => item.target === CustomVoiceRole)).toBe(false);
  });
});

describe('users 索引', () => {
  it('存在 UNIQUE (app_id, openid)', () => {
    expect(indexesOf(User)).toContainEqual({ columns: ['app_id', 'openid'], unique: true });
  });

  it('存在 INDEX (app_id, membership_type, membership_expire_date)', () => {
    expect(indexesOf(User)).toContainEqual({
      columns: ['app_id', 'membership_type', 'membership_expire_date'],
      unique: false,
    });
  });
});

describe('system_config 索引', () => {
  it('存在 UNIQUE (app_id, config_key)', () => {
    expect(indexesOf(SystemConfig)).toContainEqual({ columns: ['app_id', 'config_key'], unique: true });
  });
});

describe('daily_usage 索引', () => {
  it('存在 UNIQUE (app_id, user_id, usage_date)', () => {
    expect(indexesOf(DailyUsage)).toContainEqual({
      columns: ['app_id', 'user_id', 'usage_date'],
      unique: true,
    });
  });
});

describe('redeem_codes 索引', () => {
  it('存在 UNIQUE (code)', () => {
    expect(indexesOf(RedeemCode)).toContainEqual({ columns: ['code'], unique: true });
  });

  it('存在 INDEX (batch_id)', () => {
    expect(indexesOf(RedeemCode)).toContainEqual({ columns: ['batch_id'], unique: false });
  });

  it('存在 INDEX (status, expired_at)', () => {
    expect(indexesOf(RedeemCode)).toContainEqual({ columns: ['status', 'expired_at'], unique: false });
  });

  it('存在 INDEX (redeemed_user_id)', () => {
    expect(indexesOf(RedeemCode)).toContainEqual({ columns: ['redeemed_user_id'], unique: false });
  });
});

describe('custom_voice_roles 索引', () => {
  it('存在 INDEX (app_id, user_id)', () => {
    expect(indexesOf(CustomVoiceRole)).toContainEqual({ columns: ['app_id', 'user_id'], unique: false });
  });

  it('存在 INDEX (app_id, user_id, created_at)', () => {
    expect(indexesOf(CustomVoiceRole)).toContainEqual({
      columns: ['app_id', 'user_id', 'created_at'],
      unique: false,
    });
  });
});

describe('voice_consents 索引', () => {
  it('存在 UNIQUE (app_id, user_id, consent_type)', () => {
    expect(indexesOf(VoiceConsent)).toContainEqual({
      columns: ['app_id', 'user_id', 'consent_type'],
      unique: true,
    });
  });
});

describe('share_records 索引', () => {
  it('存在 UNIQUE (app_id, share_id)', () => {
    expect(indexesOf(ShareRecord)).toContainEqual({ columns: ['app_id', 'share_id'], unique: true });
  });
});

describe('client_logs 索引', () => {
  it('存在 INDEX (app_id, created_at)', () => {
    expect(indexesOf(ClientLog)).toContainEqual({ columns: ['app_id', 'created_at'], unique: false });
  });

  it('存在 INDEX (expire_at)', () => {
    expect(indexesOf(ClientLog)).toContainEqual({ columns: ['expire_at'], unique: false });
  });
});

describe('其余实体的表名与列名', () => {
  it('表名都是 snake_case 复数，与 migration 一致', () => {
    const storage = getMetadataArgsStorage();
    // 注册顺序取决于 import 顺序，不是契约；按名字排序后比较
    const tableNames = storage.tables
      .map((table) => table.name)
      .filter((name): name is string => name !== undefined)
      .sort((a, b) => a.localeCompare(b));

    expect(tableNames).toEqual([
      'client_logs',
      'code_audit_logs',
      'custom_voice_roles',
      'daily_usage',
      'membership_history',
      'mini_apps',
      'redeem_codes',
      'share_records',
      'system_config',
      'users',
      'voice_audit_logs',
      'voice_consents',
    ]);
  });

  it('varchar 列都显式写了 length', () => {
    const storage = getMetadataArgsStorage();
    const varcharColumns = storage.columns.filter((column) => column.options.type === 'varchar');

    expect(varcharColumns.length).toBeGreaterThan(0);
    for (const column of varcharColumns) {
      const owner = typeof column.target === 'function' ? column.target.name : column.target;
      expect(column.options.length, `${owner}.${column.propertyName}`).toBeTypeOf('number');
    }
  });

  it('12 个实体都有 created_at，且只有 4 张表有 updated_at', () => {
    const storage = getMetadataArgsStorage();
    const createdAtTables = storage.tables.filter((table) =>
      storage.filterColumns(table.target).some((column) => column.mode === 'createDate'),
    );
    const updatedAtTables = storage.tables.filter((table) =>
      storage.filterColumns(table.target).some((column) => column.mode === 'updateDate'),
    );

    expect(createdAtTables).toHaveLength(12);
    expect(
      updatedAtTables
        .map((table) => table.name)
        .filter((name): name is string => name !== undefined)
        .sort((a, b) => a.localeCompare(b)),
    ).toEqual([
      'custom_voice_roles',
      'daily_usage',
      'mini_apps',
      'users',
    ]);
  });

  it('实体声明的列名与 spec §6 一致（抽样）', () => {
    const columnNames = (target: Function): string[] =>
      columnsOf(target).map((column) => column.options.name ?? column.propertyName);

    expect(columnNames(MiniApp)).toEqual([
      'id',
      'app_id',
      'name',
      'app_secret_enc',
      'enabled',
      'created_at',
      'updated_at',
    ]);
    expect(columnNames(MembershipHistory)).toEqual([
      'id',
      'app_id',
      'user_id',
      'action',
      'from_expire_date',
      'to_expire_date',
      'code',
      'operator',
      'created_at',
    ]);
    expect(columnNames(CodeAuditLog)).toEqual([
      'id',
      'app_id',
      'code_prefix',
      'code_full',
      'user_id',
      'ip',
      'user_agent',
      'result',
      'reason',
      'created_at',
      'expire_at',
    ]);
    expect(columnNames(VoiceAuditLog)).toEqual([
      'id',
      'app_id',
      'user_id',
      'action',
      'voice_name',
      'voice_uri',
      'result',
      'created_at',
    ]);
  });
});
