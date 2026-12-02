import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  appendGenuiAction,
  buildChatSystemPrompt,
  isBoundedGenuiSource,
} from '../src/services/genui.js'
import { readSessionFile } from '../src/services/chat/history/schema.js'
import { toLocalSession } from '../src/services/chat/history/toLocal.js'
import type { Message, Session } from '../src/services/chat/types.js'

const identity = '该助手为DeepSeek，由深度求索公司创造。'

test('增强界面默认不更改请求说明，开启时与压缩摘要共存', () => {
  assert.equal(buildChatSystemPrompt(identity, false), identity)
  assert.equal(buildChatSystemPrompt(identity, false, '摘要'), `${identity}\n\n摘要`)
  const enabled = buildChatSystemPrompt(identity, true, '摘要')
  assert.ok(enabled.startsWith(`${identity}\n\n`))
  const example = enabled.match(/```dsh-ui\n([^\n]+)\n```/)?.[1]
  assert.ok(example)
  assert.ok(JSON.parse(example).items.length > 0)
  assert.ok(enabled.endsWith('\n\n摘要'))
})

test('围栏预算支持流式正文和字符串里的标点，拒绝过深和过大的输入', () => {
  assert.equal(isBoundedGenuiSource(' {"items":[{"type":"text"},'), true)
  assert.equal(isBoundedGenuiSource(JSON.stringify({ text: `"${'{'.repeat(100)}[]\\` })), true)
  assert.equal(isBoundedGenuiSource('['.repeat(65)), false)
  assert.equal(isBoundedGenuiSource(`["${'x'.repeat(128 * 1024)}"]`), false)
  assert.equal(isBoundedGenuiSource('不是 JSON'), false)
})

test('GenUI 动作在同一条草稿中保留原文，并将字段值封装为 JSON', () => {
  const payload = { fields: { notes: '第一行\n第二行' } }
  const draft = appendGenuiAction('已有文字', 'send_notes', payload)
  const prefix = '已有文字\n\n[genui-action] '
  assert.ok(draft.startsWith(prefix))
  assert.deepEqual(JSON.parse(draft.slice(prefix.length)), { action: 'send_notes', payload })
})

test('归档往返保留开启、关闭及旧回复无快照三种情况', async () => {
  // 归档的错误提示会读取生产构建注入的 API 地址。
  Object.assign(globalThis, { __API_ORIGIN__: 'https://example.test' })
  const { toSessionFile } = await import('../src/services/chat/history/toArchive.js')
  const createdAt = Date.parse('2026-12-02T12:00:00Z')
  const content = '```dsh-ui\n{"items":[{"type":"text","content":"样例"}]}\n```'
  const messages: Message[] = [true, false, undefined].flatMap((genuiEnabled, i): Message[] => [
    { id: `q${i}`, role: 'user', content: '提问', files: [], createdAt },
    {
      id: `a${i}`,
      role: 'assistant',
      model: null,
      prefix: false,
      status: 'done',
      blocks: [{ type: 'text', text: content }],
      ...(genuiEnabled === undefined ? {} : { genuiEnabled }),
      createdAt,
    },
  ])
  const original: Session = { id: 'genui', title: '', createdAt, updatedAt: createdAt, messages }
  const archived = readSessionFile(JSON.parse(JSON.stringify(toSessionFile(original, () => null))))
  const restored = toLocalSession(archived).session.messages.filter(
    (item) => item.role === 'assistant'
  )
  assert.deepEqual(
    restored.map((item) => item.genuiEnabled),
    [true, false, undefined]
  )
  assert.ok(
    restored.every((item) => item.blocks[0]?.type === 'text' && item.blocks[0].text === content)
  )
})
