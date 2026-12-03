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

const GENUI_SEEKGO_RULES = [
  'The GenUI skill above is provided in full. These SeekGo rules take precedence over its instructions for the DSH host.',
  'Emit UI directly in reply-body `dsh-ui` fences with valid JSON and check the component fields yourself. SeekGo does not provide the DSH `skill`, `validate_dsh_ui`, or `render_ui` tools, session panels, or local-file routes. Do not call those tools, set `panel` or `append`, or use DSH local-file links or media paths. For SVG previews, use the `svg` component inside a `dsh-ui` fence.',
  'Use actions only when the model needs to follow up. SeekGo adds them to the input box for the user to review and send. If the user sends `[genui-action]` followed by JSON with `action` and `payload`, respond in context.',
  'For a requested colored card, set `card.tone` and leave `flat` unset. In SeekGo, `card.accent` colors only the title and border.',
].join('\n')

const GENUI_AUTO =
  'In Auto mode, use ordinary Markdown for ordinary prose. Use `dsh-ui` when it makes the answer clearer or the user requests it. Respect requests for plain text.'

const GENUI_REQUIRED =
  'In All Chats mode, every reply must put all user-visible text inside valid `dsh-ui` fences. Use `text` components with `content` for ordinary prose.'

export function buildChatSystemPrompt(
  base: string,
  mode: EnhancedUiMode | false,
  compression?: string
) {
  const parts = mode
    ? [
        base,
        __GENUI_SKILL__,
        GENUI_SEEKGO_RULES,
        mode === 'all' ? GENUI_REQUIRED : GENUI_AUTO,
        compression,
      ]
    : [base, compression]
  return parts.filter(Boolean).join('\n\n')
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
