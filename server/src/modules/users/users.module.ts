import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SystemConfigModule } from '../config/config.module.js';
import { User } from './entities/user.entity.js';
import { UsersController } from './users.controller.js';
import { UsersService } from './users.service.js';

/**
 * 用户信息模块：`GET /users/me`。
 *
 * SystemConfigModule 非 @Global，必须显式 import 才能注入 ConfigService。
 */
@Module({
  imports: [TypeOrmModule.forFeature([User]), SystemConfigModule],
  controllers: [UsersController],
  providers: [UsersService],
})
export class UsersModule {}
