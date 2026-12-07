// 体积守卫：统计各分包的有效打包体积，超限时报警并退出 1。
// 有效体积 = 分包目录总大小 - 忽略清单内目录/文件的大小。
const fs = require('fs')
const path = require('path')

const root = path.resolve(__dirname, '..')
const LIMIT_BYTES = 1.8 * 1024 * 1024

const IGNORE_DIRS = new Set([
  'node_modules',
  'cloudfunctions',
  'test',
  'tests',
  'minitest',
  'openspec',
  'docs',
  'debug',
  '.codegraph',
  '.aider.tags.cache.v4'
])

const IGNORE_FILES = new Set([
  '.env.local',
  '.aider.chat.history.md',
  'clean.log',
  'npm.test.txt',
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'project.config.json',
  'project.private.config.json',
  'sitemap.json',
  'cloudbaserc.json'
])

function dirSize(dir) {
  let total = 0
  fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (!IGNORE_DIRS.has(entry.name)) total += dirSize(full)
      return
    }
    if (IGNORE_FILES.has(entry.name)) return
    if (/\.(md|log)$/i.test(entry.name)) return
    total += fs.statSync(full).size
  })
  return total
}

function format(size) {
  return (size / 1024 / 1024).toFixed(2) + 'M'
}

const packages = fs
  .readdirSync(path.join(root, 'packages'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)

let failed = false
packages.forEach((name) => {
  const size = dirSize(path.join(root, 'packages', name))
  const over = size > LIMIT_BYTES
  if (over) failed = true
  console.log(`${over ? '✗' : '✓'} 分包 ${name}：${format(size)}${over ? '（超过 1.8M）' : ''}`)
})

if (failed) {
  console.error('✗ 存在超过体积上限的分包')
  process.exit(1)
}
console.log('✓ 分包体积检查通过')
