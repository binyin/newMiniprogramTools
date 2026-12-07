// utils/ai.ts
/**
 * CloudBase AI - hunyuan-v3 工具封装
 *
 * 使用前提：
 * 1. 已开通云开发
 * 2. 已加入小程序成长计划（含 1 亿 Token）
 * 3. 真机 / 体验版 / 正式版运行（不支持模拟器）
 */

export interface HunyuanV3Options {
  /** 系统提示词 */
  systemPrompt: string
  /** 用户输入 */
  userPrompt: string
}

export interface HunyuanV3StreamOptions extends HunyuanV3Options {
  /** 云环境 ID（可选，默认使用 wx.cloud.DYNAMIC_CURRENT_ENV） */
  envId?: string
}


/**
 * 调用 hunyuan-v3（流式）
 *
 * 使用示例：
 * ```ts
 * for await (const chunk of callHunyuanV3({
 *   systemPrompt: "你是一个助手",
 *   userPrompt: "你好"
 * })) {
 *   console.log(chunk)
 * }
 * ```
 */
export async function* callHunyuanV3(
  options: HunyuanV3StreamOptions
): AsyncGenerator<string, void, unknown> {

  const model = wx.cloud.extend.AI.createModel("hunyuan-v3")

  const res = await model.streamText({
    data: {
      model: "hy3-preview",
      messages: [
        {
          role: "system",
          content: options.systemPrompt
        },
        {
          role: "user",
          content: options.userPrompt
        }
      ]
    }
  })

  for await (const event of res.eventStream as any) {
    if (event.data === "[DONE]") break

    try {
      const data = JSON.parse(event.data)
      const text: string | undefined =
        data?.choices?.[0]?.delta?.content

      if (text) {
        yield text
      }
    } catch (err) {
      console.warn("[AI] parse error", err)
    }
  }
}

/**
 * 调用 hunyuan-v3（非流式，一次性返回）
 */
export async function callHunyuanV3Once(
  options: HunyuanV3StreamOptions
): Promise<string> {
  let result = ""

  for await (const chunk of callHunyuanV3(options)) {
    result += chunk
  }

  return result
}