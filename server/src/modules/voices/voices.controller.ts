import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { AuthUser } from '../../common/decorators/auth-user.js';
import { CurrentUser } from '../../common/decorators/current-user.js';
import { ApiErrorCode, buildApiError } from '../../common/dto/api-error.js';
import {
  type AudioFile,
  type ConsentResult,
  type SharedVoiceResult,
  type VoiceListResult,
  type VoiceUploadResult,
  VoicesService,
} from './voices.service.js';

/** 成功信封的 code。 */
const SUCCESS_CODE = 0;

/** 单音频上限 10MB（微信 wx.uploadFile 单文件上限，R96）。 */
const MAX_AUDIO_BYTES = 10 * 1024 * 1024;

/** `GET /voices` 响应。 */
interface VoiceListResponse extends VoiceListResult {
  code: number;
}

/** `POST /voices` 响应。 */
interface VoiceUploadResponse extends VoiceUploadResult {
  code: number;
}

/** `POST /voices/consent` 响应。 */
interface ConsentResponse extends ConsentResult {
  code: number;
}

/** `GET /voices/shared/:voiceId` 响应。 */
interface SharedVoiceResponse extends SharedVoiceResult {
  code: number;
}

/**
 * 音色端点组：CRUD / 声纹同意 / 分享解析。
 *
 * 全部端点需登录（走全局 AuthGuard，不加 @Public()）。
 * multipart 用 FileInterceptor 直传，不再经微信云存储（R96）。
 * POST/DELETE 显式 @HttpCode(200)：删除契约要求 200 `{code:0}`，不得 204（R155）。
 */
@Controller('voices')
export class VoicesController {
  constructor(private readonly voices: VoicesService) {}

  /** `GET /voices`：角色列表 + 当前数量 + 上限。 */
  @Get()
  async list(@CurrentUser() user: AuthUser): Promise<VoiceListResponse> {
    return { code: SUCCESS_CODE, ...(await this.voices.list(user)) };
  }

  /** `POST /voices`：multipart（file + name + text）上传自定义音色。 */
  @Post()
  @HttpCode(HttpStatus.OK)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_AUDIO_BYTES } }))
  async upload(
    @CurrentUser() user: AuthUser,
    @UploadedFile() file: AudioFile | undefined,
    @Body() body: Record<string, unknown>,
  ): Promise<VoiceUploadResponse> {
    if (!file) {
      throw new BadRequestException(buildApiError(ApiErrorCode.PARAM_ERROR, '音频数据缺失'));
    }
    const name = typeof body?.name === 'string' ? body.name : undefined;
    const text = typeof body?.text === 'string' ? body.text : '';
    if (name === undefined || !text) {
      throw new BadRequestException(buildApiError(ApiErrorCode.PARAM_ERROR, '参数缺失'));
    }
    const result = await this.voices.upload(user, file, name, text);
    return { code: SUCCESS_CODE, ...result };
  }

  /** `DELETE /voices/:id`：删除本人音色，必须 200 `{code:0}`（R155）。 */
  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  async remove(@CurrentUser() user: AuthUser, @Param('id') id: string): Promise<{ code: number }> {
    await this.voices.remove(user, id);
    return { code: SUCCESS_CODE };
  }

  /** `GET /voices/consent`：是否已授权声纹。 */
  @Get('consent')
  async getConsent(@CurrentUser() user: AuthUser): Promise<{ code: number; hasConsent: boolean }> {
    const hasConsent = await this.voices.hasConsent(user);
    return { code: SUCCESS_CODE, hasConsent };
  }

  /** `POST /voices/consent`：body `{consentType}`，幂等记录同意。 */
  @Post('consent')
  @HttpCode(HttpStatus.OK)
  async recordConsent(
    @CurrentUser() user: AuthUser,
    @Body() body: Record<string, unknown>,
  ): Promise<ConsentResponse> {
    const result = await this.voices.recordConsent(user, body?.consentType as string);
    return { code: SUCCESS_CODE, ...result };
  }

  /** `GET /voices/shared/:voiceId?fromOpenid=xxx`：接收方解析分享音色。 */
  @Get('shared/:voiceId')
  async resolveShared(
    @CurrentUser() user: AuthUser,
    @Param('voiceId') voiceId: string,
    @Query('fromOpenid') fromOpenid?: string,
  ): Promise<SharedVoiceResponse> {
    const result = await this.voices.resolveShared(user, voiceId, fromOpenid ?? '');
    return { code: SUCCESS_CODE, ...result };
  }
}
