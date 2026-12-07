#!/usr/bin/env node
/**
 * 运行时转译脚本：把 TypeScript 源码就地转译成同名 .js。
 *
 * 定位
 *   - 只转译，不做类型检查（仓库存在历史类型错误，全量 tsc 无法通过）
 *   - 默认只处理「没有同名 .js」的 .ts 文件，避免覆盖历史手写产物
 *   - 显式传参时只转译指定文件
 *
 * 用法
 *   node scripts/transpile-runtime.js              # 补齐缺失的 .js
 *   node scripts/transpile-runtime.js a.ts b.ts    # 指定文件
 */
const fs = require('fs')
const path = require('path')
const ts = require('typescript')

const ROOT = path.resolve(__dirname, '..')
const SOURCE_DIRS = ['pages', 'services', 'utils', 'runtime']

const COMPILER_OPTIONS = {
  module: ts.ModuleKind.CommonJS,
  target: ts.ScriptTarget.ES2020,
  esModuleInterop: true,
  removeComments: false,
  newLine: ts.NewLineKind.LineFeed
}

/** 收集目录下所有 .ts 文件 */
function collect(dir, result = []) {
  if (!fs.existsSync(dir)) return result
  fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      collect(full, result)
      return
    }
    if (entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) result.push(full)
  })
  return result
}

/** 转译单个文件，输出同名 .js */
function transpile(file) {
  const source = fs.readFileSync(file, 'utf8')
  const output = ts.transpileModule(source, {
    compilerOptions: COMPILER_OPTIONS,
    fileName: file
  })
  const target = file.replace(/\.ts$/, '.js')
  fs.writeFileSync(target, output.outputText)
  return target
}

function main() {
  const args = process.argv.slice(2)
  const files = args.length
    ? args.map((arg) => path.resolve(process.cwd(), arg))
    : SOURCE_DIRS.flatMap((dir) => collect(path.join(ROOT, dir))).filter((file) => !fs.existsSync(file.replace(/\.ts$/, '.js')))

  if (!files.length) {
    console.log('无需转译：所有 TypeScript 源文件都已有对应 .js')
    return
  }
  files.forEach((file) => {
    const target = transpile(file)
    console.log(`✓ ${path.relative(ROOT, file)} → ${path.relative(ROOT, target)}`)
  })
}

main()
