import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

/**
 * 音色操作审计日志（spec §6.6 `voice_audit_logs`）。
 *
 * 记录音色创建/训练/删除等动作与结果，便于追溯音色资源归属。
 */
@Entity({ name: 'voice_audit_logs' })
export class VoiceAuditLog {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: number;

  @Column({ name: 'app_id', type: 'varchar', length: 32 })
  appId: string;

  /** 用户 → users.id。 */
  @Column({ name: 'user_id', type: 'bigint' })
  userId: number;

  /** 动作标识，如 create / train / delete。 */
  @Column({ name: 'action', type: 'varchar', length: 32 })
  action: string;

  /** 音色展示名。 */
  @Column({ name: 'voice_name', type: 'varchar', length: 64 })
  voiceName: string;

  /** 训练产物 URI。 */
  @Column({ name: 'voice_uri', type: 'varchar', length: 255 })
  voiceUri: string;

  /** 结果标识，如 success / failed。 */
  @Column({ name: 'result', type: 'varchar', length: 32 })
  result: string;

  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date;
}
