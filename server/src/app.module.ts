import { Module } from '@nestjs/common';
import { AppConfig } from './common/config/app.config.js';
import { ConfigModuleRoot } from './common/config/config.module.js';
import { AppLogger } from './common/logger/app-logger.js';
import { StructuredLogger, type LogLevel } from './common/logger/structured-logger.js';
import { HealthModule } from './modules/health/health.module.js';

/**
 * 应用根模块。
 * Task 1 只装配配置 + 健康检查；
 * DatabaseModule 属于 Task 3、RedisModule 属于 Task 2，暂不引入。
 */
@Module({
  imports: [ConfigModuleRoot, HealthModule],
  providers: [
    {
      provide: StructuredLogger,
      useFactory: (config: AppConfig): StructuredLogger =>
        new StructuredLogger({ component: 'server' }, config.logLevel as LogLevel),
      inject: [AppConfig],
    },
    AppLogger,
  ],
  exports: [StructuredLogger, AppLogger],
})
export class AppModule {}
