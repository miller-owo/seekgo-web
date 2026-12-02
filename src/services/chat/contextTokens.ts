import type { CreateMessageRequest, MessageParam, MessageUsage } from '../api/types.js'

export const reportedInputTokens = (usage: MessageUsage): number =>
  usage.input_tokens + usage.cache_creation_input_tokens + usage.cache_read_input_tokens

/** 上游的字符估算；实际分词与用量以服务端返回为准。 */
export const countTokens = (text: string): number => {
  const cjk = text.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]+/g)
  const cjkCount = cjk?.reduce((total, run) => total + run.length, 0) ?? 0
  return cjkCount + Math.ceil((text.length - cjkCount) / 4)
}

/** 只估算模型可读的内容，不把文件 ID、加密网页或签名当成正文。 */
export const requestMessageText = ({ content }: MessageParam): string[] => {
  if (typeof content === 'string') {
    return [content]
  }
  return content.flatMap((block) => {
    switch (block.type) {
      case 'text':
        return [block.text]
      case 'thinking':
        return [block.thinking]
      case 'tool_use':
      case 'server_tool_use':
        return [block.name, JSON.stringify(block.input) ?? '']
      case 'tool_result':
        return [block.content ?? '']
      case 'web_fetch_tool_result':
        return block.content.type === 'web_fetch_result'
          ? [
              block.content.url,
              block.content.content.title ?? '',
              block.content.content.source.data,
            ]
          : []
      case 'web_search_tool_result':
        return block.content.flatMap((result) =>
          result.type === 'web_search_result' ? [result.title, result.url, result.snippet] : []
        )
      case 'image':
      case 'document':
        return []
    }
  })
}

export const measureRequestMessages = (messages: MessageParam[]) => {
  let chars = 0
  let tokens = 0
  for (const message of messages) {
    for (const text of requestMessageText(message)) {
      chars += text.length
      tokens += countTokens(text)
    }
  }
  return { chars, tokens }
}

export const estimateRequestInput = ({
  system,
  messages,
  tools,
}: Pick<CreateMessageRequest, 'system' | 'messages' | 'tools'>): number =>
  countTokens(system) +
  measureRequestMessages(messages).tokens +
  (tools?.length ? countTokens(JSON.stringify(tools)) : 0)
