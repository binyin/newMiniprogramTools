/**
 * 迁移 / 对账脚本共用的 TCB 连接与读取工具。
 *
 * 本任务不允许新增 `@cloudbase/node-sdk` 依赖，所以用**运行期动态 import**
 * 加载 SDK：缺少依赖时给出可操作的中文提示后退出，绝不静默跳过、不打印堆栈。
 */

/** TCB 连接参数（环境变量读取后的强类型形态）。 */
export interface TcbEnv {
  envId: string;
  secretId: string;
  secretKey: string;
  appId: string;
}

/** saygoodlight 的 appid 缺省值（设计文档 §4.1：appid 不得变更）。 */
export const DEFAULT_MIGRATE_APP_ID = 'wx7101ac8682147df6';

/** 单次分页大小（CloudBase 服务端上限 1000）。 */
export const TCB_PAGE_SIZE = 1000;

/** 缺少 SDK / 凭证时统一提示（含 npm 安装命令与 CLI 导出兜底方案）。 */
const SETUP_HINT = [
  '未找到 @cloudbase/node-sdk，请先 npm i @cloudbase/node-sdk --legacy-peer-deps，',
  '或改用 tcb db nosql execute 导出 JSON。',
].join('\n');

/** 动态 import 的间接调用：避免 tsc 在未安装依赖时报「找不到模块」。 */
type DynamicImporter = (specifier: string) => Promise<any>;

const dynamicImport = new Function(
  'specifier',
  'return import(specifier)',
) as unknown as DynamicImporter;

/** 取错误信息（只取 message，迁移脚本不打印堆栈）。 */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * 从环境变量读取 TCB 凭证；缺失时打印清晰提示并返回 null。
 *
 * `MIGRATE_APP_ID` 缺省为 saygoodlight 的 appid。
 */
export function readTcbEnv(source: NodeJS.ProcessEnv = process.env): TcbEnv | null {
  const required = ['TCB_ENV_ID', 'TCB_SECRET_ID', 'TCB_SECRET_KEY'] as const;
  const missing = required.filter((key) => !source[key]?.trim());
  if (missing.length > 0) {
    console.error(`[TCB] 缺少环境变量：${missing.join(' / ')}`);
    console.error(SETUP_HINT);
    return null;
  }
  return {
    envId: source.TCB_ENV_ID!.trim(),
    secretId: source.TCB_SECRET_ID!.trim(),
    secretKey: source.TCB_SECRET_KEY!.trim(),
    appId: source.MIGRATE_APP_ID?.trim() || DEFAULT_MIGRATE_APP_ID,
  };
}

/**
 * 初始化 SDK 并返回 database 句柄；SDK 缺失或初始化失败时返回 null。
 *
 * SDK 是可选依赖：用动态 import 延迟到运行期加载。
 */
export async function connectTcb(env: TcbEnv): Promise<any | null> {
  let sdk: any;
  try {
    sdk = await dynamicImport('@cloudbase/node-sdk');
  } catch {
    console.error(SETUP_HINT);
    return null;
  }
  try {
    const app = sdk.init({ env: env.envId, secretId: env.secretId, secretKey: env.secretKey });
    return app.database();
  } catch (error) {
    console.error(`@cloudbase/node-sdk 初始化失败：${errorMessage(error)}`);
    console.error('请检查 TCB_ENV_ID / TCB_SECRET_ID / TCB_SECRET_KEY 是否正确。');
    return null;
  }
}

/** 分页读取整个集合：limit 1000 + skip，直到某页不足 1000 条。 */
export async function fetchAll(collection: any, pageSize: number = TCB_PAGE_SIZE): Promise<any[]> {
  const docs: any[] = [];
  let offset = 0;
  for (;;) {
    const result = await collection.limit(pageSize).skip(offset).get();
    const batch: any[] = result?.data ?? [];
    docs.push(...batch);
    if (batch.length < pageSize) break;
    offset += pageSize;
  }
  return docs;
}

/** 读取集合总数（TCB 聚合能力有限，能 count 就 count）。 */
export async function countCollection(collection: any): Promise<number> {
  const result = await collection.count();
  const total = Number(result?.total);
  return Number.isFinite(total) ? total : 0;
}
