import { ArgumentsHost, Catch, ExceptionFilter, HttpException } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import {
  ApiErrorBody,
  ApiErrorCode,
  buildApiError,
  codeForStatus,
} from '../dto/api-error.js';
import type { TracedRequest } from '../interceptors/logging.interceptor.js';
import { StructuredLogger } from '../logger/structured-logger.js';

/** 服务端异常对外文案：只回固定文案，堆栈与内部细节一律留在日志里。 */
const SERVER_ERROR_MESSAGE = '服务异常';

/** 限流兜底重试秒数，与客户端 `utils/rate-limit-handler.ts` 的默认 30 秒一致。 */
const DEFAULT_RETRY_AFTER = 30;

/**
 * 全局异常过滤器：把任何异常收敛成统一错误信封 `{code, error}`。
 *
 * - HttpException：已是 `{code, error}` 形状的原样透传，否则按状态码映射 code；
 * - 其它异常：500 + `{code: -1, error: '服务异常'}`，不回传堆栈，但必须落结构化日志。
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  constructor(
    private readonly httpAdapterHost: HttpAdapterHost,
    private readonly logger: StructuredLogger,
  ) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<TracedRequest>();
    const response = http.getResponse();

    const status = this.resolveStatus(exception);
    const body = this.resolveBody(exception, status);

    this.logException(exception, request, status);
    this.httpAdapterHost.httpAdapter.reply(response, body, status);
  }

  private resolveStatus(exception: unknown): number {
    if (exception instanceof HttpException) return exception.getStatus();
    return 500;
  }

  private resolveBody(exception: unknown, status: number): ApiErrorBody {
    if (!(exception instanceof HttpException)) {
      return buildApiError(ApiErrorCode.PARAM_ERROR, SERVER_ERROR_MESSAGE);
    }
    const response = exception.getResponse();
    if (this.isApiErrorBody(response)) return response;

    const code = codeForStatus(status);
    const error = status >= 500 ? SERVER_ERROR_MESSAGE : this.extractMessage(response);
    const retryAfter = code === ApiErrorCode.RATE_LIMITED ? DEFAULT_RETRY_AFTER : undefined;
    return buildApiError(code, error, retryAfter);
  }

  /** 已经是统一错误信封的响应原样透传（限流、微信错误等自行构造 code 的场景）。 */
  private isApiErrorBody(response: unknown): response is ApiErrorBody {
    if (typeof response !== 'object' || response === null) return false;
    const candidate = response as Partial<ApiErrorBody>;
    return typeof candidate.code === 'number' && typeof candidate.error === 'string';
  }

  private extractMessage(response: string | object): string {
    if (typeof response === 'string') return response;
    const message = (response as { message?: unknown }).message;
    if (typeof message === 'string') return message;
    if (Array.isArray(message)) return message.map(String).join('; ');
    return '请求处理失败';
  }

  private logException(exception: unknown, request: TracedRequest, status: number): void {
    this.logger.error({
      where: 'HTTP',
      what: 'exception',
      context: {
        method: request?.method,
        path: request?.originalUrl ?? request?.url,
        status,
      },
      error: exception,
      traceId: request?.traceId,
      appId: this.readAppId(request),
    });
  }

  private readAppId(request: TracedRequest): string | undefined {
    const raw = request?.headers?.['x-app-id'];
    if (Array.isArray(raw)) return raw[0];
    return raw;
  }
}
