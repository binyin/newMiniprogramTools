/**
 * 单元测试统一注入合法的假环境。
 *
 * 背景：ConfigModuleRoot 在模块加载（import）阶段就会执行 ConfigModule.forRoot，
 * 对缺失变量 fail fast。CI 上没有 server/.env，若依赖本机文件，测试必然失败。
 *
 * 本文件通过 vitest 的 setupFiles 在任何 spec 之前执行，只补缺失的键：
 * 已存在的环境变量（本机 shell / CI secret）优先，不会被覆盖。
 * 这些值仅用于测试，禁止用于任何真实环境。
 */
const TEST_ENV: Record<string, string> = {
  NODE_ENV: 'test',
  PORT: '3000',
  LOG_LEVEL: 'info',
  DB_HOST: '127.0.0.1',
  DB_PORT: '3306',
  DB_USER: 'mytool_test',
  DB_PASSWORD: 'test_password',
  DB_NAME: 'mytool_test',
  REDIS_URL: 'redis://127.0.0.1:6379',
  APP_SECRET_MASTER_KEY: 'a'.repeat(64),
  AES_SHARED_KEY: '8f8fe237c09d6e1377798265a7c51d4aa5130fa1c36dd9e452015b83a2a60ce7',
  ADMIN_TOKEN: 'admin_token_at_least_16',
  DEEPSEEK_API_KEY: 'sk-deepseek-test',
  SILICON_FLOW_API_KEY: 'sk-siliconflow-test',
  BAIDU_ASR_APPID: '123456',
  BAIDU_ASR_API_KEY: 'baidu-api-key-test',
  BAIDU_ASR_SECRET_KEY: 'baidu-secret-key-test',
  WECHAT_APP_SECRET: 'wechat-app-secret-test',
};

for (const [key, value] of Object.entries(TEST_ENV)) {
  if (!process.env[key]) {
    process.env[key] = value;
  }
}
