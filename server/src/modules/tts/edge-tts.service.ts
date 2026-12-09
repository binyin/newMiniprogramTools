import { BadGatewayException, BadRequestException, Injectable } from '@nestjs/common';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import { ApiErrorCode, buildApiError } from '../../common/dto/api-error.js';
import { StructuredLogger } from '../../common/logger/structured-logger.js';

/** 默认音色（R86）。 */
export const DEFAULT_VOICE = 'zh-CN-XiaoxiaoNeural';
/** 默认语速（R86）。 */
export const DEFAULT_SPEED = 1.0;
/** 单次合成最大字数（现状云函数上限）。 */
export const MAX_TEXT_LENGTH = 160;

/**
 * 3 条真实 Edge UA（R91，原样照搬现状云函数）。
 * 每次合成随机注入，混淆微软风控对固定客户端的识别。
 */
export const EDGE_UA_POOL = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36 Edg/129.0.0.0',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
] as const;

/** SSML 构造入参。 */
export interface BuildSsmlInput {
  text: string;
  voice: string;
  speed: number;
}

/** 合成入参：voice/speed 可选，缺省取 R86 默认值。 */
export interface SynthesizeInput {
  text: string;
  voice?: string;
  speed?: number;
}

/** msedge-tts 实例上可注入 UA 的 agent 结构（旧版公开、2.1.1 为私有）。 */
interface TtsAgentLike {
  options?: { headers?: Record<string, string> };
}

/** UA 注入失效只提示一次，避免每个请求刷 debug 日志。 */
let uaInjectionWarned = false;

/**
 * Edge TTS 合成服务：照搬云函数 edge-tts-proxy 的核心逻辑。
 *
 * 每次请求全新实例化 MsEdgeTTS（短连接隔离），随机 UA 抗 429；
 * 任何上游失败或空音频都转成 502，绝不返回 200 空 body（R90）。
 */
@Injectable()
export class EdgeTtsService {
  constructor(private readonly logger: StructuredLogger) {}

  /** 按现状模板拼 SSML；rate 四舍五入为整数百分比（R87）。 */
  buildSsml(input: BuildSsmlInput): string {
    const rateSign = input.speed >= 1 ? '+' : '';
    const rate = `${rateSign}${((input.speed - 1) * 100).toFixed(0)}%`;
    return `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='zh-CN'><voice name='${input.voice}'><prosody rate='${rate}'>${input.text}</prosody></voice></speak>`;
  }

  /** 合成 MP3：成功返回 Buffer，失败抛 400/502 业务错误。 */
  async synthesize(input: SynthesizeInput): Promise<Buffer> {
    const voice = input.voice || DEFAULT_VOICE;
    const speed =
      typeof input.speed === 'number' && Number.isFinite(input.speed) ? input.speed : DEFAULT_SPEED;
    const text = input.text ?? '';
    this.assertText(text);

    const ssml = this.buildSsml({ text, voice, speed });
    try {
      return await this.requestAudio(ssml, voice, speed, text.length);
    } catch (error) {
      throw this.toGatewayError(error, voice, text.length);
    }
  }

  /** 参数校验：先空后长度（R88）。 */
  private assertText(text: string): void {
    if (!text) {
      throw new BadRequestException(buildApiError(ApiErrorCode.PARAM_ERROR, 'text 不能为空'));
    }
    if (text.length > MAX_TEXT_LENGTH) {
      throw new BadRequestException(
        buildApiError(ApiErrorCode.PARAM_ERROR, '文本过长，请分段合成'),
      );
    }
  }

  /** 单次上游合成：新实例 + 随机 UA + 流式收集；空音频视为失败。 */
  private async requestAudio(
    ssml: string,
    voice: string,
    speed: number,
    chars: number,
  ): Promise<Buffer> {
    const tts = new MsEdgeTTS();
    // msedge-tts 2.1.1 的 agent 已私有（_agent 仅用于代理），且 _createClient 内
    // 硬编码 UA（Chrome/143 Edg/143），无法从外部覆盖：本守卫在当前版本永远跳过，
    // R91 的 UA 池实际不可达；保留注入路径以便库未来重新暴露 agent 时自动生效。
    const agent = (tts as unknown as { agent?: TtsAgentLike }).agent;
    if (agent?.options?.headers) {
      agent.options.headers['User-Agent'] = pickUserAgent();
    } else if (!uaInjectionWarned) {
      uaInjectionWarned = true;
      this.logger.debug({
        where: 'tts.requestAudio',
        what: 'ua-injection-skipped',
        context: { reason: 'msedge-tts 2.1.1 硬编码 UA，R91 UA 池当前版本不可达' },
      });
    }

    await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
    const { audioStream } = tts.rawToStream(ssml);
    const chunks: Buffer[] = [];
    for await (const chunk of audioStream) {
      chunks.push(Buffer.from(chunk));
    }
    const buffer = Buffer.concat(chunks);
    if (buffer.length === 0) {
      throw new Error('Empty Buffer Received');
    }

    this.logger.info({
      where: 'tts.synthesize',
      what: 'success',
      context: { voice, speed, chars },
      result: { bytes: buffer.length },
    });
    return buffer;
  }

  /** 上游异常统一转 502，429 单独提示排队；日志不记录 text 内容。 */
  private toGatewayError(error: unknown, voice: string, chars: number): BadGatewayException {
    const message = error instanceof Error ? error.message : String(error);
    const limited = /429|too many/i.test(message);
    this.logger.error({
      where: 'tts.synthesize',
      what: 'failed',
      context: { voice, chars, message },
    });
    const userMessage = limited ? '排队人数较多，请稍后再试' : '语音合成服务繁忙，请重试';
    return new BadGatewayException(buildApiError(ApiErrorCode.PARAM_ERROR, userMessage));
  }
}

/** 从 UA 池随机取一条。 */
function pickUserAgent(): string {
  return EDGE_UA_POOL[Math.floor(Math.random() * EDGE_UA_POOL.length)];
}
