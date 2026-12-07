export type LogLevel = 'error' | 'warn' | 'info' | 'debug';

export interface LogFields {
  where?: string;
  what?: string;
  context?: unknown;
  result?: unknown;
  error?: unknown;
  traceId?: string;
  appId?: string;
  openid?: string;
  [key: string]: unknown;
}

const LEVEL_ORDER: Record<LogLevel, number> = { error: 0, warn: 1, info: 2, debug: 3 };

export function serializeError(error: unknown): Record<string, unknown> {
  if (error instanceof Error) {
    return {
      name: error.name,
      message: error.message,
      stack: error.stack,
    };
  }
  return { message: String(error) };
}

export class StructuredLogger {
  constructor(
    private readonly base: LogFields,
    private readonly minLevel: LogLevel,
    private readonly sink: (line: string) => void = (line) => process.stdout.write(`${line}\n`),
  ) {}

  child(fields: LogFields): StructuredLogger {
    return new StructuredLogger({ ...this.base, ...fields }, this.minLevel, this.sink);
  }

  error(fields: LogFields): void {
    this.write('error', fields);
  }

  warn(fields: LogFields): void {
    this.write('warn', fields);
  }

  info(fields: LogFields): void {
    this.write('info', fields);
  }

  debug(fields: LogFields): void {
    this.write('debug', fields);
  }

  private write(level: LogLevel, fields: LogFields): void {
    if (LEVEL_ORDER[level] > LEVEL_ORDER[this.minLevel]) return;
    const { error, ...rest } = fields;
    const payload: Record<string, unknown> = {
      ts: new Date().toISOString(),
      level,
      ...this.base,
      ...rest,
    };
    if (error !== undefined) payload.error = serializeError(error);
    this.sink(JSON.stringify(payload));
  }
}
