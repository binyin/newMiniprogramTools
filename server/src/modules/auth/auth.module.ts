import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { WechatModule } from '../../common/wechat/wechat.module.js';
import { SystemConfig } from '../config/entities/system-config.entity.js';
import { User } from '../users/entities/user.entity.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { MiniApp } from './entities/mini-app.entity.js';

/**
 * 认证模块：登录端点 + 会话服务。
 *
 * exports: [AuthService] 是硬要求（R126）：全局 AuthGuard 在 AppModule
 * 注入上下文里解析，只能从本模块的 exports 拿到 AuthService。
 */
@Module({
  imports: [TypeOrmModule.forFeature([MiniApp, User, SystemConfig]), WechatModule],
  controllers: [AuthController],
  providers: [AuthService],
  exports: [AuthService],
})
export class AuthModule {}
