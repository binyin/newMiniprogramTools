import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/**
 * 分享记录（spec §6.8 `share_records`）。
 *
 * `(app_id, share_id)` 唯一，用于防重放：同一个分享 id 只能兑换一次奖励。
 */
@Entity({ name: 'share_records' })
@Index(['appId', 'shareId'], { unique: true })
export class ShareRecord {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: number;

  @Column({ name: 'app_id', type: 'varchar', length: 32 })
  appId: string;

  /** 分享 id，唯一（与 app_id 组合）。 */
  @Column({ name: 'share_id', type: 'varchar', length: 64 })
  shareId: string;

  /** 分享者 → users.id。 */
  @Column({ name: 'from_user_id', type: 'bigint', nullable: true })
  fromUserId: number | null;

  /** 接收者 → users.id。 */
  @Column({ name: 'to_user_id', type: 'bigint', nullable: true })
  toUserId: number | null;

  /** 分享的提示词（截断 40 字）。 */
  @Column({ name: 'prompt', type: 'varchar', length: 255, nullable: true })
  prompt: string | null;

  /** 分享的音色 URI。 */
  @Column({ name: 'voice_uri', type: 'varchar', length: 255, nullable: true })
  voiceUri: string | null;

  /** 分享的音色 id（32 位 hex，与 custom_voice_roles.id 同构）。 */
  @Column({ name: 'voice_id', type: 'varchar', length: 32, nullable: true })
  voiceId: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date;
}
