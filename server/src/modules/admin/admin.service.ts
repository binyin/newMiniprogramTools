import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { MoreThan, type FindOptionsWhere, type Repository } from 'typeorm';
import { StructuredLogger } from '../../common/logger/structured-logger.js';
import { ConfigService } from '../config/config.service.js';
import { ClientLog, type ClientLogLevel } from '../logs/entities/client-log.entity.js';
import { RedeemCode, type RedeemCodeType } from '../redeem/entities/redeem-code.entity.js';
import { RedeemService } from '../redeem/redeem.service.js';
import { generateBatchId, TYPE_DAYS } from '../redeem/redeem-code.util.js';
import { User } from '../users/entities/user.entity.js';

/** 会员标记：1 = 会员。 */
const MEMBERSHIP_TYPE_MEMBER = 1;
/** 兑换码状态：0 未使用 / 1 已使用。 */
const CODE_STATUS_UNUSED = 0;
const CODE_STATUS_USED = 1;

/** 日志分页默认值与上限（R139）。 */
const DEFAULT_PAGE = 1;
const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 200;
/** 兑换码列表单次最多返回条数。 */
const MAX_CODE_ITEMS = 200;

/** 管理端统计结果。 */
export interface AdminStats {
  users: number;
  members: number;
  codes: number;
  unusedCodes: number;
}

/** 日志查询入参。 */
export interface QueryLogsInput {
  appId?: string;
  level?: string;
  page?: number;
  pageSize?: number;
}

/** 发码入参。 */
export interface GenerateRedeemCodesInput {
  type: RedeemCodeType;
  count: number;
  expiredAt: Date;
}

/** 兑换码查询入参。 */
export interface QueryRedeemCodesInput {
  batchId?: string;
  status?: number;
}

/**
 * 管理端服务：统计、日志查询、写配置、发码、查码。
 *
 * 只被 `AdminController` 调用，鉴权由 `X-Admin-Token` 在守卫层完成。
 */
@Injectable()
export class AdminService {
  constructor(
    @InjectRepository(ClientLog)
    private readonly clientLogRepo: Repository<ClientLog>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    @InjectRepository(RedeemCode)
    private readonly redeemCodeRepo: Repository<RedeemCode>,
    private readonly config: ConfigService,
    private readonly redeem: RedeemService,
    private readonly logger: StructuredLogger,
  ) {}

  /** 该 appId 的用户数 / 有效会员数，以及全表兑换码总数 / 未使用数（R136）。 */
  async stats(appId: string): Promise<AdminStats> {
    const now = new Date();
    const users = await this.userRepo.count({ where: { appId } });
    const members = await this.userRepo.count({
      where: { appId, membershipType: MEMBERSHIP_TYPE_MEMBER, membershipExpireDate: MoreThan(now) },
    });
    const codes = await this.redeemCodeRepo.count();
    const unusedCodes = await this.redeemCodeRepo.count({ where: { status: CODE_STATUS_UNUSED } });
    return { users, members, codes, unusedCodes };
  }

  /** 分页查询客户端日志：appId / level 可选过滤，created_at 倒序。 */
  async queryLogs(q: QueryLogsInput): Promise<{ total: number; items: ClientLog[] }> {
    const page = normalizePage(q.page);
    const pageSize = normalizePageSize(q.pageSize);
    const where: FindOptionsWhere<ClientLog> = {};
    if (q.appId) where.appId = q.appId;
    if (q.level) where.level = q.level as ClientLogLevel;

    const [items, total] = await this.clientLogRepo.findAndCount({
      where,
      order: { createdAt: 'DESC' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    });
    return { total, items };
  }

  /** 写系统配置（ConfigService 内部会删 Redis 热缓存）。 */
  async setConfig(appId: string, key: string, value: string, operator: string): Promise<void> {
    await this.config.setValue(appId, key, value, operator);
    this.logger.info({
      where: 'admin.setConfig',
      what: 'updated',
      context: { appId, key },
    });
  }

  /** 生成一批兑换码：batchId 由管理端生成后透传给 RedeemService（R134）。 */
  async generateRedeemCodes(
    input: GenerateRedeemCodesInput,
  ): Promise<{ batchId: string; codes: string[] }> {
    const batchId = generateBatchId();
    const codes = await this.redeem.generateCodes({ ...input, batchId });
    return { batchId, codes };
  }

  /** 按批次 / 状态查询兑换码：total = used + unused，items 最多 200 条（R136）。 */
  async queryRedeemCodes(
    q: QueryRedeemCodesInput,
  ): Promise<{ total: number; used: number; unused: number; items: RedeemCode[] }> {
    const where = buildCodeWhere(q);
    const used = await this.redeemCodeRepo.count({
      where: { ...where, status: CODE_STATUS_USED },
    });
    const unused = await this.redeemCodeRepo.count({
      where: { ...where, status: CODE_STATUS_UNUSED },
    });
    const items = await this.redeemCodeRepo.find({
      where,
      order: { createdAt: 'DESC' },
      take: MAX_CODE_ITEMS,
    });
    return { total: used + unused, used, unused, items };
  }
}

/** 拼兑换码查询条件：batchId / status 都可选。 */
function buildCodeWhere(q: QueryRedeemCodesInput): FindOptionsWhere<RedeemCode> {
  const where: FindOptionsWhere<RedeemCode> = {};
  if (q.batchId) where.batchId = q.batchId;
  if (q.status !== undefined) where.status = q.status;
  return where;
}

/** 页码归一到合法值：非法或 < 1 取 1。 */
function normalizePage(value?: number): number {
  if (!Number.isInteger(value) || (value as number) < 1) return DEFAULT_PAGE;
  return value as number;
}

/** 每页条数归一：非法或 < 1 取默认值，超过上限截断。 */
function normalizePageSize(value?: number): number {
  if (!Number.isInteger(value) || (value as number) < 1) return DEFAULT_PAGE_SIZE;
  return Math.min(value as number, MAX_PAGE_SIZE);
}

/** 兑换码类型判定，供控制器校验 body（只认自有键，避免 `in` 命中原型链）。 */
export function isRedeemCodeType(value: unknown): value is RedeemCodeType {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(TYPE_DAYS, value);
}
