import { Component, createContext, lazy, memo, Suspense, useContext, type ReactNode } from 'react'
import { isBoundedGenuiSource } from '../../services/genui.js'
import { CodeBlock } from './CodeBlock.js'

export type GenuiReplyScope = {
  sessionId: string
  sourceId: string
  onAction: (action: string, payload: Record<string, unknown>) => void
}

export const GenuiReplyContext = createContext<GenuiReplyScope | undefined>(undefined)

const GenuiRenderer = lazy(() => import('./GenuiRenderer.js'))

/** 懒加载或渲染失败时仍能阅读、复制回复原文。 */
class FenceBoundary extends Component<{ children: ReactNode; fallback: ReactNode }> {
  override state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  override render() {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}

export const GenuiFence = memo(function GenuiFence({
  code,
  language,
  offset,
  loading,
}: {
  code: string
  language: string
  offset: number
  loading: boolean
}) {
  const scope = useContext(GenuiReplyContext)
  const fallback = <CodeBlock code={code} infostring={language} loading={loading} />
  if (!scope || !isBoundedGenuiSource(code)) {
    return fallback
  }
  return (
    <FenceBoundary fallback={fallback}>
      <Suspense fallback={fallback}>
        <GenuiRenderer
          code={code}
          loading={loading}
          offset={offset}
          scope={scope}
          fallback={fallback}
        />
      </Suspense>
    </FenceBoundary>
  )
})
