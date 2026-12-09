import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { RateLimitModule } from '../../common/rate-limit/rate-limit.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { ClientLog } from './entities/client-log.entity.js';
import { LogsController } from './logs.controller.js';
import { LogsService } from './logs.service.js';

/**
 * 客户端日志模块：`POST /logs` 端点。
 *
 * import AuthModule 是为了注入 AuthService 做可选鉴权（R126/R129）；
 * RateLimitModule 是 @Global()，但仍显式 import 以表明依赖。
 * StructuredLogger 由 @Global() 模块提供，无需 import。
 * 必须在 AppModule 注册，否则端点 404。
 */
@Module({
  imports: [TypeOrmModule.forFeature([ClientLog]), AuthModule, RateLimitModule],
  controllers: [LogsController],
  providers: [LogsService],
})
export class LogsModule {}
