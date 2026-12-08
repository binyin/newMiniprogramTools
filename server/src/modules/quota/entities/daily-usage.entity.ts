import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { businessDateTransformer } from '../../../common/database/column-transformers.js';

/**
 * 每日用量（spec §6.4 `daily_usage`）。
 *
 * 每天每个用户一条，审计用：`story_count` 只作运营统计，**不参与额度计算**
 * （额度唯一权威来源是 `users.daily_quota`）。
 */
@Entity({ name: 'daily_usage' })
@Index(['appId', 'userId', 'usageDate'], { unique: true })
export class DailyUsage {
  @PrimaryGeneratedColumn({ type: 'bigint' })
  id: number;

  @Column({ name: 'app_id', type: 'varchar', length: 32 })
  appId: string;

  /** → users.id（应用层保证引用完整性，不建外键，spec §6）。 */
  @Column({ name: 'user_id', type: 'bigint' })
  userId: number;

  /** 业务日（Asia/Shanghai），'YYYY-MM-DD'。 */
  @Column({
    name: 'usage_date',
    type: 'date',
    utc: true,
    transformer: businessDateTransformer,
  })
  usageDate: string;

  /** 当日故事数，仅审计。 */
  @Column({ name: 'story_count', type: 'int', default: 0 })
  storyCount: number;

  /** 明细：`[{prompt, createdAt}]`（JSON，可为 null）。 */
  @Column({ name: 'usage_details', type: 'simple-json', nullable: true })
  usageDetails: unknown;

  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'datetime', precision: 3 })
  updatedAt: Date;
}
