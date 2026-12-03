import type { BlockInteractionState } from '@changfenhuang/dsh-genui/embed'

// 沿用已发布版本的存储键和结构，升级后仍能恢复表单。
const STORAGE_KEY = 'dsh.genui.interaction'
const MAX_BLOCKS = 200

type InteractionStore = { order: string[]; blocks: Record<string, BlockInteractionState> }

function readStore(): InteractionStore {
  try {
    const stored: Partial<InteractionStore> | null = JSON.parse(
      localStorage.getItem(STORAGE_KEY) ?? 'null'
    )
    if (Array.isArray(stored?.order) && stored.blocks && typeof stored.blocks === 'object') {
      return { order: stored.order.filter((key) => typeof key === 'string'), blocks: stored.blocks }
    }
  } catch {
    // 无法读取时从空状态开始。
  }
  return { order: [], blocks: {} }
}

export function loadGenuiState(key: string): BlockInteractionState | undefined {
  return readStore().blocks[key]
}

export function saveGenuiState(key: string, state: BlockInteractionState) {
  try {
    const { order, blocks } = readStore()
    if (
      !Object.hasOwn(blocks, key) &&
      !state.locked &&
      !Object.keys(state.answers ?? {}).length &&
      !Object.keys(state.multiAnswers ?? {}).length &&
      !Object.keys(state.fields ?? {}).length
    ) {
      return
    }
    const nextOrder = [key, ...order.filter((old) => old !== key)].slice(0, MAX_BLOCKS)
    const nextBlocks = Object.fromEntries(
      nextOrder.map((id) => [id, id === key ? state : blocks[id]])
    )
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ order: nextOrder, blocks: nextBlocks }))
  } catch {
    // 存储不可用时仍可在当前界面交互。
  }
}

export function clearGenuiStates(sessionId?: string) {
  try {
    if (sessionId === undefined) {
      localStorage.removeItem(STORAGE_KEY)
      return
    }
    const { order, blocks } = readStore()
    // 键为 f:会话:正文段:偏移:指纹；导入的会话 ID 可能含冒号。
    const belongsToSession = (key: string) =>
      key.startsWith('f:') && key.split(':').slice(1, -3).join(':') === sessionId
    const entries = Object.entries(blocks)
    const keep = entries.filter(([key]) => !belongsToSession(key))
    if (keep.length === entries.length) {
      return
    }
    if (keep.length === 0) {
      localStorage.removeItem(STORAGE_KEY)
      return
    }
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        order: order.filter((key) => !belongsToSession(key)),
        blocks: Object.fromEntries(keep),
      })
    )
  } catch {
    // 本机状态是附加数据，存储不可用不能阻断历史操作。
  }
}
