import { Injectable } from '@nestjs/common';
import { AppConfig } from '../../common/config/app.config.js';
import { StructuredLogger } from '../../common/logger/structured-logger.js';

/** 硅基流动音色上传端点。 */
const UPLOAD_URL = 'https://api.siliconflow.cn/v1/uploads/audio/voice';

/** 硅基流动音色删除端点。 */
const DELETE_URL = 'https://api.siliconflow.cn/v1/audio/voice/deletions';

/** 音色训练模型（与现状 voice-manager 一致）。 */
const MODEL = 'FunAudioLLM/CosyVoice2-0.5B';

/** 音频默认格式：微信录音走 mp3。 */
const DEFAULT_AUDIO_FORMAT = 'mp3';

/** 上传超时（毫秒）：训练接口较慢，沿用现状 60s。 */
const UPLOAD_TIMEOUT_MS = 60000;

/** 删除超时（毫秒）：删除失败不阻断，短超时即可。 */
const DELETE_TIMEOUT_MS = 10000;

/** 上传音色入参。 */
export interface UploadVoiceParams {
  customName: string;
  audioBase64: string;
  text: string;
}

/**
 * 硅基流动音色代理服务（spec §7 第三方代理）。
 *
 * 上传失败把上游 `message` 透传给用户（产品决策：用户能看到具体原因），
 * 删除失败只 warn —— 删除以本地库为准，避免上游故障卡住用户操作。
 */
@Injectable()
export class SiliconflowVoiceService {
  constructor(
    private readonly config: AppConfig,
    private readonly logger: StructuredLogger,
  ) {}

  /** 上传音色；成功返回 `{uri}`，失败抛出面向用户的错误。 */
  async uploadVoice(params: UploadVoiceParams): Promise<{ uri: string }> {
    let response: Response;
    try {
      response = await this.request(UPLOAD_URL, this.config.thirdPartyKeys.siliconflow, {
        model: MODEL,
        customName: params.customName,
        audio: toDataUri(params.audioBase64),
        text: params.text,
      });
    } catch (error) {
      this.logger.error({
        where: 'siliconflow.uploadVoice',
        what: '请求上游失败',
        context: { customName: params.customName },
        error,
      });
      throw new Error('上传音色失败');
    }

    if (!response.ok) {
      const message = await readUpstreamMessage(response);
      this.logger.error({
        where: 'siliconflow.uploadVoice',
        what: '上游返回非 2xx',
        context: { customName: params.customName, status: response.status, message },
      });
      throw new Error(message ? `上传失败: ${message}` : '上传音色失败');
    }

    const data = (await response.json()) as { uri?: unknown };
    if (typeof data.uri !== 'string' || !data.uri) {
      this.logger.error({
        where: 'siliconflow.uploadVoice',
        what: '上游响应缺少 uri',
        context: { customName: params.customName },
      });
      throw new Error('上传音色失败');
    }
    return { uri: data.uri };
  }

  /** 删除音色；任何失败只 warn，不抛（不阻断本地删除）。 */
  async deleteVoice(uri: string): Promise<void> {
    try {
      const response = await this.request(
        DELETE_URL,
        this.config.thirdPartyKeys.siliconflow,
        { uri },
        DELETE_TIMEOUT_MS,
      );
      if (!response.ok) {
        const body = await response.text();
        this.logger.warn({
          where: 'siliconflow.deleteVoice',
          what: '上游删除失败，忽略',
          context: { uri, status: response.status, body },
        });
      }
    } catch (error) {
      this.logger.warn({
        where: 'siliconflow.deleteVoice',
        what: '上游删除异常，忽略',
        context: { uri },
        error,
      });
    }
  }

  /** 统一 POST JSON 请求，带 Authorization 与超时信号。 */
  private request(
    url: string,
    apiKey: string,
    body: Record<string, unknown>,
    timeoutMs: number = UPLOAD_TIMEOUT_MS,
  ): Promise<Response> {
    return fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  }
}

/** 拼接 data URI：已带 `data:audio/` 前缀则不重复加。 */
function toDataUri(audioBase64: string): string {
  if (audioBase64.startsWith('data:audio/')) return audioBase64;
  return `data:audio/${DEFAULT_AUDIO_FORMAT};base64,${audioBase64}`;
}

/** 读取上游错误体里的 `message`，解析失败返回 null。 */
async function readUpstreamMessage(response: Response): Promise<string | null> {
  try {
    const parsed = JSON.parse(await response.text()) as { message?: unknown };
    return typeof parsed.message === 'string' ? parsed.message : null;
  } catch {
    return null;
  }
}
