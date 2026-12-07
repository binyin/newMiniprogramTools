#!/usr/bin/env node
/**
 * 本地 TTS 脚本 - 基于 edge-tts-proxy 云函数封装
 * 
 * 用法：
 *   node scripts/tts.js "要转换的文本"
 *   node scripts/tts.js "要转换的文本" output.mp3
 *   node scripts/tts.js --text "要转换的文本" --voice zh-CN-YunxiNeural --speed 1.2 --format audio-24khz-48kbitrate-mono-mp3
 * 
 * 可配置项（修改下方 CONFIG 对象）：
 *   voice   - 角色（发音人）
 *   speed   - 语速（1.0 为正常，0.5 慢一倍，2.0 快一倍）
 *   format  - 输出音频格式
 */

const fs = require('fs');
const path = require('path');
const https = require('https');

// Polyfill Web Crypto API for msedge-tts (Node 16 没有 globalThis.crypto)
if (!globalThis.crypto) {
  const { webcrypto } = require('crypto');
  globalThis.crypto = webcrypto;
}

const { MsEdgeTTS } = require('msedge-tts');

// ==========================================
// 可配置项
// ==========================================
const CONFIG = {
  voice: 'zh-CN-XiaoxiaoNeural',           // 角色（发音人）
  speed: 1.0,                               // 语速
  format: 'audio-24khz-48kbitrate-mono-mp3', // 输出格式
  defaultOutputFile: 'output.mp3',          // 默认输出文件名
};

// Edge 浏览器真实 UA 资源池（定期更新），混淆微软风控
const EDGE_UA_POOL = [
  { ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0', platform: '"Windows"' },
  { ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36 Edg/142.0.0.0', platform: '"Windows"' },
  { ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36 Edg/141.0.0.0', platform: '"macOS"' },
  { ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0.0 Safari/537.36 Edg/144.0.0.0', platform: '"Windows"' },
];

// ==========================================
// CLI 参数解析
// ==========================================
function parseArgs(argv) {
  const args = {
    text: '',
    outputFile: '',
    voice: CONFIG.voice,
    speed: CONFIG.speed,
    format: CONFIG.format,
  };

  const positional = [];

  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i];
    switch (arg) {
      case '--text':
        args.text = argv[++i] || '';
        break;
      case '--voice':
        args.voice = argv[++i] || CONFIG.voice;
        break;
      case '--speed':
        args.speed = parseFloat(argv[++i]) || CONFIG.speed;
        break;
      case '--format':
        args.format = argv[++i] || CONFIG.format;
        break;
      case '--output':
        args.outputFile = argv[++i] || '';
        break;
      case '--help':
      case '-h':
        showHelp();
        process.exit(0);
        break;
      default:
        positional.push(arg);
    }
  }

  // 位置参数：第一个是文本，第二个是输出文件
  if (positional.length > 0 && !args.text) {
    args.text = positional[0];
  }
  if (positional.length > 1) {
    args.outputFile = positional[1];
  }

  // 默认输出文件
  if (!args.outputFile) {
    args.outputFile = CONFIG.defaultOutputFile;
  }

  return args;
}

function showHelp() {
  console.log(`
本地 TTS 脚本 - 文本转语音

用法：
  node scripts/tts.js <文本> [输出文件]
  node scripts/tts.js --text <文本> [--voice <角色>] [--speed <语速>] [--format <格式>] [--output <文件>]

选项：
  --text <文本>      要转换的文本
  --voice <角色>     发音人（默认：${CONFIG.voice}）
  --speed <语速>     语速，1.0 为正常（默认：${CONFIG.speed}）
  --format <格式>    音频格式（默认：${CONFIG.format}）
  --output <文件>    输出文件（默认：${CONFIG.defaultOutputFile}）
  -h, --help         显示帮助

示例：
  node scripts/tts.js "你好，世界"
  node scripts/tts.js "你好，世界" hello.mp3
  node scripts/tts.js --text "你好" --voice zh-CN-YunxiNeural --speed 1.2
`);
}

// ==========================================
// TTS 核心逻辑
// ==========================================
async function synthesize(text, voice, speed, format) {
  const rateSign = speed >= 1 ? '+' : '';
  const rate = `${rateSign}${((speed - 1) * 100).toFixed(0)}%`;
  const ssml = `
    <speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='zh-CN'>
      <voice name='${voice}'>
        <prosody rate='${rate}'>${text}</prosody>
      </voice>
    </speak>`;

  // 动态注入随机 Edge UA
  const uaConfig = EDGE_UA_POOL[Math.floor(Math.random() * EDGE_UA_POOL.length)];

  // 创建 https.Agent 并设置完整浏览器 headers
  const agent = new https.Agent({
    headers: {
      'User-Agent': uaConfig.ua,
      'Origin': 'chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold',
      'sec-ch-ua': '"Microsoft Edge";v="143", "Chromium";v="143", "Not A(Brand";v="24"',
      'sec-ch-ua-mobile': '?0',
      'sec-ch-ua-platform': uaConfig.platform,
      'sec-fetch-dest': 'empty',
      'sec-fetch-mode': 'cors',
      'sec-fetch-site': 'none',
      'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
    },
  });

  const tts = new MsEdgeTTS({ agent });

  await tts.setMetadata(voice, format);

  const { audioStream } = tts.rawToStream(ssml);
  const chunks = [];
  const buffer = await new Promise((resolve, reject) => {
    audioStream.on('data', (chunk) => chunks.push(chunk));
    audioStream.on('end', () => resolve(Buffer.concat(chunks)));
    audioStream.on('error', reject);
  });

  if (!buffer || buffer.length === 0) {
    throw new Error('合成结果为空');
  }

  return buffer;
}

// ==========================================
// 主流程
// ==========================================
async function main() {
  const args = parseArgs(process.argv);

  if (!args.text) {
    console.error('错误：请提供要转换的文本');
    showHelp();
    process.exit(1);
  }

  if (args.text.length > 5000) {
    console.error('错误：文本过长，请分段合成');
    process.exit(1);
  }

  const outputFile = path.resolve(args.outputFile);
  console.log(`[TTS] 文本长度: ${args.text.length}`);
  console.log(`[TTS] 角色: ${args.voice}`);
  console.log(`[TTS] 语速: ${args.speed}`);
  console.log(`[TTS] 输出: ${outputFile}`);

  try {
    const buffer = await synthesize(args.text, args.voice, args.speed, args.format);
    fs.writeFileSync(outputFile, buffer);
    console.log(`[TTS] 完成！文件大小: ${(buffer.length / 1024).toFixed(1)} KB`);
    console.log(`[TTS] 已保存至: ${outputFile}`);
    process.exit(0);
  } catch (err) {
    const errMsg = err.message || '';
    console.error(`[TTS] 失败: ${errMsg}`);
    if (errMsg.includes('429') || errMsg.includes('Too Many Requests')) {
      console.error('[TTS] 服务器排队人数较多，请稍后重试');
    }
    process.exit(1);
  }
}

main();
