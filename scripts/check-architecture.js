#!/usr/bin/env node
// 架构守卫：校验分包、配置、跨包引用与事件绑定是否一致。
const fs = require('fs')
const path = require('path')

const root = process.env.MYTOOL_ROOT ? path.resolve(process.env.MYTOOL_ROOT) : path.resolve(__dirname, '..')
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


// 取分包归属：返回分包 id 或 null（非分包文件）
function packageOwner(file) {
  const relPath = path.relative(packagesDir, file)
  if (relPath.startsWith('..')) return null
  return relPath.split(path.sep)[0]
}

// 分包根目录下的文件属于开发脚本（不入小程序包），不参与运行时检查
function isRuntimeFile(file) {
  const segments = path.relative(packagesDir, file).split(path.sep)
  return segments.length > 2
}

// 分包内绝对页面路径必须带自身分包前缀（否则跳转会落到主包并 404）
function checkNavigation(files) {
  const mainPages = (app.pages || []).map((page) => `/${page}`)
  files.forEach((file) => {
    const owner = packageOwner(file)
    if (!owner || !isRuntimeFile(file)) return
    const prefix = `/packages/${owner}/`
    const source = fs.readFileSync(file, 'utf8')
    const regex = /['"](\/pages\/[^'"]*)['"]/g
    let match
    while ((match = regex.exec(source))) {
      const target = match[1]
      if (mainPages.includes(target)) continue // 主包页面允许直接跳
      assert(target.startsWith(prefix), `${rel(file)} 页面路径缺少分包前缀：${target}`)
    }
  })
}

// 使用独立云实例的分包内不得直接调用全局 wx.cloud（会串环境）
function checkCloudScope(files) {
  const isolated = new Set()
  files.forEach((file) => {
    if (/[\\/]runtime[\\/]cloud\.js$/.test(file)) isolated.add(packageOwner(file))
  })
  files.forEach((file) => {
    const owner = packageOwner(file)
    if (!owner || !isolated.has(owner)) return
    if (!isRuntimeFile(file)) return
    if (/[\\/]runtime[\\/]cloud\.js$/.test(file)) return // 云实例创建处本身豁免
    const source = fs.readFileSync(file, 'utf8')
    assert(!/\bwx\.cloud\./.test(source), `${rel(file)} 不得直接使用全局 wx.cloud（应走分包独立云实例）`)
  })
}

// 已自持后端的标记：分包内存在 runtime/self-hosted.js 时，禁止再出现 wx.cloud SDK 调用（防回潮）
// 只信任运行时文件：walk 沿用 SKIP_DIRS（node_modules/test/cloudfunctions/dist 等不参与）
function checkSelfHosted() {
  if (!fs.existsSync(packagesDir)) return
  fs.readdirSync(packagesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .forEach((entry) => {
      const pkgDir = path.join(packagesDir, entry.name)
      if (!fs.existsSync(path.join(pkgDir, 'runtime', 'self-hosted.js'))) return
      walk(pkgDir)
        .filter((file) => file.endsWith('.js') || file.endsWith('.ts'))
        .forEach((file) => {
          const source = fs.readFileSync(file, 'utf8')
          assert(
            !/\bwx\.cloud\./.test(source),
            `${rel(file)} 该分包已自持后端，不得再调用 wx.cloud SDK`
          )
        })
    })
}

const app = readJson('app.json')
const tools = checkConfig(app)
const uiFiles = walk(pagesDir).concat(walk(packagesDir))
const jsFiles = walk(root)
  .filter((file) => file.endsWith('.js'))
  .filter((file) => !file.includes(`${path.sep}scripts${path.sep}`))
  .filter((file) => !file.includes(`${path.sep}node_modules${path.sep}`))
checkImports(jsFiles)
checkNavigation(jsFiles)
checkCloudScope(jsFiles)
checkSelfHosted()
uiFiles.filter((file) => file.endsWith('.wxml')).forEach(checkHandlers)

if (errors.length) {
  errors.forEach((message) => console.error(`✗ ${message}`))
  process.exit(1)
}

console.log(`✓ 架构检查通过：主包 ${app.pages.length} 页，分包 ${(app.subPackages || []).length} 个，工具 ${tools.length} 个`)
