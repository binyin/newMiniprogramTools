import { describe, expect, it } from 'vitest';
import { parseEnv } from './env.schema.js';

const VALID_ENV = {
  NODE_ENV: 'test',
  PORT: '3000',
  LOG_LEVEL: 'info',
  DB_HOST: '127.0.0.1',
  DB_PORT: '3306',
  DB_USER: 'mytool',
  DB_PASSWORD: 'secret',
  DB_NAME: 'mytool',
  REDIS_URL: 'redis://127.0.0.1:6379',
  APP_SECRET_MASTER_KEY: 'a'.repeat(64),
  AES_SHARED_KEY: '8f8fe237c09d6e1377798265a7c51d4aa5130fa1c36dd9e452015b83a2a60ce7',
  ADMIN_TOKEN: 'admin_token_at_least_16',
  DEEPSEEK_API_KEY: 'sk-deepseek',
  SILICON_FLOW_API_KEY: 'sk-siliconflow',
  BAIDU_ASR_APPID: '123456',
  BAIDU_ASR_API_KEY: 'baidu-api-key',
  BAIDU_ASR_SECRET_KEY: 'baidu-secret-key',
  WECHAT_API_BASE: 'https://api.weixin.qq.com',
  WECHAT_APP_SECRET: 'test-wechat-app-secret',
};

/**
 * §4.2.1：环境变量一律 fail fast —— 缺失或非法直接拒绝启动，
 * 杜绝"生产忘配 → 静默用弱默认"。
 */
describe('环境变量校验（fail fast）', () => {
  it('完整合法 env 解析成功且保留 AES_SHARED_KEY', () => {
    const env = parseEnv({ ...VALID_ENV });
    expect(env.AES_SHARED_KEY).toBe(VALID_ENV.AES_SHARED_KEY);
    expect(env.ADMIN_TOKEN).toBe(VALID_ENV.ADMIN_TOKEN);
  });

  it('AES_SHARED_KEY 缺失时抛错且错误信息含变量名', () => {
    expect(() => parseEnv({ ...VALID_ENV, AES_SHARED_KEY: undefined })).toThrowError(
      /AES_SHARED_KEY/,
    );
  });

  it('AES_SHARED_KEY 非 64 位 hex 时抛错', () => {
    expect(() => parseEnv({ ...VALID_ENV, AES_SHARED_KEY: 'not-hex' })).toThrowError(
      /AES_SHARED_KEY/,
    );
  });

  it('ADMIN_TOKEN 长度不足 16 位时抛错', () => {
    expect(() => parseEnv({ ...VALID_ENV, ADMIN_TOKEN: 'short' })).toThrowError(/ADMIN_TOKEN/);
  });
});
