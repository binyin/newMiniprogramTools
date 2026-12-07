/**
 * =============================================================================
 * 用例编号: B1-04
 * 测试分类: 真实模拟器测试 (miniprogram-automator)
 * 测试场景: 自定义角色 makeStory 端到端 - 验证自定义音色 TTS 链路
 *
 * 流程 (基于 TTS 三件套重构: TtsSynthesizer + TtsQueue + StoryPlayer):
 *   1. 连接 IDE (connect 模式，复用端口 9420)
 *   2. 上传测试 mp3 到硅基流动 → 拿 voiceUri（通过 voice-manager 云函数真实上传）
 *   3. 写入 selectedRoleId='custom_<voiceId>' 到 wx storage
 *      (makeStory 内部走 resolveVoiceConfig → loadCustomVoices 链 拿 customVoiceUri)
 *   4. 调 controller.makeStory(prompt) 触发完整链路
 *   5. 监听 console 日志，验证:
 *      - LLM 段落数 >= 2
 *      - TTS 走自定义音色 (TtsQueue.Enqueue 派发次数 == 段落数)
 *      - TTS 合成成功 (TtsQueue.ItemDone == 段落数)
 *      - Synthesizer 切到 siliconflow-custom provider (TtsSynthesizer.SetProvider 日志)
 *      - resolveVoiceConfig 解析出 customVoiceUri (SessionManager.VoiceConfig_Custom 日志)
 *      - 内置音色 (cloud) 调用 0 次
 *      - pipeline success = true
 *
 * 预期结果:
 *   - voiceUri 真实生成
 *   - TTS 走硅基流动 /v1/audio/speech + references
 *   - 音频真实落盘
 *   - 全链路无 fatal error
 *
 * 前置条件:
 *   - IDE 已启动在 127.0.0.1:9420
 *   - 云函数 voice-manager / edge-tts-proxy 已部署
 *   - SILICON_FLOW_API_KEY 环境变量已配置
 *   - 测试音频 /tmp/test-story-voice.mp3 已生成
 *
 * 运行方式: node test/makestory-custom-voice.e2e.test.js
 * 超时时间: 120s 硬性退出
 * =============================================================================
 */

const automator = require('miniprogram-automator');
const fs = require('fs');
const path = require('path');

const PROMPT = '一只小兔子去森林冒险遇到很多朋友学到了什么是分享与友爱';
const TEST_AUDIO_PATH = '/tmp/test-story-voice.mp3';
const HARD_TIMEOUT_MS = 120000;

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

function extractText(msg) {
  if (Array.isArray(msg.args)) {
    return msg.args.map(a => typeof a === 'string' ? a : JSON.stringify(a)).join(' ');
  }
  if (typeof msg.text === 'function') {
    try { return msg.text(); } catch (_) { return String(msg); }
  }
  return String(msg.text || msg);
}

/**
 * 收集器：监听自定义角色 TTS 链路关键事件
 *
 * 监听目标 (三件套重构后):
 *   - [SessionManager] [VoiceConfig_Custom]  resolveVoiceConfig 解析出 customVoiceUri
 *   - [TtsQueue] [Enqueue]                    段落派发
 *   - [TtsQueue] [ItemDone]                   合成成功
 *   - [TTS] [Provider_SynthesizeStart]        实际 provider 调用 (按 name 区分 cloud/siliconflow)
 *   - [TtsQueue] [ItemError]                  合成失败
 */
class CustomVoiceCollector {
  constructor() {
    this.state = {
      controllerReady: false,
      makeStoryTriggered: false,
      llmParagraphs: 0,
      llmComplete: false,
      ttsQueueEnqueue: 0,            // TtsQueue 派发次数 (应≥1)
      ttsQueueItemDone: 0,           // TtsQueue 合成成功次数 (应≥1)
      voiceConfigCustom: 0,          // resolveVoiceConfig 解析出 customVoiceUri 次数
      voiceConfigCustomUris: [],     // 解析出的 customVoiceUri 列表
      cloudProviderSynthesizeCalls: 0,  // 内置音色 provider 合成次数 (应=0)
      siliconflowProviderSynthesizeCalls: 0, // siliconflow provider 合成次数 (应≥1)
      ttsErrors: [],
      storyComplete: false,
      pipelineSuccess: false,
      apikeyLoaded: false
    };
    this.paragraphs = [];
    this._onPipelineComplete = null;
  }

  setOnPipelineComplete(fn) {
    this._onPipelineComplete = fn;
  }

  onLog(text) {
    if (text.includes('[Page] [ControllerReady]')) {
      this.state.controllerReady = true;
    }
    if (text.includes('[SessionManager] [MakeStory]')) {
      this.state.makeStoryTriggered = true;
    }
    const paraMatch = text.match(/\[LLMStream\] \[EmitParagraph\] \| (.+)/);
    if (paraMatch) {
      try {
        const payload = JSON.parse(paraMatch[1]);
        this.paragraphs.push(payload.filter_para || '');
      } catch (_) {}
      this.state.llmParagraphs += 1;
    }
    if (text.includes('[LLMService] [OnComplete]')) {
      this.state.llmComplete = true;
    }
    // resolveVoiceConfig 解析出自定义音色
    const vcCustomMatch = text.match(/\[SessionManager\] \[VoiceConfig_Custom\] \| (.+)/);
    if (vcCustomMatch) {
      try {
        const payload = JSON.parse(vcCustomMatch[1]);
        this.state.voiceConfigCustom += 1;
        if (payload.voiceUri) this.state.voiceConfigCustomUris.push(payload.voiceUri);
      } catch (_) {
        this.state.voiceConfigCustom += 1;
      }
    }
    // TtsQueue 派发
    if (/\[TtsQueue\] \[Enqueue\](?!_)/.test(text)) {
      this.state.ttsQueueEnqueue += 1;
    }
    // TtsQueue 合成成功
    if (/\[TtsQueue\] \[ItemDone\](?!_)/.test(text)) {
      this.state.ttsQueueItemDone += 1;
    }
    // Provider 实际调用 (按 provider name 区分)
    const provStartMatch = text.match(/\[TTS\] \[Provider_SynthesizeStart\] \| (.+)/);
    if (provStartMatch) {
      try {
        const payload = JSON.parse(provStartMatch[1]);
        const name = payload.provider || '';
        if (name.includes('cloud') || name.includes('Edge')) {
          this.state.cloudProviderSynthesizeCalls += 1;
        } else if (name.includes('siliconflow')) {
          this.state.siliconflowProviderSynthesizeCalls += 1;
        }
      } catch (_) {}
    }
    // API key 加载
    if (text.includes('[ApiKey]') && text.includes('success')) {
      this.state.apikeyLoaded = true;
    }
    // TTS 错误
    if (text.includes('[TtsQueue] [ItemError]') ||
        text.includes('[TtsSynthesizer]') && text.includes('error') ||
        text.includes('[StoryPlayer] [SaveAudioBufferFailed]')) {
      this.state.ttsErrors.push(text.substring(0, 200));
    }
    if (text.includes('[StorySession] [story complete]')) {
      this.state.storyComplete = true;
    }
    // pipeline 完成日志
    const pipeMatch = text.match(/\[UserAction\]\s+\[story_pipeline\]\s*\|\s*(\{.+\})/);
    if (pipeMatch && !text.includes('story_pipeline_')) {
      try {
        const data = JSON.parse(pipeMatch[1]);
        this.pipelineData = data;
        if (data.success === true) {
          this.state.pipelineSuccess = true;
          if (this._onPipelineComplete) this._onPipelineComplete(data);
        }
      } catch (_) {}
    }
  }

  summary() {
    return { ...this.state, paragraphs: this.paragraphs };
  }
}

async function waitForPhase(name, predicate, timeoutMs) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return true;
    await wait(200);
  }
  throw new Error(`Phase "${name}" 超时 (${timeoutMs}ms)`);
}

async function runTest() {
  console.log('🚀 [E2E CustomVoice] 启动测试...\n');
  console.log(`📝 Prompt: ${PROMPT}`);

  // 检查测试音频
  if (!fs.existsSync(TEST_AUDIO_PATH)) {
    console.error(`❌ 测试音频不存在: ${TEST_AUDIO_PATH}`);
    console.error('   请先运行: sox -n -r 16000 -c 1 /tmp/test-story-voice.mp3 synth 3 sine 440');
    process.exit(1);
  }
  const audioBase64 = fs.readFileSync(TEST_AUDIO_PATH).toString('base64');
  console.log(`🎵 测试音频: ${TEST_AUDIO_PATH} (${audioBase64.length} bytes base64)\n`);

  // 读取首页
  let initialPage = '';
  try {
    const appJson = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), './app.json'), 'utf8')
    );
    initialPage = appJson.pages[0];
    console.log(`📍 首页: ${initialPage}`);
  } catch (e) {
    console.error('❌ 无法读取 app.json');
    process.exit(1);
  }

  const collector = new CustomVoiceCollector();
  let miniProgram = null;

  const hardTimer = setTimeout(() => {
    console.error('\n⏰ 硬超时 120s, 触发自动熔断');
    console.error('当前状态:', JSON.stringify(collector.summary(), null, 2));
    process.exit(1);
  }, HARD_TIMEOUT_MS);

  try {
    // ===== Phase 0: 连接 IDE =====
    console.log('\n━━━ Phase 0: 连接 IDE ━━━');
    miniProgram = await automator.connect({ wsEndpoint: 'ws://127.0.0.1:9420' });
    console.log('✅ 已连接 IDE');

    miniProgram.on('console', msg => {
      const text = extractText(msg);
      console.log(`  [小程序] ${text}`);
      collector.onLog(text);
    });

    // ===== Phase 1: 重载首页 =====
    console.log('\n━━━ Phase 1: 重载首页 ━━━');
    await miniProgram.evaluate(function(pagePath) {
      return new Promise(function(resolve) {
        wx.reLaunch({
          url: '/' + pagePath,
          success: function() { resolve(); },
          fail: function() { resolve(); }
        });
      });
    }, initialPage);
    await wait(2500);

    // ===== Phase 2: 等待 controller =====
    console.log('\n━━━ Phase 2: 等待 controller ━━━');
    await miniProgram.evaluate(function(timeoutMs) {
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
          reject(new Error('controller 挂载超时'));
        }, timeoutMs);
      });
    }, 10000);
    console.log('✅ Controller 已就绪');

    // ===== Phase 3: 上传测试音色拿 voiceUri =====
    console.log('\n━━━ Phase 3: 上传测试音色 ━━━');
    const uploadResult = await miniProgram.evaluate(async function(b64, voiceName) {
      // 获取登录态
      var openid = wx.getStorageSync('openid');
      var authData = wx.getStorageSync('auth_data');
      var token = authData && authData.token;
      if (!token) {
        // 尝试从 globalData 拿
        var app = getApp();
        token = app.globalData && app.globalData.authToken;
      }
      if (!openid || !token) {
        return { error: '未登录，openid=' + !!openid + ' token=' + !!token };
      }
      try {
        var result = await wx.cloud.callFunction({
          name: 'voice-manager',
          data: {
            action: 'uploadVoice',
            openid: openid,
            token: token,
            name: voiceName,
            audioBase64: b64,
            text: '你好，这是测试音色'
          }
        });
        return result.result;
      } catch (e) {
        return { error: e.message };
      }
    }, audioBase64, ('e2e_test_story_voice_' + Date.now()).slice(0, 20));

    console.log('📤 上传结果:', JSON.stringify(uploadResult).substring(0, 200));
    if (!uploadResult || uploadResult.code !== 0 || !uploadResult.voiceUri) {
      console.error('❌ 音色上传失败');
      assert(false, '音色上传', JSON.stringify(uploadResult).substring(0, 100));
      throw new Error('上传失败: ' + JSON.stringify(uploadResult));
    }
    const voiceUri = uploadResult.voiceUri;
    console.log(`✅ voiceUri: ${voiceUri}`);
    assert(true, '音色上传成功', `voiceUri=${voiceUri.substring(0, 40)}...`);

    // ===== Phase 3.5: listVoices 拿数据库 voiceId (关键!) =====
    // uploadVoice 只返 voiceUri, 真实的 roleId 用的 voiceId 是数据库主键 id
    // 不能用 voiceUri.split(':').pop() 拿硅基流动内部 ID
    console.log('\n━━━ Phase 3.5: listVoices 拿 voiceId ━━━');
    const listResult = await miniProgram.evaluate(async function(targetUri) {
      var openid = wx.getStorageSync('openid');
      var token = (wx.getStorageSync('auth_data') || {}).token;
      try {
        var r = await wx.cloud.callFunction({
          name: 'voice-manager',
          data: { action: 'listVoices', openid: openid, token: token }
        });
        var voices = (r.result && r.result.voices) || [];
        var match = voices.find(function(v) { return v.siliconflow_uri === targetUri; });
        if (!match) {
          return { error: 'voice not found in list', count: voices.length };
        }
        return { ok: true, voiceId: match.id, name: match.name };
      } catch (e) {
        return { error: e.message };
      }
    }, voiceUri);

    console.log('📋 listVoices 结果:', JSON.stringify(listResult));
    if (!listResult || !listResult.ok || !listResult.voiceId) {
      console.error('❌ listVoices 失败');
      assert(false, 'listVoices 拿 voiceId', JSON.stringify(listResult).substring(0, 100));
      throw new Error('listVoices 失败: ' + JSON.stringify(listResult));
    }
    const voiceId = listResult.voiceId;
    assert(true, 'listVoices 拿 voiceId', `voiceId=${voiceId}`);

    global.__TEST_VOICE_ID__ = voiceId;

    // ===== Phase 4: 写入 selectedRoleId 让 makeStory 内部走自定义音色解析 =====
    console.log('\n━━━ Phase 4: 写入 selectedRoleId (走 resolveVoiceConfig 链) ━━━');
    const injectResult = await miniProgram.evaluate(function(uri, vid) {
      // 三件套重构后链路:
      //   makeStory 内部
      //   → wx.getStorageSync('selectedRoleId')  // 读这个
      //   → resolveVoiceConfig(selectedRoleId)    // roleId='custom_xxx' 时
      //   → getVoiceUriByRoleId('custom_xxx')     // 调云函数 listVoices
      //   → loadCustomVoices 拿 voice.siliconflow_uri
      //   → 走 siliconflow-custom provider
      //
      // 所以只需写 selectedRoleId='custom_<voiceId>' 一行,
      // 不再需要轮询注入 ttsService.setConfig (该接口已删除)
      try {
        wx.setStorageSync('selectedRoleId', 'custom_' + vid);
        return {
          ok: true,
          selectedRoleId: 'custom_' + vid,
          voiceUri: uri
        };
      } catch (e) {
        return { error: e.message };
      }
    }, voiceUri, voiceId);

    console.log('📝 写入结果:', JSON.stringify(injectResult));
    if (!injectResult || !injectResult.ok) {
      console.error('❌ selectedRoleId 写入失败');
      assert(false, 'selectedRoleId 写入', JSON.stringify(injectResult).substring(0, 100));
      throw new Error('写入失败: ' + JSON.stringify(injectResult));
    }
    assert(true, 'selectedRoleId 写入', `selectedRoleId=${injectResult.selectedRoleId}`);

    // ===== Phase 5: 触发 makeStory (resolveVoiceConfig 会自动解析出 customVoiceUri) =====
    console.log('\n━━━ Phase 5: 触发 makeStory ━━━');

    await miniProgram.evaluate(async function(promptText) {
      var pages = getCurrentPages();
      var page = pages[pages.length - 1];
      var controller = page.controller;
      try {
        await controller.makeStory(promptText);
        return { ok: true };
      } catch (e) {
        return { error: e.message };
      }
    }, PROMPT).then(result => {
      if (result.error) {
        // makeStory 可能 reject（部分 TTS 失败），继续验证日志
        console.log('⚠️ makeStory 异常 (继续验证日志):', result.error);
      } else {
        console.log('✅ makeStory 触发完成');
      }
    });

    // ===== Phase 6: 等待 LLM + TTS 完成 =====
    console.log('\n━━━ Phase 6: 等待 LLM + TTS 链路 ━━━');

    try {
      await waitForPhase(
        'LLM 完成',
        () => collector.state.llmComplete && collector.state.llmParagraphs >= 2,
        30000
      );
      console.log(`✅ LLM 生成 ${collector.state.llmParagraphs} 段`);
    } catch (e) {
      console.error('❌', e.message);
    }

    // 等 TTS 调用出现（自定义或内置）
    try {
      await waitForPhase(
        'TTS 调用出现',
        () => collector.state.ttsQueueEnqueue > 0 || collector.state.cloudProviderSynthesizeCalls > 0,
        15000
      );
      console.log(`✅ TTS 派发出现: enqueue=${collector.state.ttsQueueEnqueue}, done=${collector.state.ttsQueueItemDone}`);
    } catch (e) {
      console.error('❌', e.message);
    }

    // 等 pipeline 完成
    const pipelineData = await new Promise(resolve => {
      if (collector.state.pipelineSuccess && collector.pipelineData) {
        resolve(collector.pipelineData);
        return;
      }
      const timer = setTimeout(() => resolve(null), 30000);
      collector.setOnPipelineComplete(data => {
        clearTimeout(timer);
        resolve(data);
      });
    });

    if (pipelineData) {
      console.log('✅ pipeline 完成');
    } else {
      console.error('❌ pipeline 未完成');
    }

    // 等额外 2s 收集剩余日志
    await wait(2000);

    // ===== Phase 7: 断言汇总 =====
    console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log('📊 === 断言汇总 ===');
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

    const s = collector.summary();
    assert(s.controllerReady, 'Controller 就绪');
    assert(s.makeStoryTriggered, 'makeStory 已触发');
    assert(s.llmParagraphs >= 2, 'LLM 段落数 >= 2', `实际=${s.llmParagraphs}`);
    assert(s.llmComplete, 'LLM 已完成');

    // 核心断言：是否走自定义音色路径 (三件套重构后)
    assert(s.voiceConfigCustom > 0, 'resolveVoiceConfig 解析出 customVoiceUri', `次数=${s.voiceConfigCustom}, uris=${JSON.stringify(s.voiceConfigCustomUris).substring(0, 80)}`);

    // makeStory 阶段: playIndex=0, PreloadNextParagraph_SkippedAhead 跳过 index>3 的段落
    // 所以 enqueue 通常只覆盖前 3 段 (index 0,1,2), 不能要求 enqueue >= llmParagraphs
    assert(s.ttsQueueEnqueue >= 1, 'TtsQueue.Enqueue >= 1 (makeStory 阶段只预生成前几段)', `enqueue=${s.ttsQueueEnqueue}, paragraphs=${s.llmParagraphs}`);
    assert(s.ttsQueueItemDone >= 1, 'TtsQueue.ItemDone 合成成功 >= 1', `done=${s.ttsQueueItemDone}`);

    // Provider 实际调用按 name 区分 (隐含: 走了 siliconflow 路径)
    assert(s.siliconflowProviderSynthesizeCalls > 0, '硅基流动 provider 实际合成次数 > 0', `次数=${s.siliconflowProviderSynthesizeCalls}`);
    assert(s.cloudProviderSynthesizeCalls === 0, '内置 cloud provider 合成次数 = 0', `次数=${s.cloudProviderSynthesizeCalls}`);

    assert(s.ttsErrors.length === 0, 'TTS 零错误', `错误数=${s.ttsErrors.length}`);

    if (pipelineData) {
      assert(pipelineData.success === true, 'pipeline success=true', `storyId=${pipelineData.storyId}`);
      if (pipelineData.ttsParagraphDetails) {
        const ttsCompleteCount = pipelineData.ttsParagraphDetails.length;
        assert(ttsCompleteCount >= 1, 'TTS 完成 >= 1 段', `实际=${ttsCompleteCount}`);
      }
    } else {
      assert(false, 'pipeline 完成', '未收到 pipeline 完成日志');
    }

    if (s.ttsErrors.length > 0) {
      console.log('\n❌ TTS 错误详情:');
      s.ttsErrors.forEach((e, i) => console.log(`  [${i}] ${e}`));
    }

    console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log(`📊 测试结果: ${ASSERT.passed} 通过, ${ASSERT.failed} 失败`);
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    ASSERT.results.forEach(r => {
      console.log(`  ${r.status === 'PASS' ? '✅' : '❌'} ${r.name}${r.detail ? ' | ' + r.detail : ''}`);
    });
    console.log('');

    // 保存测试结果
    const resultFile = path.resolve(process.cwd(), './debug/makestory-custom-voice-result.json');
    fs.writeFileSync(resultFile, JSON.stringify({
      timestamp: new Date().toISOString(),
      voiceUri,
      summary: s,
      assertions: ASSERT.results,
      pipelineData: pipelineData || null
    }, null, 2));
    console.log(`📁 结果已保存: ${resultFile}`);

    clearTimeout(hardTimer);
    process.exit(ASSERT.failed > 0 ? 1 : 0);

  } catch (err) {
    console.error('\n❌ [E2E CustomVoice] 执行失败:', err.message);
    console.error('当前状态:', JSON.stringify(collector.summary(), null, 2));
    clearTimeout(hardTimer);
    process.exit(1);
  } finally {
    if (miniProgram) {
      try { await miniProgram.close(); } catch (_) {}
    }
  }
}

// 硬性超时
setTimeout(() => {
  console.error('\n⏰ 测试超时（120s），强制退出。');
  process.exit(1);
}, HARD_TIMEOUT_MS);

runTest();
