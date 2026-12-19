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
  'Use actions only when the model needs to follow up. SeekGo sends the interaction immediately as a `[genui-action]` message followed by JSON with `action` and `payload`; the user does not review or edit it. When you receive one, carry out the action from its payload and reply with an updated `dsh-ui` fence (plus at most a short sentence) in the conversation language, so the result renders as UI instead of plain text.',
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

const GENUI_ACTION_PREFIX = '[genui-action]'

export type GenuiActionEvent = {
  action: string
  payload: Record<string, unknown>
}

export type GenuiActionSegment =
  | { type: 'text'; text: string }
  | ({ type: 'action' } & GenuiActionEvent)

export type GenuiActionState = 'checked' | 'unchecked' | 'enabled' | 'disabled'
export type GenuiActionDetail = { label: string; value: string | boolean }
export type GenuiActionDescription = {
  title: string | null
  state: GenuiActionState | null
  submitted: boolean
  details: GenuiActionDetail[]
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isScalar = (value: unknown): value is string | number | boolean =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'

const isGenuiActionEvent = (value: unknown): value is GenuiActionEvent =>
  isRecord(value) &&
  typeof value.action === 'string' &&
  value.action.trim() !== '' &&
  isRecord(value.payload)

/** 直接的 GenUI 交互消息；正文始终保留协议原文，供请求上下文使用。 */
export function formatGenuiAction(action: string, payload: Record<string, unknown>) {
  return `${GENUI_ACTION_PREFIX} ${JSON.stringify({ action, payload })}`
}

function findJsonObjectEnd(source: string, start: number) {
  let depth = 0
  let quoted = false
  for (let i = start; i < source.length; i += 1) {
    const char = source[i]
    if (quoted) {
      if (char === '\\') {
        i += 1
      } else if (char === '"') {
        quoted = false
      }
      continue
    }
    if (char === '"') {
      quoted = true
    } else if (char === '{') {
      depth += 1
    } else if (char === '}') {
      depth -= 1
      if (depth === 0) {
        return i + 1
      }
    }
  }
  return -1
}

/**
 * 解析用户消息中的 GenUI 动作。旧版会把动作拼在草稿文字后面，
 * 因此同时拆出动作前后的普通文字；没有完整动作时返回 null。
 */
export function parseGenuiActionMessage(content: string): GenuiActionSegment[] | null {
  if (!content.includes(GENUI_ACTION_PREFIX)) {
    return null
  }
  const segments: GenuiActionSegment[] = []
  let copied = 0
  let matched = false
  let index = content.indexOf(GENUI_ACTION_PREFIX)
  while (index !== -1) {
    const prefixEnd = index + GENUI_ACTION_PREFIX.length
    if (prefixEnd < content.length && !/\s/.test(content[prefixEnd])) {
      index = content.indexOf(GENUI_ACTION_PREFIX, prefixEnd)
      continue
    }
    let start = prefixEnd
    while (start < content.length && /\s/.test(content[start])) {
      start += 1
    }
    const end = content[start] === '{' ? findJsonObjectEnd(content, start) : -1
    if (end !== -1) {
      try {
        const event: unknown = JSON.parse(content.slice(start, end))
        if (isGenuiActionEvent(event)) {
          if (index > copied) {
            segments.push({ type: 'text', text: content.slice(copied, index) })
          }
          segments.push({ type: 'action', ...event })
          matched = true
          copied = end
          index = content.indexOf(GENUI_ACTION_PREFIX, end)
          continue
        }
      } catch {
        // 非法 JSON 保留原文，继续查找后面的完整动作。
      }
    }
    index = content.indexOf(GENUI_ACTION_PREFIX, prefixEnd)
  }
  if (!matched) {
    return null
  }
  const tail = content.slice(copied)
  if (tail) {
    segments.push({ type: 'text', text: tail })
  }
  // 动作和正文之间的空白只是协议分隔符，不渲染成独立气泡。
  const trimmed: GenuiActionSegment[] = []
  for (const [position, segment] of segments.entries()) {
    if (segment.type === 'action') {
      trimmed.push(segment)
      continue
    }
    let text = segment.text
    if (segments[position - 1]?.type === 'action') {
      text = text.replace(/^\s+/, '')
    }
    if (segments[position + 1]?.type === 'action') {
      text = text.replace(/\s+$/, '')
    }
    if (text) {
      trimmed.push({ type: 'text', text })
    }
  }
  return trimmed
}

const SUMMARY_KEYS = ['label', 'value', 'answer', 'name'] as const

const isSummaryValue = (value: unknown): boolean =>
  (typeof value === 'string' && value.trim() !== '') ||
  typeof value === 'number' ||
  typeof value === 'boolean' ||
  (Array.isArray(value) && value.length > 0 && value.every(isScalar))

const formatSummaryValue = (value: unknown) =>
  Array.isArray(value) ? value.map(String).join(', ') : String(value)

const formatActionValue = (value: unknown): string | boolean => {
  if (typeof value === 'string') {
    return value || '—'
  }
  if (typeof value === 'number') {
    return String(value)
  }
  if (typeof value === 'boolean') {
    return value
  }
  if (value === null || value === undefined) {
    return '—'
  }
  if (Array.isArray(value)) {
    if (value.length === 0) {
      return '—'
    }
    if (value.every(isScalar)) {
      return value.map(String).join(', ')
    }
  }
  return JSON.stringify(value, null, 2)
}

const TECHNICAL_KEYS = new Set([
  'type',
  'submit',
  'id',
  'groups',
  'total',
  'answered',
  'correct',
  'checked',
])

/** 把动作协议整理成用户可读的状态、标题和字段，模型返回的 type 等元数据不展示。 */
export function describeGenuiAction(payload: Record<string, unknown>): GenuiActionDescription {
  const summaryKey = SUMMARY_KEYS.find((key) => isSummaryValue(payload[key]))
  const title = summaryKey ? formatSummaryValue(payload[summaryKey]).trim() : null
  let state: GenuiActionState | null = null
  if (title === null && typeof payload.checked === 'boolean') {
    state =
      payload.type === 'switch'
        ? payload.checked
          ? 'enabled'
          : 'disabled'
        : payload.checked
          ? 'checked'
          : 'unchecked'
  }
  const details: GenuiActionDetail[] = []
  const add = (label: string, value: unknown) => {
    if (!label.trim() || value === undefined) {
      return
    }
    details.push({ label, value: formatActionValue(value) })
  }
  for (const [key, value] of Object.entries(payload)) {
    if (key === summaryKey || TECHNICAL_KEYS.has(key)) {
      continue
    }
    if ((key === 'fields' || key === 'answers') && isRecord(value)) {
      for (const [field, fieldValue] of Object.entries(value)) {
        add(field, fieldValue)
      }
      continue
    }
    add(key, value)
  }
  return { title, state, submitted: payload.type === 'submit', details }
}
