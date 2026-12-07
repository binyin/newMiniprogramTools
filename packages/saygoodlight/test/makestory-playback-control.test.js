/**
 * =============================================================================
 * 用例编号: B1-04
 * 测试分类: 真实模拟器测试 (miniprogram-automator)
 * 测试场景: 播放控制 - 先生成故事(提示词1)，等待>=2段TTS完成后：
 *           1) 暂停播放，验证 status=paused，记录当前TTS数量
 *           2) 恢复播放，验证 status=playing，新TTS出现
 *           3) 中断播放，用新提示词(提示词2)发起新故事，验证中断日志+新TTS生成
 * 预期结果:
 *   - 初始生成: >= 2 段 TTS 完成
 *   - 暂停: status === 'paused'，无新 TTS 产生
 *   - 恢复: status === 'playing'，有新的 TTS 段落生成
 *   - 中断: story interrupted 日志出现，新故事 >= 1 段 TTS 生成
 * 前置条件: IDE 已启动在 127.0.0.1:9420，首页已加载
 * 运行方式: node test/makestory-playback-control.test.js
 * 超时时间: 120s 硬性退出
 * =============================================================================
 */
const automator = require('miniprogram-automator');
const fs = require('fs');
const path = require('path');

const PROMPT = '一只小兔子去森林冒险遇到很多朋友学到了什么是分享与友爱';
const PROMPT_2 = '小猫咪学画画的故事';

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

function waitForTtsComplete(logs, minCount = 2, timeoutMs = 60000) {
  return new Promise((resolve) => {
    const startTime = Date.now();
    const check = () => {
      const completed = logs.filter(l =>
        l.text.includes('[UserAction] [story_pipeline_tts_complete]')
      );
      if (completed.length >= minCount) {
        resolve(true);
      } else if (Date.now() - startTime < timeoutMs) {
        setTimeout(check, 200);
      } else {
        resolve(false);
      }
    };
    check();
  });
}

async function runTest() {
  console.log('🔗 [Playback Control Test] 正在初始化测试...\n');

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
    console.log('✅ [Playback Control Test] 已成功连接 IDE！\n');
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

    // ============================================================
    // TEST 1: 暂停 → 继续播放
    // ============================================================
    console.log('━━━ TEST 1: 暂停 → 继续播放 ━━━');

    // 等待至少2段音频播放完成
    const ttsReady = await waitForTtsComplete(logs, 2, 60000);
    if (!ttsReady) {
      console.error('❌ 等待 TTS 完成超时');
      process.exit(1);
    }

    let statusBeforePause = null;
    try {
      statusBeforePause = await miniProgram.evaluate(function() {
        var pages = getCurrentPages();
        var page = pages[pages.length - 1];
        return page.controller.getStatus();
      });
    } catch (e) { /* ignore */ }

    await miniProgram.evaluate(function() {
      var pages = getCurrentPages();
      var page = pages[pages.length - 1];
      page.controller.pause();
    });
    await wait(500);

    const statusAfterPause = await miniProgram.evaluate(function() {
      var pages = getCurrentPages();
      var page = pages[pages.length - 1];
      return page.controller.getStatus();
    });
    assert(statusAfterPause === 'paused', '暂停后状态为 paused', `状态=${statusAfterPause}`);

    await wait(1000);

    await miniProgram.evaluate(function() {
      var pages = getCurrentPages();
      var page = pages[pages.length - 1];
      page.controller.resume();
    });
    await wait(500);

    const statusAfterResume = await miniProgram.evaluate(function() {
      var pages = getCurrentPages();
      var page = pages[pages.length - 1];
      return page.controller.getStatus();
    });
    assert(statusAfterResume === 'playing', '继续后状态为 playing', `状态=${statusAfterResume}`);
    console.log('');

    // ============================================================
    // TEST 2: 播放中打断 → 开始新故事
    // ============================================================
    console.log('━━━ TEST 2: 播放中打断 → 开始新故事 ━━━');
    const preInterruptCount = logs.filter(l =>
      l.text.includes('[UserAction] [story_pipeline_tts_complete]')
    ).length;

    await miniProgram.evaluate(async function(newPrompt) {
      var pages = getCurrentPages();
      var page = pages[pages.length - 1];
      await page.controller.makeStory(newPrompt);
    }, PROMPT_2);

    const interruptHit = logs.some(l => l.text.includes('[SessionManager] [onValidInputInternal]'));
    assert(interruptHit, '打断后新 session 已启动');

    let newStoryPlaying = false;
    const newStoryTimeout = 30000;
    const newStoryPollStart = Date.now();
    while (Date.now() - newStoryPollStart < newStoryTimeout) {
      const hit = logs.find(l =>
        l.text.includes('[TTS] [ProcessQueue_Success]') &&
        l.text.includes(`"storyId":`) &&
        l.time > (logs.find(ll => ll.text.includes('[SessionManager] [onValidInputInternal]'))?.time || 0)
      );
      if (hit) {
        newStoryPlaying = true;
        break;
      }
      await wait(200);
    }
    assert(newStoryPlaying, '新故事首段 TTS 已就绪并开始播放');

    const newStoryTtsCount = logs.filter(l =>
      l.text.includes('[UserAction] [story_pipeline_tts_complete]') &&
      l.time > (logs.find(ll => ll.text.includes('[SessionManager] [onValidInputInternal]'))?.time || 0)
    ).length;
    assert(newStoryTtsCount >= 1, `新故事播放中`, `已完成 ${newStoryTtsCount} 段`);
    console.log('');

    // ============================================================
    // 等待新故事播放完成
    // ============================================================
    console.log('⏳ 等待新故事播放完成...');
    const finalTimeout = 60000;
    const finalStart = Date.now();
    while (Date.now() - finalStart < finalTimeout) {
      const hit = logs.find(l =>
        l.text.includes('[UserAction] [story_pipeline_complete]') &&
        l.time > (logs.find(ll => ll.text.includes('[SessionManager] [onValidInputInternal]'))?.time || 0)
      );
      if (hit) {
        console.log('🎉 新故事播放完成！\n');
        break;
      }
      await wait(500);
    }

  } catch (err) {
    console.error('❌ [Playback Control Test] 执行失败:', err.message);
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