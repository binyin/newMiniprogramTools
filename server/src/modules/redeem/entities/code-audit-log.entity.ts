import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

/**
 * 兑换码审计日志（spec §6.6 `code_audit_logs`）。
 *
 * 每次兑换尝试都留痕（含失败原因），日志保留 365 天（expire_at 到期清理）。
 */
@Entity({ name: 'code_audit_logs' })
export class CodeAuditLog {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: number;

  @Column({ name: 'app_id', type: 'varchar', length: 32 })
  appId: string;

  /** 码前缀（打码后落库，避免日志泄露完整兑换码）。 */
  @Column({ name: 'code_prefix', type: 'varchar', length: 16 })
  codePrefix: string;

  /** 完整兑换码。 */
  @Column({ name: 'code_full', type: 'varchar', length: 32 })
  codeFull: string;

  /** 兑换人 → users.id（未登录时为空）。 */
  @Column({ name: 'user_id', type: 'bigint', nullable: true })
  userId: number | null;

  /** 请求来源 IP。 */
  @Column({ name: 'ip', type: 'varchar', length: 45 })
  ip: string;

  /** 客户端 UA。 */
  @Column({ name: 'user_agent', type: 'varchar', length: 255 })
  userAgent: string;

  /** 结果标识，如 success / invalid / expired。 */
  @Column({ name: 'result', type: 'varchar', length: 32 })
  result: string;

  /** 失败原因说明。 */
  @Column({ name: 'reason', type: 'varchar', length: 255 })
  reason: string;

  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date;

  /** 保留到期时间（365 天）。 */
  @Column({ name: 'expire_at', type: 'datetime' })
  expireAt: Date;
}
