const fs = require('fs')
const path = require('path')

const ROOT = path.join(__dirname, '..')
const SHARE_DIR = path.join(ROOT, 'pages/share')

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

function main() {
  const appConfig = JSON.parse(fs.readFileSync(path.join(ROOT, 'app.json'), 'utf8'))
  const indexWxml = fs.readFileSync(path.join(ROOT, 'pages/index/index.wxml'), 'utf8')
  const indexJs = fs.readFileSync(path.join(ROOT, 'pages/index/index.js'), 'utf8')

  assert(!fs.existsSync(SHARE_DIR), 'pages/share 目录必须删除')
  assert(!appConfig.pages.includes('pages/share/share'), 'app.json 不得注册分享页')
  assert(!indexWxml.includes('share-icon'), '主页不得保留分享图标')
  assert(!indexWxml.includes('onTapShare'), '主页不得绑定独立分享页入口')
  assert(!/onTapShare\s*\(/.test(indexJs), '主页不得保留独立分享页跳转方法')
  assert(/onShareAppMessage\s*\(/.test(indexJs), '主页必须保留系统会话分享')
  assert(/onShareTimeline\s*\(/.test(indexJs), '主页必须保留系统朋友圈分享')
  assert(/ShareQueryBuilder\.build/.test(indexJs), '主页必须保留分享参数构建')
  assert(/\/pages\/index\/index/.test(indexJs), '分享卡必须继续落地主页')

  console.log('[TEST_SUCCESS] 独立分享页已删除，系统分享逻辑保留')
}

try {
  main()
} catch (error) {
  console.error('[TEST_FAILED]', error.message)
  process.exit(1)
}