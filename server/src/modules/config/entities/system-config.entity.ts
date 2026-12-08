import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/**
 * 系统配置（spec §6.3 `system_config`）。
 *
 * 每个 appid 一份配置，`(app_id, config_key)` 唯一。
 * 默认值由种子脚本写入，代码内不保留默认值（除关键路径的安全兜底）。
 */
@Entity({ name: 'system_config' })
@Index(['appId', 'configKey'], { unique: true })
export class SystemConfig {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: number;

  @Column({ name: 'app_id', type: 'varchar', length: 32 })
  appId: string;

  /** 配置键，如 token_expire_hours / default_daily_quota。 */
  @Column({ name: 'config_key', type: 'varchar', length: 64 })
  configKey: string;

  /** 配置值（TEXT，长度不设限）。 */
  @Column({ name: 'config_value', type: 'text' })
  configValue: string;

  /** 最后一次修改的管理端账号。 */
  @Column({ name: 'updated_by', type: 'varchar', length: 64, nullable: true })
  updatedBy: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date;
}
