import {
  memo,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {
  type BlockInteractionState,
  ExportableGenuiBlock,
  fenceStateKey,
  GenuiActionContext,
  resolveFenceSpec,
  setGenuiAssetBase,
  setGenuiLocale,
  walkGenuiNodes,
} from '@changfenhuang/dsh-genui/embed'
import { getGenuiHistoryRevision, saveChatGenuiState } from '../../services/chat/store.js'
import { isSameGenuiFenceDuringContinuation } from '../../services/genui.js'
import { loadGenuiState } from '../../services/genuiState.js'
import { useSettings } from '../../services/settings.js'
import { prefersReducedMotion } from '../../app/motion.js'
import type { GenuiReplyScope } from './GenuiFence.js'
import styles from './GenuiRenderer.module.css'
import 'katex/dist/katex.min.css'

setGenuiAssetBase(__GENUI_ASSET_DIR__)
setGenuiLocale(useSettings.getState().locale)

// eslint-disable-next-line import/no-default-export
export default memo(function GenuiRenderer({
  code,
  loading,
  offset,
  scope,
  fallback,
}: {
  code: string
  loading: boolean
  offset: number
  scope: GenuiReplyScope
  fallback: ReactNode
}) {
  const locale = useSettings((state) => state.locale)
  useLayoutEffect(() => setGenuiLocale(locale), [locale])

  const lastSettledCode = useRef<string>()
  const previous = lastSettledCode.current
  const reuse =
    loading && previous !== undefined && isSameGenuiFenceDuringContinuation(previous, code)
  const source = reuse ? previous : code
  const settled = !loading || reuse
  const spec = useMemo(() => {
    try {
      const parsed = resolveFenceSpec(source, { settled })
      if (!parsed?.items.length || parsed.panel) {
        return null
      }
      // 不在模型生成的界面内收集密码。编辑器与普通表单仍可本地交互。
      let requestsPassword = false
      walkGenuiNodes(parsed, (node) => {
        requestsPassword ||= node.type === 'input' && node.inputType === 'password'
      })
      return requestsPassword ? null : parsed
    } catch {
      return null
    }
  }, [settled, source])
  useLayoutEffect(() => {
    if (!loading) {
      lastSettledCode.current = spec ? code : undefined
    } else if (!reuse) {
      lastSettledCode.current = undefined
    }
  }, [code, loading, reuse, spec])

  const slot = `${scope.sourceId}:${offset}`
  const body = source.trimEnd()
  const stateKey = settled && spec ? fenceStateKey(scope.sessionId, slot, body) : undefined
  const [historyRevision] = useState(getGenuiHistoryRevision)
  const initialState = useMemo(() => {
    if (stateKey === undefined) {
      return undefined
    }
    // 旧版把尾部空白也算进指纹，仍可恢复原有数据。
    return (
      loadGenuiState(stateKey) ??
      (body !== source ? loadGenuiState(fenceStateKey(scope.sessionId, slot, source)) : undefined)
    )
  }, [body, scope.sessionId, slot, source, stateKey])
  const onStateChange = useCallback(
    (state: BlockInteractionState) => {
      if (stateKey !== undefined) {
        saveChatGenuiState(scope.sessionId, historyRevision, stateKey, state)
      }
    },
    [historyRevision, scope.sessionId, stateKey]
  )
  if (!spec) {
    return fallback
  }
  return (
    <div className={styles.fence}>
      <GenuiActionContext.Provider value={scope.onAction}>
        <ExportableGenuiBlock
          spec={spec}
          stateKey={stateKey}
          initialState={initialState}
          onStateChange={onStateChange}
          exportEnabled={!loading}
          animateEntrance={loading && !prefersReducedMotion()}
        />
      </GenuiActionContext.Provider>
    </div>
  )
})
