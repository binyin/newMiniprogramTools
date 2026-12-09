import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from './env.schema.js';

@Injectable()
export class AppConfig {
  constructor(private readonly config: ConfigService<Env, true>) {}

  get nodeEnv(): Env['NODE_ENV'] {
    return this.config.get('NODE_ENV', { infer: true });
  }

  get port(): number {
    return this.config.get('PORT', { infer: true });
  }

  get logLevel(): string {
    return this.config.get('LOG_LEVEL', { infer: true });
  }

  get db(): {
    host: string;
    port: number;
    user: string;
    password: string;
    name: string;
  } {
    return {
      host: this.config.get('DB_HOST', { infer: true }),
      port: this.config.get('DB_PORT', { infer: true }),
      user: this.config.get('DB_USER', { infer: true }),
      password: this.config.get('DB_PASSWORD', { infer: true }),
      name: this.config.get('DB_NAME', { infer: true }),
    };
  }

  get redisUrl(): string {
    return this.config.get('REDIS_URL', { infer: true });
  }

  get aesSharedKey(): Buffer {
    return Buffer.from(this.config.get('AES_SHARED_KEY', { infer: true }), 'hex');
  }

  get appSecretMasterKey(): Buffer {
    return Buffer.from(this.config.get('APP_SECRET_MASTER_KEY', { infer: true }), 'hex');
  }

  get adminToken(): string {
    return this.config.get('ADMIN_TOKEN', { infer: true });
  }

  get wechatApiBase(): string {
    return this.config.get('WECHAT_API_BASE', { infer: true });
  }

  /** saygoodlight 小程序 appSecret（仅服务端使用，不写日志、不下发）。 */
  get wechatAppSecret(): string {
    return this.config.get('WECHAT_APP_SECRET', { infer: true });
  }

  /** 是否信任一层反向代理（仅部署在 Nginx/Caddy 之后时为 true）。 */
  get trustProxy(): boolean {
    return this.config.get('TRUST_PROXY', { infer: true });
  }

  get thirdPartyKeys(): {
    deepseek: string;
    siliconflow: string;
    baidu: { appid: string; apiKey: string; secretKey: string };
  } {
    return {
      deepseek: this.config.get('DEEPSEEK_API_KEY', { infer: true }),
      siliconflow: this.config.get('SILICON_FLOW_API_KEY', { infer: true }),
      baidu: {
        appid: this.config.get('BAIDU_ASR_APPID', { infer: true }),
        apiKey: this.config.get('BAIDU_ASR_API_KEY', { infer: true }),
        secretKey: this.config.get('BAIDU_ASR_SECRET_KEY', { infer: true }),
      },
    };
  }
}
