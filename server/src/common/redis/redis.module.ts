import { Global, Module } from '@nestjs/common';
import { Redis } from 'ioredis';
import { AppConfig } from '../config/app.config.js';
import { ConfigModuleRoot } from '../config/config.module.js';
import { LoggerModuleRoot } from '../logger/logger.module.js';
import { StructuredLogger } from '../logger/structured-logger.js';
import { REDIS_CLIENT, REDIS_LIKE, RedisService } from './redis.service.js';

/**
 * Redis 模块：全局单例 ioredis 客户端 + RedisService。
 *
 * 客户端用工厂创建（拿 AppConfig.redisUrl），不用 TypeORM 那套异步注册写法 ——
 * 本模块不涉及数据库。
 *
 * lazyConnect：进程启动不依赖 Redis 可用，首个命令才建连；
 * maxRetriesPerRequest=2：Redis 挂掉时命令快速失败而不是无限重试。
 */
@Global()
@Module({
  imports: [ConfigModuleRoot, LoggerModuleRoot],
  providers: [
    {
      provide: REDIS_CLIENT,
      useFactory: (config: AppConfig, logger: StructuredLogger): Redis => {
        const client = new Redis(config.redisUrl, {
          lazyConnect: true,
          maxRetriesPerRequest: 2,
        });
        // 必须监听 error：ioredis 是 EventEmitter，没有监听器时连接错误会变成未捕获异常
        client.on('error', (error: unknown) => {
          logger.error({ where: 'redis.client', what: 'connection_error', context: {}, error });
        });
        return client;
      },
      inject: [AppConfig, StructuredLogger],
    },
    RedisService,
    // 窄接口令牌指向同一个 RedisService 实例，业务侧注入 RedisLike 即可
    { provide: REDIS_LIKE, useExisting: RedisService },
  ],
  exports: [RedisService, REDIS_LIKE],
})
export class RedisModule {}
