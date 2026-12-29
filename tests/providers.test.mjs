import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import { invoke, validateBaseUrl } from '../lib/providers.mjs'

const messages = [
  { role: 'system', content: '给出结论并描述证据' },
  { role: 'user', content: '上一位的草稿' },
  { role: 'assistant', content: '已有结果' },
  { role: 'user', content: '下一步是什么' },
]

const key = 'local-fixture-key'
const stream = (response) => response.writeHead(200, { 'content-type': 'text/event-stream; charset=UTF-8' })
const packet = (data) => 'data: ' + JSON.stringify(data) + '\n\n'
const chunk = (content) => packet({ choices: [{ delta: { content } }] })
const end = 'data: [DONE]\n\n'

async function fixture(t, respond, provider = 'openai') {
  const calls = []
  const server = createServer(async (req, res) => {
    req.setEncoding('utf8')
    let body = ''
    for await (const bytes of req) body += bytes
    const call = { path: req.url, headers: req.headers, body: JSON.parse(body) }
    calls.push(call)
    await respond(res, call, calls.length)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  const agent = {
    id: 'a1',
    name: '陆屿',
    role: '设计',
    provider,
    model: 'test-model',
    apiKey: key,
    baseUrl: 'http://127.0.0.1:' + server.address().port + '/v1/',
  }
  const invokeWith = (overrides) => invoke(agent, { messages, purpose: 'work', ...overrides })
  return { calls, agent, invokeWith }
}

test('base URLs reject plain remote HTTP, credentials, queries and fragments', () => {
  for (const bad of [
    'file:///tmp/no',
    'http://model.example/v1',
    'http://127.0.0.1.example/v1',
    'https://foo:secret@example.com/',
    'https://api.example/?k=s',
    'https://example.com#id',
    'https:\\bad',
    '',
  ]) {
    assert.throws(() => validateBaseUrl(bad), { code: 'config' })
  }
  assert.equal(validateBaseUrl('https://api.example/v1///'), 'https://api.example/v1')
  assert.equal(validateBaseUrl('http://localhost:11434/v1'), 'http://localhost:11434/v1')
  assert.equal(validateBaseUrl('http://[::1]:8000/'), 'http://[::1]:8000')
})

test('OpenAI-compatible SSE preserves split UTF-8 and CRLF, ignoring reasoning content', async (t) => {
  const { calls, invokeWith } = await fixture(t, async (res) => {
    stream(res)
    const bytes = Buffer.from(
      ': keepalive\r\n\r\ndata: {"choices":\r\ndata: [{"delta":{"reasoning_content":"内部","content":"你"}}]}\r\n\r\n',
    )
    const splitAt = bytes.indexOf(Buffer.from('你')) + 1
    res.write(bytes.subarray(0, splitAt))
    await sleep(5)
    res.write(bytes.subarray(splitAt, bytes.length - 1))
    await sleep(5)
    res.end('\n' + chunk('好') + end)
  })
  const parts = []
  assert.equal(await invokeWith({ onDelta: (p) => parts.push(p) }), '你好')
  assert.deepEqual(parts, ['你', '好'])
  assert.equal(calls[0].path, '/v1/chat/completions')
  assert.equal(calls[0].headers.authorization, 'Bearer ' + key)
  assert.deepEqual(calls[0].body, { model: 'test-model', stream: true, messages })
})

test('Ollama-compatible JSON fallback retries only explicitly rejected streaming requests', async (t) => {
  const { calls, invokeWith, agent } = await fixture(t, (res, call) => {
    if (call.body.stream) res.writeHead(400).end('{"error":{"message":"streaming is not supported"}}')
    else res.end('{"choices":[{"message":{"content":"最终结果"}}]}')
  })
  agent.apiKey = ''
  assert.equal(await invokeWith(), '最终结果')
  assert.deepEqual(
    calls.map((c) => c.body.stream),
    [true, false],
  )
  assert.equal(calls[0].headers.authorization, undefined)
})

test('Responses SSE returns only visible deltas, ignoring final cumulative output', async (t) => {
  const { calls, invokeWith } = await fixture(
    t,
    (res) => {
      stream(res).end(
        packet({ type: 'response.reasoning_text.delta', delta: '隐藏' }) +
          packet({ type: 'response.output_text.delta', delta: '分析' }) +
          packet({ type: 'response.output_text.delta', delta: '完成' }) +
          packet({ type: 'response.completed', response: { output_text: '分析完成' } }),
      )
    },
    'responses',
  )
  assert.equal(await invokeWith(), '分析完成')
  assert.equal(calls[0].path, '/v1/responses')
  assert.equal(calls[0].body.store, false)
  assert.deepEqual(calls[0].body.input, messages)
})

test('Anthropic moves system prompts to top level and streams text blocks only', async (t) => {
  const { calls, invokeWith } = await fixture(
    t,
    (res) => {
      stream(res).end(
        packet({ type: 'content_block_start', content_block: { type: 'text', text: '第' } }) +
          packet({ type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: '思考过程' } }) +
          packet({ type: 'content_block_delta', delta: { type: 'text_delta', text: '一步' } }) +
          packet({ type: 'message_stop' }),
      )
    },
    'anthropic',
  )
  assert.equal(await invokeWith(), '第一步')
  assert.equal(calls[0].path, '/v1/messages')
  assert.equal(calls[0].headers['x-api-key'], key)
  assert.equal(calls[0].headers.authorization, undefined)
  assert.equal(calls[0].body.system, messages[0].content)
  assert.deepEqual(calls[0].body.messages, messages.slice(1))
})

test('Dify new Agent sends contextual query, no conversation ID and no repeated final answer', async (t) => {
  const { calls, invokeWith } = await fixture(
    t,
    (res) => {
      stream(res).end(
        'event: ping\ndata: pong\n\n' +
          packet({ event: 'agent_thought', thought: '思考' }) +
          packet({ event: 'agent_message', answer: '已' }) +
          packet({ event: 'agent_message', answer: '确认' }) +
          packet({ event: 'message', answer: '已确认' }) +
          packet({ event: 'message_end' }),
      )
    },
    'dify',
  )
  const parts = []
  assert.equal(await invokeWith({ onDelta: (p) => parts.push(p) }), '已确认')
  assert.deepEqual(parts, ['已', '确认'])
  const { path, body, headers } = calls[0]
  assert.equal(path, '/v1/chat-messages')
  assert.equal(headers.authorization, 'Bearer ' + key)
  assert.equal(body.user, 'a1')
  assert.equal(body.response_mode, 'streaming')
  assert.deepEqual(body.inputs, {})
  assert.ok(!('conversation_id' in body))
  for (const { content } of messages) assert.ok(body.query.includes(content))
})

test('Dify Chatflow ignores intermediate nodes and handles answer replacement', async (t) => {
  const { invokeWith } = await fixture(
    t,
    (res) => {
      stream(res).end(
        packet({ event: 'node_finished', data: { outputs: '未公开的节点输出' } }) +
          packet({ event: 'message', answer: '一' }) +
          packet({ event: 'message', answer: '二' }) +
          packet({ event: 'message_replace', answer: '最终答复' }) +
          packet({ event: 'message_end' }),
      )
    },
    'dify',
  )
  assert.equal(await invokeWith(), '最终答复')
})

test('Dify SSE errors preserve the partial answer and classify quota separately from rate limits', async (t) => {
  const { invokeWith } = await fixture(
    t,
    (res) => {
      stream(res).end(
        packet({ event: 'agent_message', answer: '完成访谈提纲' }) +
          packet({ event: 'error', status: 429, code: 'provider_quota_exceeded', message: 'private error' }),
      )
    },
    'dify',
  )
  await assert.rejects(invokeWith(), { code: 'quota', partial: '完成访谈提纲' })
})

test('OpenAI compatible mid-stream quota error supplies only the visible partial answer', async (t) => {
  const { invokeWith } = await fixture(t, (res) => {
    stream(res).end(
      chunk('交接草稿') + packet({ error: { code: 'insufficient_quota', message: 'sensitive ' + key } }),
    )
  })
  await assert.rejects(invokeWith(), (err) => {
    assert.equal(err.code, 'quota')
    assert.equal(err.partial, '交接草稿')
    assert.equal(err.stack, undefined)
    assert.doesNotMatch(String(err) + JSON.stringify(err), /sensitive|local-fixture-key/)
    return true
  })
})

test('Responses and Anthropic propagate structured SSE errors and cooldown hints', async (t) => {
  for (const [provider, data, code] of [
    [
      'responses',
      { type: 'response.failed', response: { error: { code: 'project_spend_limit_exceeded' } } },
      'quota',
    ],
    ['anthropic', { type: 'error', error: { type: 'rate_limit_error', retry_after: 4 } }, 'rate'],
  ]) {
    const { invokeWith } = await fixture(t, (res) => stream(res).end(packet(data)), provider)
    await assert.rejects(invokeWith(), code === 'rate' ? { code, retryAfterMs: 4000 } : { code })
  }
})

test('HTTP errors classify credit exhaustion, auth, rate limiting and overload without duplicate sends', async (t) => {
  const cases = [
    [402, 'low', 'quota'],
    [429, 'credit_balance_exhausted', 'quota'],
    [429, 'rate_limit_error', 'rate'],
    [429, 'Request too large for this model on tokens per min (TPM)', 'rate'],
    [400, 'Your credit balance is too low', 'quota'],
    [401, 'wrong', 'auth'],
    [503, 'down', 'temporary'],
  ]
  const { calls, invokeWith } = await fixture(t, (res, call, n) => {
    const [status, message] = cases[n - 1]
    res.writeHead(status, { 'retry-after': '3' }).end(JSON.stringify({ error: { message } }))
  })
  for (const [, , code] of cases) await assert.rejects(invokeWith(), { code, retryAfterMs: 3000 })
  assert.equal(calls.length, cases.length)
})

test('no following redirects, even same-origin with an API key', async (t) => {
  const { calls, invokeWith } = await fixture(t, (res) =>
    res.writeHead(307, { location: '/alternate' }).end(),
  )
  await assert.rejects(invokeWith(), { code: 'config' })
  assert.equal(calls.length, 1)
})

test('secret echo across packet boundaries cannot reach onDelta or the final answer', async (t) => {
  const { invokeWith } = await fixture(t, (res) => {
    stream(res).end(chunk('前文 ' + key.slice(0, 6)) + chunk(key.slice(6) + ' 后文') + end)
  })
  const parts = []
  const result = await invokeWith({ onDelta: (part) => parts.push(part) })
  assert.equal(parts.join(''), result)
  assert.equal(result, '前文 〔密钥已隐藏〕 后文')
})

test('silent EOF and output limits do not mark incomplete answers done', async (t) => {
  const { invokeWith } = await fixture(t, (res, call, n) => {
    stream(res).end(chunk('半份') + (n === 1 ? '' : packet({ choices: [{ finish_reason: 'length' }] }) + end))
  })
  for (let i = 0; i < 2; i++) await assert.rejects(invokeWith(), { code: 'temporary', partial: '半份' })
})

test('deadlines and manual stops are distinct, with live deltas before completion', async (t) => {
  const { invokeWith } = await fixture(t, (res) => {
    stream(res).write(chunk('已开始'))
  })
  const ctrl = new AbortController()
  await assert.rejects(invokeWith({ signal: ctrl.signal, onDelta: () => ctrl.abort() }), {
    code: 'aborted',
    partial: '已开始',
  })
  await assert.rejects(invokeWith({ timeoutMs: 60 }), { code: 'temporary' })
})

test('offline demo uses current team, task and role, streams and honors external handoffs', async () => {
  const team = ['项目经理', '用户研究', '设计', '运营'].map((role, i) => ({
    id: 'a' + i,
    name: '成员' + i,
    role,
    provider: 'demo',
  }))
  const meta = { team, goal: '发布计划', managerId: 'a0' }
  const opts = { demoMs: 0, meta }
  const parts = []
  const plan = JSON.parse(await invoke(team[0], { ...opts, purpose: 'plan', onDelta: (d) => parts.push(d) }))
  assert.equal(JSON.parse(parts.join('')).message, plan.message)
  assert.deepEqual(
    plan.tasks.map((task) => task.agentId),
    ['a1', 'a2', 'a3'],
  )
  const chat = await Promise.all(team.map((agent) => invoke(agent, { ...opts, purpose: 'chat' })))
  assert.equal(new Set(chat).size, 4)
  const reply = await invoke(team[2], {
    purpose: 'chat',
    demoMs: 0,
    meta: { ...meta, previousSpeaker: team[1] },
  })
  assert.ok(reply.includes(team[1].name))
  const work = await invoke(team[2], {
    purpose: 'work',
    demoMs: 0,
    meta: { ...meta, task: { ...plan.tasks[0], originalAgentId: 'a1' } },
  })
  assert.match(work, /上一份草稿/)
  const review = JSON.parse(
    await invoke(team[0], { purpose: 'review', demoMs: 0, meta: { ...meta, tasks: [{ result: work }] } }),
  )
  assert.ok(review.message.includes(meta.goal))
  assert.ok(!review.message.includes('上一份草稿'))
  assert.ok(review.message.includes('先约 10 位'))
  await assert.rejects(
    invoke(team[0], {
      ...opts,
      purpose: 'work',
      onDelta() {
        throw Object.assign(new Error('private'), { code: 'quota' })
      },
    }),
    (err) => err.code === 'quota' && !!err.partial && !err.message.includes('private'),
  )
  const ctrl = new AbortController()
  ctrl.abort()
  await assert.rejects(invoke(team[0], { ...opts, purpose: 'chat', signal: ctrl.signal }), {
    code: 'aborted',
  })
})

test('a real HTTP stream can fail over from Dify to Claude and return to an OpenAI project manager', async (t) => {
  const { runRoom } = await import('../lib/engine.mjs')
  const plan = {
    message: '先核对样本，再确定招募办法。',
    tasks: [
      { title: '确定样本', detail: '给出候选人群', agentId: 'a2' },
      { title: '招募办法', detail: '列出排除条件和渠道', agentId: 'a1' },
    ],
  }
  const { calls, agent } = await fixture(t, (res, call, n) => {
    stream(res)
    if (n === 1) res.end(chunk(JSON.stringify(plan)) + end)
    else if (n === 2 || n === 4) {
      const text = n === 2 ? '候选人群为夜班工作者' : '在夜班社群发布招募，排除白班工作者'
      res.end(
        packet({ type: 'content_block_delta', delta: { type: 'text_delta', text } }) +
          packet({ type: 'message_stop' }),
      )
    } else if (n === 3) {
      res.end(
        packet({ event: 'agent_message', answer: '先去夜班社群' }) +
          packet({
            event: 'error',
            status: 429,
            code: 'provider_quota_exceeded',
            message: 'sensitive ' + key,
          }),
      )
    } else res.end(chunk(JSON.stringify({ message: '夜班招募方案已验收。' })) + end)
  })
  const agents = ['openai', 'dify', 'anthropic'].map((provider, i) => ({
    id: 'a' + i,
    name: '成员' + i,
    role: '角色' + i,
    provider,
    model: 'test-model',
    baseUrl: agent.baseUrl,
    enabled: true,
    status: 'ready',
  }))
  const room = {
    id: 'room',
    name: '本地测试',
    brief: '招募方案必须可复核',
    managerId: 'a0',
    agents,
    agentIds: agents.map((a) => a.id),
    messages: [],
    tasks: [],
    handoffs: [],
    run: { id: 'run', mode: 'project', goal: '招募首批使用者', status: 'queued', stage: 'plan' },
  }
  await runRoom(room, {
    call: (a, opts) => invoke({ ...a, apiKey: key }, opts),
    signal: new AbortController().signal,
    save: () => {},
  })
  assert.equal(room.run.status, 'done')
  assert.equal(room.messages.at(-1).text, '夜班招募方案已验收。')
  assert.deepEqual(
    calls.map((c) => c.path),
    ['/v1/chat/completions', '/v1/messages', '/v1/chat-messages', '/v1/messages', '/v1/chat/completions'],
  )
  assert.equal(room.handoffs.length, 1)
  assert.equal(room.handoffs[0].from, 'a1')
  assert.equal(room.handoffs[0].to, 'a2')
  const context = calls[3].body.messages.at(-1).content
  for (const term of ['招募首批使用者', '候选人群为夜班工作者', '先去夜班社群', '列出排除条件和渠道']) {
    assert.ok(context.includes(term), term)
  }
  assert.ok(calls[4].body.messages.at(-1).content.includes('排除白班工作者'))
  assert.doesNotMatch(
    JSON.stringify(room) + JSON.stringify(calls.map((c) => c.body)),
    /sensitive|local-fixture-key/,
  )
})

test('explicit input-window failures bypass billing errors and hide upstream diagnostic text', async (t) => {
  const cases = [
    [400, { error: { code: 'context_length_exceeded', message: 'quota exceeded in private-debug' } }],
    [400, { error: { type: 'invalid_request_error', message: 'prompt is too long: 205009 tokens' } }],
    [400, { error: { message: "This model's maximum context length is 8,192 tokens" } }],
    [400, { error: { message: 'Your input exceeds the context window of this model.' } }],
    [400, { code: 'invalid_param', message: '输入的上下文长度超过限制。' }],
    [413, { message: 'private-debug' }],
    [200, { type: 'response.failed', response: { error: { code: 'context_length_exceeded' } } }],
    [200, { event: 'error', code: 'invalid_param', message: 'input is too long' }],
    [200, { type: 'invalid_request_error', message: 'prompt too long' }],
  ]
  const { invokeWith, calls } = await fixture(t, (res, call, n) => {
    const [status, data] = cases[n - 1]
    const payload = { ...data, debug: 'private-debug ' + key }
    if (status === 200) stream(res).end('event: error\n' + packet(payload))
    else res.writeHead(status).end(JSON.stringify(payload))
  })
  const notices = new Set()
  for (const _ of cases) {
    await assert.rejects(invokeWith({ purpose: 'direct' }), (e) => {
      assert.equal(e.code, 'context')
      assert.equal(e.stack, undefined)
      assert.doesNotMatch(e.message + JSON.stringify(e), /private-debug|local-fixture-key/)
      notices.add(e.message)
      return true
    })
  }
  assert.equal(notices.size, 1)
  assert.equal(calls.length, cases.length)
})

test('Claude running out of room during generation is an incomplete output, not an input failure', async (t) => {
  const { invokeWith } = await fixture(
    t,
    (res) => {
      stream(res).end(
        packet({ type: 'content_block_delta', delta: { type: 'text_delta', text: '草稿还没写完' } }) +
          packet({ type: 'message_delta', delta: { stop_reason: 'model_context_window_exceeded' } }) +
          packet({ type: 'message_stop' }),
      )
    },
    'anthropic',
  )
  await assert.rejects(invokeWith({ purpose: 'direct' }), { code: 'temporary', partial: '草稿还没写完' })
})

function directResponse(provider, text, quota) {
  const last = quota
    ? packet({ event: 'error', error: { code: 'insufficient_quota', message: 'private-debug' } })
    : ''
  switch (provider) {
    case 'openai':
      return chunk(text) + (last || end)
    case 'responses':
      return (
        packet({ type: 'response.output_text.delta', delta: text }) +
        (last || packet({ type: 'response.completed' }))
      )
    case 'anthropic':
      return (
        packet({ type: 'content_block_delta', delta: { type: 'text_delta', text } }) +
        (last || packet({ type: 'message_stop' }))
      )
    case 'dify':
      return packet({ event: 'message', answer: text }) + (last || packet({ event: 'message_end' }))
  }
}

function readWireContext(provider, request) {
  const { body } = request
  if (provider === 'dify') {
    assert.ok(!('conversation_id' in body))
    assert.deepEqual(body.inputs, {})
    const index = body.query.indexOf('[user]\n')
    assert.ok(index > 0)
    return body.query.slice(index + '[user]\n'.length)
  }
  if (provider === 'responses') {
    assert.equal(body.truncation, 'disabled')
    assert.equal(body.store, false)
    assert.ok(!('previous_response_id' in body))
  }
  const turns = body.input || body.messages
  assert.equal(turns.at(-1).role, 'user')
  return turns.at(-1).content
}

const protocols = ['openai', 'responses', 'anthropic', 'dify']
for (const [i, first] of protocols.entries()) {
  const next = protocols[(i + 1) % protocols.length]
  test(
    'direct ' + first + ' → ' + next + ' preserves every Unicode character, correction and interrupted draft',
    async (t) => {
      const { runDirect, directContext, transferDirect, handoffContext } = await import('../lib/direct.mjs')
      const draft = '第一段未写完📨\n' + '这是需要接手的长草稿。'.repeat(600) + '…尚缺最后一项 tail'
      const complete = '修改后的完整答复'
      const { calls, agent } = await fixture(t, (res, call, n) => {
        stream(res).end(n === 1 ? directResponse(first, draft, true) : directResponse(next, complete, false))
      })
      const agents = [first, next].map((provider, n) => ({
        id: 'agent-' + n,
        role: '撰稿',
        name: n === 0 ? '甲' : '乙',
        provider,
        model: 'test-model',
        baseUrl: agent.baseUrl,
        status: 'ready',
        enabled: true,
        prompt: n === 0 ? 'only-first-private-prompt' : 'only-next-private-prompt',
      }))
      const initial = '最初的硬性要求☕️\r\n' + '保留「配料表」\t🌊和原有换行。\n'.repeat(680) + '首条尾巴'
      const history = [{ id: 'u', runId: 'old', role: 'user', kind: 'goal', text: initial }]
      for (let k = 0; k < 30; k++) {
        const text = '第' + k + '条\n' + ('长段落🌴' + k + '  ').repeat(720) + '尾声\r\n'
        history.push({
          id: 'm' + k,
          runId: 'r' + Math.floor(k / 2),
          role: k % 2 ? 'user' : 'agent',
          kind: k % 2 ? 'goal' : 'direct',
          author: k % 2 ? undefined : agents[0].name,
          text,
        })
      }
      const goal = '最新要求，保留品牌名，换成无糖款。'
      const notes = '更正：定价 26 元，不能打折。\n结尾标记🌳'
      history.push(
        { id: 'goal', runId: 'current', role: 'user', kind: 'goal', text: goal },
        { id: 'note', runId: 'current', role: 'user', kind: 'note', text: notes },
      )
      const room = {
        id: 'private',
        kind: 'direct',
        agents,
        ownerId: agents[0].id,
        agentIds: [agents[0].id],
        brief: '置顶要求　保留空白、换行及价格。',
        messages: history,
        handoffs: [],
        run: { id: 'current', stage: 'direct', status: 'queued', goal, notes, partial: '' },
      }
      const io = {
        call: (a, opts) => invoke({ ...a, apiKey: key }, opts),
        signal: new AbortController().signal,
        save: () => {},
      }
      const before = directContext(room)
      assert.ok(before.length > 150000)
      await runDirect(room, io)
      assert.equal(room.run.errorCode, 'quota')
      assert.equal(room.run.partial, draft)
      assert.equal(calls.length, 1)
      assert.equal(readWireContext(first, calls[0]), before)
      const point = transferDirect(room, agents[1], 'quota')
      const sent = handoffContext(room, point)
      await runDirect(room, io)
      assert.equal(room.run.status, 'done')
      assert.equal(calls.length, 2)
      const received = readWireContext(next, calls[1])
      assert.equal(received, sent)
      assert.ok(received.includes(room.brief))
      for (const m of room.messages.slice(0, point.cutoff)) assert.ok(received.includes(m.text), m.id)
      assert.ok(received.includes(draft))
      assert.ok(received.includes(notes))
      assert.equal(handoffContext(room, point), sent)
      assert.doesNotMatch(
        JSON.stringify(calls[1].body),
        /only-first-private-prompt|private-debug|local-fixture-key/,
      )
      assert.equal(room.messages.at(-1).text, complete)
    },
  )
}

test('the private demo replies to the revised brief and finishes the interrupted poster without hardcoding unrelated projects', async () => {
  const agent = { id: 'a', name: '夏禾', provider: 'demo' }
  const first = '给我的独立咖啡品牌「岛屿来信」写一款冷萃新品发布文案，先构思风格。'
  const goal = '改成无糖柚子冷萃，定价 26 元，不打折。请写出海报标题、正文和行动引导。'
  const direct = (meta, onDelta) => invoke(agent, { demoMs: 0, purpose: 'direct', meta, onDelta })
  const history = [{ role: 'user', text: first }]
  const answer = await direct({ goal: first, history })
  assert.ok(answer.includes('岛屿来信'))
  assert.ok(!answer.includes('26 元'))
  history.push({ role: 'agent', text: answer, kind: 'direct' }, { role: 'user', text: goal })
  let draft = ''
  await assert.rejects(
    direct({ goal, history }, (delta) => {
      draft += delta
      if (draft.length >= 45) throw Object.assign(new Error('fixture'), { code: 'quota' })
    }),
    (e) => e.code === 'quota' && e.partial === draft,
  )
  assert.ok(draft.includes('海报标题') && !draft.includes('行动引导'))
  const final = await direct({ goal, history, draft, handoffFrom: '夏禾' })
  assert.ok(final.startsWith(draft))
  for (const word of [
    '岛屿来信',
    '无糖柚子冷萃',
    '26 元',
    '不打折',
    '正文',
    '行动引导',
    '夏禾',
    '本地模拟',
  ]) {
    assert.ok(final.includes(word), word)
  }
  const revised = await direct({ goal, notes: '更正价格为 30 元。', history })
  assert.ok(revised.includes('更正价格为 30 元'))
  assert.ok(!revised.includes('26 元一杯'))
  const unrelated = await direct({
    goal: '请继续',
    handoffFrom: '夏禾',
    draft: '先把菜单放在底部',
    history: [
      { role: 'user', text: '开发一个日历' },
      { role: 'user', text: '改为深色界面' },
    ],
  })
  for (const text of ['开发一个日历', '改为深色界面', '先把菜单放在底部', '请继续', '本地模拟']) {
    assert.ok(unrelated.includes(text))
  }
  assert.ok(!unrelated.includes('冷萃'))
})
