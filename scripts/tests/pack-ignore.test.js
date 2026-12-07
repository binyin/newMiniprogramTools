// 打包忽略规则回归测试：保证体积守卫与 project.config.json 的 packOptions 一致。
const test = require('node:test')
const assert = require('node:assert')
const { isIgnored } = require('../lib/pack-ignore')

const RULES = [
  { type: 'folder', value: 'packages/demo/node_modules' },
  { type: 'folder', value: 'packages/demo/docs' },
  { type: 'file', value: 'packages/demo/package.json' },
  { type: 'suffix', value: '.ts' },
  { type: 'prefix', value: 'test-' }
]

test('folder 规则命中目录本身与其子文件', () => {
  assert.strictEqual(isIgnored('packages/demo/node_modules', RULES), true)
  assert.strictEqual(isIgnored('packages/demo/node_modules/effect/index.js', RULES), true)
  assert.strictEqual(isIgnored('packages/demo/docs', RULES), true)
})

test('folder 规则只命中路径前缀相同者', () => {
  assert.strictEqual(isIgnored('packages/demo/database', RULES), false)
  assert.strictEqual(isIgnored('packages/other/node_modules', RULES), false)
})

test('file 规则只命中该文件本身', () => {
  assert.strictEqual(isIgnored('packages/demo/package.json', RULES), true)
  assert.strictEqual(isIgnored('packages/demo/package.json.bak', RULES), false)
})

test('suffix 规则按文件名后缀匹配', () => {
  assert.strictEqual(isIgnored('packages/demo/index.ts', RULES), true)
  assert.strictEqual(isIgnored('packages/demo/index.js', RULES), false)
})

test('prefix 规则按文件名前缀匹配', () => {
  assert.strictEqual(isIgnored('packages/demo/test-orders.js', RULES), true)
  assert.strictEqual(isIgnored('packages/demo/orders.js', RULES), false)
})
