import { BadRequestException, Controller, Get, Headers, Query } from '@nestjs/common';
import { Public } from '../../common/decorators/public.js';
import { ApiErrorCode, buildApiError } from '../../common/dto/api-error.js';
import { ConfigService } from './config.service.js';

/** 成功信封的 code。 */
const SUCCESS_CODE = 0;

/** 多键查询时 keys 的分隔符。 */
const KEYS_SEPARATOR = ',';

/**
 * 配置读取端点（公开，客户端启动时拉取）。
 *
 * 形态随请求模式变化，与现状 getConfig 云函数一致：
 * - `?key=xxx` → `{code:0, config:<值>}`
 * - `?keys=a,b` → `{code:0, config:{a:...,b:...}}`
 * - 两者都不传 → 400 `{code:-1, error:'缺少 key 或 keys 参数'}`
 */
@Public()
@Controller('config')
export class ConfigController {
  constructor(private readonly config: ConfigService) {}

  @Get()
  async read(
    @Headers('x-app-id') appIdHeader: string | undefined,
    @Query('key') key?: string,
    @Query('keys') keys?: string,
  ): Promise<{ code: number; config: unknown }> {
    const appId = appIdHeader?.trim() ?? '';
    if (!appId) {
      throw new BadRequestException(buildApiError(ApiErrorCode.PARAM_ERROR, '缺少 X-App-Id'));
    }

    const singleKey = typeof key === 'string' ? key.trim() : '';
    if (singleKey) {
      return { code: SUCCESS_CODE, config: await this.config.getValue(appId, singleKey) };
    }

    const keyList = parseKeys(keys);
    if (keyList.length > 0) {
      return { code: SUCCESS_CODE, config: await this.config.getValues(appId, keyList) };
    }

    throw new BadRequestException(
      buildApiError(ApiErrorCode.PARAM_ERROR, '缺少 key 或 keys 参数'),
    );
  }
}

/** `keys=a,b, c` → `['a','b','c']`；空串与纯空白项丢弃。 */
function parseKeys(raw: string | undefined): string[] {
  if (typeof raw !== 'string') return [];
  return raw
    .split(KEYS_SEPARATOR)
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}
