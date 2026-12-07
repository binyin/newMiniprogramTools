/**
 * =============================================================================
 * 用例编号: B1-10
 * 测试分类: 真实模拟器测试 (miniprogram-automator)
 * 测试场景: 自定义角色上传耗时分析 - 直跑云函数语音链路，输出每阶段耗时
 *
 * 流程:
 *   1. 连接 IDE (9420)
 *   2. 重载首页 → 拿到登录态 (openid + token)
 *   3. 本地生成 3s 440Hz PCM (16kHz mono 16bit)
 *   4. evaluate(): 带 data:audio/pcm;base64, 前缀直接调 voice-manager/uploadVoice
 *      → 强制走 trim + fade + lamejs 编码 + 硅基流动上传全链路
 *   5. 收集 phases: { processMs, sfMs, totalMs } 输出耗时分布
 *
 * 预期目标 (无阈值断言，只输出真实数据):
 *   - 端到端 < 8s
 *   - 让我们看到哪个阶段是瓶颈
 *
 * 前置条件:
 *   - IDE 已启动 ws://127.0.0.1:9420
 *   - 云函数 voice-manager 已部署（含本次埋点版）
 *   - SILICON_FLOW_API_KEY 已配置
 *
 * 运行方式: node test/upload-voice-timing.e2e.test.js
 * 超时时间: 60s 硬性退出
 * =============================================================================
 */
const automator = require('miniprogram-automator');
const fs = require('fs');
const path = require('path');

const PCM_SAMPLE_RATE = 16000;
const PCM_CHANNELS = 1;
const BYTES_PER_SAMPLE = 2;
const PCM_DURATION_SEC = 3;
const VOICE_CLONE_TEXT = '你好，这是测试音色';
const HARD_TIMEOUT_MS = 60000;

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

/**
 * 生成 N 秒 440Hz 正弦波 PCM (16kHz, 16bit signed LE, mono)
 * 振幅 0.5 * 32767，能量足以触发云函数 trim 找到语音起点
 */
function generatePcmBuffer(durationSec, freq = 440, amplitude = 0.5 * 32767) {
  const totalSamples = PCM_SAMPLE_RATE * durationSec;
  const buf = Buffer.alloc(totalSamples * BYTES_PER_SAMPLE);
  for (let i = 0; i < totalSamples; i++) {
    const sample = Math.round(amplitude * Math.sin(2 * Math.PI * freq * i / PCM_SAMPLE_RATE));
    buf.writeInt16LE(sample, i * BYTES_PER_SAMPLE);
  }
  return buf;
}

function extractPhases(logText) {
  const m = logText.match(/upload_role_success.*?"durationMs":(\d+).*?"phases":(\{[^}]*\})/);
  if (!m) return null;
  return { durationMs: parseInt(m[1], 10), phases: JSON.parse(m[2]) };
}

async function runTest() {
  console.log('🧪 [B1-10 UploadTiming] 启动测试\n');

  let initialPage = '';
  try {
    const appJson = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), './app.json'), 'utf8'));
    initialPage = appJson.pages[0];
  } catch (e) {
    console.error('❌ 读 app.json 失败:', e.message);
    process.exit(1);
  }

  let miniProgram;
  try {
    miniProgram = await automator.connect({ wsEndpoint: 'ws://127.0.0.1:9420' });
    console.log('✅ 已连接 IDE\n');
  } catch (err) {
    console.error('❌ 连接 IDE 失败:', err.message);
    process.exit(1);
  }

  const logs = [];
  const collectHandler = msg => {
    const text = Array.isArray(msg.args)
      ? msg.args.map(a => typeof a === 'string' ? a : JSON.stringify(a)).join(' ')
      : (typeof msg.text === 'function' ? (() => { try { return msg.text(); } catch (_) { return String(msg); } })() : String(msg.text || msg));
    logs.push({ text, time: Date.now() });
  };
  miniProgram.on('console', collectHandler);

  try {
    await miniProgram.evaluate(function(pagePath) {
      return new Promise(function(resolve) {
        wx.reLaunch({ url: '/' + pagePath, success: function() { resolve(); }, fail: function() { resolve(); } });
      });
    }, initialPage);
    await wait(3000);
    console.log(`📍 首页 ${initialPage} 重载完成\n`);

    console.log('━━━ Phase 1: 生成 3s PCM 数据 ━━━');
    const pcmBuffer = generatePcmBuffer(PCM_DURATION_SEC, 440);
    const pcmBase64 = pcmBuffer.toString('base64');
    console.log(`  📊 PCM: ${PCM_DURATION_SEC}s @ ${PCM_SAMPLE_RATE}Hz mono 16bit = ${pcmBuffer.byteLength} bytes`);
    console.log(`  📊 base64: ${pcmBase64.length} chars\n`);

    console.log('━━━ Phase 2: 调云函数 uploadVoice（直走全链路，二进制 ArrayBuffer 路径）━━━');
    logs.length = 0;
    const t0 = Date.now();
    const uploadResult = await miniProgram.evaluate(async function(b64, txt) {
      var openid, authData, app, token, binStr, bytes, idx, callName, callResult, callError;
      openid = wx.getStorageSync('openid');
      authData = wx.getStorageSync('auth_data');
      app = getApp();
      token = (authData && authData.token) || (app.globalData && app.globalData.authToken);
      if (!openid || !token) return { error: 'not_logged_in', openid: !!openid, token: !!token };
      binStr = atob(b64);
      bytes = new Uint8Array(binStr.length);
      for (idx = 0; idx < binStr.length; idx++) bytes[idx] = binStr.charCodeAt(idx);
      callName = ('e2e_' + Date.now() % 1000000).slice(0, 8);
      try {
        callResult = await wx.cloud.callFunction({
          name: 'voice-manager',
          data: { action: 'uploadVoice', openid: openid, token: token, name: callName, audio: bytes.buffer, text: txt }
        });
      } catch (e) {
        callError = e;
      }
      if (callError) return { error: callError.message || callError.errMsg };
      return (callResult && callResult.result) || { error: 'no_result' };
    }, pcmBase64, VOICE_CLONE_TEXT);
    const clientTotalMs = Date.now() - t0;
    console.log(`  📤 客户端总耗时: ${clientTotalMs}ms`);
    console.log(`  📥 服务端返回: ${JSON.stringify(uploadResult).substring(0, 200)}\n`);

    console.log('━━━ Phase 3: 解析日志中的 userAction 阶段埋点 ━━━');
    const userActionLogs = logs.filter(l => l.text.includes('[UserAction]'));
    if (userActionLogs.length === 0) {
      console.log('  ⚠️  没抓到 userAction（可能日志级别过滤或控制台未开启）');
    } else {
      for (const l of userActionLogs) {
        const m = l.text.match(/\[UserAction\]\s*\[(\w+)\]\s*\|\s*(.+)/);
        if (m) {
          const tag = m[1];
          const payload = (() => { try { return JSON.parse(m[2]); } catch (_) { return m[2]; } })();
          console.log(`  📌 [${tag}] ${JSON.stringify(payload).substring(0, 250)}`);
        }
      }
    }
    console.log('');

    console.log('━━━ Phase 4: 耗时汇总 ━━━');
    const phases = uploadResult && uploadResult.phases;

    const fmtMs = ms => ms == null ? 'n/a' : `${ms}ms`;

    console.log(`  ┌─────────────────────────────────────────────────────────┐`);
    console.log(`  │ 阶段                                  │ 耗时             │`);
    console.log(`  ├─────────────────────────────────────────────────────────┤`);
    console.log(`  │ 客户端从 evaluate 到拿到 result         │ ${fmtMs(clientTotalMs).padStart(8)}         │`);
    if (phases) {
      console.log(`  │ 云函数内 PCM 处理 (trim+fade+lamejs)    │ ${fmtMs(phases.processMs).padStart(8)}         │`);
      console.log(`  │ 云函数内 SiliconFlow API                │ ${fmtMs(phases.sfMs).padStart(8)}         │`);
      console.log(`  │ 云函数 total（含 DB 写）                │ ${fmtMs(phases.totalMs).padStart(8)}         │`);
    } else {
      console.log(`  │ (云函数未返回 phases，可能是旧版云函数未部署) │`);
    }
    console.log(`  └─────────────────────────────────────────────────────────┘\n`);

    assert(uploadResult && uploadResult.code === 0, '上传云函数返回 code=0', JSON.stringify(uploadResult?.error || '').substring(0, 80));

    if (phases) {
      const totalBudget = 8000;
      const withinBudget = clientTotalMs < totalBudget;
      assert(withinBudget, `端到端 < ${totalBudget}ms`, `实际 ${clientTotalMs}ms`);

      const processMs = phases.processMs || 0;
      const sfMs = phases.sfMs || 0;
      console.log(`\n  💡 优化热点识别：`);
      const stages = [
        { name: '客户端 callFunction (网络+序列化+冷启动)', ms: clientTotalMs - (processMs + sfMs) },
        { name: '云函数 PCM 处理 (trim+fade+lamejs)', ms: processMs },
        { name: '云函数 SF API', ms: sfMs }
      ].sort((a, b) => b.ms - a.ms);
      stages.forEach((s, i) => {
        if (s.ms > 0) console.log(`     ${i + 1}. ${s.name}: ${s.ms}ms (${Math.round(s.ms / clientTotalMs * 100)}%)`);
      });
    }
  } catch (err) {
    console.error('❌ [B1-10] 执行失败:', err.message);
    console.error(err.stack);
  } finally {
    miniProgram.off('console', collectHandler);
  }

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`📊 测试结果: ${ASSERT.passed} 通过, ${ASSERT.failed} 失败`);
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  ASSERT.results.forEach(r => {
    console.log(`  ${r.status === 'PASS' ? '✅' : '❌'} ${r.name}${r.detail ? ' | ' + r.detail : ''}`);
  });
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');

  process.exit(ASSERT.failed > 0 ? 1 : 0);
}

setTimeout(() => {
  console.error('⏰ 测试超时（60s），强制退出');
  process.exit(1);
}, HARD_TIMEOUT_MS);

runTest();
