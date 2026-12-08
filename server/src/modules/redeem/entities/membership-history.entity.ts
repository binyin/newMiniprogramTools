import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

/**
 * 会员变更历史（spec §6.6 `membership_history`）。
 *
 * 记录每次会员开通/续期/到期变更的起止到期日与操作来源。
 */
@Entity({ name: 'membership_history' })
export class MembershipHistory {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: number;

  @Column({ name: 'app_id', type: 'varchar', length: 32 })
  appId: string;

  /** → users.id。 */
  @Column({ name: 'user_id', type: 'bigint' })
  userId: number;

  /** 动作标识，如 redeem / expire / admin_grant。 */
  @Column({ name: 'action', type: 'varchar', length: 32 })
  action: string;

  /** 变更前的会员到期时间。 */
  @Column({ name: 'from_expire_date', type: 'datetime', nullable: true })
  fromExpireDate: Date | null;

  /** 变更后的会员到期时间。 */
  @Column({ name: 'to_expire_date', type: 'datetime', nullable: true })
  toExpireDate: Date | null;

  /** 关联的兑换码。 */
  @Column({ name: 'code', type: 'varchar', length: 32, nullable: true })
  code: string | null;

  /** 操作来源（系统动作或管理端账号）。 */
  @Column({ name: 'operator', type: 'varchar', length: 64 })
  operator: string;

  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date;
}
