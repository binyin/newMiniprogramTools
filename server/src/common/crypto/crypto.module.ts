import { Global, Module } from '@nestjs/common';
import { CryptoService } from './crypto.service.js';

/**
 * 加密能力模块。
 *
 * 必须是 @Global()：AdminGuard（经 @Admin() 挂到管理模块）与认证模块
 * 都要注入 CryptoService，而它们只 import 自己的领域模块。
 */
@Global()
@Module({
  providers: [CryptoService],
  exports: [CryptoService],
})
export class CryptoModule {}
