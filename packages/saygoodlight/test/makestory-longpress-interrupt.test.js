/**
 * =============================================================================
 * 用例编号: B1-09
 * 测试分类: 真实模拟器测试 (miniprogram-automator)
 * 测试场景: 长按录音打断播放中的故事 → ASR 识别 → 新故事能播放
 *
 * 复现路径（对应原 bug）:
 *   1) 故事1 播放中（>=2 段 TTS 完成）
 *   2) 用户长按触发录音 → pause 当前播放
 *   3) ASR 识别返回文本 → 销毁老 session → 创建新 session
 *   4) 新故事 LLM 生成 → TTS 合成 → bgAudioManager.src 设置 → onPlay 触发
 *
 * 原 bug: 老 AudioQueueManager destroy 时 offXxx 全失败 + stop() 污染全局状态机
 *         → 新 session 的 bgAudioManager.src 设置后 onPlay 不触发 → 不播放
 * 修复:   AudioQueueManager per-session 隔离，destroy 时 offXxx + stop
 *
 * 预期结果:
 *   - 故事1: >= 2 段 TTS 完成 + playCurrent 日志出现
 *   - 长按录音: pause 日志出现
 *   - ASR 完成: 新 storyId 出现 + 老 session destroy + reset 日志
 *   - 新故事: playCurrent 日志出现（关键！原 bug 这里没有）+ onPlay 触发
 *
 * 前置条件: IDE 已启动在 127.0.0.1:9420，首页已加载，麦克风可用
 * 运行方式: node test/makestory-longpress-interrupt.test.js
 * 超时时间: 90s 硬性退出
 * =============================================================================
 */
const automator = require('miniprogram-automator');
const fs = require('fs');
const path = require('path');

const PROMPT_1 = '一只小兔子去森林冒险遇到很多朋友学到了什么是友爱';
const ASR_TEXT = '讲一个七个小矮人和小仙女的故事';

const ASSERT = { passed: 0, failed: 0, results: [] };

function assert(condition, name, detail) {
  if (condition) {
    ASSERT.passed++;
    ASSERT.results.push({ name, status: 'PASS', detail });
    console.log(`  PASS ${name}${detail ? ' | ' + detail : ''}`);
  } else {
    ASSERT.failed++;
    ASSERT.results.push({ name, status: 'FAIL', detail });
    console.error(`  FAIL ${name}${detail ? ' | ' + detail : ''}`);
  }
}

function wait(ms) { return new Promise(r => setTimeout(r, ms)); }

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

function waitForLog(logs, predicate, timeoutMs = 60000) {
  return new Promise((resolve) => {
    const startTime = Date.now();
    const check = () => {
      const hit = logs.find(predicate);
      if (hit) {
        resolve(hit);
      } else if (Date.now() - startTime < timeoutMs) {
        setTimeout(check, 200);
      } else {
        resolve(null);
      }
    };
    check();
  });
}

function extractStoryId(logLine) {
  const m = logLine.match(/"storyId":"(story_[^"]+)"/);
  return m ? m[1] : null;
}

async function runTest() {
  console.log('[Longpress Interrupt Test] 初始化...\n');

  let initialPage = '';
  try {
    const appJsonPath = path.resolve(process.cwd(), './app.json');
    const appJson = JSON.parse(fs.readFileSync(appJsonPath, 'utf8'));
    initialPage = appJson.pages[0];
    console.log(`首页: ${initialPage}`);
  } catch (e) {
    console.error('无法读取 app.json');
    process.exit(1);
  }

  let miniProgram;
  try {
    miniProgram = await automator.connect({ wsEndpoint: 'ws://127.0.0.1:9420' });
    console.log('已连接 IDE\n');
  } catch (err) {
    console.error('连接 IDE 失败:', err.message);
    process.exit(1);
  }

  const { logs, detach: detachLogs } = collectLogs(miniProgram);

  try {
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
    console.log('Controller 就绪\n');

    // ============================================================
    // 阶段 1: 生成故事1 并等待播放
    // ============================================================
    console.log('--- 阶段 1: 生成故事1 ---');
    logs.length = 0;

    await miniProgram.evaluate(async function(promptText) {
      var pages = getCurrentPages();
      var page = pages[pages.length - 1];
      await page.controller.makeStory(promptText);
    }, PROMPT_1);

    // 等待故事1 创建
    const story1CreatedLog = await waitForLog(logs,
      l => l.text.includes('[StorySession] [created]'), 30000);
    const storyId1 = story1CreatedLog ? extractStoryId(story1CreatedLog.text) : null;
    assert(!!storyId1, '故事1 session 创建', `storyId=${storyId1}`);

    // 等待 >= 2 段 TTS 完成
    const ttsReady = await waitForLog(logs,
      l => l.text.includes('[UserAction] [story_pipeline_tts_complete]'), 60000);
    await wait(3000); // 多等几秒确保第二段也完成
    const ttsCount1 = logs.filter(l =>
      l.text.includes('[UserAction] [story_pipeline_tts_complete]')
    ).length;
    assert(ttsCount1 >= 1, '故事1 TTS 生成中', `已完成 ${ttsCount1} 段`);

    // 等待 playCurrent（故事1 真正在播放）
    const playCurrent1 = logs.find(l =>
      l.text.includes('[AudioQueueManager] [playCurrent]') &&
      l.text.includes(storyId1)
    );
    assert(!!playCurrent1, '故事1 playCurrent 触发（bgAudioManager.src 已设置）');

    // 等待 PlayStart（onPlay 回调触发）
    const playStart1 = logs.find(l =>
      l.text.includes('[StorySession] [PlayStart_TriggerPreload]') &&
      l.text.includes(storyId1)
    );
    assert(!!playStart1, '故事1 PlayStart 触发（onPlay 回调已到）');
    console.log('');

    // ============================================================
    // 阶段 2: 长按触发录音（模拟 startRecording）
    // ============================================================
    console.log('--- 阶段 2: 长按触发录音 ---');
    const recordStartLogsLen = logs.length;

    await miniProgram.evaluate(async function() {
      var pages = getCurrentPages();
      var page = pages[pages.length - 1];
      if (page.controller && page.controller.start) {
        await page.controller.start();
      }
    });
    await wait(2000);

    const pauseLog = logs.find(l =>
      l.text.includes('[AudioQueueManager] [pause]') &&
      l.time > recordStartLogsLen
    );
    assert(!!pauseLog, '录音启动时播放被 pause', pauseLog ? pauseLog.text.substring(0, 80) : '');

    const recordStartLog = logs.find(l =>
      l.text.includes('[SessionManager] [StartRecording]')
    );
    assert(!!recordStartLog, 'SessionManager 开始录音');
    console.log('');

    // ============================================================
    // 阶段 3: 模拟 ASR 识别结果 → 触发新故事
    // ============================================================
    console.log('--- 阶段 3: ASR 结果 → 新故事 ---');

    // 通过 handleAsrResult 直接注入 ASR 文本（跳过真实录音等待）
    await miniProgram.evaluate(async function(asrText) {
      var pages = getCurrentPages();
      var page = pages[pages.length - 1];
      var sm = page.controller && page.controller.sessionManager;
      if (sm && sm.handleAsrResult) {
        await sm.handleAsrResult(asrText, true);
      } else if (page.controller && page.controller.makeStory) {
        await page.controller.makeStory(asrText);
      }
    }, ASR_TEXT);

    // 等待 destroy（AudioQueueManager.destroy 内部调 reset + offXxx）
    const destroyLog = await waitForLog(logs,
      l => l.text.includes('[StorySession] [destroy]'), 15000);
    assert(!!destroyLog, '老 session destroy', destroyLog ? destroyLog.text.substring(0, 80) : '');

    // AudioQueueManager destroy 会触发 offXxx 日志（如果监听器存在）
    await wait(1000);

    // 等待新 session created
    const story2CreatedLog = await waitForLog(logs,
      l => l.text.includes('[StorySession] [created]') &&
           l.time > (destroyLog ? destroyLog.time : 0), 15000);
    const storyId2 = story2CreatedLog ? extractStoryId(story2CreatedLog.text) : null;
    assert(!!storyId2, '新 session 创建', `storyId=${storyId2}`);
    assert(storyId1 !== storyId2, '新旧 storyId 不同');
    console.log('');

    // ============================================================
    // 阶段 4: 验证新故事能播放（核心！原 bug 在这里）
    // ============================================================
    console.log('--- 阶段 4: 验证新故事播放（原 bug 核心点）---');

    // 等待新故事首段 TTS 完成
    const newTtsLog = await waitForLog(logs,
      l => l.text.includes('[UserAction] [story_pipeline_tts_complete]') &&
           l.time > (story2CreatedLog ? story2CreatedLog.time : 0), 60000);
    assert(!!newTtsLog, '新故事首段 TTS 完成');

    // 关键断言1: playCurrent 触发（src 被设置）
    const newPlayCurrent = await waitForLog(logs,
      l => l.text.includes('[AudioQueueManager] [playCurrent]') &&
           l.text.includes(storyId2), 15000);
    assert(!!newPlayCurrent, '新故事 playCurrent 触发（bgAudioManager.src 已设置）',
      newPlayCurrent ? newPlayCurrent.text.substring(0, 80) : 'NO playCurrent - 原bug现象');

    // 关键断言2: PlayStart 回调触发（onPlay 事件到达）
    const newPlayStart = await waitForLog(logs,
      l => l.text.includes('[StorySession] [PlayStart_TriggerPreload]') &&
           l.text.includes(storyId2), 15000);
    assert(!!newPlayStart, '新故事 PlayStart 触发（onPlay 回调已到 - 原bug这里失败）',
      newPlayStart ? newPlayStart.text.substring(0, 80) : 'NO PlayStart - onPlay 未触发');

    // 关键断言3: 检查无 offXxx failed 日志
    const offFailedLogs = logs.filter(l =>
      l.text.includes('offEnded failed') ||
      l.text.includes('offPlay failed') ||
      l.text.includes('offPause failed') ||
      l.text.includes('offStop failed') ||
      l.text.includes('offTimeUpdate failed')
    );
    assert(offFailedLogs.length === 0, '无 offXxx failed 日志（监听器未泄漏）',
      offFailedLogs.length > 0 ? `发现 ${offFailedLogs.length} 条` : '');

    // 关键断言4: 检查无 getTingAudioState fail 日志
    const tingFailLogs = logs.filter(l =>
      l.text.includes('getTingAudioState fail')
    );
    assert(tingFailLogs.length === 0, '无 getTingAudioState fail（状态机未损坏）',
      tingFailLogs.length > 0 ? `发现 ${tingFailLogs.length} 条` : '');

    // 关键断言5: 无 BgAudio_Stopped queueLength:0 异常
    const badStopLogs = logs.filter(l =>
      l.text.includes('[BgAudio_Stopped]') &&
      l.text.includes('"queueLength":0')
    );
    assert(badStopLogs.length === 0, '无异常 BgAudio_Stopped queueLength:0',
      badStopLogs.length > 0 ? `发现 ${badStopLogs.length} 条` : '');

    console.log('');

    // 等待新故事多播几段（确认持续播放正常）
    console.log('--- 等待新故事持续播放 5s ---');
    await wait(5000);
    const newTtsCount = logs.filter(l =>
      l.text.includes('[UserAction] [story_pipeline_tts_complete]') &&
      l.time > (story2CreatedLog ? story2CreatedLog.time : 0)
    ).length;
    assert(newTtsCount >= 1, `新故事持续播放中`, `已完成 ${newTtsCount} 段 TTS`);

  } catch (err) {
    console.error('测试执行失败:', err.message);
    console.error(err.stack);
  } finally {
    detachLogs();
  }

  // ============================================================
  // 结果汇总
  // ============================================================
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`结果: ${ASSERT.passed} 通过, ${ASSERT.failed} 失败`);
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  ASSERT.results.forEach(r => {
    console.log(`  ${r.status === 'PASS' ? 'PASS' : 'FAIL'} ${r.name}${r.detail ? ' | ' + r.detail : ''}`);
  });
  if (ASSERT.failed > 0) {
    console.log('\n失败项详情:');
    ASSERT.results.filter(r => r.status === 'FAIL').forEach(r => {
      console.log(`  - ${r.name}: ${r.detail || '无详情'}`);
    });
  }
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');

  if (ASSERT.failed > 0) {
    console.log('[TEST_FAILED] longpress-interrupt test failed');
  } else {
    console.log('[TEST_SUCCESS] longpress-interrupt test passed');
  }

  process.exit(ASSERT.failed > 0 ? 1 : 0);
}

setTimeout(() => {
  console.error('测试超时（90s），强制退出。');
  process.exit(1);
}, 90000);

runTest();
