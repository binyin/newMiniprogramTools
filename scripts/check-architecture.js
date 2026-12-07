#!/usr/bin/env node
// 架构守卫：校验分包、配置、跨包引用与事件绑定是否一致。
const fs = require('fs')
const path = require('path')

const root = path.resolve(__dirname, '..')
const errors = []
const pagesDir = path.join(root, 'pages')
const packagesDir = path.join(root, 'packages')

function rel(file) {
  return path.relative(root, file)
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'))
}

function assert(ok, message) {
  if (!ok) errors.push(message)
}

function pageFiles(fileBase) {
  return ['.js', '.json', '.wxml', '.wxss'].map((ext) => fileBase + ext)
}

function checkPageFiles(fileBase) {
  pageFiles(fileBase).forEach((file) => {
    assert(fs.existsSync(path.join(root, file)), `缺少页面文件：${file}`)
  })
}

const SKIP_DIRS = new Set([
  '.git',
  '.codegraph',
  '.aider.tags.cache.v4',
  'node_modules',
  'hub',
  'dist',
  'docs',
  'tests',
  'test',
  'cloudfunctions',
  'minitest',
  'openspec',
  'debug'
])

function walk(dir, result = []) {
  if (!fs.existsSync(dir)) return result
  fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(full, result)
    } else {
      result.push(full)
    }
  })
  return result
}

function checkConfig(app) {
  const tools = require(path.join(root, 'config/tools.js'))
  const registered = []
  const ids = new Set()

  ;(app.subPackages || []).forEach((pkg) => {
    ;(pkg.pages || []).forEach((page) => {
      const fileBase = path.posix.join(pkg.root, page)
      registered.push(fileBase)
      checkPageFiles(fileBase)
    })
  })

  tools.forEach((tool) => {
    ;['id', 'name', 'icon', 'desc', 'page', 'themeColor'].forEach((key) => {
      assert(Boolean(tool[key]), `工具 ${tool.id || '(无 id)'} 缺少字段 ${key}`)
    })
    assert(!ids.has(tool.id), `工具 id 重复：${tool.id}`)
    ids.add(tool.id)
    assert(/^#[0-9a-f]{6}$/i.test(tool.themeColor || ''), `工具 ${tool.id} themeColor 非法`)
    assert(String(tool.page).startsWith(`/packages/${tool.id}/`), `工具 ${tool.id} 页面必须位于自身分包：${tool.page}`)
    assert(registered.includes(String(tool.page).replace(/^\//, '')), `工具 ${tool.id} 页面未注册分包：${tool.page}`)
  })

  assert(app.pages.includes('pages/index/index'), '主包缺少 pages/index/index')
  assert(app.pages.length === 1, '主包只允许保留壳页面')
  assert(app.lazyCodeLoading === 'requiredComponents', '缺少 lazyCodeLoading: requiredComponents')
  return tools
}

function checkImports(files) {
  const packagesRoot = path.join(root, 'packages')
  files.forEach((file) => {
    const source = fs.readFileSync(file, 'utf8')
    assert(!/\bglobalData\b/.test(source), `${rel(file)} 使用了 globalData`)
    const regex = /require\(['"]([^'"]+)['"]\)/g
    let match
    while ((match = regex.exec(source))) {
      if (!match[1].startsWith('.')) continue
      const target = path.resolve(path.dirname(file), match[1])
      const inPackages = !path.relative(packagesRoot, target).startsWith('..')
      if (!inPackages) continue
      const owner = path.relative(packagesRoot, file).split(path.sep)[0]
      const targetOwner = path.relative(packagesRoot, target).split(path.sep)[0]
      assert(owner === targetOwner, `${rel(file)} 跨分包引用 ${match[1]}`)
    }
  })
}

function checkHandlers(file) {
  const jsFile = file.replace(/\.wxml$/, '.js')
  if (!fs.existsSync(jsFile)) return
  const source = fs.readFileSync(file, 'utf8')
  const jsSource = fs.readFileSync(jsFile, 'utf8')
  const regex = /\b(?:bind|catch)[a-z]+="([A-Za-z_$][\w$]*)"/g
  let match
  while ((match = regex.exec(source))) {
    const handler = new RegExp(`\\b${match[1]}\\s*\\(`)
    assert(handler.test(jsSource), `${rel(file)} 绑定的 ${match[1]} 在 ${rel(jsFile)} 中不存在`)
  }
}

const app = readJson('app.json')
const tools = checkConfig(app)
const uiFiles = walk(pagesDir).concat(walk(packagesDir))
const jsFiles = walk(root)
  .filter((file) => file.endsWith('.js'))
  .filter((file) => !file.includes(`${path.sep}scripts${path.sep}`))
  .filter((file) => !file.includes(`${path.sep}node_modules${path.sep}`))
checkImports(jsFiles)
uiFiles.filter((file) => file.endsWith('.wxml')).forEach(checkHandlers)

if (errors.length) {
  errors.forEach((message) => console.error(`✗ ${message}`))
  process.exit(1)
}

console.log(`✓ 架构检查通过：主包 ${app.pages.length} 页，分包 ${(app.subPackages || []).length} 个，工具 ${tools.length} 个`)
