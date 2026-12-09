import 'dotenv/config';
import { DataSource } from 'typeorm';
import { buildDataSourceOptions } from '../common/database/data-source.js';
import { parseEnv } from '../common/config/env.schema.js';
import { StructuredLogger } from '../common/logger/structured-logger.js';
import { DEFAULT_MINI_APPS, seedMiniApps } from '../database/seeds/seed-mini-apps.js';
import { seedSystemConfig } from '../database/seeds/seed-system-config.js';

/**
 * 种子数据执行入口。
 *
 * 可重复执行：system_config 按 `(app_id, config_key)`、mini_apps 按 `app_id` upsert。
 * 不走 Nest 启动流程，所以自己 `import 'dotenv/config'` 加载 .env。
 */

const logger = new StructuredLogger({ component: 'seed-cli' }, 'info');

/** 顺序执行两类种子并返回汇总。 */
async function runSeeds(dataSource: DataSource): Promise<{ config: number; miniApps: number }> {
  const env = parseEnv(process.env);
  const appId = DEFAULT_MINI_APPS[0]?.appId;
  if (!appId) throw new Error('DEFAULT_MINI_APPS 为空，无法确定系统配置所属 appid');

  const configCount = await seedSystemConfig(dataSource, appId);
  const miniAppCount = await seedMiniApps(
    dataSource,
    env.WECHAT_APP_SECRET,
    Buffer.from(env.APP_SECRET_MASTER_KEY, 'hex'),
  );
  return { config: configCount, miniApps: miniAppCount };
}

/** 入口：初始化连接 → 种子 → 汇总日志 → 释放连接；失败非 0 退出。 */
async function main(): Promise<void> {
  const dataSource = new DataSource(buildDataSourceOptions());
  await dataSource.initialize();
  try {
    const result = await runSeeds(dataSource);
    logger.info({
      where: 'seed.cli',
      what: 'completed',
      context: {},
      result,
    });
  } finally {
    await dataSource.destroy();
  }
}

main().catch((error: unknown) => {
  logger.error({
    where: 'seed.cli',
    what: 'failed',
    context: { argv: process.argv.slice(2) },
    error,
  });
  process.exitCode = 1;
});
