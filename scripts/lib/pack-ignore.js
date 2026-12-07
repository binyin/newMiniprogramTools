// 打包忽略规则：与 project.config.json 的 packOptions.ignore 保持单一事实来源。
// 支持 type: folder / file / suffix / prefix（regexp 与 glob 暂不解析）。
const fs = require('fs')
const path = require('path')

/** 读取忽略规则 */
function loadRules(root) {
  const configPath = path.join(root, 'project.config.json')
  const config = JSON.parse(fs.readFileSync(configPath, 'utf8'))
  const entries = (config.packOptions && config.packOptions.ignore) || []
  return entries.map((entry) => ({
    type: String(entry.type || '').toLowerCase(),
    value: String(entry.value || '')
  }))
}

/** 列出路径自身及其所有祖先目录（工程根相对） */
function ancestorPaths(relativePath) {
  const segments = relativePath.split(path.sep).join('/').split('/')
  const result = []
  for (let i = 1; i <= segments.length; i += 1) {
    result.push(segments.slice(0, i).join('/'))
  }
  return result
}

/** 判断相对路径是否被规则忽略 */
function isIgnored(relativePath, rules) {
  if (!relativePath) return false
  const normalized = relativePath.split(path.sep).join('/')
  const ancestors = ancestorPaths(relativePath)
  const name = normalized.split('/').pop()
  return rules.some((rule) => {
    const value = rule.value
    if (!value) return false
    const target = value.replace(/^\.\//, '').replace(/\/$/, '')
    if (rule.type === 'folder') return ancestors.includes(target)
    if (rule.type === 'file') return normalized === target
    if (rule.type === 'suffix') return name.toLowerCase().endsWith(target.toLowerCase())
    if (rule.type === 'prefix') return name.toLowerCase().startsWith(target.toLowerCase())
    return false
  })
}

module.exports = { loadRules, isIgnored }
