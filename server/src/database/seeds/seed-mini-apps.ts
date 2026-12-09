import type { DataSource } from 'typeorm';
import { In } from 'typeorm';
import { encryptSecret } from '../../common/crypto/crypto.service.js';
import { StructuredLogger } from '../../common/logger/structured-logger.js';
import { MiniApp } from '../../modules/auth/entities/mini-app.entity.js';
import type { SeedResult } from './seed-result.js';

/** mini_apps 种子元数据（不含机密，appSecret 运行时加密）。 */
export interface MiniAppSeed {
  appId: string;
  name: string;
  enabled: number;
}

/**
 * 默认接入方（spec §6.1）。
 *
 * 当前只有 saygoodlight 使用的小程序；新增 appid 时在这里追加一条。
 * appSecret 绝不写死在代码里，由种子运行时从 WECHAT_APP_SECRET 读取后加密。
 */
export const DEFAULT_MINI_APPS: readonly MiniAppSeed[] = [
  { appId: 'wx7101ac8682147df6', name: '贝塔工具箱', enabled: 1 },
];

/**
 * 用 APP_SECRET_MASTER_KEY 加密默认接入方的 appSecret，生成可落库的行。
 *
 * 每次执行密文都不同（AES-GCM 随机 iv），这是预期行为。
 */
export function buildDefaultMiniApps(
  appSecret: string,
  masterKey: Buffer,
): Array<MiniAppSeed & { appSecretEnc: Buffer }> {
  const appSecretEnc = encryptSecret(appSecret, masterKey);
  return DEFAULT_MINI_APPS.map((item) => ({ ...item, appSecretEnc }));
}

/**
 * 写入缺失的默认接入方。
 *
 * 非破坏性：先查已存在的 app_id，已存在则整条跳过（不覆盖 name/app_secret_enc/enabled）；
 * 只插入缺失记录。返回 inserted/skipped。
 */
export async function seedMiniApps(
  dataSource: DataSource,
  appSecret: string,
  masterKey: Buffer,
): Promise<SeedResult> {
  const repository = dataSource.getRepository(MiniApp);
  const appIds = DEFAULT_MINI_APPS.map((item) => item.appId);
  const existing = await repository.find({
    where: { appId: In(appIds) },
    select: { appId: true },
  });
  const existingIds = new Set(existing.map((row) => row.appId));
  const missing = buildDefaultMiniApps(appSecret, masterKey).filter(
    (row) => !existingIds.has(row.appId),
  );

  if (missing.length > 0) {
    await repository.insert(missing);
  }

  const result: SeedResult = {
    inserted: missing.length,
    skipped: DEFAULT_MINI_APPS.length - missing.length,
  };
  new StructuredLogger({ component: 'seed' }, 'info').info({
    where: 'seed.mini_apps',
    what: 'inserted',
    context: {
      appIds: missing.map((item) => item.appId),
      inserted: result.inserted,
      skipped: result.skipped,
    },
  });
  return result;
}
