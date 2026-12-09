import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { businessDateTransformer } from '../../../common/database/column-transformers.js';

/**
 * 用户（spec §6.2 `users`）。
 *
 * 额度只有一个权威来源：`dailyQuota` 存**当日剩余**额度（跨天重置为配额值，
 * 消费时原子递减）；`dailyQuotaDate` 是业务日（Asia/Shanghai 日历日）。
 * `daily_usage.story_count` 只作审计，不参与额度计算。
 *
 * 所有查询条件恒含 `appId`（多 appid 隔离，spec §4.3）。
 */
@Entity({ name: 'users' })
@Index(['appId', 'openid'], { unique: true })
@Index(['appId', 'membershipType', 'membershipExpireDate'])
export class User {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: number;

  @Column({ name: 'app_id', type: 'varchar', length: 32 })
  appId: string;

  /** 微信 openid，同一 appid 下唯一。 */
  @Column({ name: 'openid', type: 'varchar', length: 64 })
  openid: string;

  /** 微信返回 unionid 时才有值。 */
  @Column({ name: 'unionid', type: 'varchar', length: 64, nullable: true })
  unionid: string | null;

  /** 预留字段，当前不采集。 */
  @Column({ name: 'phone', type: 'varchar', length: 20, nullable: true })
  phone: string | null;

  // TODO(会员二期): 改为跨 app 统一会员权益，当前仍按 app_id 隔离
  /** 0 免费 / 1 会员。 */
  @Column({ name: 'membership_type', type: 'tinyint', default: 0 })
  membershipType: number;

  /** 会员到期时间。 */
  @Column({ name: 'membership_expire_date', type: 'datetime', nullable: true })
  membershipExpireDate: Date | null;

  /** 当日剩余额度（不是配额值）。 */
  @Column({ name: 'daily_quota', type: 'int', default: 5 })
  dailyQuota: number;

  /** 业务日（Asia/Shanghai），'YYYY-MM-DD'。 */
  @Column({
    name: 'daily_quota_date',
    type: 'date',
    utc: true,
    transformer: businessDateTransformer,
  })
  dailyQuotaDate: string;

  /** 分享奖励只发一次：记录首次发放时间。 */
  @Column({ name: 'received_share_reward_at', type: 'datetime', nullable: true })
  receivedShareRewardAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'datetime', precision: 3 })
  updatedAt: Date;
}
