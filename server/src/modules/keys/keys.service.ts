import { BadRequestException, Injectable } from '@nestjs/common';
import { AppConfig } from '../../common/config/app.config.js';
import { CryptoService } from '../../common/crypto/crypto.service.js';
import { ApiErrorCode, buildApiError } from '../../common/dto/api-error.js';
import { StructuredLogger } from '../../common/logger/structured-logger.js';

/** 允许下发的 LLM provider。 */
export type LlmProvider = 'deepseek' | 'siliconflow';

/** provider 缺省值：与现状 get-api-key 云函数及客户端默认一致（R82）。 */
export const DEFAULT_LLM_PROVIDER: LlmProvider = 'siliconflow';

/** keyPrefix 只取前 6 位、不追加省略号，与现状 get-api-key 完全一致（R144）。 */
const KEY_PREFIX_LENGTH = 6;

/** 非法 provider / 密钥缺失的统一文案。 */
const UNSUPPORTED_PROVIDER_MESSAGE = '不支持的 provider';

/** LLM 密钥下发结果（控制器在原样字段外加 code:0）。 */
export interface LlmKeyResult {
  encryptedKey: string;
  iv: string;
  keyPrefix: string;
}

/** 百度 ASR 凭据下发结果：appid 另以明文回传（R81）。 */
export interface BaiduAsrResult {
  encrypted: string;
  iv: string;
  appid: string;
}

/**
 * 密钥下发服务：把第三方 API key 用 AES-256-CBC 加密后交给客户端，
 * 客户端本地解密后直接调用第三方，服务端不代理（设计 §7）。
 *
 * 密钥只从 AppConfig 取（R145），禁止读 process.env；
 * 日志只允许出现 provider / keyPrefix / appid，绝不打印 key 或密文。
 */
@Injectable()
export class KeysService {
  constructor(
    private readonly config: AppConfig,
    private readonly crypto: CryptoService,
    private readonly logger: StructuredLogger,
  ) {}

  /**
   * 下发 LLM 密钥。
   *
   * 密文明文 = 原始 key 字符串本身（裸串，R79），客户端解密后直接当 key 用。
   */
  async issueLlmKey(provider: string = DEFAULT_LLM_PROVIDER): Promise<LlmKeyResult> {
    if (provider !== 'deepseek' && provider !== 'siliconflow') {
      throw new BadRequestException(
        buildApiError(ApiErrorCode.PARAM_ERROR, UNSUPPORTED_PROVIDER_MESSAGE),
      );
    }

    const raw = this.config.thirdPartyKeys[provider];
    if (!raw) {
      // 配置缺失属于服务端问题，但对客户端仍按不支持处理，避免暴露内部细节
      throw new BadRequestException(
        buildApiError(ApiErrorCode.PARAM_ERROR, UNSUPPORTED_PROVIDER_MESSAGE),
      );
    }

    const { encrypted, iv } = this.crypto.encryptForClient(raw, this.config.aesSharedKey);
    const keyPrefix = raw.substring(0, KEY_PREFIX_LENGTH);
    this.logger.info({
      where: 'keys.issueLlmKey',
      what: 'success',
      context: { provider },
      result: { keyPrefix },
    });
    return { encryptedKey: encrypted, iv, keyPrefix };
  }

  /**
   * 下发百度 ASR 凭据。
   *
   * 密文明文 = `JSON.stringify({appid, apiKey, secretKey})`（R80），
   * 客户端解密后必须 JSON.parse；appid 同时明文回传供客户端覆盖（R81）。
   */
  async issueBaiduAsrCredentials(): Promise<BaiduAsrResult> {
    const creds = this.config.thirdPartyKeys.baidu;
    const plaintext = JSON.stringify({
      appid: creds.appid,
      apiKey: creds.apiKey,
      secretKey: creds.secretKey,
    });
    const { encrypted, iv } = this.crypto.encryptForClient(
      plaintext,
      this.config.aesSharedKey,
    );
    this.logger.info({
      where: 'keys.issueBaiduAsrCredentials',
      what: 'success',
      context: {},
      result: { appid: creds.appid },
    });
    return { encrypted, iv, appid: creds.appid };
  }
}
