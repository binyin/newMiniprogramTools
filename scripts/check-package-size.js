// 体积守卫：统计各分包的有效打包体积，超限时报警并退出 1。
// 有效体积 = 分包目录中未被 project.config.json 的 packOptions.ignore 忽略的文件大小。
const fs = require('fs')
const path = require('path')
const { loadRules, isIgnored } = require('./lib/pack-ignore')

const root = path.resolve(__dirname, '..')
const LIMIT_BYTES = 1.8 * 1024 * 1024

const rules = loadRules(root)

/** 统计目录内未被忽略规则命中的文件总大小（规则路径相对工程根） */
function dirSize(dir) {
  let total = 0
  fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
    const full = path.join(dir, entry.name)
    if (isIgnored(path.relative(root, full), rules)) return
    if (entry.isDirectory()) {
      total += dirSize(full)
      return
    }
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
