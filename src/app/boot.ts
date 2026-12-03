/**
 * 通知 index.html 里的启动占位：界面已经渲染出来，可以撤掉加载态和超时兜底。
 * 用事件而不是直接操作 DOM，启动占位就不必知道应用什么时候挂载。
 */
export const markAppReady = () => {
  window.dispatchEvent(new Event('seekgo:ready'))
}
