import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildSessionAnalysis } from '../src/services/chat/analysis.js'
import {
  appendBranch,
  getVisibleMessages,
  normalizeSession,
  selectVersion,
} from '../src/services/chat/branches.js'
import {
  applyCompressInput,
  applyDecompressInput,
  buildCompressionNudge,
  buildCompressionStatus,
  buildCompressionSystemPrompt,
  projectCompressedHistory,
  searchCompressedContext,
  type CompressionUpdate,
} from '../src/services/chat/compression.js'
import {
  estimateRequestInput,
  measureRequestMessages,
  reportedInputTokens,
} from '../src/services/chat/contextTokens.js'
import {
  recordRequestUsage,
  toRequestMessages,
  toToolCallAssistant,
  toToolResultsMessage,
} from '../src/services/chat/reply.js'
import type {
  AssistantMessage,
  Message,
  ReplyBlock,
  Session,
  UserMessage,
} from '../src/services/chat/types.js'

const at = Date.parse('2026-11-21T01:00:00Z')
const user = (id: string, content = 'q'): UserMessage => ({
  id,
  role: 'user',
  content,
  files: [],
  createdAt: at,
})
const reply = (
  id: string,
  blocks: ReplyBlock[] = [{ type: 'text', text: 'a' }]
): AssistantMessage => ({
  id,
  role: 'assistant',
  model: 'deepseek-flash',
  status: 'done',
  prefix: false,
  createdAt: at,
  blocks,
})
const round = (id: string, content?: string): [UserMessage, AssistantMessage] => [
  user(`u${id}`, content),
  reply(`a${id}`),
]
const session = (messages: Message[]): Session => ({
  id: 'test',
  title: '',
  createdAt: at,
  updatedAt: at,
  messages,
})
const summary = 'A short summary records the user goal and the main decisions.'
const spec = (start: string, end: string, text = summary) => ({ start, end, summary: text })
const apply = (item: Session, ...blocks: ReturnType<typeof spec>[]) =>
  applyCompressInput(item, getVisibleMessages(item), { blocks })
const success = (update: CompressionUpdate): Session => {
  if (!update.ok) assert.fail(update.message)
  return update.session
}
const ids = (item: Session) =>
  projectCompressedHistory(item, getVisibleMessages(item)).blocks.map((block) => block.id)

test('the batch minimum uses characters, including disjoint ranges across skipped history', () => {
  const skipped = { ...reply('failed'), status: 'error' } as const
  const original = session([
    ...round('1', 'x'.repeat(2499)),
    user('discarded', '旧'.repeat(6000)),
    skipped,
    ...round('2', 'x'.repeat(2499)),
    ...round('3'),
    ...round('4'),
  ])
  const status = buildCompressionStatus(original, original.messages)
  assert.match(status, /m00001–m00002 \(2500 characters/)
  assert.match(status, /m00005–m00006 \(2500 characters/)
  assert.doesNotMatch(status, /m00003|m00007/)
  assert.match(apply(original, spec('m00001', 'm00002')).message, /at least 5000/)
  assert.equal(apply(original, spec('m00001', 'm00006')).ok, false)
  assert.equal(apply(original, spec('m00001', 'm00002'), spec('m00007', 'm00008')).ok, false)
  assert.equal(original.compressions, undefined)
  const compressed = success(apply(original, spec('m00001', 'm00002'), spec('m00005', 'm00006')))
  assert.deepEqual(ids(compressed), ['b1', 'b2'])
  assert.strictEqual(compressed.messages, original.messages)
  const below = session([...round('1', 'x'.repeat(4998)), ...round('2'), ...round('3')])
  assert.match(apply(below, spec('m00001', 'm00002')).message, /4999/)
})

test('the first fold must pay for the summary section heading', () => {
  const original = session([...round('1', 'x'.repeat(5000)), ...round('2'), ...round('3')])
  const result = apply(original, spec('m00001', 'm00002', 's'.repeat(4960)))
  assert.equal(result.ok, false)
  assert.match(result.message, /after adding summary headers/)
  assert.equal(original.compressions, undefined)
})

test('history accounting matches replay: it omits reasoning, failed turns, missing files, and old ACP calls', () => {
  const missing: UserMessage = {
    ...user('missing', ''),
    files: [
      {
        id: 'f',
        name: 'missing.txt',
        serverId: null,
        size: 9,
        isImage: false,
        mimeType: 'text/plain',
      },
    ],
  }
  const original = session([
    user('u1'),
    reply('a1', [
      { type: 'thinking', thinking: '私'.repeat(10000) },
      { type: 'tool_use', name: 'read_example', id: 'x', input: { key: 'sample' } },
      { type: 'tool_result', tool_use_id: 'x', content: '公'.repeat(6000) },
      { type: 'tool_use', name: 'acp_status', id: 'y', input: {} },
      { type: 'tool_result', tool_use_id: 'y', content: '略'.repeat(10000) },
      { type: 'text', text: 'answer' },
    ]),
    missing,
    reply('missingReply', [{ type: 'text', text: '旧'.repeat(10000) }]),
    user('refused'),
    { ...reply('refusedReply'), stopReason: 'refusal' },
    ...round('2'),
    ...round('3'),
  ])
  const request = toRequestMessages(original.messages, user('next'))
  const expected = measureRequestMessages(request.slice(0, -1)).tokens
  const view = projectCompressedHistory(original, original.messages)
  const panel = buildSessionAnalysis(original, true)
  assert.equal(view.rounds.length, 3)
  assert.equal(panel.visibleTokens, expected)
  assert.equal(
    panel.slices.reduce((sum, slice) => sum + slice.tokens, 0),
    expected
  )
  assert.ok(expected > 6000 && expected < 6100)
  assert.equal(apply(original, spec('m00001', 'm00002')).ok, true)
})

test('distillation uses current summaries and can be undone one tier or all the way', () => {
  const original = session([
    ...round('1', '中'.repeat(5100)),
    ...round('2', '文'.repeat(5100)),
    ...round('3'),
    ...round('4'),
  ])
  assert.match(apply(original, spec('m00001', 'm00002', '长'.repeat(6000))).message, /shorter/)
  const tier1 = success(
    apply(original, spec('m00001', 'm00002'), spec('m00003', 'm00004', 'second ' + summary))
  )
  assert.match(buildCompressionStatus(tier1, original.messages), /b1–b2/)
  assert.equal(apply(tier1, spec('m00001', 'm00004')).ok, false)
  assert.match(apply(tier1, spec('b1', 'b2', '大'.repeat(100))).message, /shorter/)
  assert.deepEqual(ids(tier1), ['b1', 'b2'])
  const tier2 = success(
    apply(tier1, spec('b1', 'b2', 'Combined account of both completed sets of decisions.'))
  )
  const view = projectCompressedHistory(tier2, original.messages)
  assert.deepEqual(ids(tier2), ['b3'])
  assert.deepEqual(
    view.history.map(({ id }) => id),
    ['u3', 'a3', 'u4', 'a4']
  )
  assert.equal(view.saved, view.fullTokens - view.visibleTokens)
  assert.doesNotMatch(buildCompressionSystemPrompt(view.blocks), /second A short summary/)
  assert.deepEqual(ids(success(applyDecompressInput(tier2, { blockId: 'b3' }))), ['b1', 'b2'])
  assert.deepEqual(ids(success(applyDecompressInput(tier2, { blockId: 'b3', full: true }))), [])
})

test('sibling branches keep shared summaries and cannot find or restore a foreign summary', () => {
  const base = normalizeSession(
    session([
      ...round('1', 'x'.repeat(6000)),
      ...round('2', 'y'.repeat(6000)),
      ...round('3'),
      ...round('4'),
    ])
  )
  const first = success(apply(base, spec('m00001', 'm00002', 'shared ' + summary)))
  const a = success(apply(first, spec('b1', 'm00004', 'exclusive alpha ' + summary)))
  const b = appendBranch(a, 'a1', [...round('b2'), ...round('b3'), ...round('b4')])
  const history = getVisibleMessages(b)
  assert.deepEqual(ids(b), ['b1'])
  assert.match(searchCompressedContext(b, history, { query: 'shared' }), /b1/)
  assert.match(searchCompressedContext(b, history, { query: 'exclusive alpha' }), /No matches/)
  assert.equal(applyDecompressInput(b, { blockId: 'b2' }).ok, false)
  assert.deepEqual(ids(selectVersion(b, 'u2')), ['b2'])
})

test('pressure includes the current question, prefill and every tool follow-up; reports keep provenance', () => {
  const question = user('large', '问'.repeat(450_000))
  const prefix = {
    ...reply('prefix', [
      { type: 'thinking', thinking: '想'.repeat(1000) },
      { type: 'text', text: '接' },
    ]),
    prefix: true,
    thinking: true,
  }
  const messages = toRequestMessages([], question, prefix, true, 'today')
  const estimate = estimateRequestInput({
    system: 'system',
    messages,
    tools: [{ name: 'sample', input_schema: {} }],
  })
  assert.ok(estimate > 451_000)
  assert.match(buildCompressionNudge(estimate), /CONTEXT PRESSURE/)
  const followup = [
    ...messages,
    toToolCallAssistant([{ type: 'tool_use', name: 'sample', input: {}, id: 'call' }]),
    toToolResultsMessage([
      { type: 'tool_result', tool_use_id: 'call', content: '果'.repeat(500_000) },
    ]),
  ]
  assert.match(
    buildCompressionNudge(estimateRequestInput({ system: 'system', messages: followup })),
    /EMERGENCY/
  )
  assert.equal(buildCompressionNudge(449_999), '')
  assert.match(buildCompressionNudge(750_000), /HIGH CONTEXT PRESSURE/)
  const billed = {
    input_tokens: 100_000,
    cache_creation_input_tokens: 5_000,
    cache_read_input_tokens: 700_000,
    output_tokens: 200_000,
  }
  const status = buildCompressionStatus(session([]), [], {
    tokens: reportedInputTokens(billed),
    measured: true,
  })
  assert.match(status, /805K .*API usage/)
  assert.match(status, /Current band: strong/)
  assert.match(status, /Next-message history: ~0 tokens/)
})

test('all reports for a reply accumulate once, and disabling compression does not rewrite historical fees', () => {
  const first = {
    input_tokens: 100,
    cache_read_input_tokens: 50,
    cache_creation_input_tokens: 10,
    output_tokens: 100,
  }
  const second = {
    input_tokens: 300,
    cache_read_input_tokens: 150,
    cache_creation_input_tokens: 30,
    output_tokens: 200,
  }
  const initial = { ...reply('a'), usage: first }
  const final = recordRequestUsage(initial, {
    usage: second,
    startedAt: at + 1000,
    model: 'deepseek-v4-pro',
    savedContextTokens: 10_000,
    summaryTokens: 10,
  })
  const original = session([user('u'), final])
  const panel = buildSessionAnalysis(original, true)
  assert.deepEqual(panel.usageTotals, {
    input: 400,
    cacheRead: 200,
    cacheWrite: 40,
    output: 300,
    requests: 2,
  })
  assert.strictEqual(panel.usage, second)
  assert.equal(panel.cost.last?.model, 'deepseek-v4-pro')
  assert.equal(panel.cost.compression.requests, 1)
  assert.ok(panel.cost.equivalent > panel.cost.total)
  assert.deepEqual(buildSessionAnalysis(original, false).cost, panel.cost)
  const onlyCost = recordRequestUsage(reply('a'), {
    usage: second,
    startedAt: at,
    model: 'deepseek-flash',
    summaryTokens: 10,
  })
  const negative = buildSessionAnalysis(session([user('u'), onlyCost]), true).cost
  assert.ok(negative.equivalent < negative.total)
})
