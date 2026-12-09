import 'dotenv/config';
import { DataSource } from 'typeorm';
import { buildDataSourceOptions } from '../common/database/data-source.js';
import { pickMaxFutureExpireDate } from './migrate-from-tcb.mapper.js';
import {
  connectTcb,
  countCollection,
  errorMessage,
  fetchAll,
  readTcbEnv,
  type TcbEnv,
} from './tcb-cli-support.js';

/**
 * 迁移后对账脚本：TCB 与 MySQL 各读一次，比较四项总量。
 *
 * - 用户总数
 * - 会员总数（`membership_type = 1` 且到期时间在未来）
 * - 兑换码总数
 * - 额度总量（`SUM(daily_quota)`）
 *
 * 任一差值 ≠ 0 → 非 0 退出码，供 CI / 人工判断。
 * 用法：npm run reconcile
 */

/** 一项对账指标。 */
interface Metric {
  label: string;
  tcb: number;
  mysql: number;
}

/** 一组总量指标。 */
interface Metrics {
  users: number;
  members: number;
  codes: number;
  quota: number;
}

/** 把 SQL 聚合结果转成数字（COUNT 可能返回 string，SUM 返回 decimal 字符串）。 */
function toNumber(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** 从单行聚合结果取值。 */
function pickTotal(rows: unknown[], key: string): number {
  const row = rows[0] as Record<string, unknown> | undefined;
  return toNumber(row?.[key]);
}

/** 读 TCB 侧四项总量：用户与额度分页累加，兑换码用 count。 */
async function readTcbMetrics(db: any): Promise<Metrics> {
  const users = await fetchAll(db.collection('users'));
  let members = 0;
  let quota = 0;
  for (const doc of users) {
    const expire = pickMaxFutureExpireDate([
      doc?.membership_expire_date,
      doc?.standard_membership?.expire_date,
      doc?.max_membership?.expire_date,
    ]);
    if (expire) members++;
    const dailyQuota = Number(doc?.daily_quota);
    if (Number.isFinite(dailyQuota)) quota += dailyQuota;
  }
  const codes = await countCollection(db.collection('redeem_codes'));
  return { users: users.length, members, codes, quota };
}

/** 读 MySQL 侧四项总量（用户/额度按 app_id 过滤，兑换码全局唯一）。 */
async function readMysqlMetrics(ds: DataSource, appId: string): Promise<Metrics> {
  const userRows: unknown[] = await ds.query(
    'SELECT COUNT(*) AS total FROM users WHERE app_id = ?',
    [appId],
  );
  const memberRows: unknown[] = await ds.query(
    'SELECT COUNT(*) AS total FROM users WHERE app_id = ? AND membership_type = 1 ' +
      'AND membership_expire_date > NOW()',
    [appId],
  );
  const codeRows: unknown[] = await ds.query('SELECT COUNT(*) AS total FROM redeem_codes');
  const quotaRows: unknown[] = await ds.query(
    'SELECT COALESCE(SUM(daily_quota), 0) AS total FROM users WHERE app_id = ?',
    [appId],
  );
  return {
    users: pickTotal(userRows, 'total'),
    members: pickTotal(memberRows, 'total'),
    codes: pickTotal(codeRows, 'total'),
    quota: pickTotal(quotaRows, 'total'),
  };
}

/** 把两侧指标整理成可打印的对账行。 */
function buildMetrics(tcb: Metrics, mysql: Metrics): Metric[] {
  return [
    { label: '用户总数', tcb: tcb.users, mysql: mysql.users },
    { label: '会员总数', tcb: tcb.members, mysql: mysql.members },
    { label: '兑换码总数', tcb: tcb.codes, mysql: mysql.codes },
    { label: '额度总量', tcb: tcb.quota, mysql: mysql.quota },
  ];
}

/** 打印对账表：每行输出 TCB / MySQL / 差值。 */
function printMetrics(metrics: Metric[]): void {
  console.log('指标\t\tTCB\t\tMySQL\t\t差值');
  for (const item of metrics) {
    const diff = item.tcb - item.mysql;
    console.log(`${item.label}\t\t${item.tcb}\t\t${item.mysql}\t\t${diff}`);
  }
}

/** 汇总差异：只返回差值 ≠ 0 的指标。 */
function findDiff(metrics: Metric[]): Metric[] {
  return metrics.filter((item) => item.tcb !== item.mysql);
}

/** 打印对账结论并返回是否通过。 */
function report(metrics: Metric[]): boolean {
  printMetrics(metrics);
  const diff = findDiff(metrics);
  if (diff.length === 0) {
    console.log('对账通过：四项指标 TCB 与 MySQL 完全一致。');
    return true;
  }
  console.error(
    `对账失败：${diff.map((item) => `${item.label}(TCB=${item.tcb}, MySQL=${item.mysql})`).join('；')}`,
  );
  return false;
}

/** 入口：凭证/SDK 缺失 → 清晰中文提示 + exit 1；有差异 → exit 1。 */
async function main(): Promise<void> {
  const env: TcbEnv | null = readTcbEnv();
  if (!env) {
    process.exitCode = 1;
    return;
  }
  const db = await connectTcb(env);
  if (!db) {
    process.exitCode = 1;
    return;
  }
  const dataSource = new DataSource(buildDataSourceOptions());
  await dataSource.initialize();
  try {
    const tcb = await readTcbMetrics(db);
    const mysql = await readMysqlMetrics(dataSource, env.appId);
    if (!report(buildMetrics(tcb, mysql))) process.exitCode = 1;
  } finally {
    await dataSource.destroy();
  }
}

main().catch((error: unknown) => {
  console.error(`对账失败：${errorMessage(error)}`);
  process.exitCode = 1;
});
