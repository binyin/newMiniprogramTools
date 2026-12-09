import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { Admin } from '../../common/decorators/admin.js';
import { Public } from '../../common/decorators/public.js';
import { ApiErrorCode, buildApiError } from '../../common/dto/api-error.js';
import { TYPE_DAYS } from '../redeem/redeem-code.util.js';
import type { RedeemCodeType } from '../redeem/entities/redeem-code.entity.js';
import {
  AdminService,
  isRedeemCodeType,
  type QueryLogsInput,
  type QueryRedeemCodesInput,
} from './admin.service.js';

/** 成功信封的 code。 */
const SUCCESS_CODE = 0;
/** 单次发码上限，与 RedeemService 校验口径一致。 */
const MAX_GENERATE_COUNT = 1000;
/** 一天毫秒数，用于计算默认过期时间。 */
const MS_PER_DAY = 24 * 60 * 60 * 1000;
/** 写配置的固定操作者标识。 */
const ADMIN_OPERATOR = 'admin';

/**
 * 管理端端点：`/api/v1/admin/*`。
 *
 * 同时挂 `@Public()` 与 `@Admin()`：前者让全局 AuthGuard 放行（管理端没有
 * 用户 Bearer token），后者用 `AdminGuard` 校验 `X-Admin-Token`。缺一不可。
 * 管理端不信任 body/query 里的用户身份，只认 token。
 */
@Controller('admin')
@Public()
@Admin()
export class AdminController {
  constructor(private readonly service: AdminService) {}

  /** `GET /admin/stats?appId=`：用户 / 会员 / 兑换码统计。 */
  @Get('stats')
  async stats(@Query('appId') appId: string | undefined): Promise<Record<string, unknown>> {
    const targetAppId = requireAppId(appId);
    const result = await this.service.stats(targetAppId);
    return { code: SUCCESS_CODE, ...result };
  }

  /** `GET /admin/logs?appId=&level=&page=&pageSize=`：分页查询客户端日志。 */
  @Get('logs')
  async queryLogs(
    @Query('appId') appId: string | undefined,
    @Query('level') level: string | undefined,
    @Query('page') page: string | undefined,
    @Query('pageSize') pageSize: string | undefined,
  ): Promise<Record<string, unknown>> {
    const input: QueryLogsInput = {
      appId: trimOptional(appId),
      level: trimOptional(level),
      page: parseInteger(page),
      pageSize: parseInteger(pageSize),
    };
    const result = await this.service.queryLogs(input);
    return { code: SUCCESS_CODE, ...result };
  }

  /** `PUT /admin/config/:key?appId=` body `{value}`：写配置并清 Redis 缓存。 */
  @Put('config/:key')
  @HttpCode(HttpStatus.OK)
  async setConfig(
    @Param('key') key: string | undefined,
    @Query('appId') appId: string | undefined,
    @Body() body: Record<string, unknown> | undefined,
  ): Promise<Record<string, unknown>> {
    const targetAppId = requireAppId(appId);
    const configKey = key?.trim();
    if (!configKey) throw badRequest('缺少 key');
    if (!body || body.value === undefined) throw badRequest('缺少 value');
    await this.service.setConfig(targetAppId, configKey, String(body.value), ADMIN_OPERATOR);
    return { code: SUCCESS_CODE };
  }

  /** `POST /admin/redeem-codes` body `{type, count, expiredAt?}`：批量发码。 */
  @Post('redeem-codes')
  @HttpCode(HttpStatus.OK)
  async generateRedeemCodes(
    @Body() body: Record<string, unknown> | undefined,
  ): Promise<Record<string, unknown>> {
    const type = body?.type;
    if (!isRedeemCodeType(type)) throw badRequest('兑换码类型必须是 MONTH/QUARTER/YEAR');
    const count = body?.count;
    if (!Number.isInteger(count) || (count as number) < 1 || (count as number) > MAX_GENERATE_COUNT) {
      throw badRequest(`发码数量必须是 1-${MAX_GENERATE_COUNT} 的整数`);
    }
    const expiredAt = resolveExpiredAt(body?.expiredAt, type);
    const result = await this.service.generateRedeemCodes({
      type,
      count: count as number,
      expiredAt,
    });
    return { code: SUCCESS_CODE, ...result };
  }

  /** `GET /admin/redeem-codes?batchId=&status=`：按批次 / 状态查询兑换码。 */
  @Get('redeem-codes')
  async queryRedeemCodes(
    @Query('batchId') batchId: string | undefined,
    @Query('status') status: string | undefined,
  ): Promise<Record<string, unknown>> {
    const input: QueryRedeemCodesInput = {
      batchId: trimOptional(batchId),
      status: parseInteger(status),
    };
    const result = await this.service.queryRedeemCodes(input);
    return { code: SUCCESS_CODE, ...result };
  }
}

/** 构造 400 参数错误信封。 */
function badRequest(message: string): BadRequestException {
  return new BadRequestException(buildApiError(ApiErrorCode.PARAM_ERROR, message));
}

/** appId 是必填 query 参数，缺失 / 空白一律 400。 */
function requireAppId(raw: string | undefined): string {
  const appId = raw?.trim();
  if (!appId) throw badRequest('缺少 appId');
  return appId;
}

/** 去空白；空串视为未提供。 */
function trimOptional(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

/** 手动解析整数 query 参数；非法值返回 undefined，交给 service 用默认值。 */
function parseInteger(raw: string | undefined): number | undefined {
  if (raw === undefined || raw.trim() === '') return undefined;
  const value = Number.parseInt(raw, 10);
  return Number.isNaN(value) ? undefined : value;
}

/** 解析发码过期时间：缺省按类型天数从当前时刻顺延。 */
function resolveExpiredAt(raw: unknown, type: RedeemCodeType): Date {
  if (raw === undefined || raw === null || raw === '') {
    return new Date(Date.now() + TYPE_DAYS[type] * MS_PER_DAY);
  }
  const date = raw instanceof Date ? raw : new Date(String(raw));
  if (Number.isNaN(date.getTime())) throw badRequest('expiredAt 格式错误');
  return date;
}
