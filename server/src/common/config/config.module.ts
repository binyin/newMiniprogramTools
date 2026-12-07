import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AppConfig } from './app.config.js';
import { parseEnv } from './env.schema.js';

@Global()
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      envFilePath: ['.env', '.env.local'],
      validate: (raw: Record<string, unknown>) => parseEnv(raw),
    }),
  ],
  providers: [AppConfig],
  exports: [AppConfig],
})
export class ConfigModuleRoot {}
