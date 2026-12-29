import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { createApp } from '../server.mjs'
import { invoke } from '../lib/providers.mjs'

// Every test owns a database, a local encryption key and a loopback port.
// No requests go to commercial model providers or a developer's running app.
async function workspace(t, provider) {
  const dir = mkdtempSync(join(tmpdir(), 'relayroom-test-'))
  const open = () => createApp({ port: 0, dir, provider })
  let server
  t.after(async () => {
    try {
      await server?.close()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
  server = await open()
  const request = (path, options = {}) =>
    fetch(server.url + path, {
      signal: AbortSignal.timeout(5000),
      ...options,
    })
  const post = async (body, status = 200) => {
    const response = await request('/api/action', {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json', 'x-relayroom': '1', origin: server.url },
    })
    const result = await response.json()
    assert.equal(response.status, status, body.action + ' → ' + (result.error || response.status))
    if (status >= 400) assert.ok(result.error)
    return result
  }
  const state = async () => {
    const res = await request('/api/state')
    assert.equal(res.status, 200)
    return res.json()
  }
  const room = async (id) => (await state()).rooms.find((r) => r.id === id)
  async function until(id, condition) {
    const deadline = Date.now() + 5000
    let r
    do {
      r = await room(id)
      if (condition(r)) return r
      await delay(8)
    } while (Date.now() < deadline)
    assert.fail(
      'Timed out awaiting ' + id + ' at ' + [r?.run?.stage, r?.run?.status, r?.run?.errorCode].join('/'),
    )
  }
  return {
    dir,
    request,
    post,
    state,
    room,
    until,
    async restart() {
      await server.close()
      server = undefined
      server = await open()
    },
    createRoom: async (name, agentIds, managerId = agentIds[0]) =>
      (await post({ action: 'room', name, agentIds, managerId })).id,
    send: (roomId, goal, extra = {}) => post({ action: 'send', roomId, goal, ...extra }),
    done: (roomId, id) => until(roomId, (r) => r.run?.id === id && r.run.status === 'done'),
  }
}

const immediateDemo = (agent, input) => invoke(agent, { ...input, demoMs: 0 })
const managerPlan = (...ids) =>
  JSON.stringify({
    message: '请按顺序交付',
    tasks: ids.map((agentId, i) => ({ agentId, title: '任务' + i, detail: '第' + i + '项要求' })),
  })
const review = JSON.stringify({ message: '已核对。' })
const actor = (state, id) => state.agents.find((a) => a.id === id)

test('HTTP routes serve the project and refuse malformed or cross-origin writes', async (t) => {
  const api = await workspace(t, immediateDemo)
  const home = await api.request('/')
  assert.equal(home.status, 200)
  assert.match(home.headers.get('content-type'), /text\/html/)
  assert.match(await home.text(), /RelayRoom/)
  const state = await api.request('/api/state')
  assert.equal(state.headers.get('cache-control'), 'no-store')
  const version = (await state.json()).version
  const body = JSON.stringify({ action: 'send', roomId: 'studio', goal: 'do not run' })
  const headers = { 'content-type': 'application/json', 'x-relayroom': '1' }
  const cases = [
    ['/api/action', { method: 'POST', body, headers: { 'content-type': 'application/json' } }, 403],
    [
      '/api/action',
      { method: 'POST', body, headers: { ...headers, origin: 'https://example.invalid' } },
      403,
    ],
    ['/api/action', { method: 'POST', body, headers: { ...headers, 'content-type': 'text/plain' } }, 403],
    ['/api/action', { method: 'POST', body: '{', headers }, 400],
    ['/api/state', { method: 'PUT' }, 405],
    ['/local.key', {}, 404],
    ['/rooms.sqlite', {}, 404],
    ['/lib/store.mjs', {}, 404],
  ]
  for (const [path, options, expected] of cases) {
    const response = await api.request(path, options)
    assert.equal(response.status, expected, path)
    assert.ok((await response.json()).error)
  }
  assert.equal((await api.state()).version, version)
})

test('validation rejects missing members, mixed projects, invalid limits and invalid input before scheduling', async (t) => {
  const api = await workspace(t, immediateDemo)
  const remote = {
    action: 'agent',
    name: '外部成员',
    role: '校对',
    model: 'mock',
    provider: 'openai',
    baseUrl: 'http://127.0.0.1:1/v1',
  }
  const { id } = await api.post(remote)
  const room = { action: 'room', name: '新项目', managerId: 'lin' }
  const send = { action: 'send', roomId: 'studio', mode: 'chat', goal: '试用' }
  const initial = await api.state()
  for (const body of [
    { ...remote, name: '新成员', baseUrl: 'http://example.invalid/v1' },
    { ...remote, name: '新成员', baseUrl: 'https://example.invalid/v1?key=abc' },
    { ...remote, name: '新成员', baseUrl: 'https://example.invalid/v1' },
    { ...remote, name: '新成员', limit: -1 },
    { ...remote, name: '新成员', limit: 1.5 },
    { ...remote, name: '新成员', apiKey: 'test\nexample' },
    { ...room, agentIds: ['lin', 'lin'] },
    { ...room, agentIds: ['xia'] },
    { ...room, agentIds: ['lin', id] },
    { ...room, agentIds: ['lin', 'not-registered'] },
    { ...send, targetId: id },
    { ...send, goal: '   ' },
    { ...send, goal: '字'.repeat(12001) },
    { action: 'remove', id: 'lin' },
    { action: 'resume', roomId: 'studio' },
    { action: 'unrecognized', roomId: 'studio' },
  ])
    await api.post(body, 400)
  assert.deepEqual(await api.state(), initial)
})

test('demo runs the real scheduler, emits SSE updates and hands off an unfinished answer exactly once', async (t) => {
  const api = await workspace(t, immediateDemo)
  const stream = await api.request('/api/events')
  assert.match(stream.headers.get('content-type'), /text\/event-stream/)
  const reader = stream.body.getReader()
  const event = async () => new TextDecoder().decode((await reader.read()).value)
  try {
    assert.match(await event(), /data: \d+\n\n/)
    const next = event()
    const { id } = await api.send('studio', '验证新功能', { simulate: true })
    assert.match(await next, /data: [1-9]\d*\n\n/)
    const room = await api.done('studio', id)
    const tasks = room.tasks.filter((task) => task.runId === id)
    const handoffs = room.handoffs.filter((h) => h.runId === id)
    assert.equal(handoffs.length, 1)
    const [h] = handoffs
    assert.equal(h.code, 'quota')
    assert.equal(h.from, 'xia')
    assert.equal(h.to, 'lu')
    assert.match(h.context, /验证新功能/)
    assert.match(h.context, /未完成的接力片段/)
    assert.match(h.context, /夏禾：.{12,}/)
    assert.equal(tasks.length, 3)
    assert.ok(tasks.every((task) => task.status === 'done' && task.result))
    assert.equal(tasks[0].id, h.taskId)
    assert.equal(tasks[0].originalAgentId, 'xia')
    assert.equal(tasks[0].agentId, 'lu')
    assert.equal(room.messages.at(-1).kind, 'review')
    assert.equal(room.messages.at(-1).agentId, 'lin')
    assert.equal(actor(await api.state(), 'xia').status, 'exhausted')
  } finally {
    await reader.cancel()
  }
})

test('a local limit prevents another provider call, can block all agents, and can be reset to resume', async (t) => {
  const calls = []
  const api = await workspace(t, async (agent) => {
    calls.push(agent.id)
    return '已答复'
  })
  for (const id of ['xia', 'lu']) {
    const agent = actor(await api.state(), id)
    await api.post({ ...agent, action: 'agent', limit: 1 })
  }
  const roomId = await api.createRoom('小组', ['xia', 'lu'])
  const message = () => api.send(roomId, '帮我看看', { mode: 'chat', targetId: 'xia' })
  await api.done(roomId, (await message()).id)
  const second = await api.done(roomId, (await message()).id)
  assert.equal(second.handoffs.at(-1).to, 'lu')
  const { id } = await message()
  const blocked = await api.until(roomId, (r) => r.run.id === id && r.run.status === 'blocked')
  assert.equal(blocked.run.errorCode, 'quota')
  assert.deepEqual(calls, ['xia', 'lu'])
  const state = await api.state()
  for (const who of ['xia', 'lu']) {
    assert.equal(actor(state, who).used, 1)
    assert.equal(actor(state, who).status, 'exhausted')
  }
  await api.post({ action: 'reset', id: 'xia' })
  assert.equal(actor(await api.state(), 'xia').used, 0)
  await api.post({ action: 'resume', roomId })
  const resumed = await api.done(roomId, id)
  assert.equal(resumed.messages.at(-1).agentId, 'xia')
  assert.deepEqual(calls, ['xia', 'lu', 'xia'])
})

test('pausing a stream preserves drafts, notes and FIFO queue across a full server restart', async (t) => {
  const events = []
  let interrupt = true
  const api = await workspace(t, async (agent, req) => {
    events.push({ who: agent.id, phase: req.purpose, goal: req.meta.goal, input: req.messages[1].content })
    if (req.purpose === 'plan') return managerPlan('xia', 'lu')
    if (req.purpose === 'review') return review
    if (req.purpose === 'chat') return '回复 ' + req.meta.goal
    if (agent.id === 'xia') return '已确认时间'
    if (interrupt) {
      interrupt = false
      req.onDelta('草稿到这里')
      await once(req.signal, 'abort')
      throw Object.assign(Error('stopped'), { code: 'aborted' })
    }
    return '已确认场地'
  })
  const roomId = 'studio'
  const first = await api.send(roomId, '确定会议安排')
  await api.until(roomId, (r) => r.run.id === first.id && r.run.partial === '草稿到这里')
  await api.post({ action: 'reset', id: 'xia' }, 400)
  await api.post({ action: 'note', roomId, text: '仅周三可用' })
  const queue = (goal) => api.send(roomId, goal, { mode: 'chat', targetId: 'qiao' })
  const second = await queue('排队一')
  const discarded = await queue('这条撤回')
  const last = await queue('排队二')
  assert.ok(second.queued && discarded.queued && last.queued)
  await api.post({ action: 'dequeue', id: discarded.id, roomId })
  await api.post({ action: 'pause', roomId })
  await api.restart()
  const paused = await api.room(roomId)
  assert.equal(paused.run.id, first.id)
  assert.equal(paused.run.status, 'paused')
  assert.equal(paused.run.partial, '草稿到这里')
  assert.deepEqual(
    paused.queue.map((item) => item.id),
    [second.id, last.id],
  )
  assert.deepEqual(
    events.map((e) => e.who),
    ['lin', 'xia', 'lu'],
  )
  await api.post({ action: 'resume', roomId })
  const complete = await api.done(roomId, last.id)
  assert.deepEqual(
    events.map((e) => e.who),
    ['lin', 'xia', 'lu', 'lu', 'lin', 'qiao', 'qiao'],
  )
  for (const part of ['仅周三可用', '草稿到这里', '已确认时间']) assert.ok(events[3].input.includes(part))
  assert.deepEqual(
    events.slice(-2).map((e) => e.goal),
    ['排队一', '排队二'],
  )
  assert.equal(complete.queue.length, 0)
  assert.equal(complete.tasks.filter((item) => item.runId === first.id && item.status === 'done').length, 2)
  assert.equal(complete.messages.filter((m) => m.runId === first.id && m.kind === 'plan').length, 1)
  assert.ok(!complete.messages.some((m) => m.runId === discarded.id))
})

test('the same agents can work in two rooms without crossing context or interrupting each other', async (t) => {
  const calls = []
  const api = await workspace(t, async (_, req) => {
    calls.push({ goal: req.meta.goal, input: req.messages[1].content })
    if (req.meta.goal === '甲的未完成事项') {
      req.onDelta('仅甲可见的片段')
      await once(req.signal, 'abort')
      throw Object.assign(Error('stopped'), { code: 'aborted' })
    }
    return '给乙的答复'
  })
  const a = await api.createRoom('甲组', ['lin', 'xia'])
  const b = await api.createRoom('乙组', ['lin', 'xia'])
  const chat = { mode: 'chat', targetId: 'xia' }
  await api.send(a, '甲的未完成事项', chat)
  await api.until(a, (r) => r.run.partial === '仅甲可见的片段')
  const message = await api.send(b, '乙的项目目标', chat)
  assert.equal(message.queued, false)
  const complete = await api.done(b, message.id)
  assert.equal(complete.messages.at(-1).text, '给乙的答复')
  assert.doesNotMatch(calls[1].input, /甲|产品发布计划/)
  assert.match(calls[1].input, /乙的项目目标/)
  await api.post({ action: 'stop', roomId: a })
  const cancelled = await api.room(a)
  assert.equal(cancelled.run.status, 'cancelled')
  assert.doesNotMatch(JSON.stringify(cancelled.messages), /乙/)
  assert.equal((await api.room(b)).run.status, 'done')
})

test('a loopback OpenAI-compatible endpoint streams a partial quota failure through to another agent', async (t) => {
  const keys = {
    manager: 'unit-' + randomUUID(),
    start: 'unit-' + randomUUID(),
    finish: 'unit-' + randomUUID(),
  }
  const requests = []
  const ids = {}
  let planned = false
  const mock = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    const { model } = body
    requests.push({
      route: req.url,
      method: req.method,
      body,
      authorized: req.headers.authorization === 'Bearer ' + keys[model],
    })
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' })
    const emit = (value) => res.write('data: ' + JSON.stringify(value) + '\n\n')
    const delta = (content) => emit({ choices: [{ delta: { content } }] })
    if (model === 'manager') {
      delta(planned ? review : managerPlan(ids.start))
      planned = true
    } else if (model === 'start') {
      delta('保留周三排期。')
      // Simulate an upstream echo split across packets and again in an error.
      delta(keys.start.slice(0, 10))
      delta(keys.start.slice(10))
      emit({ error: { code: 'insufficient_quota', message: 'upstream-debug ' + keys.start } })
    } else delta('已核对周三的排期。')
    res.end('data: [DONE]\n\n')
  })
  mock.listen(0, '127.0.0.1')
  await once(mock, 'listening')
  t.after(() => new Promise((resolve) => mock.close(resolve)))
  const api = await workspace(t)
  const config = (model) => ({
    action: 'agent',
    provider: 'openai',
    baseUrl: 'http://127.0.0.1:' + mock.address().port + '/v1',
    name: model,
    model,
    role: model === 'manager' ? '经理' : '组员',
  })
  for (const [model, apiKey] of Object.entries(keys)) {
    ids[model] = (await api.post({ ...config(model), apiKey })).id
  }
  const roomId = await api.createRoom('网络验证', Object.values(ids))
  await api.post({ ...config('start'), id: ids.start, name: '操作员' }) // Preserve the stored key on a rename.
  await api.restart()
  const { id } = await api.send(roomId, '核实会议安排')
  const room = await api.done(roomId, id)
  assert.deepEqual(
    requests.map((r) => r.body.model),
    ['manager', 'start', 'finish', 'manager'],
  )
  for (const r of requests) {
    assert.ok(r.authorized)
    assert.equal(r.route, '/v1/chat/completions')
    assert.equal(r.method, 'POST')
    assert.equal(r.body.stream, true)
    assert.deepEqual(
      r.body.messages.map((m) => m.role),
      ['system', 'user'],
    )
  }
  assert.equal(room.handoffs.length, 1)
  const [h] = room.handoffs
  assert.equal(h.from, ids.start)
  assert.equal(h.to, ids.finish)
  assert.equal(h.code, 'quota')
  assert.equal(h.context, requests[2].body.messages[1].content)
  assert.match(h.context, /保留周三排期/)
  assert.match(requests[3].body.messages[1].content, /已核对周三的排期/)
  assert.doesNotMatch(h.context, /upstream-debug/)
  assert.equal(room.tasks[0].result, '已核对周三的排期。')
  await api.restart()
  const saved = await api.state()
  assert.equal(actor(saved, ids.start).status, 'exhausted')
  assert.equal(actor(saved, ids.start).hasKey, true)
  assert.equal(actor(saved, ids.manager).used, 2)
  assert.equal(saved.rooms.find((r) => r.id === roomId).run.status, 'done')
  assert.equal(requests.length, 4)
  for (const key of Object.values(keys)) {
    assert.ok(!JSON.stringify(saved).includes(key))
    assert.ok(!JSON.stringify(requests).includes(key))
    for (const name of readdirSync(api.dir).filter((name) => name.startsWith('rooms.sqlite'))) {
      assert.ok(
        !readFileSync(join(api.dir, name)).includes(key),
        'unexpected plaintext credential in ' + name,
      )
    }
  }
  assert.ok(!saved.agents.some((a) => Object.hasOwn(a, 'apiKey')))
  // Pointing the member at another origin must not silently reuse its credential.
  await api.post({ ...config('start'), id: ids.start, baseUrl: 'https://example.invalid/v1' }, 400)
  await api.post({ ...config('start'), id: ids.start, baseUrl: 'http://127.0.0.1:1/v1' })
  assert.equal(actor(await api.state(), ids.start).hasKey, false)
  assert.equal(requests.length, 4)
})

test('closing a running workspace leaves resumable progress without automatically calling providers on startup', async (t) => {
  let calls = 0
  let resumedContext = ''
  const api = await workspace(t, async (_, req) => {
    if (++calls === 1) {
      req.onDelta('关闭前的片段')
      await once(req.signal, 'abort')
      throw Object.assign(Error('stopped'), { code: 'aborted' })
    }
    resumedContext = req.messages[1].content
    return '人工继续后完成'
  })
  const roomId = await api.createRoom('重启验证', ['lin'])
  const { id } = await api.send(roomId, '帮忙检查', { mode: 'chat' })
  await api.until(roomId, (r) => r.run.partial === '关闭前的片段')
  await api.restart()
  const paused = await api.room(roomId)
  assert.equal(paused.run.status, 'paused')
  assert.equal(paused.run.partial, '关闭前的片段')
  assert.equal(calls, 1)
  await api.post({ action: 'resume', roomId })
  await api.done(roomId, id)
  assert.equal(calls, 2)
  assert.match(resumedContext, /关闭前的片段/)
})

test('manual transfer resumes a paused task on the chosen member, with prior work and partial text', async (t) => {
  const calls = []
  const api = await workspace(t, async (agent, req) => {
    calls.push(agent.id)
    if (req.purpose === 'plan') return managerPlan('xia', 'lu')
    if (req.purpose === 'review') return review
    if (agent.id === 'xia') return '第一项的已验证成果'
    if (agent.id === 'lu') {
      req.onDelta('第二项的未完成段落')
      return new Promise((resolve, reject) =>
        req.signal.addEventListener('abort', () => reject(req.signal.reason), { once: true }),
      )
    }
    assert.match(req.messages[1].content, /第一项的已验证成果/)
    assert.match(req.messages[1].content, /第二项的未完成段落/)
    return '完成第二项'
  })
  const roomId = await api.createRoom('手动接力', ['lin', 'xia', 'lu', 'qiao'])
  const { id: runId } = await api.send(roomId, '测试指定人接手')
  await api.until(roomId, (r) => r.run?.partial === '第二项的未完成段落')
  await api.post({ action: 'pause', roomId })
  const transfer = { action: 'transfer', roomId, runId, id: 'qiao' }
  await api.post({ ...transfer, id: 'lu' }, 400)
  await api.post({ ...transfer, id: 'not-a-team-member' }, 400)
  await api.post({ ...transfer, runId: 'old' }, 400)
  await api.post(transfer)
  const r = await api.done(roomId, runId)
  assert.deepEqual(calls, ['lin', 'xia', 'lu', 'qiao', 'lin'])
  assert.equal(r.handoffs[0].code, 'manual')
  assert.equal(r.handoffs[0].to, 'qiao')
  assert.equal(r.tasks[1].agentId, 'qiao')
  assert.equal(r.tasks[1].originalAgentId, 'lu')
  assert.equal(r.tasks[0].result, '第一项的已验证成果')
})

test('a top-level link can open the app but another site cannot read any project state', async (t) => {
  const api = await workspace(t, immediateDemo)
  const headers = { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate' }
  const shell = await api.request('/')
  // Node fetch normalizes the mode, so use a raw HTTP navigation to verify the browser header.
  assert.equal(shell.status, 200)
  const { get } = await import('node:http')
  const status = (path) =>
    new Promise((resolve, reject) => {
      get(new URL(path, shell.url), { headers }, (res) => {
        res.resume()
        resolve(res.statusCode)
      }).on('error', reject)
    })
  assert.equal(await status('/'), 200)
  assert.equal(await status('/api/state'), 403)
  assert.equal(await status('/api/events'), 403)
  await api.post({ action: 'stop', roomId: 'studio', runId: 'wrong-turn' }, 400)
})
