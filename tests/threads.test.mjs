import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { createApp } from '../server.mjs'

// Every request goes through the local HTTP API and the real database. Only
// the final model call is replaced. Never load a running workspace or its keys.
async function fixture(t, respond = (agent, req) => agent.name + ' 回复 ' + req.meta.goal) {
  const dir = mkdtempSync(join(tmpdir(), 'relayroom-threads-'))
  const calls = []
  const provider = async (agent, req) => {
    calls.push({
      id: agent.id,
      model: agent.model,
      purpose: req.purpose,
      meta: req.meta,
      input: req.messages[1].content,
      system: req.messages[0].content,
    })
    return respond(agent, req, calls.length)
  }
  const start = () => createApp({ dir, port: 0, provider })
  let server
  t.after(async () => {
    try {
      await server?.close()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
  server = await start()
  async function request(body, status = 200) {
    const response = await fetch(server.url + (body ? '/api/action' : '/api/state'), {
      signal: AbortSignal.timeout(5000),
      ...(body && {
        method: 'POST',
        headers: { origin: server.url, 'x-relayroom': '1', 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
    })
    const result = await response.json()
    assert.equal(
      response.status,
      status,
      (body?.action || 'state') + ' → ' + (result.error || response.status),
    )
    if (status >= 400) assert.ok(result.error)
    return result
  }
  const room = async (id) => (await request()).rooms.find((r) => r.id === id)
  const agent = async (id) => (await request()).agents.find((a) => a.id === id)
  async function wait(roomId, condition) {
    const deadline = Date.now() + 5000
    do {
      const current = await room(roomId)
      if (condition(current)) return current
      await delay(8)
    } while (Date.now() < deadline)
    const r = await room(roomId)
    assert.fail('Waiting for ' + roomId + ' at ' + [r.ownerId, r.run?.status, r.run?.errorCode].join('/'))
  }
  const finished = (id, runId) => wait(id, (r) => r.run?.status === 'done' && r.run.id === runId)
  const send = (roomId, ownerId, goal, status) => request({ action: 'send', roomId, ownerId, goal }, status)
  return {
    calls,
    request,
    wait,
    room,
    agent,
    send,
    finished,
    async create(id = 'xia', extra = {}) {
      return (await request({ action: 'direct-new', id, ...extra })).id
    },
    async answer(roomId, ownerId, goal) {
      const run = await send(roomId, ownerId, goal)
      assert.equal(run.queued, false)
      return finished(roomId, run.id)
    },
    async view(roomId, id) {
      return (await request({ action: 'direct-view', roomId, id })).context
    },
    async restart() {
      await server.close()
      server = undefined
      server = await start()
    },
    async makeModel(name) {
      return (
        await request({
          action: 'agent',
          provider: 'openai',
          baseUrl: 'http://127.0.0.1:1/v1',
          name,
          role: '校对',
          model: 'model-a',
          prompt: name + '内部设定',
        })
      ).id
    },
  }
}

const connection = (a) => a.connectionId || a.id
const transfer = (r, target) => ({
  action: 'direct-transfer',
  roomId: r.id,
  runId: r.run?.id || '',
  ownerId: r.ownerId,
  id: target.id,
  connection: connection(target),
})
const options = (room, backup) => ({
  action: 'direct-options',
  roomId: room.id,
  ownerId: room.ownerId,
  name: room.name,
  brief: room.brief,
  backupId: backup.id,
  connection: connection(backup),
})
const error = (code, partial = '') => Object.assign(Error('private upstream diagnostics'), { code, partial })
async function interrupted(req, text) {
  req.onDelta(text)
  await once(req.signal, 'abort')
  throw error('aborted')
}

test('direct threads retain consecutive turns and isolate even the same agent across rooms', async (t) => {
  const api = await fixture(t)
  const one = await api.create('xia', { brief: '本线程专属要求' })
  const two = await api.create('xia')
  assert.notEqual(one, two)
  const empty = await api.room(one)
  assert.equal(empty.kind, 'direct')
  assert.deepEqual(empty.agentIds, ['xia'])
  assert.equal(empty.ownerId, 'xia')
  assert.deepEqual(empty.messages, [])
  await api.request(transfer(empty, await api.agent('lu')), 400)
  await api.send(one, 'lu', '发给错误负责人', 400)
  await api.request({ action: 'direct-view', roomId: 'studio' }, 400)
  await api.request(
    { action: 'room', id: one, name: '不应改成群聊', agentIds: ['xia'], managerId: 'xia' },
    400,
  )

  const first = await api.answer(one, 'xia', '甲方案第一版')
  const second = await api.answer(one, 'xia', '再短两行')
  assert.equal(first.name, second.name)
  assert.deepEqual(
    second.messages.map((m) => m.role),
    ['user', 'agent', 'user', 'agent'],
  )
  assert.deepEqual(second.tasks, [])
  assert.equal(api.calls[1].meta.history[1].text, first.messages.at(-1).text)
  assert.match(api.calls[1].input, /本线程专属要求/)
  assert.match(api.calls[1].input, /夏禾 回复 甲方案第一版/)
  await api.answer(two, 'xia', '乙方案从头开始')
  assert.doesNotMatch(api.calls[2].input, /甲方案|再短两行|专属要求|时间管理工具/)
  const group = await api.request({
    action: 'send',
    roomId: 'studio',
    mode: 'chat',
    targetId: 'xia',
    goal: '群聊甲问题',
  })
  await api.finished('studio', group.id)
  assert.equal(api.calls[3].purpose, 'chat')
  assert.doesNotMatch(api.calls[3].input, /甲方案第一版|乙方案从头开始|专属要求/)
  assert.doesNotMatch(await api.view(one), /群聊甲问题|乙方案从头开始/)
})

test('explicit group import copies only completed targeted exchanges with this person', async (t) => {
  const api = await fixture(t)
  for (const [targetId, goal] of [
    ['xia', '可提取的定向问题'],
    ['lu', '另一人的定向问题'],
    ['', '全组通用问题'],
  ]) {
    const run = await api.request({ action: 'send', mode: 'chat', roomId: 'studio', targetId, goal })
    await api.finished('studio', run.id)
  }
  const id = await api.create('xia', { importRoom: 'studio' })
  const saved = await api.room(id)
  assert.deepEqual(
    saved.messages.map((m) => m.text),
    ['可提取的定向问题', '夏禾 回复 可提取的定向问题'],
  )
  await api.answer(id, 'xia', '依据上文修改')
  assert.match(api.calls.at(-1).input, /可提取的定向问题/)
  assert.doesNotMatch(api.calls.at(-1).input, /时间管理工具|另一人的定向问题|全组通用问题/)
  await api.request({ action: 'direct-new', id: 'xia', importRoom: id }, 400)
})

test('quota waits for approval, then sends an intact long transcript and an unfinalized draft exactly once', async (t) => {
  const original = '首行☕\n' + '用户原文中间段'.repeat(1300) + '\n末行🌱'
  const answer = '开头【保留】' + '甲乙丙丁'.repeat(9000) + '末尾【保留】'
  const draft = '草稿第一段\n发到一半，请保留标点。'
  const api = await fixture(t, (a, req) => {
    if (a.id === 'xia' && req.meta.goal === original) return answer
    if (a.id === 'xia') {
      req.onDelta('草稿第一段')
      throw error('quota', draft)
    }
    return '接手后交付完毕'
  })
  const id = await api.create('xia', { brief: '只交付一页' })
  await api.answer(id, 'xia', original)
  const current = await api.send(id, 'xia', '再写一个短版')
  const stopped = await api.wait(id, (r) => r.run?.status === 'blocked')
  assert.equal(stopped.run.errorCode, 'quota')
  assert.equal(stopped.run.partial, draft)
  assert.equal(stopped.ownerId, 'xia')
  assert.equal(stopped.handoffs.length, 0)
  assert.equal((await api.agent('xia')).status, 'exhausted')
  assert.equal(api.calls.length, 2)
  assert.ok((await api.view(id)).includes(draft))
  await api.request({ action: 'note', roomId: id, ownerId: 'xia', runId: current.id, text: '不加折扣' })
  await api.restart()
  assert.equal(api.calls.length, 2)

  const choice = transfer(stopped, await api.agent('lu'))
  await api.request({ ...choice, runId: 'old-run' }, 400)
  await api.request({ ...choice, connection: 'old-endpoint' }, 400)
  await api.request(choice)
  await api.request(choice, 400)
  const delivered = await api.finished(id, current.id)
  assert.deepEqual(
    api.calls.map((c) => c.id),
    ['xia', 'xia', 'lu'],
  )
  const handoff = delivered.handoffs[0]
  assert.equal(handoff.code, 'quota')
  assert.equal(delivered.handoffs.length, 1)
  const received = api.calls[2]
  assert.equal(received.purpose, 'direct')
  assert.equal(received.meta.draft, draft)
  assert.equal(received.meta.handoffFrom, '夏禾')
  assert.doesNotMatch(received.input, /private upstream diagnostics/)
  for (const fragment of [original, answer, draft, '再写一个短版', '只交付一页', '不加折扣']) {
    assert.equal(
      received.input.split(fragment).length,
      2,
      'missing or duplicated ' + fragment.substring(0, 16),
    )
  }
  assert.equal(delivered.messages.filter((m) => m.kind === 'draft').length, 1)
  assert.equal(delivered.messages.find((m) => m.kind === 'draft').agentId, 'xia')
  assert.equal(await api.view(id, handoff.id), received.input)
  await api.send(id, 'xia', '原负责人不能再接收', 400)
  await api.answer(id, 'lu', '接手后的新要求')
  assert.match(api.calls.at(-1).input, /接手后交付完毕/)
  await api.request({
    action: 'direct-options',
    roomId: id,
    ownerId: 'lu',
    name: '新名称',
    brief: '改成两页',
  })
  await api.restart()
  assert.match(await api.view(id), /改成两页/)
  assert.equal(await api.view(id, handoff.id), received.input)
  await api.request({ action: 'direct-view', roomId: id, id: 'missing' }, 400)
})

for (const state of ['paused', 'running', 'done']) {
  test(
    'manual switch from ' + state + ' never replays a user command or accepts stale approvals',
    async (t) => {
      const api = await fixture(t, (a, req) => {
        if (a.id === 'xia' && state !== 'done') return interrupted(req, '首位成员尚未写完')
        return a.id === 'xia' ? '已核定的时间' : '接续完成'
      })
      const id = await api.create()
      const first = await api.send(id, 'xia', '核对活动时间')
      if (state === 'done') await api.finished(id, first.id)
      else await api.wait(id, (r) => r.run?.partial === '首位成员尚未写完')
      if (state === 'paused') await api.request({ action: 'pause', roomId: id, runId: first.id })
      const before = await api.room(id)
      assert.equal(before.run.status, state)
      const change = transfer(before, await api.agent('lu'))
      await api.request(change)
      const after = await api.wait(id, (r) => r.run.status === 'done' && r.ownerId === 'lu')
      await api.request(change, 400)
      assert.equal(after.messages.filter((m) => m.role === 'user').length, 1)
      assert.equal(after.handoffs.length, 1)
      assert.deepEqual(
        api.calls.map((r) => r.id),
        ['xia', 'lu'],
      )
      assert.equal(await api.view(id, after.handoffs[0].id), api.calls[1].input)
      if (state === 'done') {
        assert.notEqual(after.run.id, first.id)
        assert.equal(after.run.continuation, true)
        assert.equal(after.handoffs[0].code, 'continue')
        assert.match(api.calls[1].input, /已核定的时间/)
      } else {
        assert.equal(after.run.id, first.id)
        assert.equal(after.handoffs[0].code, 'manual')
        assert.equal(api.calls[1].meta.draft, '首位成员尚未写完')
      }
    },
  )
}

test('a running direct conversation restarts paused, then transfers its draft and consumes its queue FIFO', async (t) => {
  const api = await fixture(t, (a, req) =>
    a.id === 'xia' ? interrupted(req, '重启前内容') : '已完成 ' + req.meta.goal,
  )
  const id = await api.create()
  const first = await api.send(id, 'xia', '第一项')
  await api.wait(id, (r) => r.run?.partial === '重启前内容')
  const second = await api.send(id, 'xia', '第二项')
  const drop = await api.send(id, 'xia', '不执行这项')
  const last = await api.send(id, 'xia', '第三项')
  assert.ok(second.queued && drop.queued && last.queued)
  await api.request({ action: 'dequeue', roomId: id, id: drop.id })
  await api.restart()
  const saved = await api.room(id)
  assert.equal(saved.run.id, first.id)
  assert.equal(saved.run.status, 'paused')
  assert.equal(saved.run.partial, '重启前内容')
  assert.deepEqual(
    saved.queue.map((q) => q.id),
    [second.id, last.id],
  )
  assert.equal(api.calls.length, 1)
  await api.request(transfer(saved, await api.agent('lu')))
  const result = await api.finished(id, last.id)
  assert.deepEqual(
    api.calls.map((r) => [r.id, r.meta.goal]),
    [
      ['xia', '第一项'],
      ['lu', '第一项'],
      ['lu', '第二项'],
      ['lu', '第三项'],
    ],
  )
  assert.equal(api.calls[1].meta.draft, '重启前内容')
  assert.doesNotMatch(api.calls[1].input, /第二项|第三项|不执行这项/)
  assert.match(api.calls[3].input, /已完成 第二项/)
  assert.equal(result.queue.length, 0)
  assert.doesNotMatch(await api.view(id), /不执行这项/)
})

test('an authorized quota handoff is one-use, survives restart and never cascades', async (t) => {
  const api = await fixture(t, (agent, req) => {
    if (agent.id === 'xia') {
      req.onDelta('首位草稿')
      throw error('quota')
    }
    if (req.meta.goal === '第二次耗尽') throw error('quota', '第二位草稿')
    return '第二位完成'
  })
  const id = await api.create()
  const room = await api.room(id)
  const backup = await api.agent('lu')
  const consent = options(room, backup)
  await api.request({ ...consent, connection: 'wrong-endpoint' }, 400)
  await api.request({ ...consent, backupId: 'xia', connection: 'xia' }, 400)
  await api.request(consent)
  await api.restart()
  const result = await api.answer(id, 'xia', '第一次耗尽')
  assert.equal(result.ownerId, 'lu')
  assert.equal(result.backupId, '')
  assert.equal(result.backupConnection, '')
  assert.equal(result.handoffs.length, 1)
  assert.equal(result.handoffs[0].code, 'quota')
  assert.equal(api.calls[1].meta.draft, '首位草稿')
  assert.equal(await api.view(id, result.handoffs[0].id), api.calls[1].input)
  await api.request(consent, 400)
  await api.request({ action: 'reset', id: 'xia' })
  await api.send(id, 'lu', '第二次耗尽')
  const blocked = await api.wait(id, (r) => r.run.status === 'blocked')
  assert.equal(blocked.ownerId, 'lu')
  assert.equal(blocked.run.partial, '第二位草稿')
  assert.equal(blocked.handoffs.length, 1)
  assert.deepEqual(
    api.calls.map((r) => r.id),
    ['xia', 'lu', 'lu'],
  )
})

test('the local call ceiling hands off before another model request, preserving the completed answer', async (t) => {
  const api = await fixture(t)
  await api.request({ ...(await api.agent('xia')), action: 'agent', limit: 1 })
  const id = await api.create()
  await api.request(options(await api.room(id), await api.agent('lu')))
  await api.answer(id, 'xia', '第一次调用')
  const run = await api.send(id, 'xia', '超出本地限制')
  const room = await api.wait(id, (r) => r.run.id === run.id && ['done', 'blocked'].includes(r.run.status))
  assert.equal(room.run.status, 'done')
  assert.equal(room.ownerId, 'lu')
  assert.equal(room.handoffs[0].code, 'limit')
  assert.equal(room.backupId, '')
  assert.match(api.calls.at(-1).input, /夏禾 回复 第一次调用/)
  assert.deepEqual(
    api.calls.map((c) => c.id),
    ['xia', 'lu'],
  )
  assert.equal((await api.agent('xia')).used, 1)
})

test('context rejection does not silently remove history, switch providers, or disable an agent elsewhere', async (t) => {
  const api = await fixture(t, (a, req) => {
    if (req.meta.goal === '超长请求') throw error('context')
    return '普通回复'
  })
  const id = await api.create()
  await api.request(options(await api.room(id), await api.agent('lu')))
  await api.answer(id, 'xia', '保留最早的指令')
  await api.send(id, 'xia', '超长请求')
  const blocked = await api.wait(id, (r) => r.run.status === 'blocked')
  assert.equal(blocked.run.errorCode, 'context')
  assert.equal(blocked.ownerId, 'xia')
  assert.equal(blocked.handoffs.length, 0)
  assert.equal((await api.agent('xia')).status, 'ready')
  assert.match(await api.view(id), /保留最早的指令/)
  const other = await api.create()
  await api.answer(other, 'xia', '另一个短问题')
  assert.deepEqual(
    api.calls.map((c) => c.id),
    ['xia', 'xia', 'xia'],
  )
  assert.doesNotMatch(api.calls.at(-1).input, /超长请求|保留最早的指令/)
})

test('a replaced model must receive new per-thread authorization before seeing prior messages', async (t) => {
  const api = await fixture(t)
  const owner = await api.makeModel('本地甲')
  const initial = await api.agent(owner)
  const id = await api.create(owner, { connection: connection(initial) })
  const otherId = await api.create(owner, { connection: connection(initial) })
  await api.answer(id, owner, '仅在甲窗口可见')
  await api.answer(otherId, owner, '仅在乙窗口可见')
  const authorization = {
    action: 'direct-authorize',
    roomId: id,
    ownerId: owner,
    connection: connection(initial),
  }
  await api.request({ ...initial, action: 'agent', model: 'model-b' })
  const next = await api.agent(owner)
  assert.notEqual(connection(next), connection(initial))
  await api.send(id, owner, '还没有批准', 400)
  await api.request(authorization, 400)
  assert.equal(api.calls.length, 2)
  await api.request({ ...authorization, connection: connection(next) })
  await api.restart()
  await api.answer(id, owner, '批准后继续')
  await api.send(otherId, owner, '另一个窗口没有批准', 400)
  assert.equal(api.calls.length, 3)
  assert.equal(api.calls.at(-1).model, 'model-b')
  assert.match(api.calls.at(-1).input, /仅在甲窗口可见/)
  assert.doesNotMatch(api.calls.at(-1).input, /乙窗口|还没有批准/)
})

test('a changed receiver cannot inherit prior approval or receive a transcript until freshly selected', async (t) => {
  const api = await fixture(t, (agent) => {
    if (agent.name === '模型甲') throw error('quota', '甲的进度')
    return '乙的结果'
  })
  const owner = await api.makeModel('模型甲')
  const next = await api.makeModel('模型乙')
  const id = await api.create(owner, { connection: connection(await api.agent(owner)) })
  const selected = await api.agent(next)
  const consent = options(await api.room(id), selected)
  await api.request(consent)
  await api.request({ ...selected, action: 'agent', baseUrl: 'http://127.0.0.1:2/v1' })
  const changed = await api.agent(next)
  assert.notEqual(connection(changed), connection(selected))
  await api.request(consent, 400)
  const run = await api.send(id, owner, '甲的私聊内容')
  const blocked = await api.wait(id, (r) => r.run.status === 'blocked')
  assert.equal(blocked.ownerId, owner)
  assert.equal(blocked.handoffs.length, 0)
  await api.request(transfer(blocked, selected), 400)
  await api.request(transfer(blocked, await api.agent('lu')), 400)
  assert.equal(api.calls.length, 1)
  await api.request(transfer(blocked, changed))
  const result = await api.finished(id, run.id)
  assert.equal(result.ownerId, next)
  assert.equal(result.ownerConnection, connection(changed))
  assert.equal(api.calls.length, 2)
  assert.match(api.calls[1].system, /模型乙内部设定/)
  assert.doesNotMatch(
    api.calls[1].input,
    /模型甲内部设定|模型乙内部设定|private upstream diagnostics|127\.0\.0\.1/,
  )
  assert.match(api.calls[1].input, /甲的私聊内容/)
  assert.match(api.calls[1].input, /甲的进度/)
})

test('two simultaneous switches cannot deliver private text twice while the original stream is stopping', async (t) => {
  const stopping = Promise.withResolvers()
  const release = Promise.withResolvers()
  const api = await fixture(t, async (a, req) => {
    if (a.id !== 'xia') return '唯一接手回复'
    req.onDelta('暂停中的草稿')
    await once(req.signal, 'abort')
    stopping.resolve()
    await release.promise
    throw error('aborted')
  })
  const id = await api.create()
  const run = await api.send(id, 'xia', '只允许交给一位后继者')
  const live = await api.wait(id, (r) => r.run.partial === '暂停中的草稿')
  const change = transfer(live, await api.agent('lu'))
  const other = transfer(live, await api.agent('qiao'))
  const pending = api.request(change)
  try {
    const first = await Promise.race([
      stopping.promise.then(() => 'stopping'),
      pending.then(() => 'finished'),
      delay(2500, 'timeout', { ref: false }),
    ])
    assert.equal(first, 'stopping')
    await api.request(change, 400)
    await api.request(other, 400)
    await api.send(id, 'xia', '过期的并发指令', 400)
    assert.equal(api.calls.length, 1)
  } finally {
    release.resolve()
  }
  await pending
  const result = await api.finished(id, run.id)
  assert.equal(result.handoffs.length, 1)
  assert.deepEqual(
    api.calls.map((r) => r.id),
    ['xia', 'lu'],
  )
  assert.equal(api.calls[1].meta.draft, '暂停中的草稿')
  assert.doesNotMatch(await api.view(id), /过期的并发指令/)
})

test('the tutorial simulates one interruption without consuming credits or changing other rooms', async (t) => {
  const sample = '这是一次可控的本地演示草稿。'.repeat(5)
  const api = await fixture(t, (a, req) => {
    req.onDelta(sample)
    return '完成演示'
  })
  const initial = await api.request()
  const { id } = await api.request({ action: 'direct-demo' })
  const stopped = await api.wait(id, (r) => r.run.status === 'blocked')
  assert.equal(stopped.run.errorCode, 'quota')
  assert.equal(stopped.run.partial, sample)
  assert.equal(stopped.handoffs.length, 0)
  assert.deepEqual((await api.request()).agents, initial.agents)
  const target = initial.agents.find((a) => a.id !== stopped.ownerId)
  await api.request(transfer(stopped, target))
  const complete = await api.finished(id, stopped.run.id)
  assert.equal(complete.ownerId, target.id)
  assert.equal(complete.messages.at(-1).text, '完成演示')
  assert.equal(api.calls[1].meta.draft, sample)
  const after = await api.request()
  assert.deepEqual(after.agents, initial.agents)
  assert.deepEqual(
    after.rooms.filter((r) => r.id !== id),
    initial.rooms,
  )
})

test('handoff preserves code indentation and puts the new correction after the failed draft', async (t) => {
  const api = await fixture(t, (agent) => {
    if (agent.id === 'xia') throw error('quota', '    print("草稿")\n')
    return '已完成修改'
  })
  const id = await api.create()
  const goal = '    def original():\n        pass\n'
  const note = '\t请在函数内输出结果。\n'
  await api.send(id, 'xia', goal)
  const r = await api.wait(id, (r) => r.run?.status === 'blocked')
  await api.request({ action: 'note', ownerId: 'xia', roomId: id, runId: r.run.id, text: note })
  const snapshot = await api.view(id)
  assert.ok(snapshot.includes(goal))
  assert.ok(snapshot.includes(note))
  const draft = '    print("草稿")\n'
  assert.ok(snapshot.indexOf(draft) > snapshot.indexOf(goal))
  assert.ok(snapshot.indexOf(draft) < snapshot.indexOf(note))
  await api.request(transfer(r, await api.agent('lu')))
  await api.finished(id, r.run.id)
  const input = api.calls[1]
  assert.equal(input.meta.draft, draft)
  assert.deepEqual(
    input.meta.history.slice(0, 3).map((x) => x.text),
    [goal, draft, note],
  )
  assert.equal(input.input.split(note).length, 2)
})

test('private creation and automatic backup require the same connection selected in the UI', async (t) => {
  const api = await fixture(t)
  const id = await api.makeModel('本地私聊')
  const other = await api.makeModel('备用模型')
  const first = await api.agent(id)
  const original = { action: 'direct-new', id, connection: connection(first) }
  await api.request({ ...first, action: 'agent', model: 'new-model' })
  await api.request(original, 400)
  await api.request({ action: 'direct-new', id }, 400)
  const tid = await api.create(id, { connection: connection(await api.agent(id)) })
  const opts = options(await api.room(tid), await api.agent(other))
  await api.request({ ...opts, connection: undefined }, 400)
  await api.request({ ...opts, ownerId: undefined }, 400)
  assert.equal((await api.room(tid)).backupId, '')
  await api.request(opts)
  assert.equal((await api.room(tid)).backupId, other)
  assert.equal(api.calls.length, 0)
})

test('tutorial works after an earlier group simulation exhausted the first member', async (t) => {
  const api = await fixture(t, (agent, req) => {
    if (req.meta.goal === '用尽') throw error('quota')
    req.onDelta('海报中断处'.repeat(10))
    return '模拟交付'
  })
  const first = await api.create()
  await api.send(first, 'xia', '用尽')
  await api.wait(first, (r) => r.run.status === 'blocked')
  const before = await api.agent('xia')
  assert.equal(before.status, 'exhausted')
  const { id } = await api.request({ action: 'direct-demo' })
  const sample = await api.wait(id, (r) => r.run.status === 'blocked')
  assert.equal(sample.ownerId, 'xia')
  assert.equal(sample.run.errorCode, 'quota')
  assert.ok(sample.run.partial)
  await api.request(transfer(sample, await api.agent('lu')))
  await api.finished(id, sample.run.id)
  assert.deepEqual(await api.agent('xia'), before)
  assert.equal((await api.room(first)).run.status, 'blocked')
})
