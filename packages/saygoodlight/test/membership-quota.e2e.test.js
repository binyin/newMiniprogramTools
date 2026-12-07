/**
 * 用例编号: B2-01 | 会员额度 E2E 测试 (v5)
 *
 * 策略: 每个场景自包含，动态读取状态
 * 不做全量额度耗尽 (用户累积额度可能很大)
 * 兑换码一次性使用，每个场景用不同码
 *
 * 场景:
 * A: 额度检查 + 消耗扣减验证
 * B: 额度扣减边界 (消耗至接近0再恢复)
 * C: 分享奖励叠加额度
 * D: cleanExpiredData 降级过期会员
 * E: 兑换码兑换会员 (云函数直接调用)
 */
const automator = require('miniprogram-automator');

const ASSERT = { passed: 0, failed: 0, results: [] };
function ok(cond, name, detail) {
  if (cond) { ASSERT.passed++; ASSERT.results.push({ n: name, s: 'PASS', d: detail }); console.log(`  ✅ ${name}${detail ? ' | ' + detail : ''}`); }
  else { ASSERT.failed++; ASSERT.results.push({ n: name, s: 'FAIL', d: detail }); console.error(`  ❌ ${name}${detail ? ' | ' + detail : ''}`); }
}
function wait(ms) { return new Promise(r => setTimeout(r, ms)); }

function genCode(inst, payload) {
  if (inst.length !== 2 || payload.length !== 8) throw new Error('genCode: inst=2 payload=8');
  const c = inst + payload;
  let s = 0;
  for (let i = 0; i < c.length; i++) s += c.charCodeAt(i);
  return c + String(s % 100).padStart(2, '0');
}

async function cf(mp, name, data) {
  return mp.evaluate(a => new Promise((res, rej) => {
    wx.cloud.callFunction({ name: a.name, data: a.data }).then(r => res(r.result)).catch(rej);
  }), { name, data });
}

async function waitCtrl(mp, ms = 10000) {
  return mp.evaluate(m => new Promise((res, rej) => {
    var t = setInterval(() => {
      var p = getCurrentPages(); var pg = p[p.length - 1];
      if (pg && pg.controller) { clearInterval(t); res(true); }
    }, 50);
    setTimeout(() => { clearInterval(t); rej(new Error('ctrl timeout')); }, m);
  }), ms);
}

async function goHomeReady(mp) {
  await mp.evaluate(() => new Promise(r => wx.reLaunch({ url: '/pages/index/index', success: r, fail: r })));
  await wait(2000);
  await waitCtrl(mp);
}

async function dbExpireMembership(mp, openid) {
  return mp.evaluate(oid => new Promise((res, rej) => {
    var db = wx.cloud.database();
    db.collection('users').where({ _openid: oid }).limit(1).get().then(r => {
      if (!r.data || r.data.length === 0) { res({ found: false }); return; }
      db.collection('users').doc(r.data[0]._id).update({
        data: { membership_expire_date: new Date(Date.now() - 864e5).toISOString() }
      }).then(u => res({ found: true, updated: u.stats.updated })).catch(rej);
    }).catch(rej);
  }), openid);
}

async function installMocks(mp) {
  return mp.evaluate(() => {
    if (window.__e2e_mock_installed) return;
    window.__e2e_orig_callFn = wx.cloud.callFunction.bind(wx.cloud);
    wx.cloud.callFunction = function(opts) {
      if (opts.name === 'getConfig') {
        return Promise.resolve({ result: {
          code: 0,
          config: {
            llm: { baseUrl: 'https://mock-llm.test', model: 'mock-model', provider: 'tencent' },
            tts: { provider: 'edge', edgeVoice: 'zh-CN-XiaoxiaoNeural' }
          }
        }});
      }
      if (opts.name === 'getApiKeys') {
        return Promise.resolve({ result: { code: 0, keys: { tencent: 'mock-key-123' } }});
      }
      if (opts.name === 'edge-tts-proxy') {
        return Promise.resolve({ result: { code: 0, audioUrl: 'https://mock-audio/test.mp3' }});
      }
      if (opts.name === 'llm-stream') {
        return Promise.resolve({ result: {
          code: 0,
          paragraphs: ['一只小兔子蹦蹦跳跳地来到了森林里，遇到了好多新朋友。']
        }});
      }
      return window.__e2e_orig_callFn(opts);
    };
    window.__e2e_mock_installed = true;
  });
}

async function uninstallMocks(mp) {
  return mp.evaluate(() => {
    if (!window.__e2e_mock_installed) return;
    wx.cloud.callFunction = window.__e2e_orig_callFn;
    window.__e2e_mock_installed = false;
  });
}

async function installHttpMock(mp) {
  return mp.evaluate(() => {
    if (window.__e2e_http_mock) return;
    window.__e2e_orig_request = wx.request.bind(wx);
    wx.request = function(opts) {
      if (opts.url && opts.url.includes('/v1/chat/completions')) {
        const mockParagraph = '一只小兔子蹦蹦跳跳地来到了森林里，遇到了好多新朋友。';
        if (typeof opts.success === 'function') {
          setTimeout(() => {
            opts.success({ data: `data: ${JSON.stringify({ choices: [{ delta: { content: mockParagraph }, finish_reason: null }] })}\ndata: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n`, statusCode: 200 });
          }, 100);
        }
        return { abort() {} };
      }
      return window.__e2e_orig_request(opts);
    };
    window.__e2e_http_mock = true;
  });
}

async function uninstallHttpMock(mp) {
  return mp.evaluate(() => {
    if (!window.__e2e_http_mock) return;
    wx.request = window.__e2e_orig_request;
    window.__e2e_http_mock = false;
  });
}

// 通过设置页 UI 输入兑换码 + 提交
async function uiRedeem(mp, code) {
  await mp.navigateTo('/pages/settings/settings');
  await wait(2000);

  await mp.evaluate(c => {
    var pg = getCurrentPages(); var p = pg[pg.length - 1];
    p.setData({ redeemCode: c });
  }, code);
  await wait(500);

  const result = await mp.evaluate(c => new Promise(resolve => {
    var pg = getCurrentPages(); var p = pg[pg.length - 1];
    var orig = p.setData.bind(p);
    var res = {};
    p.setData = function(d) {
      if (d.redeemMessage !== undefined) res.msg = d.redeemMessage;
      if (d.membershipType !== undefined) res.mt = d.membershipType;
      if (d.isVip !== undefined) res.vip = d.isVip;
      if (d.expireDate !== undefined) res.exp = d.expireDate;
      if (d.redeemLoading !== undefined) res.loading = d.redeemLoading;
      return orig(d);
    };
    p.onRedeemSubmit();
    var checkCount = 0;
    var timer = setInterval(function() {
      checkCount++;
      if (res.loading === false || checkCount > 30) {
        clearInterval(timer);
        p.setData = orig;
        resolve(res);
      }
    }, 500);
    setTimeout(function() {
      clearInterval(timer);
      p.setData = orig;
      resolve(res);
    }, 15000);
  }), code);

  return result;
}

async function runTest() {
  console.log('🚀 [Membership Quota E2E - v5]\n');

  let mp = null;
  const timer = setTimeout(() => { console.error('⏰ 180s 超时'); process.exit(1); }, 180000);

  try {
    mp = await automator.connect({ wsEndpoint: 'ws://127.0.0.1:9420' });

    let realOpenid = await mp.evaluate(() => wx.getStorageSync('openid'));
    console.log(`  storage openid: ${realOpenid || '(空)'}`);

    let authRes = await cf(mp, 'getAuth', { openid: realOpenid });
    if (authRes.code !== 0) { console.error('❌ getAuth 失败'); process.exit(1); }
    let realToken = authRes.token;
    // getAuth 使用 cloud.getWXContext().OPENID，响应中包含真实 openid
    if (authRes.openid) realOpenid = authRes.openid;
    console.log(`  真 openid: ${realOpenid}`);
    console.log(`  真 token: ${realToken.substring(0, 8)}...`);

    await goHomeReady(mp);
    await installMocks(mp);
    await installHttpMock(mp);
    console.log('✅ Mocks installed\n');

    const codeA = genCode('T1', 'AAAAAAAA');
    const codeC = genCode('T1', 'CCCCCCCC');
    const codeE1 = genCode('T1', 'EEEEEEEE');
    const codeE2 = genCode('T1', 'FFFFFFFF');
    console.log(`  兑换码: A=${codeA} C=${codeC} E1=${codeE1} E2=${codeE2}\n`);

    // ============================================================
    // 场景 A: 额度检查 + 消耗扣减验证
    // ============================================================
    console.log('━━━ A: 额度检查与消耗 ━━━');
    try {
      const a0 = await cf(mp, 'checkMembership', { openid: realOpenid, token: realToken });
      ok(a0.code === 0, 'A.0 checkMembership OK');
      const preQuota = a0.remaining_quota;
      console.log(`  type=${a0.membership_type} quota=${preQuota} allowed=${a0.allowed}`);
      ok(preQuota > 0, 'A.1 有额度', `q=${preQuota}`);

      // 消耗两次
      const c1 = await cf(mp, 'consumeQuota', { openid: realOpenid, token: realToken, storyId: 's_a1', prompt: 'test_a' });
      ok(c1.code === 0, 'A.2 消耗1 OK');

      const c2 = await cf(mp, 'consumeQuota', { openid: realOpenid, token: realToken, storyId: 's_a2', prompt: 'test_a2' });
      ok(c2.code === 0, 'A.3 消耗2 OK');

      // 验证扣减
      const ck = await cf(mp, 'checkMembership', { openid: realOpenid, token: realToken });
      ok(ck.remaining_quota === preQuota - 2, 'A.4 remain-2', `exp=${preQuota - 2} act=${ck.remaining_quota}`);
      ok(ck.allowed === true, 'A.5 allowed=true');

    } catch (e) {
      console.error('  ❌ A:', e.message); ok(false, 'A.err', e.message);
    }
    console.log('');

    // ============================================================
    // 场景 B: 额度边界验证 (不耗尽，验证扣减逻辑)
    // ============================================================
    console.log('━━━ B: 额度扣减逻辑验证 ━━━');
    try {
      const b0 = await cf(mp, 'checkMembership', { openid: realOpenid, token: realToken });
      ok(b0.code === 0, 'B.0 check OK');

      // 验证: quota = daily_quota (从 checkMembership 返回)
      ok(b0.daily_quota > 0, 'B.1 daily_quota>0', `dq=${b0.daily_quota}`);
      ok(b0.remaining_quota <= b0.daily_quota, 'B.2 remain<=daily', `r=${b0.remaining_quota} dq=${b0.daily_quota}`);

      // 消耗一次后 remain 减少
      const before = b0.remaining_quota;
      const c1 = await cf(mp, 'consumeQuota', { openid: realOpenid, token: realToken, storyId: 's_b1', prompt: 't' });
      ok(c1.code === 0, 'B.3 消耗 OK');

      const ck = await cf(mp, 'checkMembership', { openid: realOpenid, token: realToken });
      ok(ck.remaining_quota === before - 1, 'B.4 remain-1', `exp=${before - 1} act=${ck.remaining_quota}`);

      // membership_type 保持不变
      ok(ck.membership_type === b0.membership_type, 'B.5 type不变', `type=${ck.membership_type}`);

    } catch (e) {
      console.error('  ❌ B:', e.message); ok(false, 'B.err', e.message);
    }
    console.log('');

    // ============================================================
    // 场景 C: 分享奖励叠加额度
    // ============================================================
    console.log('━━━ C: 分享奖励叠加 ━━━');
    try {
      authRes = await cf(mp, 'getAuth', { openid: realOpenid });
      if (authRes.code === 0) { realToken = authRes.token; if (authRes.openid) realOpenid = authRes.openid; }

      const c0 = await cf(mp, 'checkMembership', { openid: realOpenid, token: realToken });
      const beforeQuota = c0.remaining_quota;
      console.log(`  奖励前额度: ${beforeQuota}`);

      const sid = 'share_e2e_test_' + Date.now();
      const claim = await cf(mp, 'share-reward', {
        action: 'claim', shareId: sid,
        fromOpenid: 'test_sharer_e2e_user_01',
        toOpenid: realOpenid,
        prompt: 'test', voiceUri: null
      });
      ok(claim.code === 0, 'C.1 claim OK');
      console.log(`  toAdded=${claim.toAdded} fromAdded=${claim.fromAdded} isNew=${claim.isNewReceiver}`);

      const ck1 = await cf(mp, 'checkMembership', { openid: realOpenid, token: realToken });
      if (claim.toAdded > 0) {
        ok(ck1.remaining_quota === beforeQuota + claim.toAdded, 'C.2 奖励叠加',
          `before=${beforeQuota} added=${claim.toAdded} after=${ck1.remaining_quota}`);
      } else {
        ok(ck1.remaining_quota >= beforeQuota, 'C.2 奖励已领取/跳过', `q=${ck1.remaining_quota}`);
      }

      // 消耗验证
      const c1 = await cf(mp, 'consumeQuota', { openid: realOpenid, token: realToken, storyId: 's_c1', prompt: 'test' });
      ok(c1.code === 0, 'C.3 consume OK');
      ok(c1.remaining_quota === ck1.remaining_quota - 1, 'C.4 remain-1',
        `exp=${ck1.remaining_quota - 1} act=${c1.remaining_quota}`);

    } catch (e) {
      console.error('  ❌ C:', e.message); ok(false, 'C.err', e.message);
    }
    console.log('');

    // ============================================================
    // 场景 D: cleanExpiredData 降级过期会员
    // ============================================================
    console.log('━━━ D: 定时任务降级过期会员 ━━━');
    try {
      const setupD = await dbExpireMembership(mp, realOpenid);
      ok(setupD.found === true, 'D.0 找到用户');
      await goHomeReady(mp);

      const before = await cf(mp, 'checkMembership', { openid: realOpenid, token: realToken });
      ok(before.membership_type === 0, 'D.1 到期 type=0', `type=${before.membership_type}`);

      const res = await cf(mp, 'cleanExpiredData', {});
      ok(res.code === 0, 'D.2 cleanExpiredData OK');
      ok(typeof res.results === 'object', 'D.3 有结果');

      const after = await cf(mp, 'checkMembership', { openid: realOpenid, token: realToken });
      ok(after.membership_type === 0, 'D.4 任务后 type=0');
      ok(after.remaining_quota > 0, 'D.5 任务后有额度', `q=${after.remaining_quota}`);

    } catch (e) {
      console.error('  ❌ D:', e.message); ok(false, 'D.err', e.message);
    }
    console.log('');

    // ============================================================
    // 场景 E: 兑换码兑换会员
    // ============================================================
    console.log('━━━ E: 兑换码兑换 ━━━');
    try {
      // 先确保非会员
      await dbExpireMembership(mp, realOpenid);
      await goHomeReady(mp);

      authRes = await cf(mp, 'getAuth', { openid: realOpenid });
      if (authRes.code === 0) { realToken = authRes.token; if (authRes.openid) realOpenid = authRes.openid; }

      const e0 = await cf(mp, 'checkMembership', { openid: realOpenid, token: realToken });
      ok(e0.membership_type === 0, 'E.1 非会员', `type=${e0.membership_type}`);

      // UI 兑换月会员
      console.log(`  兑换码: ${codeE1}`);
      const r1 = await uiRedeem(mp, codeE1);
      console.log(`  结果:`, JSON.stringify(r1));
      ok(r1.msg === '兑换成功', 'E.2 月兑换 OK', `msg=${r1.msg}`);

      // 验证会员状态
      const ck1 = await cf(mp, 'checkMembership', { openid: realOpenid, token: realToken });
      ok(ck1.membership_type === 1, 'E.3 type=1', `type=${ck1.membership_type}`);
      ok(ck1.remaining_quota > 0, 'E.4 quota>0', `q=${ck1.remaining_quota}`);
      const monthExpire = ck1.expire_date;

      // 消耗一次
      await cf(mp, 'consumeQuota', { openid: realOpenid, token: realToken, storyId: 's_e1', prompt: 't' });

      // UI 兑换年会员 (续期)
      console.log(`  兑换码: ${codeE2}`);
      const r2 = await uiRedeem(mp, codeE2);
      console.log(`  结果:`, JSON.stringify(r2));
      ok(r2.msg === '兑换成功', 'E.5 年兑换 OK', `msg=${r2.msg}`);

      // 验证续期
      const ck2 = await cf(mp, 'checkMembership', { openid: realOpenid, token: realToken });
      ok(ck2.membership_type === 1, 'E.6 type=1', `type=${ck2.membership_type}`);

      // 额度重置为 member_daily_quota
      ok(ck2.remaining_quota > 0, 'E.7 quota>0', `q=${ck2.remaining_quota}`);

      // 验证续期天数
      if (monthExpire && ck2.expire_date) {
        const diff = new Date(ck2.expire_date).getTime() - new Date(monthExpire).getTime();
        const days = Math.round(diff / 864e5);
        ok(days >= 364 && days <= 366, 'E.8 年续期≈365天', `days=${days}`);
      } else {
        ok(false, 'E.8 年续期验证', `month=${monthExpire} year=${ck2.expire_date}`);
      }

    } catch (e) {
      console.error('  ❌ E:', e.message); ok(false, 'E.err', e.message);
    }

    await uninstallMocks(mp);
    await uninstallHttpMock(mp);

    console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    console.log(`📊 结果: ${ASSERT.passed} 通过, ${ASSERT.failed} 失败`);
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
    for (const r of ASSERT.results) console.log(`  ${r.s === 'PASS' ? '✅' : '❌'} ${r.n}${r.d ? ' | ' + r.d : ''}`);
    console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');

    clearTimeout(timer);
    process.exit(ASSERT.failed > 0 ? 1 : 0);

  } catch (e) {
    console.error('❌ Fatal:', e.message);
    clearTimeout(timer);
    process.exit(1);
  } finally {
    if (mp) try { await mp.close(); } catch (_) {}
  }
}

setTimeout(() => { console.error('⏰ 180s 硬性超时'); process.exit(1); }, 180000);
runTest();
