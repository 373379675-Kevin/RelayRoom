import { randomUUID as uid } from 'node:crypto'
import { directContext, handoffContext, transferDirect, archiveDraft } from './direct.mjs'

export class InputError extends Error {}
const check = (ok, message) => {
  if (!ok) throw new InputError(message)
}
const clean = (value, length) => {
  const text = typeof value === 'string' ? value.trim() : ''
  check(text.length <= length, '内容过长，最多 ' + length + ' 个字符。')
  return text
}
const idle = (room) => !['queued', 'running', 'paused', 'blocked'].includes(room.run?.status)
const generation = (a) => a.connectionId || a.id
export function available(a) {
  return (
    a &&
    a.enabled &&
    !['error', 'exhausted'].includes(a.status) &&
    (a.status !== 'cooldown' || a.cooldownUntil <= Date.now()) &&
    (!a.limit || a.used < a.limit)
  )
}
const continuation =
  '接手这段会话，遵循用户最新的修改和原有约束，从最后进度继续。已完成的步骤不要重复。如果已全部交付，请简短确认现状并指出下一步，不要擅自执行新的外部操作。'

// One private thread is one durable work item. A recipient is never inferred from a project roster.
export class Threads {
  constructor(workspace) {
    this.ws = workspace
    this.switching = new Set()
  }

  create(b) {
    const a = this.ws.agent(b.id)
    check(a.enabled, '该成员尚未启用')
    if (a.provider !== 'demo') check(b.connection === generation(a), '成员的接口有变，请重新选择私聊对象。')
    const now = Date.now()
    const r = {
      id: uid(),
      kind: 'direct',
      ownerId: a.id,
      ownerConnection: generation(a),
      agentIds: [a.id],
      name: clean(b.name, 64) || '与' + a.name + '的对话',
      autoTitle: !clean(b.name, 64),
      brief: clean(b.brief, 6000),
      demo: a.provider === 'demo',
      backupId: '',
      backupConnection: '',
      messages: [],
      tasks: [],
      handoffs: [],
      queue: [],
      run: null,
      createdAt: now,
      updatedAt: now,
    }
    if (b.importRoom) {
      const group = this.ws.room(b.importRoom)
      check(
        group.kind !== 'direct' && group.demo === r.demo && group.agentIds.includes(a.id),
        '只能从该成员参与的群聊中提取',
      )
      const targeted = new Set(
        group.messages
          .filter((m) => m.role === 'user' && m.targetId === a.id && m.kind === 'goal')
          .map((m) => m.runId),
      )
      const done = new Set(
        group.messages
          .filter(
            (m) => targeted.has(m.runId) && m.role === 'agent' && m.agentId === a.id && m.kind === 'chat',
          )
          .map((m) => m.runId),
      )
      for (const m of group.messages) {
        if (!done.has(m.runId)) continue
        if (m.role === 'user' || (m.role === 'agent' && m.agentId === a.id)) {
          r.messages.push({
            id: uid(),
            role: m.role,
            kind: m.role === 'user' ? m.kind : 'direct',
            text: m.text,
            at: m.at,
            runId: m.runId,
            ...(m.role === 'agent'
              ? {
                  agentId: a.id,
                  author: m.author || a.name,
                  label: m.label || a.role,
                  avatar: m.avatar ?? a.avatar,
                }
              : {}),
          })
        }
      }
      check(r.messages.length, '当前项目中还没有这位成员完成的定向问答。')
      r.name = clean('与' + a.name + '的定向问答', 64)
      r.autoTitle = false
    }
    this.ws.bind(r)
    this.ws.state.rooms.push(r)
    this.ws.save(r)
    return r
  }

  demo() {
    const agents = this.ws.state.agents.filter((a) => a.provider === 'demo' && a.enabled)
    // The tutorial simulates a quota error regardless of the first member's actual status.
    const starters = agents.filter((a) => agents.some((other) => a.id !== other.id && available(other)))
    const a = starters.find((a) => a.id === 'xia') || starters.find((a) => a.id === 'lu') || starters[0]
    check(a, '演示需要一名可接手的成员，请在成员详情中恢复演示额度。')
    const r = this.create({ id: a.id, name: '岛屿来信 · 冷萃新品' })
    r.tutorial = true
    const first = uid(),
      now = Date.now()
    r.messages.push(
      {
        role: 'user',
        id: uid(),
        runId: first,
        kind: 'goal',
        at: now - 70000,
        text: '给我的独立咖啡品牌「岛屿来信」写一款冷萃新品发布文案，先构思风格。',
      },
      {
        role: 'agent',
        id: uid(),
        runId: first,
        kind: 'direct',
        agentId: a.id,
        author: a.name,
        label: a.role,
        avatar: a.avatar,
        at: now - 60000,
        text: '把新品写成一封寄到夏天的短笺。画面用海蓝和浅黄，语气像朋友捎来一句问候。海报上先说风味，再给一个到店的理由。',
      },
    )
    this.ws.begin(r, {
      id: uid(),
      mode: 'direct',
      simulate: true,
      goal: '改成无糖柚子冷萃，定价 26 元，不打折。请写出海报标题、正文和行动引导。',
    })
    return { id: r.id }
  }

  resolve(r, id) {
    const a = this.ws.agent(id)
    check(a.id !== r.ownerId, '当前已经是这位成员在处理。')
    check((a.provider === 'demo') === r.demo, '演示和真实私聊不能互转。')
    check(available(a), '接手成员当前不可用，请选择另一位。')
    return a
  }
  configure(r, b) {
    check(!this.ws.jobs.has(r.id), '请先暂停当前回复，再修改会话设置。')
    check(b.ownerId === r.ownerId, '负责人已经变化，请重新打开设置。')
    const name = clean(b.name, 64)
    const brief = clean(b.brief, 6000)
    const backup = b.backupId ? this.resolve(r, b.backupId) : null
    if (backup) check(b.connection === generation(backup), '备用成员的接口有变，请重新核对。')
    check(name, '请填写会话名称')
    Object.assign(r, {
      name,
      brief,
      autoTitle: false,
      backupId: backup?.id || '',
      backupConnection: backup ? generation(backup) : '',
    })
    this.ws.save(r)
  }
  assertEndpoint(r, a) {
    check(
      generation(a) === r.ownerConnection,
      '当前成员的接口或模型已变更，请先核对接收方，再允许继续使用此会话。',
    )
  }
  authorize(r, b) {
    const owner = this.ws.agent(r.ownerId)
    check(
      !this.ws.jobs.has(r.id) && b.ownerId === owner.id && b.connection === generation(owner),
      '成员配置有变化，请刷新后重试。',
    )
    r.ownerConnection = generation(owner)
    this.ws.save(r)
  }
  snapshot(r, id) {
    if (id) {
      const entry = r.handoffs.find((h) => h.id === id)
      check(entry, '找不到该次交接。')
      return { context: handoffContext(r, entry) }
    }
    return { context: directContext(r) }
  }
  route(r, to, reason) {
    // A completed round needs a new continuation, not a duplicated user message.
    if (idle(r)) {
      r.run = {
        id: uid(),
        mode: 'direct',
        stage: 'direct',
        status: 'queued',
        goal: continuation,
        partial: '',
        notes: '',
        activeId: '',
        createdAt: Date.now(),
        error: '',
        continuation: true,
      }
    }
    const item = transferDirect(r, to, reason)
    r.ownerConnection = generation(to)
    // A standing backup is scoped to the old A → B pair and never cascades.
    r.backupId = ''
    r.backupConnection = ''
    r.run.simulate = false
    this.ws.start(r)
    return { id: item?.id, ownerId: to.id }
  }
  auto(r) {
    const run = r.run
    if (
      run?.status !== 'blocked' ||
      !['quota', 'limit'].includes(run.errorCode) ||
      !r.backupId ||
      this.switching.has(r.id)
    )
      return false
    const a = this.ws.state.agents.find((a) => a.id === r.backupId)
    if (
      !available(a) ||
      r.backupConnection !== generation(a) ||
      a.id === r.ownerId ||
      (a.provider === 'demo') !== r.demo
    )
      return false
    this.route(r, a, run.errorCode)
    return true
  }
  async handover(r, b) {
    check(!this.switching.has(r.id), '正在交接，请勿重复操作。')
    check(
      r.messages.some((m) => m.role === 'user'),
      '请先给当前成员一项任务。',
    )
    check(
      b.ownerId === r.ownerId && (b.runId || '') === (r.run?.id || ''),
      '接手人或当前任务已经变化，请刷新后重试。',
    )
    const to = this.resolve(r, b.id)
    check(b.connection === generation(to), '接手成员的接口已变化，请重新确认。')
    const completed = idle(r)
    this.switching.add(r.id)
    try {
      if (this.ws.jobs.has(r.id)) await this.ws.pause(r)
      check(r.ownerId === b.ownerId, '当前会话已转交')
      this.resolve(r, b.id)
      check(generation(to) === b.connection, '成员配置已变化，请重新选择。')
      const reason = completed
        ? 'continue'
        : r.run.status === 'blocked'
          ? r.run.errorCode || 'manual'
          : 'manual'
      return this.route(r, to, reason)
    } finally {
      this.switching.delete(r.id)
    }
  }
  stop(r) {
    archiveDraft(r)
  }
}
