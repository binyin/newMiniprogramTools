import 'dotenv/config';
import { DataSource } from 'typeorm';
import { buildDataSourceOptions } from '../common/database/data-source.js';
import { parseEnv } from '../common/config/env.schema.js';
import { StructuredLogger } from '../common/logger/structured-logger.js';
import { DEFAULT_MINI_APPS, seedMiniApps } from '../database/seeds/seed-mini-apps.js';
import { seedSystemConfig } from '../database/seeds/seed-system-config.js';
import type { SeedResult } from '../database/seeds/seed-result.js';

/**
 * 种子数据执行入口。
 *
 * 非破坏性、可重复执行：已存在的 system_config / mini_apps 一律跳过，
 * 只插入缺失项，绝不覆盖管理端修改。不走 Nest 启动流程，自己加载 .env。
 */

const logger = new StructuredLogger({ component: 'seed-cli' }, 'info');

/** 种子汇总：两类结果 + inserted/skipped 总和。 */
interface SeedSummary {
  config: SeedResult;
  miniApps: SeedResult;
  total: SeedResult;
}

/** 顺序执行两类种子并返回汇总。 */
async function runSeeds(dataSource: DataSource): Promise<SeedSummary> {
  const env = parseEnv(process.env);
  const appId = DEFAULT_MINI_APPS[0]?.appId;
  if (!appId) throw new Error('DEFAULT_MINI_APPS 为空，无法确定系统配置所属 appid');

  const config = await seedSystemConfig(dataSource, appId);
  const miniApps = await seedMiniApps(
    dataSource,
    env.WECHAT_APP_SECRET,
    Buffer.from(env.APP_SECRET_MASTER_KEY, 'hex'),
  );
  return {
    config,
    miniApps,
    total: {
      inserted: config.inserted + miniApps.inserted,
      skipped: config.skipped + miniApps.skipped,
    },
  };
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
