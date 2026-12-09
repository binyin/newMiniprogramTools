import { createHash, randomBytes } from 'node:crypto';
import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, type Repository } from 'typeorm';
import type { AuthUser } from '../../common/decorators/auth-user.js';
import { ApiErrorCode, buildApiError } from '../../common/dto/api-error.js';
import { StructuredLogger } from '../../common/logger/structured-logger.js';
import { ConfigService } from '../config/config.service.js';
import { User } from '../users/entities/user.entity.js';
import { CustomVoiceRole } from './entities/custom-voice-role.entity.js';
import { VoiceAuditLog } from './entities/voice-audit-log.entity.js';
import { VoiceConsent } from './entities/voice-consent.entity.js';
import { SiliconflowVoiceService } from './siliconflow-voice.service.js';

/** 配置键：自定义角色数量上限。 */
const ROLE_LIMIT_CONFIG_KEY = 'custom_role_limit';

/** 兜底：角色数量上限（与现状 DEFAULT_CUSTOM_ROLE_LIMIT 一致）。 */
const DEFAULT_ROLE_LIMIT = 5;

/** 角色名中文上限。 */
const NAME_MAX_CHINESE = 8;

/** 角色名英文/数字上限。 */
const NAME_MAX_ASCII = 20;

/** 中文检测（沿用现状 `/[\u4e00-\u9fa5]/`）。 */
const CHINESE_PATTERN = /[\u4e00-\u9fa5]/;

/** 硅基流动 customName 里 openid 前缀长度。 */
const OPENID_PREFIX_LENGTH = 10;

/** customName 里 name 的 MD5 前缀长度。 */
const NAME_HASH_LENGTH = 6;

/** consentType 最大长度（对应 `voice_consents.consent_type` varchar(32)）。 */
const MAX_CONSENT_TYPE_LENGTH = 32;

/** voiceId 契约：32 位十六进制。 */
const VOICE_ID_PATTERN = /^[a-f0-9]{32}$/i;

/** 审计动作标识（R94）。 */
const AUDIT_ACTION_UPLOAD = 'uploadVoice';
const AUDIT_ACTION_DELETE = 'deleteVoice';
const AUDIT_RESULT_SUCCESS = 'success';

/** 统一文案。 */
const MSG_VOICE_NOT_FOUND = '音色不存在';
const MSG_PARAM_MISSING = '参数缺失';
const MSG_INVALID_VOICE_ID = 'voiceId 格式错误';
const MSG_ROLE_LIMIT = '已达到角色数量上限';
const MSG_NAME_REQUIRED = '请输入角色名称';

/** 返回给客户端的音色项（R95）。 */
export interface VoiceItem {
  id: string;
  name: string;
  siliconflow_uri: string;
  created_at: string;
}

/** 列表结果。 */
export interface VoiceListResult {
  voices: VoiceItem[];
  current: number;
  limit: number;
}

/** 上传结果。 */
export interface VoiceUploadResult {
  voiceUri: string;
  id: string;
  name: string;
  preview_text: string;
}

/** 分享解析结果。 */
export interface SharedVoiceResult {
  name: string;
  voiceUri: string;
}

/** 同意记录结果。 */
export interface ConsentResult {
  grantedAt: string;
}

/** 上传音频（不使用 Express.Multer.File —— 未安装 @types/multer）。 */
export interface AudioFile {
  buffer: Buffer;
  originalname: string;
  size: number;
}

/**
 * 自定义音色服务：CRUD / 声纹同意 / 分享解析。
 *
 * 角色与同意记录分表：角色列表与配额只数 `custom_voice_roles`，
 * 同意状态只查 `voice_consents` 且 `revoked_at IS NULL`（R95/R152）。
 */
@Injectable()
export class VoicesService {
  constructor(
    @InjectRepository(CustomVoiceRole)
    private readonly roleRepo: Repository<CustomVoiceRole>,
    @InjectRepository(VoiceConsent)
    private readonly consentRepo: Repository<VoiceConsent>,
    @InjectRepository(VoiceAuditLog)
    private readonly auditRepo: Repository<VoiceAuditLog>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    private readonly config: ConfigService,
    private readonly siliconflow: SiliconflowVoiceService,
    private readonly logger: StructuredLogger,
  ) {}

  /** 列出当前用户角色，按创建时间倒序（R95）。 */
  async list(user: AuthUser): Promise<VoiceListResult> {
    const roles = await this.roleRepo.find({
      where: { appId: user.appId, userId: user.id },
      order: { createdAt: 'DESC' },
    });
    const limit = await this.resolveRoleLimit(user.appId);
    const voices = roles.map((role) => toVoiceItem(role));
    return { voices, current: voices.length, limit };
  }

  /** 上传音色：校验 → 配额 → 调上游 → 落库 → 审计（R92/R93/R150/R151）。 */
  async upload(user: AuthUser, file: AudioFile, name: string, text: string): Promise<VoiceUploadResult> {
    const displayName = this.validateName(name);
    const limit = await this.resolveRoleLimit(user.appId);
    const current = await this.roleRepo.count({ where: { appId: user.appId, userId: user.id } });
    this.assertWithinLimit(user, current, limit);

    const id = randomBytes(16).toString('hex');
    const customName = buildCustomName(user.openid, displayName);
    const uri = await this.uploadToUpstream(user, {
      customName,
      audioBase64: file.buffer.toString('base64'),
      text,
    });
    await this.persistRole(user, { id, name: displayName, customName, uri, text });
    await this.writeAudit(user, AUDIT_ACTION_UPLOAD, displayName, uri);
    this.logger.info({
      where: 'voices.upload',
      what: 'success',
      context: { appId: user.appId, openid: user.openid, id, customName },
      result: { voiceUri: uri },
      appId: user.appId,
      openid: user.openid,
    });
    return { voiceUri: uri, id, name: displayName, preview_text: text };
  }

  /** 删除音色：校验归属 → 上游删除（不阻断）→ 删库 → 审计（R97/R155）。 */
  async remove(user: AuthUser, voiceId: string): Promise<void> {
    const role = await this.roleRepo.findOne({
      where: { id: voiceId, appId: user.appId, userId: user.id },
    });
    if (!role) {
      this.logger.warn({
        where: 'voices.remove',
        what: '音色不存在或非本人',
        context: { appId: user.appId, openid: user.openid, voiceId },
        appId: user.appId,
        openid: user.openid,
      });
      throw new NotFoundException(buildApiError(ApiErrorCode.NOT_FOUND, MSG_VOICE_NOT_FOUND));
    }

    await this.siliconflow.deleteVoice(role.siliconflowUri);
    await this.roleRepo.delete({ id: voiceId, appId: user.appId, userId: user.id });
    await this.writeAudit(user, AUDIT_ACTION_DELETE, role.name, role.siliconflowUri);
    this.logger.info({
      where: 'voices.remove',
      what: 'success',
      context: { appId: user.appId, openid: user.openid, voiceId },
      appId: user.appId,
      openid: user.openid,
    });
  }

  /** 是否已授权：只认 `voice_consents` 且未撤销（R152）。 */
  async hasConsent(user: AuthUser): Promise<boolean> {
    const total = await this.consentRepo.count({
      where: { appId: user.appId, userId: user.id, revokedAt: IsNull() },
    });
    return total > 0;
  }

  /** 记录同意：幂等；撤销后重新授予刷新时间（R152）。 */
  async recordConsent(user: AuthUser, consentType: string): Promise<ConsentResult> {
    const type = validateConsentType(consentType);
    const existing = await this.findConsentRow(user, type);
    if (existing && existing.revokedAt === null) {
      return { grantedAt: toIso(existing.grantedAt) };
    }

    const grantedAt = await this.saveConsent(user, type, existing);
    this.logger.info({
      where: 'voices.recordConsent',
      what: 'success',
      context: { appId: user.appId, openid: user.openid, consentType: type },
      result: { grantedAt: grantedAt.toISOString() },
      appId: user.appId,
      openid: user.openid,
    });
    return { grantedAt: grantedAt.toISOString() };
  }

  /** 按 voiceId + 分享方 openid 解析音色，供接收方使用（R154/R148）。 */
  async resolveShared(user: AuthUser, voiceId: string, fromOpenid: string): Promise<SharedVoiceResult> {
    if (!fromOpenid) {
      throw new BadRequestException(buildApiError(ApiErrorCode.PARAM_ERROR, MSG_PARAM_MISSING));
    }
    if (!VOICE_ID_PATTERN.test(voiceId)) {
      this.logger.warn({
        where: 'voices.resolveShared',
        what: 'voiceId 格式错误',
        context: { appId: user.appId, voiceId },
        appId: user.appId,
      });
      throw new BadRequestException(buildApiError(ApiErrorCode.PARAM_ERROR, MSG_INVALID_VOICE_ID));
    }

    const owner = await this.userRepo.findOne({
      where: { appId: user.appId, openid: fromOpenid },
    });
    const role = owner
      ? await this.roleRepo.findOne({
          where: { id: voiceId, appId: user.appId, userId: owner.id },
        })
      : null;
    if (!role) {
      this.logger.warn({
        where: 'voices.resolveShared',
        what: '音色不存在',
        context: { appId: user.appId, voiceId, fromOpenid },
        appId: user.appId,
      });
      throw new NotFoundException(buildApiError(ApiErrorCode.NOT_FOUND, MSG_VOICE_NOT_FOUND));
    }

    this.logger.info({
      where: 'voices.resolveShared',
      what: 'success',
      context: { appId: user.appId, voiceId, fromOpenid },
      appId: user.appId,
    });
    return { name: role.name, voiceUri: role.siliconflowUri };
  }

  /** 校验并 trim 角色名（R93）。 */
  private validateName(raw: string): string {
    const trimmed = raw.trim();
    if (!trimmed) {
      throw new BadRequestException(buildApiError(ApiErrorCode.PARAM_ERROR, MSG_NAME_REQUIRED));
    }
    const hasChinese = CHINESE_PATTERN.test(trimmed);
    const limit = hasChinese ? NAME_MAX_CHINESE : NAME_MAX_ASCII;
    if ([...trimmed].length > limit) {
      const message = hasChinese
        ? `角色名称最多${NAME_MAX_CHINESE}个汉字`
        : `角色名称最多${NAME_MAX_ASCII}个字符`;
      throw new BadRequestException(buildApiError(ApiErrorCode.PARAM_ERROR, message));
    }
    return trimmed;
  }

  /** 读角色上限；配置缺失/非法时告警并用兜底值（R95/R150）。 */
  private async resolveRoleLimit(appId: string): Promise<number> {
    const raw = await this.config.getValue(appId, ROLE_LIMIT_CONFIG_KEY);
    const parsed = Number(raw);
    if (raw !== null && Number.isFinite(parsed) && parsed > 0) return parsed;
    this.logger.warn({
      where: 'voices.resolveRoleLimit',
      what: '角色上限配置缺失或非法，使用兜底值',
      context: { appId, raw },
      result: DEFAULT_ROLE_LIMIT,
      appId,
    });
    return DEFAULT_ROLE_LIMIT;
  }

  /** 配额断言：`current >= limit` 抛 403（R150）。 */
  private assertWithinLimit(user: AuthUser, current: number, limit: number): void {
    if (current < limit) return;
    this.logger.warn({
      where: 'voices.upload',
      what: '角色数量达上限',
      context: { appId: user.appId, openid: user.openid, current, limit },
      appId: user.appId,
      openid: user.openid,
    });
    throw new ForbiddenException(buildApiError(ApiErrorCode.PARAM_ERROR, MSG_ROLE_LIMIT));
  }

  /** 调上游上传；任何异常统一转 502（R151）。 */
  private async uploadToUpstream(
    user: AuthUser,
    params: { customName: string; audioBase64: string; text: string },
  ): Promise<string> {
    try {
      const { uri } = await this.siliconflow.uploadVoice(params);
      return uri;
    } catch (error) {
      this.logger.error({
        where: 'voices.upload',
        what: '硅基流动上传失败',
        context: { appId: user.appId, openid: user.openid, customName: params.customName },
        error,
        appId: user.appId,
        openid: user.openid,
      });
      const message = error instanceof Error ? error.message : '上传音色失败';
      throw new HttpException(buildApiError(ApiErrorCode.PARAM_ERROR, message), 502);
    }
  }

  /** 落库；失败时尽力删除已上传音色避免孤儿，再抛错（R151）。 */
  private async persistRole(
    user: AuthUser,
    data: { id: string; name: string; customName: string; uri: string; text: string },
  ): Promise<void> {
    const entity = this.roleRepo.create({
      id: data.id,
      appId: user.appId,
      userId: user.id,
      name: data.name,
      customName: data.customName,
      siliconflowUri: data.uri,
      previewText: data.text,
    });
    try {
      await this.roleRepo.save(entity);
    } catch (error) {
      await this.siliconflow.deleteVoice(data.uri);
      this.logger.error({
        where: 'voices.persistRole',
        what: '角色落库失败，已尝试删除上游音色',
        context: { appId: user.appId, openid: user.openid, id: data.id, uri: data.uri },
        error,
        appId: user.appId,
        openid: user.openid,
      });
      throw error;
    }
  }

  /** 写审计；失败只 warn 不阻断业务（R94）。 */
  private async writeAudit(
    user: AuthUser,
    action: string,
    voiceName: string,
    voiceUri: string,
  ): Promise<void> {
    try {
      await this.auditRepo.insert({
        appId: user.appId,
        userId: user.id,
        action,
        voiceName,
        voiceUri,
        result: AUDIT_RESULT_SUCCESS,
      });
    } catch (error) {
      this.logger.warn({
        where: 'voices.writeAudit',
        what: '审计日志写入失败，忽略',
        context: { appId: user.appId, openid: user.openid, action },
        error,
        appId: user.appId,
        openid: user.openid,
      });
    }
  }

  /** 保存同意行（新建或复活），并发撞唯一键时重查一次（R152）。 */
  private async saveConsent(
    user: AuthUser,
    type: string,
    existing: VoiceConsent | null,
  ): Promise<Date> {
    const now = new Date();
    try {
      await this.writeConsent(user, type, existing, now);
    } catch (error) {
      const recovered = await this.findConsentRow(user, type);
      if (recovered) return new Date(recovered.grantedAt);
      this.logger.error({
        where: 'voices.saveConsent',
        what: '同意记录写入失败',
        context: { appId: user.appId, openid: user.openid, consentType: type },
        error,
        appId: user.appId,
        openid: user.openid,
      });
      throw error;
    }
    // 以持久化值为准：`voice_consents.granted_at` 是 datetime（秒级），内存时间含毫秒，
    // 直接返回会让「首次写入」与「再次读取」两次响应不一致（R152 幂等）。
    return this.readPersistedGrantedAt(user, type, now);
  }

  /** 写同意行：复活已撤销行或新建行。 */
  private async writeConsent(
    user: AuthUser,
    type: string,
    existing: VoiceConsent | null,
    now: Date,
  ): Promise<void> {
    if (existing) {
      existing.revokedAt = null;
      existing.grantedAt = now;
      await this.consentRepo.save(existing);
      return;
    }
    await this.consentRepo.save(
      this.consentRepo.create({
        appId: user.appId,
        userId: user.id,
        consentType: type,
        grantedAt: now,
        revokedAt: null,
      }),
    );
  }

  /**
   * 回读同意行取持久化的 `granted_at`；回读不到或回读失败时兜底返回内存时间。
   *
   * 回读失败不阻断业务（记录已落库），只记日志（R152 幂等一致性）。
   */
  private async readPersistedGrantedAt(
    user: AuthUser,
    type: string,
    fallback: Date,
  ): Promise<Date> {
    try {
      const persisted = await this.findConsentRow(user, type);
      return persisted ? new Date(persisted.grantedAt) : fallback;
    } catch (error) {
      this.logger.error({
        where: 'voices.saveConsent',
        what: '同意记录回读失败，使用内存时间兜底',
        context: { appId: user.appId, openid: user.openid, consentType: type },
        error,
        appId: user.appId,
        openid: user.openid,
      });
      return fallback;
    }
  }

  /** 查同意行（app_id + user_id + consent_type）。 */
  private async findConsentRow(user: AuthUser, type: string): Promise<VoiceConsent | null> {
    return this.consentRepo.findOne({
      where: { appId: user.appId, userId: user.id, consentType: type },
    });
  }
}

/** 角色行 → 列表项，`created_at` 输出 ISO 字符串（R95）。 */
function toVoiceItem(role: CustomVoiceRole): VoiceItem {
  return {
    id: role.id,
    name: role.name,
    siliconflow_uri: role.siliconflowUri,
    created_at: toIso(role.createdAt),
  };
}

/** Date/字符串统一转 ISO。 */
function toIso(value: Date | string): string {
  return new Date(value).toISOString();
}

/** 生成硅基流动 customName：`<openid 前 10 位>_<name 的 md5 前 6>`（R92）。 */
function buildCustomName(openid: string, displayName: string): string {
  const prefix = openid.substring(0, OPENID_PREFIX_LENGTH);
  const hash = createHash('md5')
    .update(displayName)
    .digest('hex')
    .substring(0, NAME_HASH_LENGTH);
  return `${prefix}_${hash}`;
}

/** 校验 consentType：非空且不超过 32 字符（R152）。 */
function validateConsentType(raw: unknown): string {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!trimmed || trimmed.length > MAX_CONSENT_TYPE_LENGTH) {
    throw new BadRequestException(buildApiError(ApiErrorCode.PARAM_ERROR, MSG_PARAM_MISSING));
  }
  return trimmed;
}
