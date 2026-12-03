import { createRoot } from 'react-dom/client'
import { App } from './app/App.js'
import { setupTheme } from './app/theme.js'
import { ErrorBoundary } from './components/base/ErrorBoundary.js'
import { ensureKatex } from './services/markdown/katex.js'
import './app/theme.css'
import './app/global.css'

// 预加载公式模块，首个带公式的回复不用等；失败不影响启动，公式组件会退回显示原文
void Promise.resolve(ensureKatex()).catch(() => {
  // 预加载失败无需处理，用到公式时再按需加载
})
try {
  setupTheme()
} catch {
  // 主题初始化失败时按浏览器默认配色启动，不能拦住界面渲染
}

const container = document.getElementById('root')
if (container) {
  createRoot(container).render(
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  )
}
