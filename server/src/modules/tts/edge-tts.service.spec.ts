import { BadGatewayException, BadRequestException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StructuredLogger } from '../../common/logger/structured-logger.js';

/** 3 条真实 Edge UA（R91），测试用来断言随机注入结果。 */
const UA_POOL = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36 Edg/129.0.0.0',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
];

interface MockTts {
  agent: { options: { headers: Record<string, string> } };
  voice?: string;
  format?: string;
  ssml?: string;
}

const state = vi.hoisted(() => ({
  instances: [] as MockTts[],
  chunks: [] as Buffer[],
  failWith: null as Error | null,
}));

vi.mock('msedge-tts', () => ({
  OUTPUT_FORMAT: { AUDIO_24KHZ_48KBITRATE_MONO_MP3: 'audio-24khz-48kbitrate-mono-mp3' },
  MsEdgeTTS: class {
    agent = { options: { headers: {} as Record<string, string> } };
    voice?: string;
    format?: string;
    ssml?: string;

    constructor() {
      state.instances.push(this as MockTts);
    }

    async setMetadata(voice: string, format: string): Promise<void> {
      this.voice = voice;
      this.format = format;
    }

    rawToStream(ssml: string): { audioStream: AsyncGenerator<Buffer> } {
      this.ssml = ssml;
      const chunks = state.chunks;
      const failWith = state.failWith;
      return {
        audioStream: (async function* generate(): AsyncGenerator<Buffer> {
          if (failWith) throw failWith;
          for (const chunk of chunks) yield chunk;
        })(),
      };
    }
  },
}));

import { EdgeTtsService } from './edge-tts.service.js';

function silentLogger(): StructuredLogger {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  } as unknown as StructuredLogger;
}

function build(): EdgeTtsService {
  return new EdgeTtsService(silentLogger());
}

/** 捕获异常并断言是带指定文案的业务错误。 */
async function expectRejection(
  fn: () => Promise<unknown>,
  type: new (...args: never[]) => Error,
  messagePart: string,
): Promise<void> {
  let caught: unknown;
  try {
    await fn();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(type);
  const response = (caught as BadRequestException).getResponse();
  expect(JSON.stringify(response)).toContain(messagePart);
}

describe('EdgeTtsService.buildSsml', () => {
  it('默认语速 1 生成 +0%，含中文 lang 与音色名', () => {
    const ssml = build().buildSsml({
      text: '你好',
      voice: 'zh-CN-XiaoxiaoNeural',
      speed: 1,
    });

    expect(ssml).toContain("xml:lang='zh-CN'");
    expect(ssml).toContain("name='zh-CN-XiaoxiaoNeural'");
    expect(ssml).toContain("rate='+0%'");
    expect(ssml).toContain('你好');
  });

  it('语速 1.5 → +50%，0.5 → -50%，1.234 → +23%', () => {
    const service = build();

    expect(service.buildSsml({ text: 'a', voice: 'v', speed: 1.5 })).toContain("rate='+50%'");
    expect(service.buildSsml({ text: 'a', voice: 'v', speed: 0.5 })).toContain("rate='-50%'");
    expect(service.buildSsml({ text: 'a', voice: 'v', speed: 1.234 })).toContain("rate='+23%'");
  });
});

describe('EdgeTtsService.synthesize', () => {
  beforeEach(() => {
    state.instances.length = 0;
    state.chunks = [];
    state.failWith = null;
  });

  it('text 为空 → 400 text 不能为空（R88）', async () => {
    await expectRejection(() => build().synthesize({ text: '' }), BadRequestException, 'text 不能为空');
  });

  it('text 长度 161 → 400 文本过长（R87 上限）', async () => {
    await expectRejection(
      () => build().synthesize({ text: 'a'.repeat(161) }),
      BadRequestException,
      '文本过长',
    );
  });

  it('空音频 → 502 语音合成服务繁忙，不得返回空 body（R90）', async () => {
    state.chunks = [];

    await expectRejection(
      () => build().synthesize({ text: '你好' }),
      BadGatewayException,
      '语音合成服务繁忙',
    );
  });

  it('非空 chunks → 返回拼接后的 Buffer', async () => {
    state.chunks = [Buffer.from('ab'), Buffer.from('cd')];

    const buffer = await build().synthesize({ text: '你好' });

    expect(Buffer.isBuffer(buffer)).toBe(true);
    expect(buffer.toString()).toBe('abcd');
  });

  it('默认 voice/speed 与输出格式传参正确，UA 取自 3 条池', async () => {
    state.chunks = [Buffer.from('x')];

    await build().synthesize({ text: '你好' });

    const instance = state.instances[0];
    expect(instance.voice).toBe('zh-CN-XiaoxiaoNeural');
    expect(instance.format).toBe('audio-24khz-48kbitrate-mono-mp3');
    expect(instance.ssml).toContain("rate='+0%'");
    expect(UA_POOL).toContain(instance.agent.options.headers['User-Agent']);
  });

  it('上游 429 → 502 排队人数较多（R90）', async () => {
    state.failWith = new Error('Unexpected server response: 429');

    await expectRejection(
      () => build().synthesize({ text: '你好' }),
      BadGatewayException,
      '排队人数较多',
    );
  });
});
