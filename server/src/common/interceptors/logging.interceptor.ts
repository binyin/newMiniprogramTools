import { randomUUID } from 'node:crypto';
import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable } from 'rxjs';
import { StructuredLogger } from '../logger/structured-logger.js';

/** 扩展后的 HTTP 请求（拦截器写入 traceId，异常过滤器回读）。 */
export interface TracedRequest {
  method?: string;
  url?: string;
  originalUrl?: string;
  headers: Record<string, string | string[] | undefined>;
  traceId?: string;
}

/** 客户端 appid 请求头（多 appid 隔离，§4.3）。 */
const APP_ID_HEADER = 'x-app-id';

/**
 * 请求日志拦截器：给每个请求打 traceId，记录 method/path/status/耗时。
 * 状态码取响应真正结束时的值（Nest 在拦截器之后才落状态码，不能提前读）。
 */
@Injectable()
export class LoggingInterceptor implements NestInterceptor {
  constructor(private readonly logger: StructuredLogger) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const http = context.switchToHttp();
    const request = http.getRequest<TracedRequest>();
    const response = http.getResponse<{ statusCode?: number; on: (event: string, cb: () => void) => void }>();

    const traceId = randomUUID();
    request.traceId = traceId;
    const startedAt = Date.now();

    let logged = false;
    const writeLog = (): void => {
      if (logged) return;
      logged = true;
      this.logRequest(request, response, traceId, startedAt);
    };
    response.on('finish', writeLog);
    response.on('close', writeLog);

    return next.handle();
  }

  private logRequest(
    request: TracedRequest,
    response: { statusCode?: number },
    traceId: string,
    startedAt: number,
  ): void {
    const appId = this.readAppId(request);
    this.logger.info({
      where: 'HTTP',
      what: 'request',
      context: { method: request.method, path: request.originalUrl ?? request.url },
      result: { status: response.statusCode ?? 200, durationMs: Date.now() - startedAt },
      traceId,
      appId,
    });
  }

  private readAppId(request: TracedRequest): string | undefined {
    const raw = request.headers?.[APP_ID_HEADER];
    if (Array.isArray(raw)) return raw[0];
    return raw;
  }
}
