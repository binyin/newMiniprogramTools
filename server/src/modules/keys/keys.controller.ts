import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import {
  type BaiduAsrResult,
  type LlmKeyResult,
  KeysService,
} from './keys.service.js';

/** 成功信封的 code。 */
const SUCCESS_CODE = 0;

/** `POST /keys/llm` 响应：扁平 `{code:0, ...业务字段}`。 */
interface LlmKeyHttpResponse extends LlmKeyResult {
  code: number;
}

/** `POST /keys/asr/baidu` 响应：扁平 `{code:0, ...业务字段}`。 */
interface BaiduAsrHttpResponse extends BaiduAsrResult {
  code: number;
}

/**
 * 密钥下发端点。
 *
 * 两个端点都需登录态：走全局 AuthGuard（Bearer token + X-App-Id），不加 @Public()。
 * provider 不用 enum DTO 校验 —— 非法值由 service 统一返回业务错误
 * `{code:-1,error:'不支持的 provider'}`，避免框架校验消息与契约不一致（R82）。
 */
@Controller('keys')
export class KeysController {
  constructor(private readonly keys: KeysService) {}

  @Post('llm')
  @HttpCode(HttpStatus.OK)
  async llm(@Body() body: { provider?: string }): Promise<LlmKeyHttpResponse> {
    const result = await this.keys.issueLlmKey(body?.provider);
    return { code: SUCCESS_CODE, ...result };
  }

  @Post('asr/baidu')
  @HttpCode(HttpStatus.OK)
  async baiduAsr(): Promise<BaiduAsrHttpResponse> {
    const result = await this.keys.issueBaiduAsrCredentials();
    return { code: SUCCESS_CODE, ...result };
  }
}
