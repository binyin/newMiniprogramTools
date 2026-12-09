import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '../../common/config/app.config.js';
import type { StructuredLogger } from '../../common/logger/structured-logger.js';
import { SiliconflowVoiceService } from './siliconflow-voice.service.js';

const UPLOAD_URL = 'https://api.siliconflow.cn/v1/uploads/audio/voice';
const DELETE_URL = 'https://api.siliconflow.cn/v1/audio/voice/deletions';
const MODEL = 'FunAudioLLM/CosyVoice2-0.5B';

/** 假响应：只提供 service 读取的 ok/status/json/text。 */
function fakeResponse(options: {
  ok?: boolean;
  status?: number;
  body?: unknown;
  text?: string;
}): unknown {
  return {
    ok: options.ok ?? true,
    status: options.status ?? 200,
    json: async () => options.body ?? {},
    text: async () => options.text ?? JSON.stringify(options.body ?? {}),
  };
}

function makeConfig(key = 'sf-key'): AppConfig {
  return {
    thirdPartyKeys: {
      deepseek: 'dk',
      siliconflow: key,
      baidu: { appid: '', apiKey: '', secretKey: '' },
    },
  } as unknown as AppConfig;
}

function silentLogger(): StructuredLogger & { warn: ReturnType<typeof vi.fn> } {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  } as unknown as StructuredLogger & { warn: ReturnType<typeof vi.fn> };
}

function build() {
  const logger = silentLogger();
  const service = new SiliconflowVoiceService(makeConfig(), logger);
  return { service, logger };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('SiliconflowVoiceService.uploadVoice', () => {
  it('POST 到 uploads 端点，body 含 model/customName/data URI/text', async () => {
    const fetchMock = vi.fn().mockResolvedValue(fakeResponse({ body: { uri: 'sf://voice-1' } }));
    vi.stubGlobal('fetch', fetchMock);
    const { service } = build();

    const result = await service.uploadVoice({
      customName: 'oWK9j3cRlg_a3f2b1',
      audioBase64: 'AAAA',
      text: '你好',
    });

    expect(result.uri).toBe('sf://voice-1');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(UPLOAD_URL);
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer sf-key');
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body.model).toBe(MODEL);
    expect(body.customName).toBe('oWK9j3cRlg_a3f2b1');
    expect(body.audio).toBe('data:audio/mp3;base64,AAAA');
    expect(body.text).toBe('你好');
  });

  it('已带 data:audio/ 前缀的 audio 不重复拼接', async () => {
    const fetchMock = vi.fn().mockResolvedValue(fakeResponse({ body: { uri: 'sf://voice-1' } }));
    vi.stubGlobal('fetch', fetchMock);
    const { service } = build();

    await service.uploadVoice({
      customName: 'c_1',
      audioBase64: 'data:audio/wav;base64,BBBB',
      text: 'hi',
    });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect((JSON.parse(String(init.body)) as Record<string, unknown>).audio).toBe(
      'data:audio/wav;base64,BBBB',
    );
  });

  it('非 2xx → 抛错且信息含上游 message', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(fakeResponse({ ok: false, status: 400, body: { message: '音频不合格' } }));
    vi.stubGlobal('fetch', fetchMock);
    const { service } = build();

    await expect(
      service.uploadVoice({ customName: 'c', audioBase64: 'AAAA', text: 'hi' }),
    ).rejects.toThrow('上传失败: 音频不合格');
  });

  it('成功响应无 uri → 抛 上传音色失败', async () => {
    const fetchMock = vi.fn().mockResolvedValue(fakeResponse({ body: {} }));
    vi.stubGlobal('fetch', fetchMock);
    const { service } = build();

    await expect(
      service.uploadVoice({ customName: 'c', audioBase64: 'AAAA', text: 'hi' }),
    ).rejects.toThrow('上传音色失败');
  });

  it('网络异常 → 抛 上传音色失败（不泄漏底层错误）', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('fetch failed')));
    const { service } = build();

    await expect(
      service.uploadVoice({ customName: 'c', audioBase64: 'AAAA', text: 'hi' }),
    ).rejects.toThrow('上传音色失败');
  });
});

describe('SiliconflowVoiceService.deleteVoice', () => {
  it('POST 到 deletions 端点，body 为 {uri}', async () => {
    const fetchMock = vi.fn().mockResolvedValue(fakeResponse({ ok: true }));
    vi.stubGlobal('fetch', fetchMock);
    const { service } = build();

    await service.deleteVoice('sf://voice-1');

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(DELETE_URL);
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ uri: 'sf://voice-1' });
  });

  it('非 2xx 只 warn 不抛', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(fakeResponse({ ok: false, status: 500, text: 'boom' })),
    );
    const { service, logger } = build();

    await expect(service.deleteVoice('sf://voice-1')).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalled();
  });

  it('网络异常只 warn 不抛', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')));
    const { service, logger } = build();

    await expect(service.deleteVoice('sf://voice-1')).resolves.toBeUndefined();
    expect(logger.warn).toHaveBeenCalled();
  });
});
