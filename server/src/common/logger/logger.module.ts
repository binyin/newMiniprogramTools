import { Global, Module } from '@nestjs/common';
import { AppConfig } from '../config/app.config.js';
import { ConfigModuleRoot } from '../config/config.module.js';
import { AppLogger } from './app-logger.js';
import { StructuredLogger, type LogLevel } from './structured-logger.js';

/**
 * 日志模块：提供结构化日志器与 Nest 框架日志适配器。
 *
 * 必须是 @Global()：Task 2+ 的业务 Service 都要注入 StructuredLogger 打结构化日志，
 * 而业务模块只会 import 自己的领域模块，不会 import 根模块 ——
 * 根模块的 exports 对下级模块无效，只有 @Global() 的 exports 才是全容器可见。
 */
@Global()
@Module({
  imports: [ConfigModuleRoot],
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
export class LoggerModuleRoot {}
