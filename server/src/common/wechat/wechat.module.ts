import { Module } from '@nestjs/common';
import { WechatService } from './wechat.service.js';

/**
 * 微信接口客户端模块。
 * 只被需要换 openid 的认证模块 import，不设 @Global()。
 */
@Module({
  providers: [WechatService],
  exports: [WechatService],
})
export class WechatModule {}
