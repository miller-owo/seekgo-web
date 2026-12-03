import type { EnhancedUiMode } from './settings.js'

export const GENUI_LANGUAGE = 'dsh-ui'

/** 与上游一致：容忍大小写和尾部标点，但不接管其他语言。 */
export function isGenuiFenceLanguage(language: string | null | undefined) {
  return (
    language
      ?.trim()
      .replace(/[>`"'.,;:)\]】」』]+$/, '')
      .trimEnd()
      .toLowerCase() === GENUI_LANGUAGE
  )
}

/** 续写可能逐字补上闭合定界符；暂时被解析进正文的标记不算表单内容变更。 */
export function isSameGenuiFenceDuringContinuation(previous: string, current: string) {
  return (
    current.startsWith(previous) &&
    /^\s*(?:[\r\n][ \t]*(?:`+|~+)[ \t]*)?$/.test(current.slice(previous.length))
  )
}

const GENUI_PROMPT = [
  'The user enabled SeekGo’s enhanced interface. Use ordinary Markdown for ordinary prose. When interactive UI helps (comparisons, numeric trends, quizzes, or forms), use a fenced dsh-ui block containing valid JSON, interleaved with short Markdown as needed.',
  'Use an object with optional title and an items array. Use the user’s language for visible labels. For example:',
  '```dsh-ui',
  '{"title":"Monthly orders","items":[{"type":"stat","label":"Total","value":"130"},{"type":"chart","kind":"bars","data":[{"label":"Jan","value":50},{"label":"Feb","value":80}]}]}',
  '```',
  'Components include row/card (items), grid (cols, items), text, stat (label, value, delta), progress (label, value), table (columns: string[], rows: arrays of cells; headers sort locally), chart (kind: bars/line/donut, data: [{label,value}]), echart (preset, data), mermaid (code), quiz (question, options: [{label,correct,feedback}]), and forms (input/select with id, submit with groups listing field IDs).',
  'Use action only when a model follow-up is useful (e.g. a button with label and action). If the user sends [genui-action] followed by JSON with action and payload, respond to that interaction in context. Do not ask for passwords, API keys or other secrets. Use inline blocks; SeekGo does not support the DSH panel or render_ui tool.',
].join('\n')

const GENUI_REQUIRED =
  'Every reply must put all user-visible text inside valid DSH GenUI (`dsh-ui`) blocks, using `text` components with a `content` field for ordinary prose; this overrides the earlier guidance to use Markdown outside these blocks.'

export function buildChatSystemPrompt(
  base: string,
  mode: EnhancedUiMode | false,
  compression?: string
) {
  return [base, mode ? GENUI_PROMPT : '', mode === 'all' ? GENUI_REQUIRED : '', compression]
    .filter(Boolean)
    .join('\n\n')
}

/** 在上游修复流式 JSON 前限制正文长度与嵌套深度。 */
export function isBoundedGenuiSource(source: string) {
  if (source.length > 128 * 1024 || !/^\s*(?:\{|\[)/.test(source)) {
    return false
  }
  let quoted = false
  let depth = 0
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i]
    if (char === '"') {
      quoted = !quoted
    } else if (quoted) {
      if (char === '\\') {
        i += 1
      }
    } else if (char === '[' || char === '{') {
      if (++depth > 64) {
        return false
      }
    } else if (char === ']' || char === '}') {
      depth = Math.max(0, depth - 1)
    }
  }
  return true
}

/** 用现有草稿发送，保留用户已输入的内容。 */
export function appendGenuiAction(draft: string, action: string, payload: Record<string, unknown>) {
  const event = `[genui-action] ${JSON.stringify({ action, payload })}`
  return draft.trim() ? `${draft.trimEnd()}\n\n${event}` : event
}
