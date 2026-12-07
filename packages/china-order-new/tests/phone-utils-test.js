const assert = require('assert')
const { sanitizePhone, isValidPhone, PHONE_REGEX } = require('../miniprogram/utils/phone.js')

assert.strictEqual(sanitizePhone('  138 0013 8000  '), '13800138000', 'sanitize 应去除首尾与中间空格')
assert.strictEqual(sanitizePhone('a1b2c3'), '123', 'sanitize 应剔除字母')
assert.strictEqual(sanitizePhone('138001380001234'), '13800138000', 'sanitize 应截断到 11 位')
assert.strictEqual(sanitizePhone(' 138 0013 8000 abc '), '13800138000', 'sanitize 应同时去空格与字母')
assert.strictEqual(sanitizePhone('　138　0013　8000　'), '13800138000', 'sanitize 应去除全角空格')

assert.strictEqual(isValidPhone(''), true, '空字符串应合法')
assert.strictEqual(isValidPhone(' 138 0013 8000 '), true, '清洗后合法')
assert.strictEqual(isValidPhone('13800138000'), true, '11 位 1 开头第二位 3-9 应合法')
assert.strictEqual(isValidPhone('12345678901'), false, '第二位非 3-9 应非法')
assert.strictEqual(isValidPhone('12345'), false, '位数不足应非法')
assert.strictEqual(isValidPhone('1380013800a'), false, '清洗后仍不合法应非法')
assert.strictEqual(isValidPhone('23800138000'), false, '首位非 1 应非法')
assert.ok(PHONE_REGEX instanceof RegExp, 'PHONE_REGEX 应是正则')

console.log('[TEST_SUCCESS] 手机号工具函数校验通过')