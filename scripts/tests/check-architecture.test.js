// 架构守卫回归测试：用临时工程验证 check-architecture.js 的新增规则。
const test = require('node:test')
const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

const SCRIPT = path.resolve(__dirname, '..', 'check-architecture.js')

function writeFile(root, relative, content) {
  const target = path.join(root, relative)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, content)
}

function makeProject(options) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mytool-arch-'))
  writeFile(root, 'app.json', JSON.stringify({
    pages: ['pages/index/index'],
    subPackages: [{ root: 'packages/foo', pages: ['pages/index/index'] }],
    lazyCodeLoading: 'requiredComponents'
  }))
  writeFile(root, 'config/tools.js', 'module.exports = [{ id: "foo", name: "F", icon: "i", desc: "d", page: "/packages/foo/pages/index/index", themeColor: "#ffffff" }]')
  const page = ['js', 'json', 'wxml', 'wxss']
  page.forEach((ext) => writeFile(root, `pages/index/index.${ext}`, ext === 'js' ? 'Page({})' : ''))
  page.forEach((ext) => writeFile(root, `packages/foo/pages/index/index.${ext}`, ext === 'js' ? (options.pageJs || 'Page({})') : ''))
  if (options.cloudModule) writeFile(root, 'packages/foo/runtime/cloud.js', 'module.exports = {}')
  if (options.extra) writeFile(root, options.extra.path, options.extra.content)
  return root
}

function runCheck(root) {
  try {
    const out = execFileSync(process.execPath, [SCRIPT], { env: { ...process.env, MYTOOL_ROOT: root }, encoding: 'utf8' })
    return { code: 0, output: out }
  } catch (error) {
    return { code: error.status, output: `${error.stdout || ''}${error.stderr || ''}` }
  }
}

test('分包页面路径缺少前缀时报错', () => {
  const root = makeProject({ pageJs: 'Page({ onTap(){ wx.navigateTo({ url: "/pages/other/other" }) } })' })
  const result = runCheck(root)
  assert.strictEqual(result.code, 1)
  assert.match(result.output, /页面路径缺少分包前缀/)
})

test('分包页面路径带前缀时通过', () => {
  const root = makeProject({ pageJs: 'Page({ onTap(){ wx.navigateTo({ url: "/packages/foo/pages/other/other" }) } })' })
  const result = runCheck(root)
  assert.strictEqual(result.code, 0)
})

test('主包页面路径允许直接跳', () => {
  const root = makeProject({ pageJs: 'Page({ onTap(){ wx.navigateTo({ url: "/pages/index/index" }) } })' })
  const result = runCheck(root)
  assert.strictEqual(result.code, 0)
})

test('独立云实例分包内直接用全局 wx.cloud 报错', () => {
  const root = makeProject({
    cloudModule: true,
    extra: { path: 'packages/foo/pages/index/helper.js', content: 'wx.cloud.callFunction({})' }
  })
  const result = runCheck(root)
  assert.strictEqual(result.code, 1)
  assert.match(result.output, /不得直接使用全局 wx\.cloud/)
})

test('没有独立云实例的分包允许使用全局 wx.cloud', () => {
  const root = makeProject({
    extra: { path: 'packages/foo/pages/index/helper.js', content: 'wx.cloud.callFunction({})' }
  })
  const result = runCheck(root)
  assert.strictEqual(result.code, 0)
})
