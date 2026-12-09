/**
 * R198 / Task 18：页面层不得残留任何 wx.cloud SDK 调用
 *
 * 扫描范围：packages/saygoodlight/{pages,services,utils,runtime} 下的 .ts/.js
 * 排除：test/ 与 cloudfunctions/（云函数属服务端历史产物，T18 不删除）
 *
 * 说明：不允许白名单或字符串拆分绕过——命中即失败，注释也必须一并清理。
 */
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(__dirname, '..')
const SCAN_DIRS = ['pages', 'services', 'utils', 'runtime']
const EXCLUDE_DIRS = new Set(['node_modules', 'test', 'cloudfunctions'])
const EXCLUDE_FILES = new Set(['.d.ts'])

/** 递归收集扫描目录下的 .ts / .js 源文件 */
function collectFiles(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out
  fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (!EXCLUDE_DIRS.has(entry.name)) collectFiles(full, out)
      return
    }
    if (!/\.(ts|js)$/.test(entry.name)) return
    if (entry.name.endsWith('.d.ts')) return
    out.push(full)
  })
  return out
}

describe('R198 页面层零 wx.cloud 依赖', () => {
  it('pages/services/utils/runtime 下不存在 wx.cloud. 字面量', () => {
    const offenders: string[] = []
    for (const dir of SCAN_DIRS) {
      for (const file of collectFiles(path.join(ROOT, dir))) {
        const content = fs.readFileSync(file, 'utf8')
        if (content.includes('wx.cloud.')) offenders.push(path.relative(ROOT, file))
      }
    }
    expect(offenders).toEqual([])
  })

  it('混元 provider 相关文件已删除', () => {
    expect(fs.existsSync(path.join(ROOT, 'utils/tencent_ai.ts'))).toBe(false)
    expect(fs.existsSync(path.join(ROOT, 'utils/tencent_ai.js'))).toBe(false)
  })
})
