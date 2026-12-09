import type { DataSource } from 'typeorm';
import { StructuredLogger } from '../../common/logger/structured-logger.js';
import { SystemConfig } from '../../modules/config/entities/system-config.entity.js';
import type { SeedResult } from './seed-result.js';

/** 写入 system_config 时记录的操作者标识。 */
const SEED_UPDATED_BY = 'seed';

/**
 * 系统配置默认值（spec §6.3）。
 *
 * 值一律是**原始字符串**：number/boolean 也按字符串落库，读取时由 ConfigService
 * 用 JSON.parse 还原类型；URL、中文提示词、WARN 这类解析失败的保持原样。
 *
 * 注意：`default_expire_days` 已是死键，不再写入；`member_daily_quota` 以 999 为准
 * （客户端旧副本的 10 作废）。
 */
export const DEFAULT_SYSTEM_CONFIG: Record<string, string> = {
  token_expire_hours: '24',
  default_daily_quota: '5',
  member_daily_quota: '999',
  max_story_length: '800',
  paragraph_length: '50',
  llm_base_url: 'https://api.deepseek.com',
  llm_model: 'deepseek-chat',
  llm_provider: 'deepseek',
  system_prompt:
    '你是专业的儿童故事专家，专门为3-8岁儿童创作睡前故事。要求：1. 为加快输出，首段20字左右，后续每个段落约40字左右，都必须是完整段落。 2. 总长度限制<$story-size>字 3. 内容温馨有趣，适合睡前听 4. 不含暴力、说教内容 5. 请直接输出故事内容，不要其他说明。',
  custom_role_limit: '5',
  share_reward_bonus: '5',
  log_enabled: 'true',
  log_batch_count: '10',
  log_batch_interval_ms: '30000',
  log_error_rate_limit_seconds: '60',
  log_level_upload: 'WARN',
};

/**
 * 写入某 appid 缺失的系统配置默认值。
 *
 * 非破坏性：先查该 appid 已存在的 config_key 集合，只插入缺失键；
 * 已存在的键（可能被管理端改过）一律不覆盖。返回 inserted/skipped。
 */
export async function seedSystemConfig(
  dataSource: DataSource,
  appId: string,
): Promise<SeedResult> {
  const repository = dataSource.getRepository(SystemConfig);
  const existing = await repository.find({
    where: { appId },
    select: { configKey: true },
  });
  const existingKeys = new Set(existing.map((row) => row.configKey));
  const missingEntries = Object.entries(DEFAULT_SYSTEM_CONFIG).filter(
    ([configKey]) => !existingKeys.has(configKey),
  );

  if (missingEntries.length > 0) {
    const rows = missingEntries.map(([configKey, configValue]) => ({
      appId,
      configKey,
      configValue,
      updatedBy: SEED_UPDATED_BY,
    }));
    await repository.insert(rows);
  }

  const result: SeedResult = {
    inserted: missingEntries.length,
    skipped: Object.keys(DEFAULT_SYSTEM_CONFIG).length - missingEntries.length,
  };
  new StructuredLogger({ component: 'seed' }, 'info').info({
    where: 'seed.system_config',
    what: 'inserted',
    context: { appId, inserted: result.inserted, skipped: result.skipped },
  });
  return result;
}
