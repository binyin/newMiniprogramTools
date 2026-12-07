/**
 * =============================================================================
 * 用例编号: B1-03
 * 测试分类: 真实模拟器测试 (miniprogram-automator) - 自定义角色上传
 * 测试场景: 端到端测试自定义角色上传 - 打开设置页 → 添加角色弹窗 → mock录音 → 提交
 *           验证云存储+fileID方案是否解决 callFunction 超时问题
 * mock 范围: 录音文件（writeFile写入测试mp3）、同意弹窗（直接setData）
 * 真实链路: wx.cloud.uploadFile → callFunction(voice-manager, fileID) → 云函数处理
 * 预期结果:
 *   - 打开设置页成功
 *   - 添加角色弹窗打开成功
 *   - 云存储上传完成（uploadFile done 日志）
 *   - 云函数调用完成（callFunction done 日志）
 *   - 无 -404012 超时错误
 *   - 上传总耗时 < 60s
 * 前置条件: IDE 已启动在 127.0.0.1:9420，首页已加载，用户已登录
 * 运行方式: node test/custom-voice-e2e.auto.test.js
 * 超时时间: 120s 硬性退出
 * =============================================================================
 */
const automator = require('miniprogram-automator');

const TEST_ROLE_NAME = 'E2E测试角色';
const MOCK_FILE_SIZE = 50 * 1024; // 50KB 测试文件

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

function extractLogPayload(logText, tag, action) {
  const regex = new RegExp(`\\[${tag}\\]\\s+\\[${action}\\]\\s*\\|\\s*(\\{.+)`);
  const match = logText.match(regex);
  if (!match) return null;
  try {
    return JSON.parse(match[1]);
  } catch (e) {
    return null;
  }
}

function waitForLog(logs, predicate, timeoutMs = 60000) {
  return new Promise(resolve => {
    const startTime = Date.now();
    const check = () => {
      const hit = logs.find(l => predicate(l.text));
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

async function waitForAuth(miniProgram, timeoutMs = 30000) {
  return miniProgram.evaluate(function(ms) {
    return new Promise(function(resolve) {
      var start = Date.now();
      function check() {
        var openid = wx.getStorageSync('openid');
        var authData = wx.getStorageSync('auth_data');
        if (openid && authData && authData.token) {
          resolve({ ok: true, openid: openid, hasToken: true });
        } else if (Date.now() - start > ms) {
          resolve({ ok: false, openid: openid || null, hasToken: !!(authData && authData.token) });
        } else {
          setTimeout(check, 300);
        }
      }
      check();
    });
  }, timeoutMs);
}

async function navigateToSettings(miniProgram) {
  var auth;
  var manualResult;

  await miniProgram.evaluate(function() {
    return new Promise(function(resolve) {
      wx.reLaunch({
        url: '/pages/index/index',
        success: function() { resolve(); },
        fail: function() { resolve(); }
      });
    });
  });
  console.log('⏳ 等待首页登录完成...');
  auth = await waitForAuth(miniProgram, 30000);
  console.log('🔐 登录状态: openid=' + (auth.openid ? '有' : '无') + ', token=' + (auth.hasToken ? '有' : '无'));

  if (!auth.ok) {
    console.log('⚠️ 自动登录未完成，手动触发 getAuth...');
    manualResult = await miniProgram.evaluate(function() {
      return new Promise(function(resolve) {
        wx.cloud.callFunction({
          name: 'getAuth',
          data: {},
          success: function(res) {
            var authData = res.result || {};
            var appInst;
            if (authData.code === 0) {
              wx.setStorageSync('openid', authData.openid);
              wx.setStorageSync('auth_data', authData);
              appInst = getApp();
              if (appInst) appInst.globalData.authToken = authData.token;
              resolve({ ok: true, openid: authData.openid });
            } else {
              resolve({ ok: false, error: authData.error || authData.msg || 'unknown' });
            }
          },
          fail: function(err) {
            resolve({ ok: false, error: err.errMsg || err.message || 'callFunction failed' });
          }
        });
      });
    });
    console.log('🔧 手动 getAuth 结果: ' + JSON.stringify(manualResult));
    if (manualResult.ok) {
      console.log('✅ 手动登录成功');
    } else {
      console.log('❌ 手动登录失败: ' + manualResult.error);
    }
  }

  await miniProgram.evaluate(function() {
    return new Promise(function(resolve) {
      wx.reLaunch({
        url: '/pages/settings/settings',
        success: function() { resolve(); },
        fail: function() { resolve(); }
      });
    });
  });
  await wait(2000);
}

async function runTest() {
  console.log('🔗 [AI Test] 正在初始化自定义角色上传 E2E 测试...\n');

  let miniProgram;
  try {
    miniProgram = await automator.connect({
      wsEndpoint: 'ws://127.0.0.1:9420'
    });
    console.log('✅ 已连接 IDE\n');
  } catch (err) {
    console.error('❌ 连接 IDE 失败:', err.message);
    process.exit(1);
  }

  const { logs, detach: detachLogs } = collectLogs(miniProgram);

  try {
    // ============================================================
    // Step 1: 导航到设置页
    // ============================================================
    console.log('━━━ Step 1: 导航到设置页 ━━━');
    await navigateToSettings(miniProgram);
    console.log('✅ 已导航到设置页\n');

    // ============================================================
    // Step 2: 打开添加角色弹窗 + mock 同意弹窗
    // ============================================================
    console.log('━━━ Step 2: 打开弹窗（mock 同意弹窗） ━━━');
    await miniProgram.evaluate(function() {
      var pages = getCurrentPages();
      var page = pages[pages.length - 1];
      page.onShowAddRoleModal();
    });
    await wait(500);

    const afterConsent = await miniProgram.evaluate(function() {
      var pages = getCurrentPages();
      var page = pages[pages.length - 1];
      if (page.data.showConsentModal) {
        page.setData({ consentChecked: true });
        page.onConsentConfirm();
      }
      return { showConsentModal: page.data.showConsentModal, showAddRoleModal: page.data.showAddRoleModal };
    });
    assert(afterConsent.showAddRoleModal === true, '添加角色弹窗已打开');
    assert(afterConsent.showConsentModal === false, '同意弹窗已关闭（mock）');
    console.log('');

    // ============================================================
    // Step 3: 输入角色名称
    // ============================================================
    console.log('━━━ Step 3: 输入角色名称 ━━━');
    await miniProgram.evaluate(function(name) {
      var pages = getCurrentPages();
      var page = pages[pages.length - 1];
      page.setData({ newRoleName: name });
    }, TEST_ROLE_NAME);
    await wait(300);

    const nameValue = await miniProgram.evaluate(function() {
      var pages = getCurrentPages();
      var page = pages[pages.length - 1];
      return page.data.newRoleName;
    });
    assert(nameValue === TEST_ROLE_NAME, '角色名称已输入', `name="${nameValue}"`);
    console.log('');

    // ============================================================
    // Step 4: Mock 录音 — 写入测试 mp3 文件到用户目录
    // ============================================================
    console.log('━━━ Step 4: Mock 录音文件 ━━━');
    const mockResult = await miniProgram.evaluate(function(size) {
      var fsm = wx.getFileSystemManager();
      var buffer = new ArrayBuffer(size);
      var view = new Uint8Array(buffer);
      var i;
      for (i = 0; i < size; i++) view[i] = i % 256;

      var filePath = wx.env.USER_DATA_PATH + '/test_voice_e2e.mp3';
      try {
        fsm.writeFileSync(filePath, buffer, 'binary');
      } catch (e) {
        return { ok: false, error: e.message, code: e.code };
      }

      var pages = getCurrentPages();
      var page = pages[pages.length - 1];
      page.setData({ recordedFilePath: filePath });

      // 验证文件可读
      try {
        var stat = fsm.statSync(filePath);
        return { ok: true, filePath: filePath, size: stat.size };
      } catch (e2) {
        return { ok: false, error: 'statSync failed: ' + e2.message, filePath: filePath };
      }
    }, MOCK_FILE_SIZE);
    assert(mockResult.ok, 'Mock 录音文件写入成功', `path=${mockResult.filePath || mockResult.error}`);
    console.log('');

    // ============================================================
    // Step 5: 提交上传（真实链路：uploadFile → callFunction）
    // ============================================================
    console.log('━━━ Step 5: 提交上传（真实链路） ━━━');
    logs.length = 0;

    const uploadStart = Date.now();
    await miniProgram.evaluate(function() {
      var pages = getCurrentPages();
      var page = pages[pages.length - 1];
      page.onSubmitNewRole();
    });
    console.log('📤 已触发上传，等待结果...');

    const resultLog = await waitForLog(logs, (text) => {
      return text.includes('upload_role_success') ||
             text.includes('upload_role_failed') ||
             text.includes('upload_role_error') ||
             text.includes('onSubmitNewRole success') ||
             text.includes('onSubmitNewRole biz failed') ||
             text.includes('uploadCustomVoice cloud function done');
    }, 90000);

    const uploadMs = Date.now() - uploadStart;

    if (!resultLog) {
      assert(false, '上传结果', '90s 内未收到上传结果日志');
      console.log('');
    } else {
      const text = resultLog.text;

      const isSuccess = text.includes('upload_role_success') || text.includes('onSubmitNewRole success');
      const isFailed = text.includes('upload_role_failed') || text.includes('onSubmitNewRole biz failed');
      const isError = text.includes('upload_role_error');

      if (isSuccess) {
        assert(true, '上传成功', `耗时=${uploadMs}ms`);
        const successData = extractLogPayload(text, 'Settings', 'onSubmitNewRole success') ||
                           extractLogPayload(text, 'UserAction', 'upload_role_success');
        if (successData) {
          assert(true, '返回 voiceUri', `voiceUri=${successData.voiceUri || 'N/A'}`);
        }
      } else if (isFailed) {
        const failData = extractLogPayload(text, 'Settings', 'onSubmitNewRole biz failed') ||
                        extractLogPayload(text, 'UserAction', 'upload_role_failed');
        assert(false, '上传业务失败', `error=${failData?.error || '未知'}, 耗时=${uploadMs}ms`);
      } else if (isError) {
        const errData = extractLogPayload(text, 'Settings', 'onSubmitNewRole') ||
                       extractLogPayload(text, 'UserAction', 'upload_role_error');
        assert(false, '上传异常', `error=${errData?.error || '未知'}, 耗时=${uploadMs}ms`);
      }

      assert(uploadMs < 60000, '上传耗时 < 60s', `实际=${uploadMs}ms`);
    }
    console.log('');

    // ============================================================
    // Step 6: 验证关键步骤日志
    // ============================================================
    console.log('━━━ Step 6: 检查关键日志 ━━━');

    const hasUploadFileLog = logs.some(l => l.text.includes('uploadCustomVoice cloud upload done'));
    assert(hasUploadFileLog, 'uploadFile 步骤完成', hasUploadFileLog ? '云存储上传成功' : '未找到 uploadFile 日志');

    const hasCallFunctionLog = logs.some(l => l.text.includes('uploadCustomVoice cloud function done'));
    assert(hasCallFunctionLog, 'callFunction 步骤完成', hasCallFunctionLog ? '云函数调用完成' : '未找到 callFunction 日志');

    const hasTimeoutError = logs.some(l => l.text.includes('-404012') || l.text.includes('polling exceed'));
    assert(!hasTimeoutError, '无 callFunction 超时错误', hasTimeoutError ? '检测到超时错误!' : '未检测到超时');

    console.log('');

  } catch (err) {
    console.error('❌ [AI Test] 执行失败:', err.message);
  } finally {
    detachLogs();
  }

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
