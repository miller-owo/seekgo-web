import { memo, useLayoutEffect, useMemo, type ReactNode } from 'react'
import {
  ExportableGenuiBlock,
  fenceStateKey,
  GenuiActionContext,
  resolveFenceSpec,
  setGenuiAssetBase,
  setGenuiLocale,
  walkGenuiNodes,
} from '@changfenhuang/dsh-genui/embed'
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

  const spec = useMemo(() => {
    try {
      const parsed = resolveFenceSpec(code, { settled: !loading })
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
  }, [code, loading])
  if (!spec) {
    return fallback
  }
  const stateKey = loading
    ? undefined
    : fenceStateKey(scope.sessionId, `${scope.sourceId}:${offset}`, code)
  return (
    <div className={styles.fence}>
      <GenuiActionContext.Provider value={scope.onAction}>
        <ExportableGenuiBlock
          spec={spec}
          stateKey={stateKey}
          exportEnabled={!loading}
          animateEntrance={loading && !prefersReducedMotion()}
        />
      </GenuiActionContext.Provider>
    </div>
  )
})
