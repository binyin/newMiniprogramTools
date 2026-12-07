import { Injectable, LoggerService as NestLoggerService } from '@nestjs/common';
import { AppConfig } from '../config/app.config.js';
import { StructuredLogger, type LogFields, type LogLevel } from './structured-logger.js';

const NEST_LEVEL_MAP: Record<string, LogLevel> = {
  error: 'error',
  warn: 'warn',
  log: 'info',
  debug: 'debug',
  verbose: 'debug',
};

@Injectable()
export class AppLogger implements NestLoggerService {
  private readonly logger: StructuredLogger;

  constructor(config: AppConfig) {
    this.logger = new StructuredLogger(
      { component: 'app' },
      config.logLevel as LogLevel,
    );
  }

  child(fields: LogFields): StructuredLogger {
    return this.logger.child(fields);
  }

  error(message: unknown, ...optional: unknown[]): void {
    this.logger.error({ where: 'nest', what: 'framework', context: this.normalize(message, optional) });
  }

  warn(message: unknown, ...optional: unknown[]): void {
    this.logger.warn({ where: 'nest', what: 'framework', context: this.normalize(message, optional) });
  }

  log(message: unknown, ...optional: unknown[]): void {
    this.logger.info({ where: 'nest', what: 'framework', context: this.normalize(message, optional) });
  }

  debug(message: unknown, ...optional: unknown[]): void {
    this.logger.debug({ where: 'nest', what: 'framework', context: this.normalize(message, optional) });
  }

  verbose(message: unknown, ...optional: unknown[]): void {
    this.debug(message, ...optional);
  }

  private normalize(message: unknown, optional: unknown[]): unknown {
    if (optional.length === 0) return message;
    return { message, optional };
  }
}

export { NEST_LEVEL_MAP };
