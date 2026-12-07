import { defineConfig } from 'vitest/config'
import path from 'path'

const saygoodCommonPath = path.resolve(__dirname, 'cloudfunctions/layers/saygood-common/node_modules/saygood-common')

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['test/**/*.test.ts'],
    testTimeout: 10000,
    setupFiles: ['./test/setup.ts'],
    moduleNameMapper: {
      '^saygood-common$': saygoodCommonPath
    }
  }
})
