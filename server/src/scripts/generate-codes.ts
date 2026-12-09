import 'dotenv/config';
import { DataSource } from 'typeorm';
import { buildDataSourceOptions } from '../common/database/data-source.js';
import { StructuredLogger } from '../common/logger/structured-logger.js';
import { RedeemCode, type RedeemCodeType } from '../modules/redeem/entities/redeem-code.entity.js';
import { generateCodeBatch } from '../modules/redeem/redeem-code-batch.js';
import { TYPE_DAYS } from '../modules/redeem/redeem-code.util.js';

/**
 * 批量生成兑换码 CLI（对应现状 generateCodes 云函数）。
 *
 * 用法：
 *   npm run build && node dist/scripts/generate-codes.js --type MONTH --count 100
 *   node dist/scripts/generate-codes.js --type YEAR --count 50 --days 400 --batch-id batch_x
 *
 * 不走 Nest 启动流程，自己加载 .env（dotenv 是直接依赖）。
 * 连接参数与 Nest 侧共用 `buildDataSourceOptions()`，禁止在这里另写一份。
 */

const logger = new StructuredLogger({ component: 'generate-codes-cli' }, 'info');

/** 支持的兑换码类型。 */
const TYPES: RedeemCodeType[] = ['MONTH', 'QUARTER', 'YEAR'];
/** 类型缺省的天数兜底（现状 `TYPE_DAYS[type] || 30`）。 */
const FALLBACK_DAYS = 30;
/** 一天毫秒数。 */
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** CLI 参数。 */
interface CliOptions {
  type: RedeemCodeType;
  count: number;
  days: number;
  batchId?: string;
}

/** 解析 `--key value` 形式的命令行参数。 */
function parseArgs(argv: string[]): CliOptions {
  const raw = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) {
      throw new Error(`参数 ${arg} 缺少取值`);
    }
    raw.set(arg.slice(2), next);
    i++;
  }
  const type = raw.get('type') ?? 'MONTH';
  if (!TYPES.includes(type as RedeemCodeType)) {
    throw new Error(`未知类型 "${type}"，可用：${TYPES.join(' / ')}`);
  }
  const count = Number(raw.get('count') ?? '10');
  if (!Number.isInteger(count) || count <= 0) {
    throw new Error(`--count 必须是正整数，当前 "${raw.get('count')}"`);
  }
  const defaultDays = TYPE_DAYS[type as RedeemCodeType] ?? FALLBACK_DAYS;
  const daysRaw = raw.get('days');
  const days = daysRaw === undefined ? defaultDays : Number(daysRaw);
  if (!Number.isInteger(days) || days <= 0) {
    throw new Error(`--days 必须是正整数，当前 "${daysRaw}"`);
  }
  return { type: type as RedeemCodeType, count, days, batchId: raw.get('batch-id') };
}

/** 入口：解析参数 → 生成并落库 → 汇总日志 → 释放连接；失败非 0 退出。 */
async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const expiredAt = new Date(Date.now() + options.days * MS_PER_DAY);
  const dataSource = new DataSource(buildDataSourceOptions());
  await dataSource.initialize();
  try {
    const result = await generateCodeBatch(dataSource.getRepository(RedeemCode), {
      type: options.type,
      count: options.count,
      expiredAt,
      batchId: options.batchId,
    });
    logger.info({
      where: 'generate-codes.cli',
      what: 'completed',
      context: {
        batchId: result.batchId,
        instanceId: result.instanceId,
        type: options.type,
        count: options.count,
        days: options.days,
        expiredAt: expiredAt.toISOString(),
        inserted: result.inserted,
        skipped: result.skipped,
      },
    });
    // 标准输出仅供操作者直接复制发码结果；日志仍走结构化 logger
    console.log(
      JSON.stringify(
        { batchId: result.batchId, count: result.codes.length, codes: result.codes },
        null,
        2,
      ),
    );
  } finally {
    await dataSource.destroy();
  }
}

main().catch((error: unknown) => {
  logger.error({
    where: 'generate-codes.cli',
    what: 'failed',
    context: { argv: process.argv.slice(2) },
    error,
  });
  process.exitCode = 1;
});
