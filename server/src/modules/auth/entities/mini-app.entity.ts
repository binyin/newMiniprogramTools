import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

/**
 * 接入方登记（spec §6.1 `mini_apps`）。
 *
 * 一个小程序 appid 一条记录；`app_secret_enc` 是 AES-256-GCM 加密后的 appSecret，
 * 用 VARBINARY(512) 存密文，密钥来自 APP_SECRET_MASTER_KEY。
 */
@Entity({ name: 'mini_apps' })
export class MiniApp {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: number;

  /** 微信 appid，全局唯一。 */
  @Column({ name: 'app_id', type: 'varchar', length: 32, unique: true })
  appId: string;

  /** 展示名。 */
  @Column({ name: 'name', type: 'varchar', length: 64 })
  name: string;

  /** AES-256-GCM 加密后的 appSecret 密文。 */
  @Column({ name: 'app_secret_enc', type: 'varbinary', length: 512 })
  appSecretEnc: Buffer;

  /** 停用开关：1 启用 / 0 停用。 */
  @Column({ name: 'enabled', type: 'tinyint', default: 1 })
  enabled: number;

  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'datetime', precision: 3 })
  updatedAt: Date;
}
