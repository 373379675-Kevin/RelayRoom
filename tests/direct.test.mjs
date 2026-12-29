import test from 'node:test'
import assert from 'node:assert/strict'
import { archiveDraft, directContext, handoffContext, runDirect, transferDirect } from '../lib/direct.mjs'

function fixture() {
  const members = ['甲', '乙', '丙'].map((name, i) => ({
    id: 'id' + i,
    name,
    role: '职责' + i,
    avatar: i,
    enabled: true,
    status: 'ready',
    cooldownUntil: 0,
    provider: 'demo',
    prompt: '私有角色设定' + i,
    apiKey: 'secret-' + i,
    baseUrl: 'https://example.invalid',
  }))
  const room = {
    id: 'private-a',
    kind: 'direct',
    ownerId: members[0].id,
    agentIds: [members[0].id, members[1].id],
    get agents() {
      return this.agentIds.map((id) => members.find((a) => a.id === id))
    },
    brief: '所有金额用人民币。',
    handoffs: [],
    tasks: [],
    name: '样品计划',
    messages: [
      { id: '1', runId: 'r1', role: 'user', kind: 'goal', text: '准备一份样品计划。' },
      {
        id: '2',
        runId: 'r1',
        role: 'agent',
        kind: 'direct',
        agentId: 'id0',
        author: '甲',
        label: '职责0',
        avatar: 0,
        text: '第一次答复，拟定 5 份。',
      },
      { id: '3', runId: 'r2', role: 'user', kind: 'goal', text: '改成 10 份，估计预算。' },
      { id: '4', runId: 'r2', role: 'user', kind: 'note', text: '另计包装费。' },
    ],
    run: {
      id: 'r2',
      goal: '改成 10 份，估计预算。',
      notes: '另计包装费。',
      mode: 'direct',
      stage: 'direct',
      status: 'queued',
      activeId: '',
      partial: '',
      error: '',
      errorCode: '',
      createdAt: 1000,
    },
  }
  return { room, members }
}

const failure = (code, extra = {}) => Object.assign(Error('provider-private-debug'), { code, ...extra })
const occurrence = (text, phrase) => text.split(phrase).length - 1
async function invoke(room, answer, signal) {
  const calls = []
  const checkpoints = []
  await runDirect(room, {
    call(agent, request) {
      calls.push({ id: agent.id, ...request })
      return answer(request)
    },
    save(mode) {
      checkpoints.push({ mode, partial: room.run.partial, status: room.run.status })
    },
    signal,
  })
  return { calls, checkpoints }
}

test('a direct request calls only its owner with exact visible history, without duplicating the goal or notes', async () => {
  const { room } = fixture()
  room.messages.unshift({ role: 'system', kind: 'internal', text: '不可转交的内部提示' })
  room.messages[1].sensitiveField = '不可转交的凭证'
  room.queue = [{ goal: '下一轮排队内容' }]
  const preview = directContext(room)
  const raw = '  估计每份 8 元。\n估计每份 8 元。\n'
  const { calls } = await invoke(room, () => raw)
  assert.equal(calls.length, 1)
  const [req] = calls
  assert.equal(req.id, room.ownerId)
  assert.equal(req.purpose, 'direct')
  assert.deepEqual(
    req.messages.map((m) => m.role),
    ['system', 'user'],
  )
  assert.equal(req.messages[1].content, preview)
  assert.match(req.messages[0].content, /私有角色设定0/)
  assert.doesNotMatch(
    JSON.stringify(req),
    /私有角色设定1|私有角色设定2|secret-|不可转交|下一轮排队内容|example.invalid/,
  )
  assert.doesNotMatch(preview, /私有角色设定/)
  assert.match(preview, /人民币。[^]*样品计划。[^]*第一次答复[^]*改成 10 份[^]*另计包装费。[^]*续写要求/)
  assert.equal(occurrence(preview, room.run.goal), 1)
  assert.equal(occurrence(preview, room.run.notes), 1)
  assert.deepEqual(
    req.meta.history.map((m) => m.role),
    ['user', 'agent', 'user', 'user'],
  )
  assert.deepEqual(req.meta.previousSpeaker, { name: '甲', role: '职责0' })
  assert.equal(room.run.status, 'done')
  const last = room.messages.at(-1)
  assert.deepEqual([last.author, last.label, last.avatar], ['甲', '职责0', 0])
  assert.equal(last.kind, 'direct')
  assert.equal(last.text, raw)
  assert.equal(room.tasks.length, 0)
  assert.equal((await invoke(room, () => '不重复执行')).calls.length, 0)
})

test('quota exhaustion retains every visible chunk, waits for authorization, then archives the original draft once', async () => {
  const { room, members } = fixture()
  const first = await invoke(room, (req) => {
    req.onDelta('按十份')
    req.onDelta('样品计')
    throw failure('quota', { partial: '按十份样品计价' })
  })
  assert.deepEqual(
    first.checkpoints.filter((c) => c.mode === 'delta').map((c) => c.partial),
    ['按十份', '按十份样品计'],
  )
  assert.equal(first.calls.length, 1, 'being a listed backup must not cause an automatic call')
  assert.equal(room.run.status, 'blocked')
  assert.equal(room.run.errorCode, 'quota')
  assert.equal(room.ownerId, members[0].id)
  assert.equal(members[0].status, 'exhausted')
  assert.equal(room.handoffs.length, 0)
  assert.equal(room.run.partial, '按十份样品计价')
  const before = directContext(room)
  assert.equal(occurrence(before, room.run.partial), 1)
  assert.doesNotMatch(before, /provider-private-debug/)
  const handoff = transferDirect(room, members[1], 'quota')
  assert.equal(room.run.status, 'queued')
  assert.equal(room.run.partial, '')
  assert.deepEqual(room.agentIds, ['id0', 'id1'])
  assert.equal(room.ownerId, 'id1')
  assert.equal(room.messages.at(-2).kind, 'draft')
  assert.equal(room.messages.at(-2).text, '按十份样品计价')
  assert.equal(room.messages.at(-1).handoffId, handoff.id)
  assert.equal(handoff.cutoffId, room.messages.at(-1).id)
  assert.equal(handoff.cutoff, room.messages.length)
  assert.equal(handoff.fromName, '甲')
  assert.equal(handoff.toName, '乙')
  const packet = handoffContext(room, handoff)
  assert.equal(packet, directContext(room))
  const { calls } = await invoke(room, () => '预估总价 85 元。')
  assert.equal(calls[0].id, 'id1')
  assert.equal(calls[0].messages[1].content, packet)
  assert.equal(calls[0].meta.handoffFrom, '甲')
  assert.equal(calls[0].meta.draft, '按十份样品计价')
  assert.equal(calls[0].meta.handoff, true)
  assert.equal(calls[0].meta.history.at(-2).kind, 'draft')
  assert.equal(calls[0].meta.history.at(-2).author, '甲')
  assert.doesNotMatch(JSON.stringify(calls[0]), /私有角色设定0|secret-|provider-private-debug/)
  assert.equal(room.run.status, 'done')
  assert.equal(handoffContext(room, handoff), packet)
  assert.doesNotMatch(packet, /预估总价/)
})

test('consecutive failed retries and transfers preserve every draft and each immutable evidence boundary', async () => {
  const { room, members } = fixture()
  const interrupt = (text) =>
    invoke(room, (req) => {
      req.onDelta(text)
      throw failure('context')
    })
  await interrupt('草稿一')
  await interrupt('草稿二')
  members[0].name = '改名后的甲'
  const one = transferDirect(room, members[1], 'manual')
  const sent = handoffContext(room, one)
  assert.match(sent, /甲 · 中断草稿[^]*草稿一[^]*甲 · 中断草稿[^]*草稿二/)
  room.brief = '新要求，按欧元报价。'
  await interrupt('草稿三')
  room.messages.push({ id: 'n', runId: 'r2', role: 'user', kind: 'note', text: '另加快递。' })
  room.run.notes += '\n另加快递。'
  const two = transferDirect(room, members[2], 'context')
  const next = handoffContext(room, two)
  assert.deepEqual(room.agentIds, ['id0', 'id1', 'id2'])
  assert.equal(handoffContext(room, one), sent)
  assert.doesNotMatch(sent, /按欧元报价|草稿三|另加快递。/)
  assert.match(next, /新要求[^]*草稿一[^]*草稿二[^]*另加快递[^]*草稿三/)
  for (const phrase of ['准备一份样品计划。', '草稿一', '草稿二', '草稿三', '另加快递。']) {
    assert.equal(occurrence(next, phrase), 1)
    assert.ok(!JSON.stringify(room.handoffs).includes(phrase))
  }
  const payload = JSON.parse(JSON.stringify(room))
  assert.equal(handoffContext(payload, payload.handoffs[0]), sent)
  assert.equal(handoffContext(payload, payload.handoffs[1]), next)
  assert.throws(() => handoffContext({ ...room, id: 'private-b' }, one), /交接边界/)
  assert.throws(() => handoffContext({ ...room, messages: room.messages.slice(1) }, two), /交接边界/)
  const final = await invoke(room, () => '十份样品加上快递的报价完成。')
  assert.equal(final.calls[0].messages[1].content, next)
  assert.equal(final.calls[0].meta.handoffFrom, '乙')
  assert.equal(final.calls[0].meta.draft, '草稿三')
})

test('provider context overflow blocks without clipping the middle or poisoning the shared agent', async () => {
  const { room, members } = fixture()
  const huge = '↗'.repeat(160000) + '唯一的中间约束' + '↘'.repeat(160000)
  room.messages[1].text = huge
  const { calls } = await invoke(room, () => {
    throw failure('context')
  })
  assert.ok(calls[0].messages[1].content.includes(huge))
  assert.equal(room.run.status, 'blocked')
  assert.equal(room.run.errorCode, 'context')
  assert.match(room.run.error, /上下文窗口/)
  assert.equal(members[0].status, 'ready')
  const h = transferDirect(room, members[1], 'context')
  assert.ok(handoffContext(room, h).includes(huge))
  assert.ok(JSON.stringify(h).length < 1000)
  const second = await invoke(room, () => '处理完毕')
  assert.ok(second.calls[0].messages[1].content.includes(huge))
})

test('abort preserves the last emitted text and rejects late output from the old owner', async () => {
  const { room, members } = fixture()
  const controller = new AbortController()
  let late
  await invoke(
    room,
    (req) => {
      req.onDelta('可见草稿')
      late = req.onDelta
      controller.abort()
      req.onDelta('无效增量')
      return '过期答复'
    },
    controller.signal,
  )
  assert.equal(room.run.status, 'paused')
  assert.equal(room.run.partial, '可见草稿')
  assert.equal(room.messages.length, 4)
  const h = transferDirect(room, members[1], 'manual')
  late('延迟响应')
  assert.doesNotMatch(handoffContext(room, h), /无效增量|过期答复|延迟响应/)
  assert.equal(room.run.partial, '')
  assert.ok(directContext(room).includes('可见草稿'))
  assert.equal(archiveDraft(room), null)
  assert.equal((await invoke(room, () => '不应调用', controller.signal)).calls.length, 0)
})

test('a stopped run can start a separate continuation without a fabricated user message', async () => {
  const { room, members } = fixture()
  await invoke(room, () => '已完成第一版')
  assert.throws(() => transferDirect(room, members[1], 'continue'), /接续步骤/)
  room.run = {
    id: 'r3',
    mode: 'direct',
    status: 'queued',
    stage: 'direct',
    continuation: true,
    goal: '承接上一版，等待下一步要求。',
    partial: '',
  }
  const h = transferDirect(room, members[1], 'continue')
  const packet = handoffContext(room, h)
  assert.match(packet, /已完成第一版[^]*本次接续要求[^]*承接上一版/)
  assert.equal(room.messages.filter((m) => m.runId === 'r3' && m.role === 'user').length, 0)
  const { calls } = await invoke(room, () => '交接内容已收到')
  assert.equal(calls[0].meta.continuation, true)
  assert.equal(calls[0].messages[1].content, packet)
  assert.equal(calls[0].meta.history.filter((m) => m.text === room.run.goal).length, 0)
})

test('known failures are classified without exposing diagnostics or assigning a replacement', async () => {
  for (const [code, status] of [
    ['rate', 'cooldown'],
    ['temporary', 'cooldown'],
    ['auth', 'error'],
    ['config', 'error'],
    ['unknown', 'ready'],
  ]) {
    const { room, members } = fixture()
    const start = Date.now()
    const { calls } = await invoke(room, () => {
      throw failure(code, { retryAfterMs: 9000, partial: '未交付' })
    })
    assert.equal(calls.length, 1)
    assert.equal(room.run.status, 'blocked')
    assert.equal(room.run.errorCode, code)
    assert.equal(room.run.partial, '未交付')
    assert.equal(members[0].status, status)
    if (status === 'cooldown') assert.ok(members[0].cooldownUntil >= start + 9000)
    assert.doesNotMatch(room.run.error, /provider-private-debug/)
    assert.equal(room.handoffs.length, 0)
  }
})

test('limit, disabled owner and missing authorization block before a provider is contacted', async () => {
  for (const which of ['limit', 'disabled', 'missing']) {
    const { room, members } = fixture()
    if (which === 'limit') Object.assign(members[0], { used: 1, limit: 1 })
    if (which === 'disabled') members[0].enabled = false
    if (which === 'missing') room.agentIds = ['id1']
    const r = await invoke(room, () => '不应调用')
    assert.equal(r.calls.length, 0)
    assert.equal(room.run.status, 'blocked')
    assert.equal(room.run.errorCode, which === 'limit' ? 'limit' : 'disabled')
    assert.equal(room.ownerId, 'id0')
    assert.equal(room.handoffs.length, 0)
  }
})

test('an explicit stop can archive the visible fragment exactly once', async () => {
  const { room } = fixture()
  room.run.partial = '原始草稿\n  保留缩进。'
  const before = directContext(room)
  const draft = archiveDraft(room)
  assert.equal(draft.text, '原始草稿\n  保留缩进。')
  assert.equal(room.run.partial, '')
  assert.equal(archiveDraft(room), null)
  assert.equal(room.messages.filter((m) => m.kind === 'draft').length, 1)
  assert.equal(before, directContext(room))
})
