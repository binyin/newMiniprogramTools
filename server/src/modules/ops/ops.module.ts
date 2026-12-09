import { Module } from '@nestjs/common';
import { CleanupService } from './cleanup.service.js';

/**
 * 运维模块：承载定时清理任务。
 *
 * `@Cron` 由 AppModule 的 `ScheduleModule.forRoot()` 激活；
 * DataSource 与 StructuredLogger 都来自 @Global() 模块。
 */
@Module({
  providers: [CleanupService],
  exports: [CleanupService],
})
export class OpsModule {}
