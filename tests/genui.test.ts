import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  buildChatSystemPrompt,
  describeGenuiAction,
  formatGenuiAction,
  isBoundedGenuiSource,
  isGenuiFenceLanguage,
  isSameGenuiFenceDuringContinuation,
  parseGenuiActionMessage,
} from '../src/services/genui.js'
import { clearGenuiStates, loadGenuiState, saveGenuiState } from '../src/services/genuiState.js'
import { toMdAst } from '../src/services/markdown/parse.js'
import { readSessionFile } from '../src/services/chat/history/schema.js'
import { toLocalSession } from '../src/services/chat/history/toLocal.js'
import type { Message, Session } from '../src/services/chat/types.js'

const identity = '该助手为DeepSeek，由深度求索公司创造。'

test('增强界面启用时传递完整 Skill，并区分自动和全部对话', (t) => {
  assert.equal(buildChatSystemPrompt(identity, false), identity)
  assert.equal(buildChatSystemPrompt(identity, false, '摘要'), `${identity}\n\n摘要`)

  const skill = readFileSync(new URL(import.meta.resolve('@changfenhuang/dsh-genui/skill')), 'utf8')
  Object.assign(globalThis, { __GENUI_SKILL__: skill })
  t.after(() => {
    Reflect.deleteProperty(globalThis, '__GENUI_SKILL__')
  })

  const prefix = `${identity}\n\n${skill}\n\n`
  const auto = buildChatSystemPrompt(identity, 'auto')
  const all = buildChatSystemPrompt(identity, 'all', '摘要')
  for (const prompt of [auto, all]) {
    assert.ok(prompt.startsWith(prefix))
    assert.ok(prompt.slice(prefix.length).includes('Do not call those tools'))
    assert.match(prompt.slice(prefix.length), /sends the interaction immediately/)
    assert.match(prompt.slice(prefix.length), /reply with an updated `dsh-ui` fence/)
  }
  assert.ok(!auto.slice(prefix.length).includes('every reply must put all user-visible text'))
  assert.match(all.slice(prefix.length), /every reply must put all user-visible text/)
  assert.equal(buildChatSystemPrompt(identity, 'auto', '摘要'), `${auto}\n\n摘要`)
  assert.ok(all.endsWith('\n\n摘要'))
})

test('围栏预算支持流式正文和字符串里的标点，拒绝过深和过大的输入', () => {
  assert.equal(isBoundedGenuiSource(' {"items":[{"type":"text"},'), true)
  assert.equal(isBoundedGenuiSource(JSON.stringify({ text: `"${'{'.repeat(100)}[]\\` })), true)
  assert.equal(isBoundedGenuiSource('['.repeat(65)), false)
  assert.equal(isBoundedGenuiSource(`["${'x'.repeat(128 * 1024)}"]`), false)
  assert.equal(isBoundedGenuiSource('不是 JSON'), false)
})

test('围栏标签容忍大小写和尾部标点，但不接管其他语言', () => {
  for (const language of ['dsh-ui', ' DSH-UI ', 'dsh-ui>', 'Dsh-Ui】', 'dsh-ui;']) {
    assert.equal(isGenuiFenceLanguage(language), true, language)
  }
  for (const language of [null, 'json', 'dshui', 'dsh-ui-demo', 'dsh-ui-extra>']) {
    assert.equal(isGenuiFenceLanguage(language), false, String(language))
  }
})

test('续写正文不改变已闭合围栏的源码和位置，未闭合的围栏仍可追加', () => {
  const parse = (source: string) => toMdAst(source, { sources: undefined, disableLink: false })
  const form = '前文\n\n```DSH-UI>\n{"items":[{"type":"input","id":"name"}]}\n```'
  const original = parse(form).children[1]
  const continued = parse(`${form}\n\n续写正文\n\n\`\`\`dsh-ui\n{}`).children
  assert.equal(original.type, 'code')
  assert.equal(original.data?.genuiFenceClosed, true)
  assert.deepEqual(continued[1], original)
  const unfinished = continued.at(-1)
  assert.ok(unfinished?.type === 'code')
  assert.notEqual(unfinished.data?.genuiFenceClosed, true)

  const quoted = parse('> ~~~~dsh-ui\r\n> {}\r\n> ~~~~').children[0]
  assert.equal(quoted.type, 'blockquote')
  const nested = quoted.children[0]
  assert.equal(nested.type, 'code')
  assert.equal(nested.data?.genuiFenceClosed, true)
  for (const source of [
    '```dsh-ui\n{}\n``',
    '```dsh-ui\n{}\n```extra',
    '```js\nconst n = 1\n```',
  ]) {
    const node = parse(source).children[0]
    assert.equal(node.type, 'code')
    assert.notEqual(node.data?.genuiFenceClosed, true)
  }
})

test('围栏补齐闭合标记时保持原表单，追加新内容时不复用', () => {
  const body = '{"items":[{"type":"input","id":"name"}]}'
  for (const suffix of ['', '\n', '\n`', '\r\n~~', '\n  ``  ']) {
    assert.equal(isSameGenuiFenceDuringContinuation(body, body + suffix), true, suffix)
  }
  for (const updated of [body + '\n新正文', body + '`', body.replace('name', 'other')]) {
    assert.equal(isSameGenuiFenceDuringContinuation(body, updated), false, updated)
  }
})

test('单条删除只清理该会话的表单数据，全部删除移除旧版和当前本机记录', (t) => {
  const values = new Map<string, string>()
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    },
  })
  t.after(() => {
    if (original) {
      Object.defineProperty(globalThis, 'localStorage', original)
    } else {
      Reflect.deleteProperty(globalThis, 'localStorage')
    }
  })
  const oldKey = 'f:chat:1-text-0:0:abc'
  const otherKey = 'f:chat:other:2-text-0:0:def'
  values.set(
    'dsh.genui.interaction',
    JSON.stringify({
      order: [oldKey],
      blocks: { [oldKey]: { fields: { note: '旧版仍可读取' } } },
    })
  )
  assert.deepEqual(loadGenuiState(oldKey), { fields: { note: '旧版仍可读取' } })
  saveGenuiState(otherKey, { fields: { note: '' }, locked: true })
  clearGenuiStates('chat')
  assert.equal(loadGenuiState(oldKey), undefined)
  assert.deepEqual(loadGenuiState(otherKey), { fields: { note: '' }, locked: true })
  assert.equal(values.has('dsh.genui.interaction'), true)
  clearGenuiStates()
  assert.equal(values.has('dsh.genui.interaction'), false)
  assert.equal(loadGenuiState(otherKey), undefined)
})

test('GenUI 动作直接发送，并兼容旧版拼接在草稿文字后的记录', () => {
  const payload = { fields: { notes: '第一行\n第二行' } }
  const event = formatGenuiAction('send_notes', payload)
  assert.match(event, /^\[genui-action\] /)
  assert.deepEqual(JSON.parse(event.slice('[genui-action] '.length)), {
    action: 'send_notes',
    payload,
  })
  assert.deepEqual(parseGenuiActionMessage(event), [
    { type: 'action', action: 'send_notes', payload },
  ])
  assert.deepEqual(parseGenuiActionMessage(`已有文字\n\n${event}\n\n`), [
    { type: 'text', text: '已有文字' },
    { type: 'action', action: 'send_notes', payload },
  ])

  const second = formatGenuiAction('refresh', { type: 'button', label: '刷新' })
  assert.deepEqual(parseGenuiActionMessage(`${event}\n\n${second}`), [
    { type: 'action', action: 'send_notes', payload },
    { type: 'action', action: 'refresh', payload: { type: 'button', label: '刷新' } },
  ])
})

test('GenUI 动作只解析完整的协议消息，畸形内容和普通文字保持原样', () => {
  const payload = { type: 'button', label: '含 [genui-action] 的文字' }
  assert.deepEqual(parseGenuiActionMessage(formatGenuiAction('open', payload)), [
    { type: 'action', action: 'open', payload },
  ])
  for (const content of [
    '普通文字',
    '[genui-action] 不是 JSON',
    '[genui-action] {"action":"open"}',
    '[genui-action] {"action":"open","payload":',
    '[genui-action-other] {"action":"open","payload":{}}',
  ]) {
    assert.equal(parseGenuiActionMessage(content), null, content)
  }
})

test('GenUI 动作卡片用可读状态展示选择、开关和提交内容', () => {
  assert.deepEqual(describeGenuiAction({ type: 'button', label: '刷新' }), {
    title: '刷新',
    state: null,
    submitted: false,
    details: [],
  })
  assert.deepEqual(describeGenuiAction({ type: 'radio', value: 'A', id: 'plan' }), {
    title: 'A',
    state: null,
    submitted: false,
    details: [],
  })
  assert.deepEqual(describeGenuiAction({ type: 'checkbox', checked: false }), {
    title: null,
    state: 'unchecked',
    submitted: false,
    details: [],
  })
  assert.deepEqual(describeGenuiAction({ type: 'switch', checked: true }), {
    title: null,
    state: 'enabled',
    submitted: false,
    details: [],
  })
  assert.deepEqual(
    describeGenuiAction({
      type: 'submit',
      fields: { notes: '第一行\n第二行' },
      answers: { q1: ['A', 'B'] },
      total: 2,
      answered: 1,
      submit: true,
    }),
    {
      title: null,
      state: null,
      submitted: true,
      details: [
        { label: 'notes', value: '第一行\n第二行' },
        { label: 'q1', value: 'A, B' },
      ],
    }
  )
  assert.deepEqual(
    describeGenuiAction({ type: 'quiz', question: '哪项正确？', answer: 'B', correct: true }),
    {
      title: 'B',
      state: null,
      submitted: false,
      details: [{ label: 'question', value: '哪项正确？' }],
    }
  )
  assert.deepEqual(describeGenuiAction({ type: 'custom', flag: false }), {
    title: null,
    state: null,
    submitted: false,
    details: [{ label: 'flag', value: false }],
  })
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
