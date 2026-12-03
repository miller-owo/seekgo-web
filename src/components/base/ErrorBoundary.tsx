import { Component, type ReactNode } from 'react'
import { markAppReady } from '../../app/boot.js'
import { translate } from '../../i18n/index.js'
import { Button } from './Button.js'
import styles from './ErrorBoundary.module.css'

type Props = { children: ReactNode }
type State = { failed: boolean }

/**
 * 顶层错误边界：渲染阶段抛出异常时 React 会卸载整棵树，
 * 没有兜底就是一片白屏；这里换成一个可以重新加载的页面。
 */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { failed: false }

  static getDerivedStateFromError(): State {
    return { failed: true }
  }

  override componentDidCatch() {
    // 界面已经换成兜底页，启动占位不用再等；具体错误由浏览器控制台保留
    markAppReady()
  }

  override render() {
    if (!this.state.failed) {
      return this.props.children
    }
    return (
      <div className={styles.fallback} role="alert">
        <p className={styles.title}>{translate('appRenderFailed')}</p>
        <p className={styles.hint}>{translate('appRenderFailedHint')}</p>
        <Button variant="outlined" size="m" onClick={() => window.location.reload()}>
          {translate('reloadPage')}
        </Button>
      </div>
    )
  }
}
