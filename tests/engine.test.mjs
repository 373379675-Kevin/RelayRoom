import test from 'node:test'
import assert from 'node:assert/strict'
import { runRoom } from '../lib/engine.mjs'

const fixture = (mode = 'project', targetId = '') => ({
  id: 'launch',
  name: '试用计划',
  brief: '真实访谈需得到同意',
  managerId: 'm',
  agentIds: ['m', 'a', 'b', 'x'],
  agents: ['a', 'b', 'm', 'x', 'z'].map((id) => ({
    id,
    name: id.toUpperCase(),
    role: id === 'm' ? '经理' : '成员',
    prompt: 'PRIVATE-' + id,
    apiKey: 'api-key-' + id,
    enabled: id !== 'x',
    status: 'ready',
    cooldownUntil: 0,
  })),
  run: {
    id: 'r1',
    mode,
    goal: '准备试用',
    targetId,
    createdAt: Date.now(),
    status: 'queued',
    notes: '限三天',
  },
  tasks: [{ id: 'older', title: '已归档', runId: 'r0', status: 'done', result: 'ARCHIVED' }],
  messages: [
    { id: 'q0', runId: 'r0', role: 'user', text: '对象限大学生' },
    { id: 'q1', runId: 'r1', role: 'user', text: '准备试用' },
  ],
  handoffs: [],
})
const plan = (...agents) =>
  JSON.stringify({
    message: '按顺序完成，最后我来验收。',
    tasks: agents.map((id, i) => ({ title: '第' + i + '项', detail: '第' + i + '项细节', agentId: id })),
  })
const accepted = JSON.stringify({ message: '已核对所有成果，建议从学校开始。' })
const fault = (code, extras) =>
  Object.assign(new Error('Private diagnostic: must not appear in project history'), { code }, extras)
const worker = (room, id) => room.agents.find((a) => a.id === id)

// All assertions about the model requests are made outside the injected call,
// so a provider exception cannot hide an assertion failure.
function harness(room, fn, signal) {
  const calls = []
  const snapshots = []
  const io = {
    signal,
    save: () => snapshots.push(structuredClone(room)),
    call: async (agent, req) => {
      calls.push({
        who: agent.id,
        phase: req.purpose,
        text: req.messages[1].content,
        system: req.messages[0].content,
        meta: structuredClone(req.meta),
      })
      return fn(agent.id, req)
    },
  }
  const run = () => runRoom(room, io)
  return { run, calls, snapshots }
}

test('quota handoff preserves drafts, earlier results and updated user notes in an audited snapshot', async () => {
  const room = fixture()
  const h = harness(room, (id, { purpose, meta, onDelta }) => {
    if (purpose === 'plan') return '```json\n' + plan('a', 'a') + '\n```'
    if (purpose === 'review') return accepted
    if (meta.task.title === '第0项') return '团队已敲定地点'
    if (id === 'a') {
      room.run.notes += '，只要两个场次'
      onDelta('每场 4 人')
      throw fault('quota', { partial: '每场 4 人，校内招募' })
    }
    return '周一和周三，每场 4 人'
  })
  await h.run()
  assert.equal(room.run.status, 'done')
  assert.deepEqual(
    h.calls.map((c) => c.who),
    ['m', 'a', 'a', 'b', 'm'],
  )
  assert.equal(worker(room, 'a').status, 'exhausted')
  const [handoff] = room.handoffs
  assert.equal(handoff.from, 'a')
  assert.equal(handoff.to, 'b')
  assert.equal(handoff.code, 'quota')
  assert.equal(handoff.context, h.calls[3].text)
  for (const s of [
    '每场 4 人，校内招募',
    '团队已敲定地点',
    '只要两个场次',
    '真实访谈需得到同意',
    '对象限大学生',
    '第1项细节',
  ]) {
    assert.ok(handoff.context.includes(s), s)
  }
  assert.doesNotMatch(handoff.context, /ARCHIVED|PRIVATE|api-key|Private diagnostic/)
  assert.doesNotMatch(JSON.stringify(h.calls[3]), /PRIVATE-a|PRIVATE-m|PRIVATE-z|api-key|Private diagnostic/)
  assert.equal(room.messages.find((m) => m.kind === 'handoff').handoffId, handoff.id)
  assert.deepEqual(
    room.tasks.slice(1).map((t) => [t.originalAgentId, t.agentId, t.status]),
    [
      ['a', 'a', 'done'],
      ['a', 'b', 'done'],
    ],
  )
  assert.ok(h.snapshots.some((s) => s.run.partial === '每场 4 人' && s.run.activeId === 'a'))
  assert.equal(room.run.partial, '')
  assert.match(h.calls.at(-1).text, /周一和周三/)
  await h.run()
  assert.equal(h.calls.length, 5)
})

test('exhausting all members blocks exactly once per retry and resumes only the unfinished task', async () => {
  let room = fixture()
  const first = harness(room, (id, { purpose, meta }) => {
    if (purpose === 'plan') return plan('a', 'a')
    if (meta.task.title === '第0项') return '第一次成果'
    throw fault('quota', { partial: id + ' 的草案' })
  })
  await first.run()
  assert.equal(room.run.status, 'blocked')
  assert.equal(room.run.stage, 'work')
  assert.equal(room.tasks[1].status, 'done')
  assert.equal(room.tasks[2].status, 'blocked')
  assert.deepEqual(
    first.calls.map((c) => c.who),
    ['m', 'a', 'a', 'b', 'm'],
  )
  assert.equal(room.run.partial, 'm 的草案')
  room = JSON.parse(JSON.stringify(room))
  worker(room, 'b').status = 'ready'
  const retry = harness(room, (_, req) => (req.purpose === 'work' ? '补全后' : accepted))
  await retry.run()
  assert.equal(room.run.status, 'done')
  assert.deepEqual(
    retry.calls.map((c) => c.phase),
    ['work', 'review'],
  )
  assert.equal(retry.calls[0].meta.task.title, '第1项')
  assert.match(retry.calls[0].text, /第一次成果/)
  assert.match(retry.calls[0].text, /m 的草案/)
  assert.equal(room.messages.filter((m) => m.kind === 'plan').length, 1)
  assert.equal(room.tasks[1].result, '第一次成果')
  assert.equal(room.tasks[2].result, '补全后')
  assert.ok(room.messages.at(-1).actingManager)
})

test('manager can request one specific rework and receives a complete second review', async () => {
  const room = fixture()
  let reviews = 0
  const h = harness(room, (_, { purpose, meta }) => {
    if (purpose === 'plan') return plan('a', 'b')
    if (purpose === 'review')
      return ++reviews === 1
        ? JSON.stringify({ message: '注明地点', redoTaskId: meta.tasks[0].id })
        : accepted
    return meta.task.revision ? '校内食堂' : '原始稿'
  })
  await h.run()
  assert.equal(room.run.status, 'done')
  assert.deepEqual(
    h.calls.map((c) => c.who),
    ['m', 'a', 'b', 'm', 'a', 'm'],
  )
  assert.equal(h.calls[5].meta.tasks[0].result, '校内食堂')
  assert.match(h.calls[4].text, /注明地点/)
  assert.match(h.calls[4].text, /上一版：原始稿/)
  assert.equal(room.tasks[1].previousResult, '原始稿')
  assert.equal(room.tasks[1].revision, 1)
  assert.equal(room.tasks[2].revision, 0)
  assert.equal(room.messages.filter((m) => m.kind === 'work' && m.taskId === room.tasks[1].id).length, 2)
})

test('a second rework request cannot run unbounded or silently claim approval', async () => {
  const room = fixture()
  const h = harness(room, (_, { purpose, meta }) => {
    if (purpose === 'plan') return plan('a')
    if (purpose === 'review') return JSON.stringify({ message: '再改', redoTaskId: meta.tasks[0].id })
    return '成果'
  })
  await h.run()
  assert.equal(room.run.status, 'blocked')
  assert.equal(room.run.errorCode, 'review')
  assert.equal(h.calls.length, 5)
  assert.equal(room.tasks[1].status, 'done')
})

test('rate-limited manager is temporarily represented and no unrelated or disabled agent runs', async () => {
  const room = fixture()
  const now = Date.now()
  const h = harness(room, (id, { purpose }) => {
    if (id === 'm') throw fault('rate', { retryAfterMs: 90_000 })
    if (purpose === 'plan') return plan('b')
    return purpose === 'work' ? '成果' : accepted
  })
  await h.run()
  assert.equal(room.run.status, 'done')
  assert.deepEqual(
    h.calls.map((c) => c.who),
    ['m', 'a', 'b', 'a'],
  )
  assert.ok(worker(room, 'm').cooldownUntil >= now + 90_000)
  assert.equal(worker(room, 'm').status, 'cooldown')
  assert.match(h.calls[1].system, /临时代理项目经理/)
  assert.equal(h.calls[1].meta.managerId, 'm')
  assert.deepEqual(
    h.calls[1].meta.team.map((a) => a.id),
    ['a', 'b'],
  )
  assert.equal(room.handoffs[0].code, 'rate')
  assert.equal(room.messages.filter((m) => m.actingManager).length, 2)
})

test('failed or non-member plans never dispatch partially valid work', async () => {
  for (const raw of [
    'not a plan',
    '{}',
    plan(),
    plan('a', 'z'),
    plan('a', 'x'),
    plan(...Array(17).fill('a')),
  ]) {
    const room = fixture()
    const h = harness(room, () => raw)
    await h.run()
    assert.equal(room.run.status, 'blocked')
    assert.equal(room.run.errorCode, 'format')
    assert.equal(h.calls.length, 1)
    assert.equal(room.tasks.length, 1)
    assert.equal(room.run.partial, raw)
  }
})

test('a paused stream resumes from its visible draft without saving a late answer', async () => {
  const room = fixture()
  const ac = new AbortController()
  const first = harness(
    room,
    (_, req) => {
      if (req.purpose === 'plan') return plan('a')
      req.onDelta('中断前的内容')
      room.run.status = 'paused'
      ac.abort()
      req.onDelta('不应保存')
      return '不应提交'
    },
    ac.signal,
  )
  await first.run()
  assert.equal(room.run.status, 'paused')
  assert.equal(room.run.partial, '中断前的内容')
  assert.equal(room.messages.filter((m) => m.kind === 'work').length, 0)
  const retry = harness(room, (_, req) => (req.purpose === 'work' ? '恢复后' : accepted))
  await retry.run()
  assert.match(retry.calls[0].text, /中断前的内容/)
  assert.equal(room.run.status, 'done')
  assert.equal(room.tasks.length, 2)
  assert.equal(room.tasks[1].result, '恢复后')
})

test('direct chat never addresses a disabled member or agent outside the room', async () => {
  for (const target of ['a', 'z', 'x']) {
    const room = fixture('chat', target)
    const h = harness(room, () => '你好')
    await h.run()
    assert.equal(h.calls.length, target === 'a' ? 1 : 0)
    assert.equal(room.run.status, target === 'a' ? 'done' : 'blocked')
    assert.equal(room.tasks.length, 1)
  }
})

test('roundtable participants see previous replies and a relief speaker replies only once', async () => {
  const room = fixture('chat')
  const h = harness(room, (id) => {
    if (id === 'm') throw fault('quota', { partial: '再次确认地点' })
    return id + ' 先听大家意见'
  })
  await h.run()
  assert.equal(room.run.status, 'done')
  assert.deepEqual(
    h.calls.map((c) => c.who),
    ['m', 'a', 'b'],
  )
  assert.deepEqual(room.run.spoken, ['a', 'b'])
  assert.match(h.calls[1].text, /再次确认地点/)
  assert.match(h.calls[2].text, /a 先听大家意见/)
  assert.equal(h.calls[1].meta.previousSpeaker, undefined)
  assert.deepEqual(h.calls[2].meta.previousSpeaker, { name: 'A', role: '成员' })
  assert.equal(room.handoffs.length, 1)
})

test('expired cooldown becomes eligible again and stale AbortController never starts a run', async () => {
  const room = fixture('chat', 'a')
  Object.assign(worker(room, 'a'), { status: 'cooldown', cooldownUntil: Date.now() - 1 })
  const stale = harness(room, () => '不应调用', AbortSignal.abort())
  await stale.run()
  assert.equal(stale.calls.length, 0)
  assert.equal(room.run.status, 'queued')
  const active = harness(room, () => '恢复')
  await active.run()
  assert.equal(active.calls[0].who, 'a')
  assert.equal(worker(room, 'a').status, 'ready')
})

test('history and handoff drafts are bounded; unrelated credentials and provider errors are absent', async () => {
  const room = fixture('chat', 'a')
  for (let i = 0; i < 50; i++) room.messages.push({ role: 'user', text: '内容'.repeat(8000) })
  const h = harness(room, (id) => {
    if (id === 'a') throw fault('auth', { partial: '稿'.repeat(90_000) })
    return '已继续'
  })
  await h.run()
  assert.equal(room.run.status, 'done')
  assert.equal(worker(room, 'a').status, 'error')
  assert.ok(room.handoffs[0].context.length < 9000)
  assert.match(room.handoffs[0].context, /已节选/)
  assert.doesNotMatch(
    JSON.stringify([...room.handoffs, ...room.messages]),
    /api-key|PRIVATE|Private diagnostic/,
  )
})

test('retiring a manager while a malformed plan is blocked redirects the retry and preserves progress', async () => {
  const room = fixture()
  const bad = harness(room, () => '上一任返回的非 JSON 计划')
  await bad.run()
  assert.equal(room.run.errorCode, 'format')
  room.managerId = 'b'
  const retry = harness(room, (_, req) => {
    if (req.purpose === 'plan') return plan('a')
    if (req.purpose === 'review') return accepted
    return '工作完成'
  })
  await retry.run()
  assert.equal(room.run.status, 'done')
  assert.equal(room.handoffs[0].code, 'reassigned')
  assert.deepEqual(
    retry.calls.map((c) => c.who),
    ['b', 'a', 'b'],
  )
  assert.match(retry.calls[0].text, /上一任返回的非 JSON 计划/)
  assert.equal(room.tasks.length, 2)
})

test('paused review goes to the newly appointed manager without repeating work', async () => {
  const room = fixture()
  const ctl = new AbortController()
  const first = harness(
    room,
    (_, req) => {
      if (req.purpose === 'plan') return plan('a')
      if (req.purpose === 'work') return '初次提交'
      req.onDelta('审批至第二段')
      ctl.abort()
      throw fault('aborted')
    },
    ctl.signal,
  )
  await first.run()
  room.run.status = 'paused'
  room.managerId = 'b'
  const retry = harness(room, () => accepted)
  await retry.run()
  assert.equal(room.run.status, 'done')
  assert.deepEqual(
    retry.calls.map((c) => c.who),
    ['b'],
  )
  assert.match(retry.calls[0].text, /审批至第二段/)
  assert.match(retry.calls[0].text, /初次提交/)
  assert.equal(room.handoffs[0].purpose, 'review')
})

test('an interrupted deputy continues representing a newly appointed manager', async () => {
  const room = fixture()
  worker(room, 'm').status = 'exhausted'
  const first = harness(room, () => '代理经理的错误格式')
  await first.run()
  assert.equal(room.run.status, 'blocked')
  room.managerId = 'b'
  const retry = harness(room, (_, req) =>
    req.purpose === 'plan' ? plan('a') : req.purpose === 'review' ? accepted : '完成',
  )
  await retry.run()
  assert.deepEqual(
    retry.calls.map((c) => c.who),
    ['a', 'a', 'b'],
  )
  assert.equal(room.run.status, 'done')
})

test('the last unavailable chat participant does not force a duplicate reply or block the queue', async () => {
  const room = fixture('chat')
  const h = harness(room, (id) => {
    if (id === 'b') throw fault('quota')
    return '我有一个问题'
  })
  await h.run()
  assert.equal(room.run.status, 'done')
  assert.equal(room.messages.at(-1).role, 'system')
  assert.deepEqual(
    h.calls.map((c) => c.who),
    ['m', 'a', 'b'],
  )
  assert.deepEqual(room.run.spoken, ['m', 'a'])
  assert.deepEqual(room.run.skipped, ['b'])
})

test('multiple failed speakers cannot make a successful relief speaker reply twice', async () => {
  const room = fixture('chat')
  const h = harness(room, (id) => {
    if (id !== 'b') throw fault('quota')
    return '我可以完成'
  })
  await h.run()
  assert.equal(room.run.status, 'done')
  assert.deepEqual(
    h.calls.map((c) => c.who),
    ['m', 'a', 'b'],
  )
  assert.deepEqual(room.run.spoken, ['b'])
})

test('directed chat without any available member remains resumable and streams incremental saves', async () => {
  const room = fixture('chat', 'b')
  for (const a of room.agents) a.status = 'exhausted'
  const first = harness(room, () => 'never')
  await first.run()
  assert.equal(first.calls.length, 0)
  assert.equal(room.run.status, 'blocked')
  worker(room, 'a').status = 'ready'
  const saves = []
  await runRoom(room, {
    save: (mode) => saves.push([mode, room.run.partial]),
    call: async (_, req) => {
      req.onDelta('保存')
      req.onDelta('增量')
      return '保存增量'
    },
  })
  assert.equal(room.run.status, 'done')
  assert.deepEqual(
    saves.filter(([mode]) => mode),
    [
      ['delta', '保存'],
      ['delta', '保存增量'],
    ],
  )
  assert.equal(room.messages.at(-1).agentId, 'a')
  assert.equal(room.handoffs[0].from, 'b')
})

test('supported input lengths preserve constraints in the middle of goals and appended notes', async () => {
  const room = fixture('chat', 'b')
  room.run.goal = '文'.repeat(5000) + '保留目标中间部分' + '文'.repeat(5000)
  room.run.notes = '注'.repeat(2400) + '保留补充中间部分' + '注'.repeat(2400)
  const h = harness(room, () => '已了解')
  await h.run()
  assert.match(h.calls[0].text, /保留目标中间部分/)
  assert.match(h.calls[0].text, /保留补充中间部分/)
})
