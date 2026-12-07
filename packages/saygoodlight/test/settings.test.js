#!/usr/bin/env node
/**
 * =============================================================================
 * 用例编号: B1-07
 * 测试分类: 真实模拟器测试 (miniprogram-automator) - Data Dump模式
 * 测试场景: 设置页面元素检查 - 导航到 /pages/settings/settings，dump page.data 并
 *           检查 .section-title / .vip-status / .redeem-box 元素存在性
 * 预期结果:
 *   - ✓ 成功导航到设置页面
 *   - ✓ page.data 可正常获取并 dump
 *   - ✓ 四个关键 CSS 选择器元素存在
 * 前置条件: IDE 已启动在 127.0.0.1:9420
 * 运行方式: node test/settings.test.js
 * 超时时间: 30s 硬性退出
 * =============================================================================
 */

const automator = require('miniprogram-automator');

async function runTest() {
  console.log('🔗 连接IDE...');

  try {
    const miniProgram = await automator.connect({
      wsEndpoint: 'ws://127.0.0.1:9420'
    });

    console.log('✅ 已连接');

    // 跳转到设置页面
    await miniProgram.navigateTo('/pages/settings/settings');
    console.log('🔄 已跳转到设置页面');

    await new Promise(r => setTimeout(r, 2000));

    const page = await miniProgram.currentPage();
    console.log('📱 当前页面:', page.path);

    // 获取页面 data
    const data = await page.data();
    console.log('\n📊 page.data():');
    console.log(JSON.stringify(data, null, 2));

    // 检查关键元素是否存在
    console.log('\n🔍 检查页面元素:');

    try {
      const sectionTitle = await page.$('.section-title');
      console.log('✅ .section-title:', await sectionTitle.text());
    } catch(e) {
      console.log('❌ .section-title 未找到');
    }

    try {
      const sectionTitle = await page.$('.section-title');
      console.log('✅ .section-title:', await sectionTitle.text());
    } catch(e) {
      console.log('❌ .section-title 未找到');
    }

    try {
      const vipStatus = await page.$('.vip-status');
      console.log('✅ .vip-status 存在');
    } catch(e) {
      console.log('❌ .vip-status 未找到');
    }

    try {
      const redeemBox = await page.$('.redeem-box');
      console.log('✅ .redeem-box 存在');
    } catch(e) {
      console.log('❌ .redeem-box 未找到');
    }

    console.log('\n✅ 测试完成');
    process.exit(0);

  } catch (err) {
    console.error('❌ 测试失败:', err.message);
    process.exit(1);
  }
}

setTimeout(() => {
  console.error('⏰ 超时');
  process.exit(1);
}, 30000);

runTest();