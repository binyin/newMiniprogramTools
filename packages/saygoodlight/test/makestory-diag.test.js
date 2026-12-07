/**
 * =============================================================================
 * 用例编号: B1-DIAG
 * 测试分类: 真实模拟器测试 (miniprogram-automator) - 诊断版
 * 测试场景: 简单 makeStory + 侵入式 dump bgAudioManager 状态
 *           定位 index 0 播完后 index 1 不播放的根因
 * 前置条件: IDE 已启动在 127.0.0.1:9420
 * 运行方式: node test/makestory-diag.test.js
 * 超时时间: 120s 硬性退出
 * =============================================================================
 */
const automator = require('miniprogram-automator');
const fs = require('fs');
const path = require('path');

const PROMPT = '一只小兔子去森林冒险遇到很多朋友学到了什么是分享与友爱';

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

async function dumpBgAudioState(miniProgram, label) {
  const state = await miniProgram.evaluate(function() {
    var bam = wx.getBackgroundAudioManager();
    return {
      src: bam && bam.src,
      title: bam && bam.title,
      currentTime: bam && bam.currentTime,
      duration: bam && bam.duration,
      paused: bam && bam.paused,
      buffered: bam && bam.buffered,
      playbackRate: bam && bam.playbackRate,
      canPlayType: bam && typeof bam.canPlayType
    };
  });
  console.log(`\n[DUMP ${label}]`);
  console.log(JSON.stringify(state, null, 2));
  console.log('');
  return state;
}

async function runTest() {
  console.log('[DIAG] 启动诊断测试...\n');

  let initialPage = '';
  try {
    const appJsonPath = path.resolve(process.cwd(), './app.json');
    const appJson = JSON.parse(fs.readFileSync(appJsonPath, 'utf8'));
    initialPage = appJson.pages[0];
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
    console.log('reLaunch 首页...');
    await miniProgram.reLaunch(`/${initialPage}`);
    await wait(3000);

    // 确认 bgAudioManager 可用
    const exposed = await miniProgram.evaluate(function() {
      var bam = wx.getBackgroundAudioManager();
      return {
        hasManager: !!bam,
        src: bam && bam.src
      };
    });
    console.log('bgAudioManager:', JSON.stringify(exposed));

    // 等 controller
    await miniProgram.evaluate(function() {
      return new Promise(function(resolve, reject) {
        var timer = setInterval(function() {
          var pages = getCurrentPages();
          var page = pages[pages.length - 1];
          if (page && page.controller) {
            clearInterval(timer);
            resolve(true);
          }
        }, 50);
        setTimeout(function() { clearInterval(timer); reject(new Error('controller 超时')); }, 10000);
      });
    });
    console.log('Controller 就绪\n');

    // DUMP 1: 初始状态
    await dumpBgAudioState(miniProgram, '1_initial');

    // 触发故事生成
    console.log('触发 makeStory...');
    logs.length = 0;
    await miniProgram.evaluate(async function(promptText) {
      var pages = getCurrentPages();
      var page = pages[pages.length - 1];
      await page.controller.makeStory(promptText);
    }, PROMPT);

    // 等首段 playCurrent + OnPlay
    console.log('等待首段 OnPlay...');
    let waited = 0;
    while (waited < 30000) {
      const onPlay = logs.find(l => l.text.includes('[AudioQueueManager] [OnPlay]'));
      if (onPlay) break;
      await wait(500);
      waited += 500;
    }
    await wait(1000);

    // DUMP 2: index 0 播放中
    const state2 = await dumpBgAudioState(miniProgram, '2_playing_index0');

    // 等 OnAudioEnded
    console.log('等待 OnAudioEnded...');
    waited = 0;
    while (waited < 30000) {
      const ended = logs.find(l => l.text.includes('[AudioQueueManager] [AudioEnded]'));
      if (ended) break;
      await wait(500);
      waited += 500;
    }
    await wait(500);

    // DUMP 3: index 0 ended 后
    const state3 = await dumpBgAudioState(miniProgram, '3_after_ended_index0');

    // 侵入式检查: bgAudioManager 状态 + 手动测试 stop+src
    console.log('=== 侵入式测试: 手动 stop + 设 src ===');
    const manualTest = await miniProgram.evaluate(function() {
      var bam = wx.getBackgroundAudioManager();
      var before = { src: bam.src, paused: bam.paused, currentTime: bam.currentTime };
      // 手动 stop
      try { bam.stop(); } catch (e) { return { error: 'stop failed: ' + e.message, before }; }
      return { before, after: { src: bam.src, paused: bam.paused } };
    });
    console.log('manual test result:', JSON.stringify(manualTest, null, 2));
    await wait(3000);

    // 检查 OnPlay 是否触发
    const onPlayAfter = logs.filter(l => l.text.includes('[AudioQueueManager] [OnPlay]'));
    console.log(`OnPlay count after manual stop+src: ${onPlayAfter.length}`);
    if (onPlayAfter.length >= 2) {
      console.log(`PASS manual stop+src 触发 OnPlay: ${onPlayAfter[1].text.substring(0, 100)}`);
    }

    // 等 index 1 的 OnPlay
    console.log('等待 index 1 的 OnPlay...');
    waited = 0;
    let index1OnPlay = null;
    while (waited < 15000) {
      const plays = logs.filter(l => l.text.includes('[AudioQueueManager] [OnPlay]'));
      if (plays.length >= 2) {
        index1OnPlay = plays[1];
        break;
      }
      await wait(500);
      waited += 500;
    }

    // DUMP 4: index 1 期间
    const state4 = await dumpBgAudioState(miniProgram, '4_index1_period');

    if (index1OnPlay) {
      console.log(`PASS index 1 OnPlay 触发: ${index1OnPlay.text.substring(0, 100)}`);
    } else {
      console.log(`FAIL index 1 OnPlay 未触发（等了 ${waited}ms）`);
    }

    // 打印关键事件时间线
    console.log('\n=== 关键事件时间线 ===');
    const keyEvents = logs.filter(l =>
      l.text.includes('[AudioQueueManager] [playCurrent]') ||
      l.text.includes('[AudioQueueManager] [OnPlay]') ||
      l.text.includes('[AudioQueueManager] [OnAudioEnded_Entry]') ||
      l.text.includes('[AudioQueueManager] [AudioEnded]') ||
      l.text.includes('[AudioQueueManager] [OnPause]') ||
      l.text.includes('[AudioQueueManager] [OnStop]') ||
      l.text.includes('[AudioQueueManager] [SetAudioReady]') ||
      l.text.includes('[AudioQueueManager] [BgAudio_Error]')
    );
    keyEvents.forEach((l, i) => {
      const t = new Date(l.time).toISOString().substring(11, 23);
      const txt = l.text.replace(/\[小程序输出\]\s*/, '').substring(0, 150);
      console.log(`  [${i}] ${t} ${txt}`);
    });

    // 额外诊断：尝试手动调 bgAudioManager.play() 看能否救活
    if (!index1OnPlay) {
      console.log('\n=== 尝试手动 play() 救活 ===');
      const manualResult = await miniProgram.evaluate(function() {
        var bam = wx.getBackgroundAudioManager();
        var before = { src: bam.src, paused: bam.paused, currentTime: bam.currentTime };
        try {
          bam.play();
        } catch (e) {
          return { error: e.message, before };
        }
        return { before, called: true };
      });
      console.log('manual play result:', JSON.stringify(manualResult, null, 2));
      await wait(3000);
      await dumpBgAudioState(miniProgram, '5_after_manual_play');
    }

  } catch (err) {
    console.error('测试执行失败:', err.message);
    console.error(err.stack);
  } finally {
    detachLogs();
  }

  console.log('\n[DIAG] 完成');
  process.exit(0);
}

setTimeout(() => {
  console.error('测试超时（120s），强制退出。');
  process.exit(1);
}, 120000);

runTest();
