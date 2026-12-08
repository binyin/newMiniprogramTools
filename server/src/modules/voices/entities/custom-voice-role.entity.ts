import { Column, CreateDateColumn, Entity, Index, PrimaryColumn, UpdateDateColumn } from 'typeorm';

/**
 * 自定义音色角色（spec §6.7 `custom_voice_roles`）。
 *
 * 主键是 32 位小写 hex（CHAR(32)），不是自增数字：客户端 `share-query.ts`
 * 写死 `/^[a-f0-9]{32}$/i`，voiceId 要经分享链接跨用户传递；TCB 的 `_id`
 * 本身就是 32 hex，迁移可零转换直传。
 */
@Entity({ name: 'custom_voice_roles' })
@Index(['appId', 'userId'])
@Index(['appId', 'userId', 'createdAt'])
export class CustomVoiceRole {
  /** 32 位小写 hex（crypto.randomBytes(16).toString('hex')）。 */
  @PrimaryColumn({ name: 'id', type: 'char', length: 32 })
  id: string;

  @Column({ name: 'app_id', type: 'varchar', length: 32 })
  appId: string;

  /** 归属用户 → users.id。 */
  @Column({ name: 'user_id', type: 'bigint' })
  userId: number;

  /** 展示名。 */
  @Column({ name: 'name', type: 'varchar', length: 64 })
  name: string;

  /** 硅基流动侧标识（openid 前缀 + name MD5 前 6）。 */
  @Column({ name: 'custom_name', type: 'varchar', length: 64 })
  customName: string;

  /** 训练产物在硅基流动侧的 URI。 */
  @Column({ name: 'siliconflow_uri', type: 'varchar', length: 255 })
  siliconflowUri: string;

  /** 试听文案。 */
  @Column({ name: 'preview_text', type: 'varchar', length: 255, nullable: true })
  previewText: string | null;

  /** 保留字段（迁移历史数据用）；新逻辑走 `voice_consents`。 */
  @Column({ name: 'consent', type: 'tinyint', default: 1 })
  consent: number;

  /** 分享接收方记录来源用户 → users.id。 */
  @Column({ name: 'shared_from_user_id', type: 'bigint', nullable: true })
  sharedFromUserId: number | null;

  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'datetime', precision: 3 })
  updatedAt: Date;
}
