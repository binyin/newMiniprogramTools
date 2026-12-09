import { describe, expect, it } from 'vitest';
import { getBusinessDate } from '../common/time/business-day.js';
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
  normalizeLlmProvider,
  pickMaxFutureExpireDate,
  toDate,
} from './migrate-from-tcb.mapper.js';

const APP_ID = 'wx7101ac8682147df6';
const PAST = new Date('2020-01-01T00:00:00.000Z');
const FUTURE = new Date('2099-01-01T00:00:00.000Z');

describe('toDate 日期归一化', () => {
  it('兼容 Date / ISO 字符串 / 数字时间戳 / CloudBase $date', () => {
    expect(toDate(FUTURE)?.toISOString()).toBe(FUTURE.toISOString());
    expect(toDate('2099-01-01T00:00:00.000Z')?.toISOString()).toBe(FUTURE.toISOString());
    expect(toDate(FUTURE.getTime())?.toISOString()).toBe(FUTURE.toISOString());
    expect(toDate({ $date: FUTURE.getTime() })?.toISOString()).toBe(FUTURE.toISOString());
    expect(toDate({ $date: '2099-01-01T00:00:00.000Z' })?.toISOString()).toBe(FUTURE.toISOString());
  });

  it('空值 / 非法值 → null', () => {
    expect(toDate(null)).toBeNull();
    expect(toDate(undefined)).toBeNull();
    expect(toDate('')).toBeNull();
    expect(toDate('not-a-date')).toBeNull();
    expect(toDate({})).toBeNull();
  });
});

describe('pickMaxFutureExpireDate', () => {
  it('返回未来日期中的最大值', () => {
    const later = new Date('2099-06-01T00:00:00.000Z');
    expect(pickMaxFutureExpireDate([PAST, FUTURE, later, null])?.toISOString()).toBe(
      later.toISOString(),
    );
  });

  it('过去的时间不算会员', () => {
    expect(pickMaxFutureExpireDate([PAST, null])).toBeNull();
  });

  it('全空 → null', () => {
    expect(pickMaxFutureExpireDate([null, undefined])).toBeNull();
  });
});

describe('normalizeLlmProvider', () => {
  it('tencent 归一为 deepseek（混元已下线）', () => {
    expect(normalizeLlmProvider('tencent')).toBe('deepseek');
    expect(normalizeLlmProvider('deepseek')).toBe('deepseek');
  });

  it('缺省 → siliconflow，其他值原样', () => {
    expect(normalizeLlmProvider(undefined)).toBe('siliconflow');
    expect(normalizeLlmProvider('')).toBe('siliconflow');
    expect(normalizeLlmProvider('openai')).toBe('openai');
  });
});

describe('mapUser', () => {
  it('兼容旧结构：三种到期日取未来最大值', () => {
    const doc = {
      _openid: 'openid-1',
      membership_type: 1,
      membership_expire_date: PAST,
      standard_membership: { expire_date: FUTURE },
      max_membership: { expire_date: new Date('2099-02-01T00:00:00.000Z') },
      daily_quota: 7,
      daily_quota_date: '2026-12-08',
      received_share_reward_at: '2026-01-01T00:00:00.000Z',
    };
    const row = mapUser(doc, APP_ID);
    expect(row.app_id).toBe(APP_ID);
    expect(row.openid).toBe('openid-1');
    expect(row.membership_type).toBe(1);
    expect(row.membership_expire_date?.toISOString()).toBe('2099-02-01T00:00:00.000Z');
    expect(row.daily_quota).toBe(7);
    expect(row.daily_quota_date).toBe('2026-12-08');
    expect(row.received_share_reward_at?.toISOString()).toBe('2026-01-01T00:00:00.000Z');
  });

  it('到期日全在过去 → 过期会员，type 0 / expire null', () => {
    const row = mapUser(
      { _openid: 'openid-2', membership_type: 1, membership_expire_date: PAST, daily_quota: 3 },
      APP_ID,
    );
    expect(row.membership_type).toBe(0);
    expect(row.membership_expire_date).toBeNull();
  });

  it('daily_quota 非数字 → 0；daily_quota_date 为 Date 时按北京时间取业务日', () => {
    const doc = { _openid: 'openid-3', daily_quota: 'abc', daily_quota_date: new Date('2026-12-07T16:00:00.000Z') };
    const row = mapUser(doc, APP_ID);
    expect(row.daily_quota).toBe(0);
    expect(row.daily_quota_date).toBe(getBusinessDate(new Date('2026-12-07T16:00:00.000Z')));
  });
});

describe('mapSystemConfig', () => {
  it('默认使用 key，非字符串 value 转字符串', () => {
    expect(mapSystemConfig({ key: 'default_daily_quota', value: 5 }, APP_ID)).toEqual({
      app_id: APP_ID,
      config_key: 'default_daily_quota',
      config_value: '5',
    });
    expect(mapSystemConfig({ key: 'enable_share', value: false }, APP_ID).config_value).toBe('false');
  });

  it('对象 value 不抛异常', () => {
    const row = mapSystemConfig({ key: 'some_object', value: { a: 1 } }, APP_ID);
    expect(typeof row.config_value).toBe('string');
  });

  it('key 缺省时回退 config_key', () => {
    expect(mapSystemConfig({ config_key: 'legacy_key', value: 'v' }, APP_ID).config_key).toBe(
      'legacy_key',
    );
  });

  it('llm_provider 的 tencent 值归一为 deepseek', () => {
    expect(mapSystemConfig({ key: 'llm_provider', value: 'tencent' }, APP_ID).config_value).toBe(
      'deepseek',
    );
  });
});

describe('mapRedeemCode', () => {
  it('redeemed_openid 通过映射转成 redeemed_user_id', () => {
    const docs = new Map([['openid-1', 42]]);
    const row = mapRedeemCode(
      {
        code: 'A12345678901',
        instance_id: 'A1',
        check_digit: '01',
        batch_id: 'batch_1_abcd',
        type: 'YEAR',
        status: 1,
        expired_at: { $date: FUTURE.getTime() },
        redeemed_at: '2098-01-01T00:00:00.000Z',
        redeemed_openid: 'openid-1',
      },
      APP_ID,
      docs,
    );
    expect(row.code).toBe('A12345678901');
    expect(row.type).toBe('YEAR');
    expect(row.status).toBe(1);
    expect(row.expired_at.toISOString()).toBe(FUTURE.toISOString());
    expect(row.redeemed_at?.toISOString()).toBe('2098-01-01T00:00:00.000Z');
    expect(row.redeemed_user_id).toBe(42);
  });

  it('映射不到 openid → redeemed_user_id 为 null', () => {
    const row = mapRedeemCode({ code: 'A12345678901', redeemed_openid: 'unknown' }, APP_ID);
    expect(row.redeemed_user_id).toBeNull();
  });
});

describe('mapCustomVoiceRole', () => {
  it('__consent_record__ 转成 voice_consents 一行且不产出角色', () => {
    const result = mapCustomVoiceRole(
      {
        _id: 'consent-doc-id',
        _openid: 'openid-1',
        name: '__consent_record__',
        created_at: '2026-05-01T00:00:00.000Z',
      },
      APP_ID,
      new Map([['openid-1', 7]]),
    );
    expect(result.row).toBeNull();
    expect(result.consent).not.toBeNull();
    expect(result.consent?.user_id).toBe(7);
    expect(result.consent?.consent_type).toBe('voice_clone');
    expect(result.consent?.granted_at.toISOString()).toBe('2026-05-01T00:00:00.000Z');
  });

  it('普通角色映射字段且 consent 为 null', () => {
    const result = mapCustomVoiceRole(
      {
        _id: '0123456789abcdef0123456789abcdef',
        _openid: 'openid-1',
        name: '小明',
        custom_name: 'o123_abcdef',
        siliconflow_uri: 'speech:voice:x',
        preview_text: '你好',
        consent: true,
        created_at: '2026-05-02T00:00:00.000Z',
      },
      APP_ID,
      new Map([['openid-1', 7]]),
    );
    expect(result.consent).toBeNull();
    expect(result.row).toMatchObject({
      id: '0123456789abcdef0123456789abcdef',
      app_id: APP_ID,
      user_id: 7,
      name: '小明',
      custom_name: 'o123_abcdef',
      siliconflow_uri: 'speech:voice:x',
      preview_text: '你好',
      consent: 1,
    });
    expect(result.row?.created_at.toISOString()).toBe('2026-05-02T00:00:00.000Z');
  });

  it('openid 映射不到 → 角色与授权都跳过', () => {
    const result = mapCustomVoiceRole({ _id: 'x', _openid: 'unknown', name: 'n' }, APP_ID, new Map());
    expect(result.row).toBeNull();
    expect(result.consent).toBeNull();
  });
});

describe('其余集合映射', () => {
  it('mapDailyUsage 把明细 created_at 转成 createdAt ISO', () => {
    const row = mapDailyUsage(
      {
        _openid: 'openid-1',
        date: '2026-12-08',
        story_count: 2,
        usage_details: [{ prompt: '小猫', created_at: '2026-12-08T03:04:05.000Z' }],
        created_at: '2026-12-08T00:00:00.000Z',
      },
      APP_ID,
      new Map([['openid-1', 9]]),
    );
    expect(row?.user_id).toBe(9);
    expect(row?.usage_date).toBe('2026-12-08');
    expect(row?.story_count).toBe(2);
    expect(row?.usage_details).toEqual([{ prompt: '小猫', createdAt: '2026-12-08T03:04:05.000Z' }]);
  });

  it('mapShareRecord 用 _id 作为 share_id', () => {
    const row = mapShareRecord(
      {
        _id: 'share-1',
        from_openid: 'openid-1',
        to_openid: 'openid-2',
        prompt: '故事',
        voice_uri: 'uri',
        voice_id: '0123456789abcdef0123456789abcdef',
        created_at: '2026-12-08T00:00:00.000Z',
      },
      APP_ID,
      new Map([
        ['openid-1', 1],
        ['openid-2', 2],
      ]),
    );
    expect(row?.share_id).toBe('share-1');
    expect(row?.from_user_id).toBe(1);
    expect(row?.to_user_id).toBe(2);
    expect(row?.voice_id).toBe('0123456789abcdef0123456789abcdef');
  });

  it('mapMembershipHistory 无 from_expire_date，用户缺失返回 null', () => {
    const row = mapMembershipHistory(
      {
        _openid: 'openid-1',
        action: 'redeem',
        to_expire_date: '2099-01-01T00:00:00.000Z',
        code: 'A12345678901',
        operator: 'system',
        created_at: '2026-12-08T00:00:00.000Z',
      },
      APP_ID,
      new Map([['openid-1', 3]]),
    );
    expect(row?.user_id).toBe(3);
    expect(row?.from_expire_date).toBeNull();
    expect(row?.to_expire_date?.toISOString()).toBe('2099-01-01T00:00:00.000Z');
    expect(mapMembershipHistory({ _openid: 'x' }, APP_ID, new Map())).toBeNull();
  });

  it('mapCodeAuditLog 使用 timestamp/server_time 而不是 created_at', () => {
    const row = mapCodeAuditLog(
      {
        code_prefix: 'A123',
        code_full: 'A12345678901',
        openid: 'openid-1',
        ip: '1.2.3.4',
        user_agent: 'ua',
        result: 'success',
        reason: '',
        timestamp: '2026-12-08T01:02:03.000Z',
        created_at: '2020-01-01T00:00:00.000Z',
        expire_at: '2027-12-08T01:02:03.000Z',
      },
      APP_ID,
      new Map([['openid-1', 4]]),
    );
    expect(row?.user_id).toBe(4);
    expect(row?.created_at.toISOString()).toBe('2026-12-08T01:02:03.000Z');
    expect(row?.expire_at.toISOString()).toBe('2027-12-08T01:02:03.000Z');
  });

  it('mapVoiceAuditLog 映射基础字段', () => {
    const row = mapVoiceAuditLog(
      {
        _openid: 'openid-1',
        action: 'create',
        voice_name: '小明',
        voice_uri: 'uri',
        result: 'success',
        created_at: '2026-12-08T00:00:00.000Z',
      },
      APP_ID,
      new Map([['openid-1', 5]]),
    );
    expect(row).toMatchObject({ app_id: APP_ID, user_id: 5, action: 'create', voice_name: '小明' });
  });

  it('mapClientLog 归一 level 与 openid 字段', () => {
    const row = mapClientLog(
      {
        openid: 'openid-1',
        level: 'warn',
        module: 'story',
        action: 'generate',
        context: { a: 1 },
        error: null,
        client_info: { platform: 'ios' },
        created_at: '2026-12-08T00:00:00.000Z',
        expire_at: '2027-01-07T00:00:00.000Z',
      },
      APP_ID,
    );
    expect(row.openid).toBe('openid-1');
    expect(row.level).toBe('WARN');
    expect(row.context).toEqual({ a: 1 });
  });
});
