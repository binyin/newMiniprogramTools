import { defineConfig } from 'vitest/config';

/**
 * 集成测试专用配置（真实 MySQL + Redis）。
 *
 * 与单测配置彻底隔离：只收 `test/integration/**\/*.e2e-spec.ts`，
 * 文件串行执行（共享同一套真实数据库/Redis，不能并行互相踩数据）。
 */
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['test/integration/**/*.e2e-spec.ts'],
    exclude: ['node_modules/**', 'dist/**'],
    environment: 'node',
    fileParallelism: false,
    testTimeout: 30000,
    hookTimeout: 30000,
  },
});
