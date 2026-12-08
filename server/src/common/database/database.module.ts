import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ALL_ENTITIES, buildDataSourceOptions } from './data-source.js';

/**
 * 数据库模块：TypeORM 接入 + 12 个实体的 Repository 导出。
 *
 * 必须是 @Global()：业务模块（auth/users/quota/...）只 import 自己的领域模块，
 * 不会 import 根模块 —— 只有 @Global() 的 exports 才是全容器可见。
 *
 * 连接参数来自 `buildDataSourceOptions()`（与 migration CLI 同一份 options，
 * 禁止在这里另写一份）。
 */
@Global()
@Module({
  imports: [
    TypeOrmModule.forRootAsync({
      useFactory: () => buildDataSourceOptions(),
    }),
    TypeOrmModule.forFeature(ALL_ENTITIES),
  ],
  exports: [TypeOrmModule],
})
export class DatabaseModule {}
