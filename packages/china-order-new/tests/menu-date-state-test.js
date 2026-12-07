const assert = require('assert');

function mergeMenuForDate(dbMenu, previousMenu) {
  return dbMenu.length > 0 ? dbMenu : [];
}

assert.deepStrictEqual(
  mergeMenuForDate([], Array.from({ length: 25 }, (_, i) => ({ _id: String(i) }))),
  [],
  '未发布日期不能继承前一天菜单'
);

console.log('[TEST_SUCCESS] 未发布日期不会显示前一天菜单');
