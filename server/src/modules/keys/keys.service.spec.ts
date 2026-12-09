import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '../../common/config/app.config.js';
import { CryptoService } from '../../common/crypto/crypto.service.js';
import type { StructuredLogger } from '../../common/logger/structured-logger.js';
import { KeysService } from './keys.service.js';

/** 测试用主密钥：32 字节，内容无所谓。 */
const AES_KEY = Buffer.alloc(32, 7);

/** 假第三方密钥配置，覆盖两个 provider 与百度三字段。 */
const FAKE_THIRD_PARTY_KEYS = {
  deepseek: 'sk-deepseek-test-123456',
  siliconflow: 'sk-silicon-test-abcdef',
  baidu: {
    appid: 'baidu-app-id',
    apiKey: 'baidu-api-key',
    secretKey: 'baidu-secret',
  },
};

/** 假 AppConfig：只暴露本服务用到的两个 getter。 */
function fakeAppConfig(keys = FAKE_THIRD_PARTY_KEYS): AppConfig {
  return { aesSharedKey: AES_KEY, thirdPartyKeys: keys } as AppConfig;
}

/** 静默日志器，避免测试输出噪音。 */
function silentLogger(): StructuredLogger {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  } as unknown as StructuredLogger;
}

/** 用真实 CryptoService 构造被测服务（加解密是纯函数，无需 mock）。 */
function build(keys = FAKE_THIRD_PARTY_KEYS) {
  const crypto = new CryptoService();
  const service = new KeysService(fakeAppConfig(keys), crypto, silentLogger());
  return { service, crypto };
}

describe('KeysService.issueLlmKey', () => {
  it('deepseek：返回恰好 encryptedKey/iv/keyPrefix，解出裸 key 字符串', async () => {
    const { service, crypto } = build();

    const result = await service.issueLlmKey('deepseek');

    expect(Object.keys(result).sort()).toEqual(['encryptedKey', 'iv', 'keyPrefix']);
    expect(result).not.toHaveProperty('encrypted');
    expect(result.keyPrefix).toBe('sk-dee');
    expect(crypto.decryptForClient(result.encryptedKey, result.iv, AES_KEY)).toBe(
      FAKE_THIRD_PARTY_KEYS.deepseek,
    );
  });

  it('缺省 provider → siliconflow', async () => {
    const { service, crypto } = build();

    const result = await service.issueLlmKey();

    expect(result.keyPrefix).toBe('sk-sil');
    expect(crypto.decryptForClient(result.encryptedKey, result.iv, AES_KEY)).toBe(
      FAKE_THIRD_PARTY_KEYS.siliconflow,
    );
  });

  it('非法 provider → BadRequestException {code:-1,error:不支持的 provider}', async () => {
    const { service } = build();

    let error: unknown;
    try {
      await service.issueLlmKey('openai');
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toMatchObject({
      code: -1,
      error: '不支持的 provider',
    });
  });

  it('provider 对应密钥为空 → 同样按不支持处理', async () => {
    const { service } = build({ ...FAKE_THIRD_PARTY_KEYS, deepseek: '' });

    await expect(service.issueLlmKey('deepseek')).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('KeysService.issueBaiduAsrCredentials', () => {
  it('返回恰好 encrypted/iv/appid，密文 JSON 解出三字段，appid 明文回传', async () => {
    const { service, crypto } = build();

    const result = await service.issueBaiduAsrCredentials();

    expect(Object.keys(result).sort()).toEqual(['appid', 'encrypted', 'iv']);
    expect(result).not.toHaveProperty('encryptedKey');
    expect(result.appid).toBe('baidu-app-id');

    const plaintext = crypto.decryptForClient(result.encrypted, result.iv, AES_KEY);
    expect(JSON.parse(plaintext)).toEqual({
      appid: 'baidu-app-id',
      apiKey: 'baidu-api-key',
      secretKey: 'baidu-secret',
    });
  });
});
