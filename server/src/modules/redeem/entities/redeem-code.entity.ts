import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/** 兑换码类型：30 / 90 / 365 天。 */
export type RedeemCodeType = 'MONTH' | 'QUARTER' | 'YEAR';

/**
 * 兑换码（spec §6.5 `redeem_codes`）。
 *
 * code 是 12 位：2 位实例 ID + 8 位主体 + 2 位校验位；batch_id 形如
 * `batch_{ts}_{hex4}`，用于按批次作废。
 */
@Entity({ name: 'redeem_codes' })
@Index(['code'], { unique: true })
@Index(['batchId'])
@Index(['status', 'expiredAt'])
@Index(['redeemedUserId'])
export class RedeemCode {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: number;

  /** 12 位兑换码，全局唯一。 */
  @Column({ name: 'code', type: 'varchar', length: 32 })
  code: string;

  /** 实例 ID（2 位）。 */
  @Column({ name: 'instance_id', type: 'varchar', length: 4 })
  instanceId: string;

  /** 校验位（2 位）：前 10 位 charCode 求和 % 100。 */
  @Column({ name: 'check_digit', type: 'varchar', length: 4 })
  checkDigit: string;

  /** 批次号 `batch_{ts}_{hex4}`。 */
  @Column({ name: 'batch_id', type: 'varchar', length: 64 })
  batchId: string;

  /** 兑换时长类型。 */
  @Column({ name: 'type', type: 'enum', enum: ['MONTH', 'QUARTER', 'YEAR'] })
  type: RedeemCodeType;

  /** 0 未使用 / 1 已使用。 */
  @Column({ name: 'status', type: 'tinyint', default: 0 })
  status: number;

  /** 过期时间。 */
  @Column({ name: 'expired_at', type: 'datetime' })
  expiredAt: Date;

  /** 兑换时间。 */
  @Column({ name: 'redeemed_at', type: 'datetime', nullable: true })
  redeemedAt: Date | null;

  /** 兑换人 → users.id。 */
  @Column({ name: 'redeemed_user_id', type: 'bigint', nullable: true })
  redeemedUserId: number | null;

  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date;
}
