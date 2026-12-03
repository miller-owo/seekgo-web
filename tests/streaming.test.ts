import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import type { CreateMessageRequest } from '../src/services/api/types.js'

type TestContext = { mock: typeof import('node:test').mock }

Object.assign(globalThis, { __API_ORIGIN__: 'https://example.test' })
const { streamMessage, ApiError } = await import('../src/services/api/client.js')

const request: CreateMessageRequest = {
  model: 'deepseek-flash',
  system: '',
  messages: [{ role: 'user', content: '你好' }],
  thinking: { type: 'disabled' },
  safety_check: { level: 'high' },
}
const textStart = {
  type: 'content_block_start',
  index: 0,
  content_block: { type: 'text', text: '' },
}
const textDelta = {
  type: 'content_block_delta',
  index: 0,
  delta: { type: 'text_delta', text: '你好' },
}
const stopReason = {
  type: 'message_delta',
  delta: { stop_reason: 'end_turn', stop_sequence: null },
}
const messageStop = { type: 'message_stop' }
const frame = (event: { type: string }) =>
  `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`

const useClock = ({ mock }: TestContext) => {
  // Node 22+ 的模拟计时器使用选项对象；项目的 Node 类型声明仍是旧签名。
  mock.timers.enable({ apis: ['setTimeout'] } as unknown as Parameters<
    typeof mock.timers.enable
  >[0])
  return mock.timers
}

const mockStream = ({ mock }: TestContext) => {
  const encoder = new TextEncoder()
  let stream!: ReadableStreamDefaultController<Uint8Array>
  const cancel = mock.fn()
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      stream = controller
    },
    cancel,
  })
  mock.method(
    globalThis,
    'fetch',
    async () => new Response(body, { headers: { 'Content-Type': 'text/event-stream' } })
  )
  return {
    push: (data: string) => stream.enqueue(encoder.encode(data)),
    end: () => stream.close(),
    cancel,
    body,
  }
}

const matchesError = (kind: 'timeout' | 'interrupted') => (error: unknown) => {
  assert.ok(error instanceof ApiError)
  assert.equal(error.kind, kind)
  assert.equal(error.localMessage?.key, kind === 'timeout' ? 'replyTimeout' : 'replyInterrupted')
  return true
}

test('等待响应头超时会取消请求，并报告超时而不是手动停止', { timeout: 2000 }, async (t) => {
  const clock = useClock(t)
  const user = new AbortController()
  let requestSignal: AbortSignal | undefined
  t.mock.method(globalThis, 'fetch', (_url: string, init: RequestInit) => {
    requestSignal = init.signal ?? undefined
    return new Promise<Response>((_, reject) => {
      requestSignal?.addEventListener('abort', () => reject(requestSignal?.reason), { once: true })
    })
  })
  const result = assert.rejects(
    streamMessage('key', request, user.signal).next(),
    matchesError('timeout')
  )
  clock.tick(120_000)
  await result
  assert.equal(requestSignal?.aborted, true)
  assert.equal(user.signal.aborted, false)
})

test('只有保活和无效事件时仍会超时，并释放 SSE 读锁', { timeout: 2000 }, async (t) => {
  const clock = useClock(t)
  const { push, cancel, body } = mockStream(t)
  const result = assert.rejects(
    streamMessage('key', request, new AbortController().signal).next(),
    matchesError('timeout')
  )
  for (let i = 0; i < 4; i++) {
    push(`: keep-alive\n\n${frame({ type: 'ping' })}data: {invalid}\n\n`)
    await setImmediate()
    clock.tick(30_000)
  }
  await result
  assert.equal(cancel.mock.callCount(), 1)
  assert.equal(body.locked, false)
})

test('正常进展会延长等待，收到结束帧时无需等待连接关闭', { timeout: 2000 }, async (t) => {
  const clock = useClock(t)
  const { push, cancel } = mockStream(t)
  const events = streamMessage('key', request, new AbortController().signal)
  const first = events.next()
  clock.tick(119_000)
  push(frame(textStart))
  assert.equal((await first).value?.type, 'content_block_start')
  const second = events.next()
  clock.tick(119_000)
  push(frame(textDelta) + frame(stopReason) + frame(messageStop))
  assert.deepEqual(await second, { value: textDelta, done: false })
  assert.equal((await events.next()).value?.type, 'message_delta')
  assert.equal((await events.next()).value?.type, 'message_stop')
  assert.equal((await events.next()).done, true)
  assert.equal(cancel.mock.callCount(), 1)
})

test('开始输出后停更时，已产出的正文保留并报告超时', { timeout: 2000 }, async (t) => {
  const clock = useClock(t)
  const { push, cancel } = mockStream(t)
  const events = streamMessage('key', request, new AbortController().signal)
  push(frame(textStart) + frame(textDelta))
  assert.equal((await events.next()).value?.type, 'content_block_start')
  assert.deepEqual(await events.next(), { value: textDelta, done: false })
  const result = assert.rejects(events.next(), matchesError('timeout'))
  clock.tick(120_000)
  await result
  assert.equal(cancel.mock.callCount(), 1)
})

test('收到终止原因但缺少结束帧时短暂等待后正常完成', { timeout: 2000 }, async (t) => {
  const clock = useClock(t)
  const { push, cancel, body } = mockStream(t)
  const events = streamMessage('key', request, new AbortController().signal)
  push(frame(stopReason))
  assert.equal((await events.next()).value?.type, 'message_delta')
  const done = events.next()
  clock.tick(4_999)
  push(`: keep-alive\n\n${frame({ type: 'ping' })}`)
  await setImmediate()
  assert.equal(cancel.mock.callCount(), 0)
  clock.tick(1)
  assert.equal((await done).done, true)
  assert.equal(cancel.mock.callCount(), 1)
  assert.equal(body.locked, false)
})

test('连接提前断开时，只有已经收到结束原因的流能正常完成', { timeout: 2000 }, async (t) => {
  const { push, end } = mockStream(t)
  const events = streamMessage('key', request, new AbortController().signal)
  push(frame(textStart))
  end()
  assert.equal((await events.next()).value?.type, 'content_block_start')
  await assert.rejects(events.next(), matchesError('interrupted'))
})

test('收到结束原因后正常断开连接时，无需等待结束帧', { timeout: 2000 }, async (t) => {
  const { push, end } = mockStream(t)
  const events = streamMessage('key', request, new AbortController().signal)
  push(frame(stopReason))
  end()
  assert.equal((await events.next()).value?.type, 'message_delta')
  assert.equal((await events.next()).done, true)
})

test('用户在收尾等待期间停止，保留用户的中止原因', { timeout: 2000 }, async (t) => {
  const { push, cancel } = mockStream(t)
  const user = new AbortController()
  const events = streamMessage('key', request, user.signal)
  push(frame(stopReason))
  assert.equal((await events.next()).value?.type, 'message_delta')
  const result = assert.rejects(events.next(), (error) => error === user.signal.reason)
  user.abort()
  await result
  assert.equal(cancel.mock.callCount(), 1)
})
