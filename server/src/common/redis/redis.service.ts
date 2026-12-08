import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import { Redis } from 'ioredis';
import { StructuredLogger } from '../logger/structured-logger.js';

/**
 * Redis 窄接口：限流等业务只依赖这 6 个原子操作。
 *
 * 抽成接口是为了让业务服务能用内存替身做单测，不必依赖真实 Redis；
 * 实现类是 RedisService，测试替身只需实现同一组方法。
 */
export interface RedisLike {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
  del(key: string): Promise<void>;
  incr(key: string): Promise<number>;
  expire(key: string, seconds: number): Promise<void>;
  ttl(key: string): Promise<number>;
}

/**
 * RedisLike 的 DI 令牌。
 * 接口在编译后被擦除、不能直接当 provider token，用 Symbol 显式绑定到 RedisService。
 */
export const REDIS_LIKE = Symbol('REDIS_LIKE');

/** ioredis 客户端的 DI 令牌：全局单例，由 RedisModule 的工厂创建。 */
export const REDIS_CLIENT = Symbol('REDIS_CLIENT');

/**
 * Redis 访问服务：包装 ioredis，统一 TTL 语义并收敛错误日志。
 *
 * 客户端本身是单例，由 RedisModule 用工厂注入（配置来自 AppConfig.redisUrl）；
 * 这里只负责命令封装，不负责连接参数。
 *
 * ioredis 是 CJS 包：nodenext 下 `import Redis from 'ioredis'` 的类型会被解析成
 * 模块命名空间（构造不了、也不能当类型用），必须用具名导出 `Redis` ——
 * 它同时是类（值）和实例类型，且运行时经 cjs 互操作可正常取到。
 */
@Injectable()
export class RedisService implements RedisLike, OnModuleDestroy {
  constructor(
    @Inject(REDIS_CLIENT) private readonly client: Redis,
    private readonly logger: StructuredLogger,
  ) {}

  /** 取底层客户端：健康检查探针等需要 PING 等原始命令的场景使用。 */
  getClient(): Redis {
    return this.client;
  }

  async get(key: string): Promise<string | null> {
    return this.client.get(key);
  }

  /** 写值并设置 TTL（秒）。 */
  async set(key: string, value: string, ttlSeconds: number): Promise<void> {
    await this.client.set(key, value, 'EX', ttlSeconds);
  }

  async del(key: string): Promise<void> {
    await this.client.del(key);
  }

  /**
   * 仅当键不存在时写入并设置 TTL。
   *
   * ioredis 的类型定义要求 NX 后面跟 GET：带 GET 时 Redis 返回的是"旧值"，
   * 旧值为 null 说明键原先不存在，即本次写入成功。
   */
  async setNx(key: string, value: string, ttlSeconds: number): Promise<boolean> {
    const oldValue = await this.client.set(key, value, 'EX', ttlSeconds, 'NX', 'GET');
    return oldValue === null;
  }

  async incr(key: string): Promise<number> {
    return this.client.incr(key);
  }

  async expire(key: string, seconds: number): Promise<void> {
    await this.client.expire(key, seconds);
  }

  async ttl(key: string): Promise<number> {
    return this.client.ttl(key);
  }

  /**
   * 进程退出时关闭连接。
   *
   * lazyConnect 的客户端在没发过命令时状态是 wait，此时发 QUIT 反而会触发一次连接，
   * 因此只有真正 ready 时才走优雅退出，其余情况直接断开。
   */
  async onModuleDestroy(): Promise<void> {
    try {
      if (this.client.status === 'ready') {
        await this.client.quit();
      } else {
        this.client.disconnect();
      }
      this.logger.info({ where: 'redis.destroy', what: 'closed', context: {} });
    } catch (error) {
      this.logger.error({ where: 'redis.destroy', what: 'close_failed', context: {}, error });
      this.client.disconnect();
    }
  }
}
