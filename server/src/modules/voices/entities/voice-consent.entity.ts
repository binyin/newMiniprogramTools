import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/**
 * 音色授权记录（spec §6.7 `voice_consents`）。
 *
 * `(app_id, user_id, consent_type)` 唯一 —— 取代旧的 `__consent_record__`
 * 特殊行，角色列表不再被污染，角色配额不再被占用。
 */
@Entity({ name: 'voice_consents' })
@Index(['appId', 'userId', 'consentType'], { unique: true })
export class VoiceConsent {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: number;

  @Column({ name: 'app_id', type: 'varchar', length: 32 })
  appId: string;

  /** 用户 → users.id。 */
  @Column({ name: 'user_id', type: 'bigint' })
  userId: number;

  /** 授权类型标识。 */
  @Column({ name: 'consent_type', type: 'varchar', length: 32 })
  consentType: string;

  /** 授权时间。 */
  @Column({ name: 'granted_at', type: 'datetime' })
  grantedAt: Date;

  /** 撤销时间（未撤销为空）。 */
  @Column({ name: 'revoked_at', type: 'datetime', nullable: true })
  revokedAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date;
}
