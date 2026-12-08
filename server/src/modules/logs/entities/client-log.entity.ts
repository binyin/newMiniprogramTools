import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/** 客户端日志级别。 */
export type ClientLogLevel = 'INFO' | 'WARN' | 'ERROR' | 'DEBUG';

/**
 * 客户端日志（spec §6.9 `client_logs`）。
 *
 * 小程序端上报的运行日志，保留 30 天（expire_at 到期清理）。
 */
@Entity({ name: 'client_logs' })
@Index(['appId', 'createdAt'])
@Index(['expireAt'])
export class ClientLog {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: number;

  @Column({ name: 'app_id', type: 'varchar', length: 32 })
  appId: string;

  /** 上报者 openid（未登录时为空）。 */
  @Column({ name: 'openid', type: 'varchar', length: 64, nullable: true })
  openid: string | null;

  /** 日志级别。 */
  @Column({ name: 'level', type: 'enum', enum: ['INFO', 'WARN', 'ERROR', 'DEBUG'] })
  level: ClientLogLevel;

  /** 业务模块名。 */
  @Column({ name: 'module', type: 'varchar', length: 64 })
  module: string;

  /** 动作名。 */
  @Column({ name: 'action', type: 'varchar', length: 64 })
  action: string;

  /** 上下文（JSON，可为 null）。 */
  @Column({ name: 'context', type: 'simple-json', nullable: true })
  context: unknown;

  /** 错误详情（JSON，可为 null）。 */
  @Column({ name: 'error', type: 'simple-json', nullable: true })
  error: unknown;

  /** 客户端环境信息（JSON，可为 null）。 */
  @Column({ name: 'client_info', type: 'simple-json', nullable: true })
  clientInfo: unknown;

  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date;

  /** 保留到期时间（30 天）。 */
  @Column({ name: 'expire_at', type: 'datetime' })
  expireAt: Date;
}
