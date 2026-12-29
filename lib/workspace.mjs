import { randomUUID as uid } from 'node:crypto'
import { Store } from './store.mjs'
import { runRoom } from './engine.mjs'
import { invoke, validateBaseUrl } from './providers.mjs'

import { archiveDraft, runDirect } from './direct.mjs'
import { Threads, InputError } from './threads.mjs'
export { InputError }
const direct = (r) => r.kind === 'direct'
const ensure = (ok, msg) => {
  if (!ok) throw new InputError(msg)
}
function str(value, max, required = false) {
  const text = typeof value === 'string' ? value.trim() : ''
  ensure(!required || text, '请填写必填项')
  ensure(text.length <= max, '内容太长，最多 ' + max + ' 个字符')
  return text
}
// Leading spaces and trailing newlines can be significant in code and quoted instructions.
function userText(room, value, max) {
  const trimmed = str(value, max, true)
  if (!direct(room)) return trimmed
  ensure(value.length <= max, '内容太长，最多 ' + max + ' 个字符')
  return value
}
const busy = (r) => ['queued', 'running'].includes(r.run?.status)
const unfinished = (r) => busy(r) || ['blocked', 'paused'].includes(r.run?.status)
const quota = (partial) => Object.assign(Error('本地调用次数达到上限'), { code: 'quota', partial })
const stopped = () => Object.assign(Error('已中止'), { code: 'aborted' })

export class Workspace {
  constructor(dir, notify = () => {}, provider = invoke) {
    this.store = new Store(dir)
    this.state = this.store.state
    this.threads = new Threads(this)
    this.invoke = provider
    this.notify = notify
    this.jobs = new Map()
    this.closing = false
    for (const r of this.state.rooms) {
      this.bind(r)
      if (busy(r)) {
        // Never automatically replay a possibly side-effecting remote operation after a crash.
        r.run.status = 'paused'
        r.run.error = '服务上次退出时任务尚未结束，已保留进度，请确认后继续。'
        this.store.save(r)
      }
    }
  }
  bind(room) {
    Object.defineProperty(room, 'agents', {
      enumerable: false,
      get: () =>
        room.agentIds.map((id) => {
          const a = this.agent(id)
          // The interruption tutorial has an isolated credit status and must not disable a member elsewhere.
          return room.tutorial ? { ...a, status: 'ready', cooldownUntil: 0, used: 0, limit: 0 } : a
        }),
    })
  }
  save(r, cred) {
    if (r) r.updatedAt = Date.now()
    this.store.save(r, cred)
    this.notify()
  }
  agent(id) {
    const a = this.state.agents.find((a) => a.id === id)
    ensure(a, '成员不存在')
    return a
  }
  room(id) {
    const r = this.state.rooms.find((r) => r.id === id)
    ensure(r, '项目不存在')
    return r
  }
  unlocked(id) {
    ensure(
      !this.state.rooms.some((r) => r.agentIds.includes(id) && (busy(r) || this.jobs.has(r.id))),
      '该成员正在参与任务，请先暂停相关项目。',
    )
  }
  setAgent(b) {
    const old = b.id ? this.agent(b.id) : null
    if (old) this.unlocked(old.id)
    const provider = b.provider
    ensure(['demo', 'openai', 'responses', 'anthropic', 'dify'].includes(provider), '此接口暂未支持')
    const demo = provider === 'demo'
    if (old) ensure((old.provider === 'demo') === demo, '演示和真实成员不能相互转换，请新建成员。')
    const name = str(b.name, 24, true)
    ensure(!this.state.agents.some((a) => a.id !== old?.id && a.name === name), '已有同名成员，请换个名字')
    let baseUrl = ''
    if (!demo) {
      try {
        baseUrl = validateBaseUrl(str(b.baseUrl, 500, true))
      } catch {
        throw new InputError('请填写有效的 HTTPS 接口地址，本机也可使用 HTTP。')
      }
      ensure(!/[?#]/.test(baseUrl), '请不要在地址里放入查询参数或密钥。')
    }
    const changed = !!old && (old.provider !== provider || old.baseUrl !== baseUrl)
    let key = demo ? '' : str(b.apiKey, 8192)
    ensure(!/[\r\n]/.test(key), '密钥不能换行')
    const keep = !changed && !key && !b.clearKey && old?.hasKey
    const hasKey = Boolean(keep || key)
    ensure(
      demo || hasKey || ['localhost', '127.0.0.1', '[::1]'].includes(new URL(baseUrl).hostname),
      '远程接口需要填写 API Key。修改地址后需重新填写。',
    )
    const limit = Number(b.limit || 0)
    ensure(Number.isSafeInteger(limit) && limit >= 0 && limit <= 10000000, '调用上限需要是非负整数')
    const value = {
      id: old?.id || uid(),
      name,
      role: str(b.role, 36, true),
      prompt: str(b.prompt, 6000),
      avatar: Number.isInteger(b.avatar) && b.avatar >= 0 && b.avatar < 8 ? b.avatar : 0,
      provider,
      model: demo ? '本地演示' : provider === 'dify' ? 'Dify App' : str(b.model, 128, true),
      baseUrl,
      hasKey,
      enabled: b.enabled !== false,
      status: !old || changed || key || b.reset ? 'ready' : old.status,
      cooldownUntil: !old || changed || key || b.reset ? 0 : old.cooldownUntil,
      limit,
      used: b.reset ? 0 : old?.used || 0,
    }
    if (
      value.status === 'exhausted' &&
      old?.limit &&
      old.used >= old.limit &&
      (!value.limit || value.limit > value.used)
    )
      value.status = 'ready'
    value.connectionId =
      !old || changed || old.model !== value.model || key || !!old.hasKey !== hasKey
        ? uid()
        : old.connectionId || old.id
    if (old) Object.assign(old, value)
    else this.state.agents.push(value)
    this.save(null, keep ? null : { id: value.id, value: key })
    return { id: value.id }
  }
  setRoom(b) {
    const old = b.id ? this.room(b.id) : null
    ensure(old?.kind !== 'direct', '不能把私聊修改为项目群聊。')
    ensure(!old || (!busy(old) && !this.jobs.has(old.id)), '请先暂停执行再修改团队。')
    const ids = b.agentIds
    ensure(
      Array.isArray(ids) && ids.length >= 1 && ids.length <= 32 && new Set(ids).size === ids.length,
      '每个项目需选择 1 到 32 位不同成员。',
    )
    const agents = ids.map((id) => this.agent(id))
    const demo = agents[0].provider === 'demo'
    ensure(
      agents.every((a) => (a.provider === 'demo') === demo) && (!old || old.demo === demo),
      '请将演示成员和真实成员分在不同项目。',
    )
    ensure(
      ids.includes(b.managerId) && this.agent(b.managerId).enabled,
      '请任命一位已启用的成员担任项目经理。',
    )
    if (old && (unfinished(old) || old.queue.length)) {
      ensure(
        old.agentIds.every((id) => ids.includes(id)),
        '请先结束未完成的任务，再移除成员。可直接添加后备成员。',
      )
    }
    const cfg = {
      name: str(b.name, 48, true),
      brief: str(b.brief, 4000),
      managerId: b.managerId,
      agentIds: [...ids],
      demo,
    }
    const r = old || {
      id: uid(),
      messages: [],
      tasks: [],
      handoffs: [],
      queue: [],
      run: null,
      createdAt: Date.now(),
    }
    Object.assign(r, cfg)
    if (!old) {
      this.bind(r)
      this.state.rooms.push(r)
    }
    this.save(r)
    return { id: r.id }
  }
  async testAgent(id) {
    const a = this.agent(id)
    ensure(a.enabled, '请先启用成员')
    const input = {
      purpose: 'chat',
      messages: [{ role: 'user', content: '连接测试，请只回复 OK' }],
      signal: AbortSignal.timeout(30000),
      onDelta: () => {},
      meta: { goal: '连接测试', team: [{ id: a.id, name: a.name, role: a.role }], agentName: a.name },
    }
    try {
      const answer = await this.call(null, a, input)
      ensure(typeof answer === 'string' && answer.trim(), '接口未返回文本。')
      a.status = 'ready'
      a.cooldownUntil = 0
    } catch (e) {
      if (e instanceof InputError) throw e
      const messages = {
        quota: '额度用尽或达到本地上限',
        rate: '接口限流，请稍后再试',
        auth: '接口拒绝凭证，请核对 API Key',
        config: '请检查接口地址、协议和模型名称',
        aborted: '测试超时',
        temporary: '网络错误或服务暂不可用',
      }
      if (e.code === 'quota') a.status = 'exhausted'
      else if (e.code === 'auth' || e.code === 'config') a.status = 'error'
      else if (e.code === 'rate') {
        a.status = 'cooldown'
        a.cooldownUntil = Date.now() + (e.retryAfterMs || 60000)
      }
      this.save()
      throw new InputError(messages[e.code] || '连接失败，请检查接口配置')
    }
    this.save()
    return { ok: true }
  }
  async call(r, a, options) {
    if (options.signal?.aborted) throw stopped()
    if (!r?.tutorial && a.limit && a.used >= a.limit) throw quota('')
    const apiKey = this.store.secret(a.id)
    if (!r?.tutorial) a.used++
    this.save(r)
    let partial = ''
    const run = r?.run
    const fail = run?.simulate && a.provider === 'demo' && ['work', 'direct'].includes(options.purpose)
    const result = await this.invoke(
      { ...a, apiKey },
      {
        ...options,
        onDelta: (delta) => {
          if (options.signal?.aborted) throw stopped()
          partial += delta
          options.onDelta?.(delta)
          if (fail && partial.length >= (options.purpose === 'direct' ? 45 : 18)) {
            run.simulate = false
            throw quota(partial)
          }
        },
      },
    )
    return result
  }
  begin(r, spec) {
    const run = (r.run = {
      ...spec,
      status: 'queued',
      stage: direct(r) ? 'direct' : spec.mode === 'chat' ? 'chat' : 'plan',
      activeId: '',
      error: '',
      notes: '',
      createdAt: Date.now(),
    })
    if (direct(r) && r.autoTitle) {
      r.name = Array.from(spec.goal.trim().replace(/\s+/g, ' ')).slice(0, 28).join('')
      r.autoTitle = false
    }
    r.messages.push({
      id: uid(),
      role: 'user',
      text: spec.goal,
      kind: 'goal',
      targetId: spec.targetId,
      at: Date.now(),
      runId: run.id,
    })
    this.start(r)
  }
  start(r) {
    ensure(!this.jobs.has(r.id), '任务仍在切换状态，请稍后继续')
    const controller = new AbortController()
    let lastWrite = 0
    const job = { controller }
    this.jobs.set(r.id, job)
    const run = r.run
    run.status = 'queued'
    run.error = ''
    this.save(r)
    job.done = Promise.resolve()
      .then(async () => {
        if (controller.signal.aborted) return
        const execute = direct(r) ? runDirect : runRoom
        if (direct(r)) this.threads.assertEndpoint(r, this.agent(r.ownerId))
        await execute(r, {
          call: (a, opts) => this.call(r, this.agent(a.id), opts),
          save: (kind) => {
            if (kind === 'delta' && Date.now() - lastWrite < 110) return
            lastWrite = Date.now()
            this.save(r)
          },
          signal: controller.signal,
        })
      })
      .catch(() => {
        if (controller.signal.aborted) return
        run.status = 'blocked'
        run.error = '执行异常，进度已保留。可检查成员配置后继续。'
      })
      .finally(() => {
        this.jobs.delete(r.id)
        if (controller.signal.aborted) run.status = 'paused'
        this.save(r)
        if (this.closing) return
        if (direct(r) && this.threads.auto(r)) return
        if (run.status === 'done' && r.queue.length) this.begin(r, r.queue.shift())
      })
  }
  async pause(r) {
    const job = this.jobs.get(r.id)
    if (job) {
      job.controller.abort()
      await job.done
    }
  }
  async action(b) {
    if (b.action === 'direct-new') return { id: this.threads.create(b).id }
    if (b.action === 'direct-demo') return this.threads.demo()
    if (b.action === 'agent') return this.setAgent(b)
    if (b.action === 'room') return this.setRoom(b)
    if (b.action === 'test') return this.testAgent(b.id)
    if (b.action === 'reset') {
      const a = this.agent(b.id)
      this.unlocked(a.id)
      a.status = 'ready'
      a.cooldownUntil = 0
      a.used = 0
      this.save()
      return { ok: true }
    }
    if (b.action === 'remove') {
      const a = this.agent(b.id)
      ensure(
        !this.state.rooms.some((r) => r.agentIds.includes(a.id) || r.backupId === a.id),
        '成员仍在项目中，请先在团队设置中移除。',
      )
      this.state.agents.splice(this.state.agents.indexOf(a), 1)
      this.save(null, { id: a.id, value: '' })
      return { ok: true }
    }
    const r = this.room(b.roomId)
    const run = r.run
    ensure(!this.threads.switching.has(r.id), '正在转交，请稍后操作。')
    if (b.action.startsWith('direct-')) {
      ensure(direct(r), '该操作只适用于单独会话。')
      if (b.action === 'direct-view') return this.threads.snapshot(r, b.id)
      if (b.action === 'direct-transfer') return this.threads.handover(r, b)
      if (b.action === 'direct-options') {
        this.threads.configure(r, b)
        return { ok: true }
      }
      if (b.action === 'direct-authorize') {
        this.threads.authorize(r, b)
        return { ok: true }
      }
    }
    if (direct(r)) {
      ensure(b.action !== 'transfer', '请通过单独会话转交。')
      if (['send', 'resume', 'note'].includes(b.action)) {
        ensure(b.ownerId === r.ownerId, '接手人已变化，请确认后重试。')
        this.threads.assertEndpoint(r, this.agent(r.ownerId))
      }
    }
    if (b.runId && ['note', 'pause', 'resume', 'stop', 'transfer'].includes(b.action)) {
      ensure(b.runId === run?.id, '本轮已结束，请检查下一轮进度。')
    }
    switch (b.action) {
      case 'send': {
        const mode = direct(r) ? 'direct' : b.mode === 'chat' ? 'chat' : 'project'
        const targetId = mode === 'chat' ? str(b.targetId, 60) : ''
        ensure(!targetId || r.agentIds.includes(targetId), '成员不在本项目中')
        const spec = {
          id: uid(),
          goal: userText(r, b.goal, 12000),
          targetId,
          mode,
          simulate: !!b.simulate && r.demo && mode === 'project',
        }
        if (spec.simulate) {
          ensure(r.agents.filter((a) => a.enabled).length >= 2, '演示接力至少需要两位启用的成员')
          ensure(!unfinished(r) && r.agentIds.length >= 2, '请在有两位以上成员的空闲演示项目里运行')
          for (const a of r.agents) {
            if (a.enabled) {
              a.status = 'ready'
              a.used = 0
              a.cooldownUntil = 0
            }
          }
        }
        if (unfinished(r) || this.jobs.has(r.id)) {
          ensure(r.queue.length < 12, '排队已满，请先处理现有任务')
          r.queue.push(spec)
          this.save(r)
        } else this.begin(r, spec)
        return { id: spec.id, queued: r.run.id !== spec.id }
      }
      case 'note': {
        ensure(unfinished(r), '当前任务已结束')
        const note = userText(r, b.text, 3000)
        const combined = userText(r, [run.notes, note].filter(Boolean).join('\n'), 6000)
        if (direct(r) && !busy(r)) archiveDraft(r)
        run.notes = combined
        r.messages.push({ id: uid(), role: 'user', text: note, kind: 'note', at: Date.now(), runId: run.id })
        this.save(r)
        break
      }
      case 'dequeue':
        r.queue = r.queue.filter((t) => t.id !== b.id)
        this.save(r)
        break
      case 'pause':
        ensure(busy(r), '没有执行中的任务')
        await this.pause(r)
        break
      case 'transfer': {
        ensure(
          run && run.id === b.runId && run.turn && ['paused', 'blocked'].includes(run.status),
          '请先暂停当前任务再交接',
        )
        const to = r.agents.find((a) => a.id === b.id)
        ensure(
          to && to.id !== run.turn.agentId && to.enabled && !run.spoken?.includes(to.id),
          '需选择另一位可用的本项目成员',
        )
        ensure(
          !['error', 'exhausted'].includes(to.status) &&
            !(to.status === 'cooldown' && to.cooldownUntil > Date.now()) &&
            (!to.limit || to.limit > to.used),
          '目标成员不可用，请先恢复额度或调整配置',
        )
        run.turn.transferTo = to.id
        this.start(r)
        break
      }
      case 'resume':
        ensure(run && ['paused', 'blocked'].includes(run.status), '当前无法继续')
        this.start(r)
        break
      case 'stop':
        ensure(unfinished(r), '没有未完成的任务')
        await this.pause(r)
        if (direct(r)) this.threads.stop(r)
        run.status = 'cancelled'
        run.activeId = ''
        run.partial = ''
        for (const t of r.tasks.filter((t) => t.runId === run.id && t.status !== 'done'))
          t.status = 'cancelled'
        r.messages.push({
          id: uid(),
          role: 'system',
          text: '已结束本轮，保留已完成的结果。',
          kind: 'system',
          at: Date.now(),
          runId: run.id,
        })
        this.save(r)
        if (r.queue.length) this.begin(r, r.queue.shift())
        break
      default:
        throw new InputError('未知操作')
    }
    return { ok: true }
  }
  async close() {
    this.closing = true
    await Promise.all(this.state.rooms.map((r) => this.pause(r)))
    this.store.close()
  }
}
