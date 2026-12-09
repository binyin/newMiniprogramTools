import type { DataSource } from 'typeorm';
import { encryptSecret } from '../../common/crypto/crypto.service.js';
import { StructuredLogger } from '../../common/logger/structured-logger.js';
import { MiniApp } from '../../modules/auth/entities/mini-app.entity.js';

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
 * 每次执行密文都不同（AES-GCM 随机 iv），这是预期行为；upsert 会覆盖旧密文。
 */
export function buildDefaultMiniApps(
  appSecret: string,
  masterKey: Buffer,
): Array<MiniAppSeed & { appSecretEnc: Buffer }> {
  const appSecretEnc = encryptSecret(appSecret, masterKey);
  return DEFAULT_MINI_APPS.map((item) => ({ ...item, appSecretEnc }));
}

/**
 * 写入默认接入方。
 *
 * 按 `app_id` upsert，可重复执行；返回写入条数。
 */
export async function seedMiniApps(
  dataSource: DataSource,
  appSecret: string,
  masterKey: Buffer,
): Promise<number> {
  const repository = dataSource.getRepository(MiniApp);
  const rows = buildDefaultMiniApps(appSecret, masterKey);

  await repository.upsert(rows, ['appId']);

  new StructuredLogger({ component: 'seed' }, 'info').info({
    where: 'seed.mini_apps',
    what: 'upserted',
    context: { appIds: rows.map((item) => item.appId), count: rows.length },
  });
  return rows.length;
}
