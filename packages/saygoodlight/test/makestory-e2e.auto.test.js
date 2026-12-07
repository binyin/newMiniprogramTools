/**
 * =============================================================================
 * 用例编号: B1-02
 * 测试分类: 真实模拟器测试 (miniprogram-automator) - 精简版
 * 测试场景: 快速 makeStory 端到端 - 通过 controller.makeStory('一只小兔子去森林冒险...')
 *           发起故事生成，等待 LLM+TTS 完整链路完成（不验证UI像素，纯控制台日志驱动）
 * 预期结果:
 *   - controller 就绪后调用 makeStory 成功
 *   - LLM 首段耗时 < 15s（包含配置获取、网络延迟）
 *   - TTS 首段耗时 < 5s
 *   - 至少有 1 个段落完成（storyParagraphs >= 1）
 *   - pipeline success = true
 * 前置条件: IDE 已启动在 127.0.0.1:9420，首页已加载
 * 运行方式: node test/makestory-e2e.auto.test.js
 * 超时时间: 120s 硬性退出
 * =============================================================================
 */
const automator = require('miniprogram-automator');
const fs = require('fs');
const path = require('path');

const PROMPT = '一只小兔子去森林冒险遇到很多朋友学到了什么是分享与友爱';

const ASSERT = {
  passed: 0,
  failed: 0,
  results: []
};

function assert(condition, name, detail) {
  if (condition) {
    ASSERT.passed++;
    ASSERT.results.push({ name, status: 'PASS', detail });
    console.log(`  ✅ ${name}${detail ? ' | ' + detail : ''}`);
  } else {
    ASSERT.failed++;
    ASSERT.results.push({ name, status: 'FAIL', detail });
    console.error(`  ❌ ${name}${detail ? ' | ' + detail : ''}`);
  }
}

function wait(ms) {
  return new Promise(r => setTimeout(r, ms));
}

function collectLogs(miniProgram) {
  const logs = [];
  const handler = msg => {
    let text = '';
    if (Array.isArray(msg.args)) {
      text = msg.args.map(a => typeof a === 'string' ? a : JSON.stringify(a)).join(' ');
    } else if (typeof msg.text === 'function') {
      try { text = msg.text(); } catch (e) { text = String(msg); }
    } else {
      text = String(msg.text || msg);
    }
    logs.push({ text, time: Date.now() });
  };
  miniProgram.on('console', handler);
  return { logs, detach: () => miniProgram.off('console', handler) };
}

async function waitForController(miniProgram, timeoutMs = 10000) {
  return miniProgram.evaluate(function(ms) {
    return new Promise(function(resolve, reject) {
      var checkTimer = setInterval(function() {
        var pages = getCurrentPages();
        var page = pages[pages.length - 1];
        if (page && page.controller) {
          clearInterval(checkTimer);
          resolve(true);
        }
      }, 50);
      setTimeout(function() {
        clearInterval(checkTimer);
        reject(new Error('等待 controller 挂载超时'));
      }, ms);
    });
  }, timeoutMs);
}

function extractLogPayload(logText) {
  const match = logText.match(/\[UserAction\]\s+\[(\w+)\]\s*\|\s*(\{.+\})/);
  if (!match) return null;
  try {
    return { action: match[1], data: JSON.parse(match[2]) };
  } catch (e) {
    return null;
  }
}

function waitForPipelineComplete(logs, timeoutMs = 120000) {
  return new Promise((resolve) => {
    const startTime = Date.now();
    const check = () => {
      const hit = logs.find(l =>
        l.text.includes('[UserAction] [story_pipeline]') &&
        !l.text.includes('[UserAction] [story_pipeline_')
      );
      if (hit) {
        resolve(hit);
      } else if (Date.now() - startTime < timeoutMs) {
        setTimeout(check, 500);
      } else {
        resolve(null);
      }
    };
    check();
  });
}

async function runTest() {
  console.log('🔗 [AI Test] 正在初始化自适应测试...\n');

  let initialPage = '';
  try {
    const appJsonPath = path.resolve(process.cwd(), './app.json');
    const appJson = JSON.parse(fs.readFileSync(appJsonPath, 'utf8'));
    initialPage = appJson.pages[0];
    console.log(`📍 检测到项目首页: ${initialPage}`);
  } catch (e) {
    console.error('❌ 无法读取 app.json，请确认脚本在项目根目录运行');
    process.exit(1);
  }

  let miniProgram;
  try {
    miniProgram = await automator.connect({
      wsEndpoint: 'ws://127.0.0.1:9420'
    });
    console.log('✅ [AI Test] 已成功连接 IDE！\n');
  } catch (err) {
    console.error('❌ 连接 IDE 失败:', err.message);
    process.exit(1);
  }

  const { logs, detach: detachLogs } = collectLogs(miniProgram);

  try {
    console.log(`🚀 正在尝试重载页面: ${initialPage}`);
    await miniProgram.evaluate(function(pagePath) {
      return new Promise(function(resolve) {
        wx.reLaunch({
          url: '/' + pagePath,
          success: function() { resolve(); },
          fail: function() { resolve(); }
        });
      });
    }, initialPage);
    await wait(3000);

    await waitForController(miniProgram);
    console.log('✅ Controller 已就绪\n');

    // ============================================================
    // 触发故事生成
    // ============================================================
    console.log('━━━ 触发故事生成 ━━━');
    logs.length = 0;

    await miniProgram.evaluate(async function(promptText) {
      var pages = getCurrentPages();
      var page = pages[pages.length - 1];
      await page.controller.makeStory(promptText);
    }, PROMPT);

    console.log('⏳ 等待故事生成完成...');

    const pipelineLog = await waitForPipelineComplete(logs, 120000);
    if (!pipelineLog) {
      console.error('❌ 故事生成超时');
      process.exit(1);
    }

    const pipelineData = extractLogPayload(pipelineLog.text);
    if (!pipelineData || !pipelineData.data) {
      console.error('❌ 无法解析故事生成日志');
      process.exit(1);
    }

    const data = pipelineData.data;
    console.log('✅ 故事生成完成');
    console.log('📋 Pipeline 数据:', JSON.stringify({
      success: data.success, error: data.error,
      llmTextLength: data.llmTextLength, paragraphCount: data.paragraphCount,
      llmParagraphs: data.llmParagraphDetails?.length || 0,
      ttsParagraphs: data.ttsParagraphDetails?.length || 0,
      llmDuration: data.llmDuration
    }));
    console.log('');

    // ============================================================
    // 使用用户行为分析类的时间数据进行验证
    // ============================================================
    console.log('━━━ 验证时间数据 ━━━');

    // 验证 LLM 首段延迟（包含配置获取、网络延迟等，阈值放宽到 15s）
    if (data.llmParagraphDetails && data.llmParagraphDetails.length > 0) {
      const firstParagraph = data.llmParagraphDetails[0];
      assert(firstParagraph.duration < 15000, 'LLM1 首段延迟 < 15000ms', `实际=${firstParagraph.duration}ms`);
    } else {
      assert(false, 'LLM1 首段延迟', '无段落详情');
    }

    // 验证 TTS 转换延迟
    if (data.ttsParagraphDetails && data.ttsParagraphDetails.length > 0) {
      const firstTts = data.ttsParagraphDetails[0];
      assert(firstTts.duration < 5000, 'TTS1 转换延迟 < 5000ms', `实际=${firstTts.duration}ms`);
    } else {
      assert(false, 'TTS1 转换延迟', '无 TTS 详情');
    }

    // 验证连续播放
    const ttsCompleteCount = data.ttsParagraphDetails ? data.ttsParagraphDetails.length : 0;
    assert(ttsCompleteCount >= 1, '连续播放 >= 1 段', `实际完成 ${ttsCompleteCount} 段 TTS`);

    // 验证故事生成成功
    assert(data.success === true, '故事生成成功', `storyId=${data.storyId}`);

    console.log('');

  } catch (err) {
    console.error('❌ [AI Test] 执行失败:', err.message);
  } finally {
    detachLogs();
  }

  // ============================================================
  // 结果汇总
  // ============================================================
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`📊 测试结果: ${ASSERT.passed} 通过, ${ASSERT.failed} 失败`);
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  ASSERT.results.forEach(r => {
    console.log(`  ${r.status === 'PASS' ? '✅' : '❌'} ${r.name}${r.detail ? ' | ' + r.detail : ''}`);
  });
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');

  process.exit(ASSERT.failed > 0 ? 1 : 0);
}

setTimeout(() => {
  console.error('⏰ 测试超时（120s），强制退出。');
  process.exit(1);
}, 120000);

runTest();
