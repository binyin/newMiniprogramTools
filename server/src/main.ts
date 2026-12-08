import { ValidationPipe } from '@nestjs/common';
import { HttpAdapterHost, NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { AppConfig } from './common/config/app.config.js';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter.js';
import { LoggingInterceptor } from './common/interceptors/logging.interceptor.js';
import { AppLogger } from './common/logger/app-logger.js';
import { StructuredLogger } from './common/logger/structured-logger.js';

/** 接口前缀：客户端与反代统一走 `/api/v1`。 */
const GLOBAL_PREFIX = 'api/v1';

/** 监听所有网卡，容器内不能只绑 127.0.0.1。 */
const HOST = '0.0.0.0';

async function bootstrap(): Promise<void> {
  // bufferLogs：先缓冲框架日志，挂上结构化 Logger 后再统一输出，保证日志全是 JSON
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  app.useLogger(app.get(AppLogger));

  const config = app.get(AppConfig);
  const logger = app.get(StructuredLogger);

  app.setGlobalPrefix(GLOBAL_PREFIX);
  app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true }));
  app.useGlobalFilters(new AllExceptionsFilter(app.get(HttpAdapterHost), logger));
  app.useGlobalInterceptors(new LoggingInterceptor(logger));
  // 容器里收到 SIGTERM 时优雅关闭，Task 3 接上连接池后才有资源可释放
  app.enableShutdownHooks();

  await app.listen(config.port, HOST);

  logger.info({
    where: 'bootstrap',
    what: 'server-started',
    context: { host: HOST, port: config.port, prefix: GLOBAL_PREFIX },
    result: { status: 'ok' },
  });
}

// ESM 下顶层 await 才能保证启动失败时进程以非零码退出
await bootstrap();
