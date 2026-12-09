import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { StructuredLogger } from '../../common/logger/structured-logger.js';
import { RedisService } from '../../common/redis/redis.service.js';
import { SystemConfig } from './entities/system-config.entity.js';

/** 配置热缓存 TTL（秒），见 spec §6.10。 */
const CACHE_TTL_SECONDS = 60;

/** Redis 配置缓存键前缀：`cfg:{appId}:{key}`。 */
const CACHE_KEY_PREFIX = 'cfg';

/**
 * 系统配置读写服务。
 *
 * 读路径：Redis `cfg:{appId}:{key}` 命中即返回；未命中查库后回填 60 秒。
 * 写路径：按 `(app_id, config_key)` upsert，成功后删除缓存键保证下一次读到新值。
 * 数据库存原始字符串；Redis 存 `JSON.stringify(解析后的值)`，读取时还原 number/boolean。
 */
@Injectable()
export class ConfigService {
  constructor(
    @InjectRepository(SystemConfig)
    private readonly repository: Repository<SystemConfig>,
    private readonly redis: RedisService,
    private readonly logger: StructuredLogger,
  ) {}

  /** 读单个配置：不存在返回 null；原始字符串可被 JSON.parse 时还原原始类型。 */
  async getValue(appId: string, key: string): Promise<unknown> {
    const cacheKey = this.cacheKey(appId, key);
    const cached = await this.redis.get(cacheKey);
    if (cached !== null) return parseConfigValue(cached);

    const row = await this.repository.findOne({ where: { appId, configKey: key } });
    if (!row) return null;

    const value = parseConfigValue(row.configValue);
    await this.redis.set(cacheKey, JSON.stringify(value), CACHE_TTL_SECONDS);
    return value;
  }

  /** 批量读配置：不存在的键不产出（不补 null）。 */
  async getValues(appId: string, keys: string[]): Promise<Record<string, unknown>> {
    const result: Record<string, unknown> = {};
    for (const key of keys) {
      const value = await this.getValue(appId, key);
      if (value !== null) result[key] = value;
    }
    return result;
  }

  /** 写配置（调用方保证 value 已是字符串），成功后删除热缓存。 */
  async setValue(
    appId: string,
    key: string,
    value: string,
    updatedBy: string,
  ): Promise<void> {
    await this.repository.upsert(
      { appId, configKey: key, configValue: value, updatedBy },
      ['appId', 'configKey'],
    );
    await this.redis.del(this.cacheKey(appId, key));
    this.logger.info({
      where: 'config.setValue',
      what: 'updated',
      context: { appId, key, updatedBy },
    });
  }

  /** 统一缓存键格式，避免读写两侧拼错。 */
  private cacheKey(appId: string, key: string): string {
    return `${CACHE_KEY_PREFIX}:${appId}:${key}`;
  }
}

/**
 * 还原配置值类型：JSON 能解析则用解析值（number/boolean/object），
 * 否则按原始字符串返回（URL、中文提示词、WARN 等）。
 */
function parseConfigValue(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}
