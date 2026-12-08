import { Inject, Injectable, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LoggerModuleRoot } from './logger.module.js';
import { StructuredLogger } from './structured-logger.js';

/**
 * LoggerModuleRoot 依赖 ConfigModuleRoot，后者对环境变量 fail fast 校验，
 * 这里给一份合法的假环境，保证测试不依赖本机 .env。
 */
const VALID_ENV: Record<string, string> = {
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
};

const savedEnv: Record<string, string | undefined> = {};

beforeAll(() => {
  for (const [key, value] of Object.entries(VALID_ENV)) {
    savedEnv[key] = process.env[key];
    process.env[key] = value;
  }
});

afterAll(() => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

@Injectable()
class Consumer {
  constructor(@Inject(StructuredLogger) public readonly logger: StructuredLogger) {}
}

/**
 * 业务模块：不 import 日志模块，只靠 LoggerModuleRoot 的 @Global() 才能拿到 StructuredLogger。
 * Task 2+ 的每个业务 Service 都是这种形态（只 import 自己的领域模块）。
 */
@Module({ providers: [Consumer] })
class ConsumerModule {}

describe('日志模块全局化（缺陷 1 回归锁）', () => {
  it('不 import 日志模块的普通业务模块也能注入 StructuredLogger', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [LoggerModuleRoot, ConsumerModule],
    }).compile();
    expect(moduleRef.get(Consumer).logger).toBeInstanceOf(StructuredLogger);
  });

  it('直接 import 日志模块的模块也能注入 StructuredLogger', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [LoggerModuleRoot],
      providers: [Consumer],
    }).compile();
    expect(moduleRef.get(Consumer).logger).toBeInstanceOf(StructuredLogger);
  });
});
