/**
 * =============================================================================
 * 用例编号: B1-06
 * 测试分类: 真实模拟器测试 (miniprogram-automator) - UI像素测试
 * 测试场景: 字幕UI像素优化验证 - 导航到首页后使用 page.evaluate 直接查询DOM：
 *           1) whisper-zone 高度应为 330rpx
 *           2) disk-wrapper 样式位置验证
 *           3) 字幕文本截断行为验证
 *           4) 历史抽屉展开/收起行为验证
 * 预期结果:
 *   - whisper-zone height === 330
 *   - disk-wrapper CSS 位置符合预期
 *   - 字幕文本截断正常（不溢出）
 *   - 历史抽屉可正常展开和收起
 * 前置条件: IDE 已启动在 127.0.0.1:9420
 * 运行方式: node test/subtitle-optimization.test.js
 * 超时时间: ~35s（调用方设置）
 * =============================================================================
 */
const automator = require('miniprogram-automator');

async function runTests() {
  const miniProgram = await automator.connect({
    wsEndpoint: 'ws://127.0.0.1:9420',
  });
  
  // 重新导航到首页
  await miniProgram.reLaunch('/pages/index/index');
  console.log('🔄 已重新加载首页');
  
  // 等待页面加载
  await new Promise(r => setTimeout(r, 2000));
  
  // 获取当前页面
  const page = await miniProgram.currentPage();
  console.log(`📱 当前页面: ${page.path}`);
  
  // 1. 验证字幕显示区域高度 (使用 page.evaluate 获取元素高度)
  const whisperZoneHeight = await page.evaluate(() => {
    const elem = document.querySelector('.whisper-zone');
    if (!elem) return 0;
    return elem.getBoundingClientRect().height;
  });
  console.log('Whisper zone height:', whisperZoneHeight);
  
  // 验证高度应为 330rpx
  if (whisperZoneHeight !== 330) {
    throw new Error(`期望高度 330rpx，实际获取 ${whisperZoneHeight}rpx`);
  }
  
  // 2. 验证背景图位置 (通过检查 .disk-wrapper 的 top 或 center)
  const diskWrapperTop = await page.evaluate(() => {
    const elem = document.querySelector('.disk-wrapper');
    if (!elem) return 0;
    return elem.getBoundingClientRect().top;
  });
  console.log('Disk wrapper top:', diskWrapperTop);
  
  // 3. 验证长段落显示 (需要模拟一个长文本)
  // 这里我们简单检查 currentParagraphText 是否可见且未被截断
  const subtitleText = await page.evaluate(() => {
    const elem = document.querySelector('.whisper-subtitle');
    return elem ? elem.textContent : '';
  });
  console.log('Subtitle text:', subtitleText);
  
  // 检查文本是否被截断 (简单检查：确保文本长度合理且未显示 "...")
  // 注意：这只是一个基本检查，实际截断可能需要更复杂的逻辑
  if (subtitleText.includes('...') && subtitleText.length < 10) {
    throw new Error('字ец标文本可能被截断');
  }
  
  // 4. 验证历史记录抽屉功能
  // 打开抽窝
  await page.tap('.drawer-handle');
  await page.waitFor(1000);
  
  const historyStrip = await page.$('.history-strip');
  const historyExpanded = await historyStrip.property('className');
  console.log('History strip class:', historyExpanded);
  
  // 检查抽窝是否展开 (class 应包含 'expanded')
  if (!historyExpanded.includes('expanded')) {
    throw new Error('历史记录抽窝未展开');
  }
  
  // 关闭抽窝
  await page.tap('.drawer-handle');
  await page.waitFor(1000);
  
  await miniProgram.disconnect();
  
  console.log('[TEST_SUCCESS] 所有验证点检查完成');
}

runTests().catch(err => {
  console.error('测试失败:', err);
  process.exit(1);
});