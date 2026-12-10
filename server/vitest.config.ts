import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.spec.ts'],
    environment: 'node',
    // 在加载任何 spec 之前注入假环境，避免单测依赖本机 server/.env（CI 上没有该文件）
    setupFiles: ['./test/setup-env.ts'],
  },
});
