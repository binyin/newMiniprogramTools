import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ConfigController } from './config.controller.js';
import { ConfigService } from './config.service.js';
import { SystemConfig } from './entities/system-config.entity.js';

/**
 * 配置模块：公开读取端点 + 配置服务。
 *
 * 类名用 SystemConfigModule 而不是 ConfigModule，避免与 @nestjs/config 的
 * ConfigModule 同名混淆。exports ConfigService 供管理端（T13）复用写配置。
 */
@Module({
  imports: [TypeOrmModule.forFeature([SystemConfig])],
  controllers: [ConfigController],
  providers: [ConfigService],
  exports: [ConfigService],
})
export class SystemConfigModule {}
