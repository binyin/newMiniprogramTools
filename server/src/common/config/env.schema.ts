import { z } from 'zod';

const HEX_32 = /^[0-9a-fA-F]{64}$/;

const EnvSchema = z.object({
  NODE_ENV: z.enum(['production', 'development', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  LOG_LEVEL: z.enum(['error', 'warn', 'info', 'debug', 'trace']).default('info'),

  DB_HOST: z.string().min(1),
  DB_PORT: z.coerce.number().int().positive().default(3306),
  DB_USER: z.string().min(1),
  DB_PASSWORD: z.string().min(1),
  DB_NAME: z.string().min(1),
  /**
   * MySQL 8 默认用 caching_sha2_password 认证，客户端要取服务端 RSA 公钥才能加密密码；
   * mysql2 默认拒绝「无 TLS 传输公钥」，必须显式允许。
   * 仅限未启用 TLS 的内网/回环连接；启用 TLS 后应置 false。
   */
  DB_ALLOW_PUBLIC_KEY_RETRIEVAL: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),

  REDIS_URL: z.string().min(1),

  APP_SECRET_MASTER_KEY: z
    .string()
    .regex(HEX_32, 'APP_SECRET_MASTER_KEY 必须是 32 字节 hex（64 个 hex 字符）'),
  AES_SHARED_KEY: z
    .string()
    .regex(HEX_32, 'AES_SHARED_KEY 必须是 32 字节 hex（64 个 hex 字符）'),
  ADMIN_TOKEN: z.string().min(16, 'ADMIN_TOKEN 至少 16 位'),

  DEEPSEEK_API_KEY: z.string().min(1),
  SILICON_FLOW_API_KEY: z.string().min(1),
  BAIDU_ASR_APPID: z.string().min(1),
  BAIDU_ASR_API_KEY: z.string().min(1),
  BAIDU_ASR_SECRET_KEY: z.string().min(1),

  WECHAT_API_BASE: z.string().url().default('https://api.weixin.qq.com'),
  /** saygoodlight 小程序 appSecret，仅供种子脚本加密写入 mini_apps，不下发客户端。 */
  WECHAT_APP_SECRET: z.string().min(1, 'WECHAT_APP_SECRET 不能为空'),

  /**
   * 是否信任一层反向代理（Nginx/Caddy）。
   * 只在反代之后设为 true：Express 会取 X-Forwarded-For 首跳作为 req.ip；
   * 直连公网必须 false，否则客户端可伪造 X-Forwarded-For 绕过 IP 限流。
   */
  TRUST_PROXY: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
});

export type Env = z.infer<typeof EnvSchema>;

export const SENSITIVE_KEYS = new Set([
  'DB_PASSWORD',
  'APP_SECRET_MASTER_KEY',
  'AES_SHARED_KEY',
  'ADMIN_TOKEN',
  'DEEPSEEK_API_KEY',
  'SILICON_FLOW_API_KEY',
  'BAIDU_ASR_API_KEY',
  'BAIDU_ASR_SECRET_KEY',
  'WECHAT_APP_SECRET',
]);

export function maskValue(key: string, value: string): string {
  if (!SENSITIVE_KEYS.has(key)) return value;
  if (value.length <= 8) return '***';
  return `${value.slice(0, 4)}***${value.slice(-2)}`;
}

export function parseEnv(raw: Record<string, unknown>): Env {
  const result = EnvSchema.safeParse(raw);
  if (!result.success) {
    const detail = result.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`环境变量校验失败（缺失或非法时禁止启动）: ${detail}`);
  }
  return result.data;
}
