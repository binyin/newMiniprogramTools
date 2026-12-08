import 'dotenv/config';
import { DataSource } from 'typeorm';
import { buildDataSourceOptions } from '../common/database/data-source.js';
import { StructuredLogger } from '../common/logger/structured-logger.js';

/**
 * migration CLI（自建 runner，避开 ts-node ESM）。
 *
 * 三个模式：run / revert / show。
 * 不走 Nest 启动流程，所以必须自己 `import 'dotenv/config'` 加载 .env
 * （dotenv 是直接依赖，见 package.json）。
 *
 * 连接参数与 Nest 侧共用 `buildDataSourceOptions()`，禁止在这里另写一份。
 */

const logger = new StructuredLogger({ component: 'migration-cli' }, 'info');

/** 支持的命令。 */
const COMMANDS = ['run', 'revert', 'show'] as const;

type Command = (typeof COMMANDS)[number];

/** 解析命令行参数：缺省是 run。 */
function parseCommand(raw: string | undefined): Command {
  const command = raw ?? 'run';
  if (!COMMANDS.includes(command as Command)) {
    throw new Error(`未知命令 "${command}"，可用：${COMMANDS.join(' / ')}`);
  }
  return command as Command;
}

/** 执行指定命令。 */
async function execute(command: Command): Promise<void> {
  const dataSource = new DataSource(buildDataSourceOptions());
  await dataSource.initialize();
  try {
    if (command === 'run') {
      const applied = await dataSource.runMigrations({ transaction: 'all' });
      logger.info({
        where: 'migration.run',
        what: 'applied',
        context: { count: applied.length, names: applied.map((item) => item.name) },
        result: applied.map((item) => item.name),
      });
      return;
    }
    if (command === 'revert') {
      await dataSource.undoLastMigration({ transaction: 'all' });
      logger.info({ where: 'migration.revert', what: 'reverted', context: {} });
      return;
    }
    await showMigrations(dataSource);
  } finally {
    await dataSource.destroy();
  }
}

/**
 * 列出已执行的 migration。
 *
 * TypeORM 自带的 showMigrations() 走 driver logger，而连接参数里 logging:false
 * （避免应用侧刷 SQL 日志），CLI 里就什么也看不到 —— 所以自己查一次迁移表再打结构化日志。
 */
async function showMigrations(dataSource: DataSource): Promise<void> {
  await dataSource.showMigrations();
  const tableName = dataSource.driver.options.migrationsTableName ?? 'migrations';
  const rows = await dataSource.query(
    `SELECT name, timestamp FROM \`${tableName}\` ORDER BY timestamp`,
  );
  logger.info({
    where: 'migration.show',
    what: 'listed',
    context: { table: tableName },
    result: rows,
  });
}

/** 入口：失败时打结构化错误日志并以非 0 退出。 */
async function main(): Promise<void> {
  const command = parseCommand(process.argv[2]);
  await execute(command);
}

main().catch((error: unknown) => {
  logger.error({ where: 'migration.cli', what: 'failed', context: { argv: process.argv.slice(2) }, error });
  process.exitCode = 1;
});
