import { createHash } from 'node:crypto';
import type { BadRequestException, ForbiddenException, HttpException, NotFoundException } from '@nestjs/common';
import type { Repository } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '../../common/decorators/auth-user.js';
import type { StructuredLogger } from '../../common/logger/structured-logger.js';
import type { ConfigService } from '../config/config.service.js';
import { User } from '../users/entities/user.entity.js';
import { CustomVoiceRole } from './entities/custom-voice-role.entity.js';
import { VoiceAuditLog } from './entities/voice-audit-log.entity.js';
import { VoiceConsent } from './entities/voice-consent.entity.js';
import type { SiliconflowVoiceService } from './siliconflow-voice.service.js';
import { VoicesService, type AudioFile } from './voices.service.js';

const APP_ID = 'wx_test_app';
const OPENID = 'oWK9j3cRlgAexr-LDkOxU9p97ey4';
const HEX32 = /^[a-f0-9]{32}$/i;

function makeAuthUser(overrides: Partial<AuthUser> = {}): AuthUser {
  return {
    id: 7,
    appId: APP_ID,
    openid: OPENID,
    membershipType: 0,
    membershipExpireDate: null,
    dailyQuota: 5,
    ...overrides,
  };
}

function makeAudio(): AudioFile {
  return { buffer: Buffer.from('mp3-bytes'), originalname: 'a.mp3', size: 9 };
}

function md5Prefix(text: string): string {
  return createHash('md5').update(text).digest('hex').substring(0, 6);
}

/** 通用假仓储：方法全部 vi.fn，默认返回空结果。 */
function fakeRepo<T>() {
  return {
    find: vi.fn(async () => [] as T[]),
    count: vi.fn(async (_options?: unknown) => 0),
    findOne: vi.fn(async () => null as T | null),
    save: vi.fn(async (entity: T) => entity),
    create: vi.fn((data: Partial<T>) => data as T),
    insert: vi.fn(async (_data: Partial<T>) => ({ identifiers: [] })),
    delete: vi.fn(async () => ({ affected: 1, raw: {} })),
  };
}

function silentLogger(): StructuredLogger & { warn: ReturnType<typeof vi.fn> } {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  } as unknown as StructuredLogger & { warn: ReturnType<typeof vi.fn> };
}

function build(options: { config?: Record<string, unknown> } = {}) {
  const roles = fakeRepo<CustomVoiceRole>();
  const consents = fakeRepo<VoiceConsent>();
  const audits = fakeRepo<VoiceAuditLog>();
  const users = fakeRepo<User>();
  const config = {
    getValue: vi.fn(async (_appId: string, key: string) => options.config?.[key] ?? null),
  } as unknown as ConfigService;
  const siliconflow = {
    uploadVoice: vi.fn(),
    deleteVoice: vi.fn(async () => undefined),
  };
  const logger = silentLogger();
  const service = new VoicesService(
    roles as unknown as Repository<CustomVoiceRole>,
    consents as unknown as Repository<VoiceConsent>,
    audits as unknown as Repository<VoiceAuditLog>,
    users as unknown as Repository<User>,
    config,
    siliconflow as unknown as SiliconflowVoiceService,
    logger,
  );
  return { service, roles, consents, audits, users, config, siliconflow, logger };
}

/** 捕获一次调用的异常。 */
async function capture(fn: () => Promise<unknown>): Promise<unknown> {
  try {
    await fn();
  } catch (error) {
    return error;
  }
  throw new Error('预期抛出异常，但没有');
}

describe('VoicesService.upload', () => {
  it('生成 32 hex id、customName 为 openid 前缀_md5 前 6、返回扁平字段', async () => {
    const { service, roles, siliconflow } = build();
    roles.count.mockResolvedValue(0);
    siliconflow.uploadVoice.mockResolvedValue({ uri: 'sf://voice-1' });

    const result = await service.upload(makeAuthUser(), makeAudio(), '贝塔11', '你好世界');

    expect(result.voiceUri).toBe('sf://voice-1');
    expect(result.id).toMatch(HEX32);
    expect(result.name).toBe('贝塔11');
    expect(result.preview_text).toBe('你好世界');
    const saved = roles.create.mock.calls[0][0] as Partial<CustomVoiceRole>;
    expect(saved.id).toBe(result.id);
    expect(saved.customName).toBe(`${OPENID.substring(0, 10)}_${md5Prefix('贝塔11')}`);
    expect(saved.siliconflowUri).toBe('sf://voice-1');
    expect(saved.userId).toBe(7);
    expect(saved.appId).toBe(APP_ID);
  });

  it('name 先 trim 再校验与落库', async () => {
    const { service, roles, siliconflow } = build();
    roles.count.mockResolvedValue(0);
    siliconflow.uploadVoice.mockResolvedValue({ uri: 'sf://voice-1' });

    const result = await service.upload(makeAuthUser(), makeAudio(), '  贝塔  ', 'hi');

    expect(result.name).toBe('贝塔');
    const saved = roles.create.mock.calls[0][0] as Partial<CustomVoiceRole>;
    expect(saved.name).toBe('贝塔');
  });

  it('空/空白 name → 400 请输入角色名称', async () => {
    const { service } = build();
    const error = await capture(() => service.upload(makeAuthUser(), makeAudio(), '   ', 'hi'));
    expect((error as BadRequestException).getStatus()).toBe(400);
    expect((error as BadRequestException).getResponse()).toMatchObject({
      code: -1,
      error: '请输入角色名称',
    });
  });

  it('9 个汉字 → 400 角色名称最多8个汉字', async () => {
    const { service } = build();
    const error = await capture(() =>
      service.upload(makeAuthUser(), makeAudio(), '一二三四五六七八九', 'hi'),
    );
    expect((error as BadRequestException).getResponse()).toMatchObject({
      code: -1,
      error: '角色名称最多8个汉字',
    });
  });

  it('21 个英文字符 → 400 角色名称最多20个字符', async () => {
    const { service } = build();
    const error = await capture(() =>
      service.upload(makeAuthUser(), makeAudio(), 'a'.repeat(21), 'hi'),
    );
    expect((error as BadRequestException).getResponse()).toMatchObject({
      code: -1,
      error: '角色名称最多20个字符',
    });
  });

  it('角色数达上限 → 403 已达到角色数量上限，且不调用硅基流动', async () => {
    const { service, roles, siliconflow } = build({ config: { custom_role_limit: 5 } });
    roles.count.mockResolvedValue(5);

    const error = await capture(() => service.upload(makeAuthUser(), makeAudio(), '贝塔', 'hi'));

    expect((error as ForbiddenException).getStatus()).toBe(403);
    expect((error as ForbiddenException).getResponse()).toMatchObject({
      code: -1,
      error: '已达到角色数量上限',
    });
    expect(siliconflow.uploadVoice).not.toHaveBeenCalled();
  });

  it('硅基流动失败 → 502 且透传上游 message', async () => {
    const { service, roles, siliconflow } = build();
    roles.count.mockResolvedValue(0);
    siliconflow.uploadVoice.mockRejectedValue(new Error('上传失败: 音频不合格'));

    const error = await capture(() => service.upload(makeAuthUser(), makeAudio(), '贝塔', 'hi'));

    expect((error as HttpException).getStatus()).toBe(502);
    expect((error as HttpException).getResponse()).toMatchObject({
      code: -1,
      error: '上传失败: 音频不合格',
    });
    expect(roles.save).not.toHaveBeenCalled();
  });

  it('落库失败 → 尽力删除已上传音色并抛错', async () => {
    const { service, roles, siliconflow } = build();
    roles.count.mockResolvedValue(0);
    siliconflow.uploadVoice.mockResolvedValue({ uri: 'sf://voice-1' });
    roles.save.mockRejectedValue(new Error('db down'));

    const error = await capture(() => service.upload(makeAuthUser(), makeAudio(), '贝塔', 'hi'));

    expect((error as Error).message).toBe('db down');
    expect(siliconflow.deleteVoice).toHaveBeenCalledWith('sf://voice-1');
  });

  it('写审计 action=uploadVoice、result=success；审计失败只 warn 不阻断', async () => {
    const { service, roles, audits, siliconflow, logger } = build();
    roles.count.mockResolvedValue(0);
    siliconflow.uploadVoice.mockResolvedValue({ uri: 'sf://voice-1' });

    const result = await service.upload(makeAuthUser(), makeAudio(), '贝塔', 'hi');
    expect(result.voiceUri).toBe('sf://voice-1');
    const audit = audits.insert.mock.calls[0][0] as Partial<VoiceAuditLog>;
    expect(audit).toMatchObject({
      action: 'uploadVoice',
      result: 'success',
      voiceName: '贝塔',
      voiceUri: 'sf://voice-1',
      userId: 7,
    });

    audits.insert.mockRejectedValue(new Error('audit down'));
    await expect(service.upload(makeAuthUser(), makeAudio(), '贝塔', 'hi')).resolves.toBeDefined();
    expect(logger.warn).toHaveBeenCalled();
  });
});

describe('VoicesService.list', () => {
  it('ids 全部匹配 32 hex、created_at 为 ISO、current/limit 正确、DESC 排序', async () => {
    const { service, roles } = build();
    const createdAt = new Date('2026-01-02T03:04:05.000Z');
    roles.find.mockResolvedValue([
      { id: 'a'.repeat(32), name: '一', siliconflowUri: 'sf://1', createdAt } as CustomVoiceRole,
      { id: 'b'.repeat(32), name: '二', siliconflowUri: 'sf://2', createdAt } as CustomVoiceRole,
    ]);

    const result = await service.list(makeAuthUser());

    expect(result.voices).toHaveLength(2);
    expect(result.current).toBe(2);
    expect(result.limit).toBe(5);
    for (const voice of result.voices) expect(voice.id).toMatch(HEX32);
    expect(result.voices[0].created_at).toBe(createdAt.toISOString());
    expect(roles.find).toHaveBeenCalledWith(
      expect.objectContaining({ where: { appId: APP_ID, userId: 7 }, order: { createdAt: 'DESC' } }),
    );
  });

  it('不读取 voice_consents（独立表，不污染角色列表）', async () => {
    const { service, consents } = build();
    await service.list(makeAuthUser());
    expect(consents.find).not.toHaveBeenCalled();
    expect(consents.count).not.toHaveBeenCalled();
  });

  it('limit 配置合法时用配置值', async () => {
    const { service } = build({ config: { custom_role_limit: 12 } });
    const result = await service.list(makeAuthUser());
    expect(result.limit).toBe(12);
  });
});

describe('VoicesService.hasConsent', () => {
  it('查 voice_consents 且 revoked_at IS NULL，不查 custom_voice_roles', async () => {
    const { service, consents, roles } = build();
    consents.count.mockResolvedValue(1);

    const result = await service.hasConsent(makeAuthUser());

    expect(result).toBe(true);
    expect(roles.count).not.toHaveBeenCalled();
    const criteria = consents.count.mock.calls[0][0] as {
      where: { appId: string; userId: number; revokedAt: unknown };
    };
    expect(criteria.where).toMatchObject({ appId: APP_ID, userId: 7 });
    expect(criteria.where.revokedAt).toBeDefined();
  });

  it('无活跃授权 → false', async () => {
    const { service, consents } = build();
    consents.count.mockResolvedValue(0);
    await expect(service.hasConsent(makeAuthUser())).resolves.toBe(false);
  });
});

describe('VoicesService.recordConsent', () => {
  it('首次同意写新行并返回 grantedAt', async () => {
    const { service, consents } = build();
    consents.findOne.mockResolvedValue(null);

    const result = await service.recordConsent(makeAuthUser(), 'voice_clone');

    expect(typeof result.grantedAt).toBe('string');
    expect(Number.isNaN(Date.parse(result.grantedAt))).toBe(false);
    const created = consents.create.mock.calls[0][0] as Partial<VoiceConsent>;
    expect(created).toMatchObject({ appId: APP_ID, userId: 7, consentType: 'voice_clone' });
  });

  it('已存在活跃行 → 返回原 grantedAt，不重复写', async () => {
    const { service, consents } = build();
    const grantedAt = new Date('2026-02-01T00:00:00.000Z');
    consents.findOne.mockResolvedValue({ grantedAt, revokedAt: null } as VoiceConsent);

    const result = await service.recordConsent(makeAuthUser(), 'voice_clone');

    expect(result.grantedAt).toBe(grantedAt.toISOString());
    expect(consents.save).not.toHaveBeenCalled();
  });

  it('已撤销行 → 复活并刷新 grantedAt', async () => {
    const { service, consents } = build();
    const old = new Date('2026-01-01T00:00:00.000Z');
    const revoked = { grantedAt: old, revokedAt: new Date('2026-01-05T00:00:00.000Z') } as VoiceConsent;
    consents.findOne.mockResolvedValue(revoked);

    const result = await service.recordConsent(makeAuthUser(), 'voice_clone');

    expect(consents.save).toHaveBeenCalled();
    expect(revoked.revokedAt).toBeNull();
    expect(new Date(result.grantedAt).getTime()).toBeGreaterThan(old.getTime());
  });

  it('缺 consentType → 400 参数缺失', async () => {
    const { service } = build();
    const error = await capture(() => service.recordConsent(makeAuthUser(), ''));
    expect((error as BadRequestException).getStatus()).toBe(400);
    expect((error as BadRequestException).getResponse()).toMatchObject({
      code: -1,
      error: '参数缺失',
    });
  });

  it('DB 按秒截断 datetime → 首次与重复调用的 grantedAt 完全一致（R152 幂等）', async () => {
    const { service, consents } = build();
    // 模拟 MySQL `datetime` 列（秒级，无小数秒）：save 时把 grantedAt 截断到整秒再落库
    let stored: VoiceConsent | null = null;
    consents.findOne.mockImplementation(async () => stored);
    consents.save.mockImplementation(async (entity: VoiceConsent) => {
      entity.grantedAt = new Date(Math.floor(entity.grantedAt.getTime() / 1000) * 1000);
      stored = entity;
      return entity;
    });

    const first = await service.recordConsent(makeAuthUser(), 'voice_clone');
    const second = await service.recordConsent(makeAuthUser(), 'voice_clone');

    // 持久化真值（整秒）而非内存时间（带毫秒）
    expect(first.grantedAt).toMatch(/\.000Z$/);
    expect(second.grantedAt).toBe(first.grantedAt);
  });
});

describe('VoicesService.remove', () => {
  it('非本人音色 → 404 音色不存在', async () => {
    const { service, roles } = build();
    roles.findOne.mockResolvedValue(null);

    const error = await capture(() => service.remove(makeAuthUser(), 'a'.repeat(32)));

    expect((error as NotFoundException).getStatus()).toBe(404);
    expect((error as NotFoundException).getResponse()).toMatchObject({
      code: -3,
      error: '音色不存在',
    });
  });

  it('成功 → 调硅基流动删除、删库、写审计 action=deleteVoice', async () => {
    const { service, roles, audits, siliconflow } = build();
    const role = {
      id: 'a'.repeat(32),
      name: '贝塔',
      siliconflowUri: 'sf://voice-1',
    } as CustomVoiceRole;
    roles.findOne.mockResolvedValue(role);

    await service.remove(makeAuthUser(), role.id);

    expect(siliconflow.deleteVoice).toHaveBeenCalledWith('sf://voice-1');
    expect(roles.delete).toHaveBeenCalled();
    const audit = audits.insert.mock.calls[0][0] as Partial<VoiceAuditLog>;
    expect(audit).toMatchObject({ action: 'deleteVoice', result: 'success', voiceUri: 'sf://voice-1' });
  });
});

describe('VoicesService.resolveShared', () => {
  it('voiceId 格式非法 → 400 voiceId 格式错误', async () => {
    const { service } = build();
    const error = await capture(() => service.resolveShared(makeAuthUser(), 'abc', OPENID));
    expect((error as BadRequestException).getStatus()).toBe(400);
    expect((error as BadRequestException).getResponse()).toMatchObject({
      code: -1,
      error: 'voiceId 格式错误',
    });
  });

  it('缺 fromOpenid → 400 参数缺失', async () => {
    const { service } = build();
    const error = await capture(() => service.resolveShared(makeAuthUser(), 'a'.repeat(32), ''));
    expect((error as BadRequestException).getResponse()).toMatchObject({
      code: -1,
      error: '参数缺失',
    });
  });

  it('fromOpenid 无对应用户 → 404（不得 500）', async () => {
    const { service, users } = build();
    users.findOne.mockResolvedValue(null);
    const error = await capture(() => service.resolveShared(makeAuthUser(), 'a'.repeat(32), 'other'));
    expect((error as NotFoundException).getStatus()).toBe(404);
    expect((error as NotFoundException).getResponse()).toMatchObject({
      code: -3,
      error: '音色不存在',
    });
  });

  it('音色不属于 fromOpenid → 404', async () => {
    const { service, users, roles } = build();
    users.findOne.mockResolvedValue({ id: 9 } as User);
    roles.findOne.mockResolvedValue(null);
    const error = await capture(() =>
      service.resolveShared(makeAuthUser(), 'a'.repeat(32), 'other'),
    );
    expect((error as NotFoundException).getStatus()).toBe(404);
    expect(roles.findOne).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'a'.repeat(32), appId: APP_ID, userId: 9 } }),
    );
  });

  it('命中 → 返回 name/voiceUri', async () => {
    const { service, users, roles } = build();
    users.findOne.mockResolvedValue({ id: 9 } as User);
    roles.findOne.mockResolvedValue({ name: '贝塔', siliconflowUri: 'sf://1' } as CustomVoiceRole);

    const result = await service.resolveShared(makeAuthUser(), 'a'.repeat(32), 'other');

    expect(result).toEqual({ name: '贝塔', voiceUri: 'sf://1' });
  });
});
