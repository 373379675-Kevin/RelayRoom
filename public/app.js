import { directUI } from './threads.js'
import { icons } from './icons.js'
import { drawAvatar, drawOffice } from './studio.js'
const $ = (s) => document.querySelector(s)
const escapeTable = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
const h = (t) => String(t ?? '').replace(/[&<>"']/g, (a) => escapeTable[a])
const icon = (name, n = 18) =>
  `<svg class="ic" width="${n}" height="${n}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name] || ''}</svg>`
const btn = (action, inner, cl = '', id = '', label = '', attrs = '') => {
  if (action === 'dm-open' || action === 'dm-import') {
    const selected = find(id)
    attrs += ' data-connection="' + h(selected?.connectionId || id) + '"'
  }
  return `<button type="button" class="${cl}" data-do="${action}" data-id="${h(id)}" ${label ? 'aria-label="' + h(label) + '" title="' + h(label) + '"' : ''} ${attrs}>${inner}</button>`
}
const ib = (action, ic, label, id = '', cl = '') => btn(action, icon(ic), 'icon ' + cl, id, label)
const ava = (a, size = 36) =>
  `<canvas class="ava" data-avatar="${a?.avatar ?? 4}" style="--size:${size}px" aria-hidden="true"></canvas>`
const $entry = $('#entry'),
  modal = $('#dialog'),
  layout = $('#workspace')
const names = {
  demo: '本地演示',
  openai: 'OpenAI 兼容',
  responses: 'OpenAI Responses',
  anthropic: 'Anthropic',
  dify: 'Dify',
}
const stageName = { plan: '正在分配任务', work: '正在执行任务', chat: '正在输入', review: '正在验收成果' }
const hh = (at) =>
  at ? new Date(at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }) : ''
let state,
  room,
  mode = 'project',
  target = '',
  scenePage = 0,
  hideScene = localStorage.scene === 'hide',
  drafts = {},
  lastKey = '',
  forceScroll = true
let historyCount = 65,
  toastTimer,
  currentForm,
  pausedUI = false
const find = (id) => state.agents.find((a) => a.id === id)
const who = (id) => find(id)?.name || '原成员'
const team = () => room.agentIds.map(find).filter(Boolean)
const manager = (id) => room.managerId === id
const specialty = (a) => (a.role === '项目经理' ? '项目统筹' : a.role)
const projectRole = (a) => (manager(a.id) ? '项目经理' : specialty(a))
const direct = () => room?.kind === 'direct'
const busy = () => ['running', 'queued'].includes(room.run?.status)
const unfinished = () => busy() || ['paused', 'blocked'].includes(room.run?.status)
function health(a) {
  if (!a?.enabled) return ['off', '未启用']
  if (a.status === 'exhausted' || (a.limit && a.used >= a.limit)) return ['empty', '额度用尽']
  if (a.status === 'error') return ['empty', '配置异常']
  if (a.status === 'cooldown' && a.cooldownUntil > Date.now()) return ['wait', '冷却中']
  if (state.rooms.some((r) => r.run?.activeId === a.id && r.run.status === 'running'))
    return ['active', '工作中']
  return ['online', '可用']
}
const dot = (a) => `<i title="${health(a)[1]}" class="dot ${health(a)[0]}"></i>`
function paint(el) {
  for (const canvas of el.querySelectorAll('canvas[data-avatar]'))
    drawAvatar(canvas, Number(canvas.dataset.avatar))
}
function html(el, src) {
  el = typeof el === 'string' ? $(el) : el
  if (el._content === src) return false
  el.innerHTML = src
  paint(el)
  el._content = src
  return true
}
function toast(text) {
  const el = $('#toast')
  el.hidden = false
  el.textContent = text
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => (el.hidden = true), 3900)
}
function sidebar() {
  const members = direct()
    ? state.agents.filter((a) => a.enabled && room.demo === (a.provider === 'demo'))
    : team()
  html(
    '#sidebar',
    `<div class="brand"><img src="/logo.svg" width="34" height="34" alt="">RelayRoom${ib('collapse', 'X', '关闭侧栏', '', 'mobile')}</div>
    <div class="side-scroll">
      ${dm.sidebar()}
      <div class="side-title">我的项目${ib('room-new', 'Plus', '新建项目')}</div>
      ${state.rooms
        .filter((r) => r.kind !== 'direct')
        .map((r) =>
          btn(
            'room-open',
            icon(r.demo ? 'BriefcaseBusiness' : 'Folder', 17) +
              `<span>${h(r.name)}</span>` +
              (['queued', 'running'].includes(r.run?.status) ? '<i class="dot active"></i>' : ''),
            'nav-row ' + (r.id === room.id ? 'sel' : ''),
            r.id,
          ),
        )
        .join('')}
      <div class="side-line"></div>
      <div class="side-title">${direct() ? '可私聊成员' : '项目成员'} <span>${members.length}</span>${direct() ? ib('agents', 'Settings2', '管理成员') : ib('team', 'Settings2', '管理项目成员')}</div>
      ${members
        .map(
          (a) =>
            '<div class="member-tools">' +
            btn(
              'member',
              `<div class="face">${ava(a, 35)}${dot(a)}</div><div class="col"><b>${h(a.name)} ${manager(a.id) ? icon('Crown', 14) : ''}</b><small class="${health(a)[0]}">${health(a)[0] === 'online' ? h(projectRole(a)) : health(a)[1]}</small></div>`,
              'member',
              a.id,
              '查看 ' + a.name,
            ) +
            ib('dm-open', 'MessageCircle', '单独给 ' + a.name + ' 下达指令', a.id, 'private-trigger') +
            '</div>',
        )
        .join('')}
      ${btn('agent-new', icon('Plus', 16) + '添加 Agent', 'nav-row create')}
    </div>
    <div class="sidebar-bottom">
      ${btn('agents', icon('Bot') + 'Agent 管理', 'nav-row')}
      ${btn('help', icon('CircleHelp') + '使用指南', 'nav-row')}
      <div class="foot-status"><i class="dot online"></i><span>本地服务在线</span><small>v0.2.0</small></div>
    </div>`,
  )
}
function header() {
  if (direct()) return dm.renderTop()
  html(
    '#top',
    `${ib('nav', 'Menu', '我的项目', '', 'mobile')}<h1>${h(room.name)}</h1>${room.demo ? '<span class="badge purple">演示项目</span>' : '<span class="badge green">已接入</span>'}
    <div class="grow"></div>
    ${room.demo && !unfinished() ? btn('simulate', icon('CirclePlay', 16) + '演示接力', 'btn soft desktop', '', '模拟成员额度耗尽，下一位接手') : ''}
    ${btn('team', icon('Settings2', 16) + '<span>团队设置</span>', 'btn ghost team-btn', '', '团队设置')}
    ${btn('agent-new', icon('Plus', 17) + '接入 Agent', 'btn solid desktop')}
    ${ib('inspect', 'PanelRight', '任务与接力', '', 'compact')}`,
  )
}
function office() {
  const el = $('#scene')
  if (direct()) {
    el.hidden = true
    el._key = null
    return
  }
  const members = team()
  const pages = Math.ceil(members.length / 4)
  const active = busy() ? room.run?.activeId : ''
  if (scenePage >= pages) scenePage = 0
  if (active && el._active !== active)
    scenePage = Math.max(0, Math.floor(members.findIndex((m) => m.id === active) / 4))
  el._active = active
  const slice = members.slice(scenePage * 4, scenePage * 4 + 4)
  const key = JSON.stringify([
    slice.map((a) => [a.id, a.avatar, a.name, a.role, health(a)[0]]),
    active,
    room.managerId,
    hideScene,
    pages,
  ])
  if (el._key === key) return
  el._key = key
  el.hidden = hideScene
  el.innerHTML = `<div class="office"><canvas aria-label="${h(slice.map((a) => a.name).join('、'))} 的工作室"></canvas>
    <div class="stations">${slice.map((a) => btn('member', '', a.id === active ? 'writing' : '', a.id, a.name + ' · ' + projectRole(a) + ' · ' + health(a)[1])).join('')}</div>
    ${pages > 1 ? `<div class="pager">${ib('scene-back', 'ChevronLeft', '上一组成员')}${scenePage + 1}/${pages}${ib('scene-next', 'ChevronRight', '下一组成员')}</div>` : ''}</div>`
  if (!hideScene)
    drawOffice(el.querySelector('canvas'), { members: slice, activeId: active, managerId: room.managerId })
}
const msgRole = (m) =>
  m.label ||
  (m.actingManager
    ? '代理经理'
    : m.kind === 'plan' || m.kind === 'review'
      ? '项目经理'
      : find(m.agentId)
        ? projectRole(find(m.agentId))
        : '成员')
function renderMessage(m) {
  if (direct() && m.role === 'system' && m.handoffId)
    return `<div class="swap dm-swap">${btn('handoff', icon('ArrowRightLeft', 14) + h(m.text) + ' · 查看原文 ' + icon('ChevronRight', 13), '', m.handoffId)}</div>`
  if (m.role === 'system' && m.handoffId) {
    const item = room.handoffs.find((i) => i.id === m.handoffId)
    if (item)
      return `<div class="swap">${btn('handoff', icon('ArrowLeftRight', 14) + `${h(item.fromName || who(item.from))}${h(item.reason)}，${h(item.toName || who(item.to))} 已接力 ${icon('ChevronRight', 13)}`, '', item.id)}</div>`
  }
  if (m.role === 'system') return `<p class="system">${h(m.text)}</p>`
  if (m.role === 'user')
    return `<article class="mine"><div><div class="by"><time>${hh(m.at)}</time>我</div><div class="bubble">${m.kind === 'note' ? '<strong>补充要求　</strong>' : ''}${m.targetId ? '@' + h(who(m.targetId)) + ' ' : ''}${h(m.text)}</div></div></article>`
  const a = m.author ? { name: m.author, avatar: m.avatar } : find(m.agentId)
  const label =
    m.kind === 'draft' ? '中断草稿' : direct() ? m.label || find(m.agentId)?.role || '成员' : msgRole(m)
  return `<article class="${m.kind === 'draft' ? 'draft-line' : ''}">${btn('member', ava(a, 36), 'person', m.agentId, a?.name || '原成员')}<div>
    <div class="by"><b>${h(m.author || who(m.agentId))}</b><span class="role ${['项目经理', '代理经理'].includes(label) ? 'manager' : ''}">${['项目经理', '代理经理'].includes(label) ? icon('Crown', 12) : ''}${h(label)}</span><time>${hh(m.at)}</time>
    ${m.live || !m.id ? '' : ib('copy', 'Copy', '复制消息', m.id, 'copy')}</div>
    <div class="bubble">${h(m.text)}${m.live ? '<span class="typing">•••</span>' : ''}</div>
  </div></article>`
}
function chat() {
  const r = room.run
  if (!direct())
    html(
      '#chatnav',
      `<h2>项目群聊 <span>${team().length}</span></h2><div class="grow"></div>
    ${room.demo && !unfinished() ? btn('simulate', icon('CirclePlay', 15) + '演示接力', 'text-button mobile') : ''}
    ${room.messages.length ? ib('export', 'Download', '导出项目记录') : ''}
    ${ib('scene', '' + (hideScene ? 'ChevronDown' : 'ChevronUp'), hideScene ? '展开工作室' : '收起工作室')}`,
    )
  const el = $('#chat')
  const pinned = forceScroll || el.scrollHeight - el.scrollTop - el.clientHeight < 70
  const old = el.scrollTop
  const live =
    direct() && r?.partial && !busy()
      ? renderMessage({ role: 'agent', agentId: room.ownerId, text: r.partial, kind: 'draft', live: false })
      : busy() && r.activeId
        ? renderMessage({
            role: 'agent',
            agentId: r.activeId,
            live: true,
            text:
              ((r.stage === 'chat' || r.stage === 'work' || direct()) && r.partial) ||
              stageName[r.stage] ||
              (direct() ? '正在回复' : '正在准备'),
            kind: r.stage,
          })
        : ''
  const content =
    room.messages.slice(-historyCount).map(renderMessage).join('') ||
    (direct()
      ? dm.welcome()
      : `<div class="welcome">${ava(find(room.managerId), 50)}<h3>${h(who(room.managerId))} 已就位</h3><p>发一个目标，由项目经理分配任务。<br>也可以切换到群聊，让每位成员说说想法。</p></div>`)
  const changed = html(
    el,
    `${room.messages.length > historyCount ? btn('more', '查看更早的消息', 'more') : ''}${content}${live}`,
  )
  if (changed || forceScroll) el.scrollTop = pinned ? el.scrollHeight : old
  forceScroll = false
}
const taskNames = {
  pending: '待执行',
  running: '执行中',
  blocked: '等待中',
  done: '已完成',
  cancelled: '已结束',
}
function inspector() {
  if (direct()) return dm.inspector()
  const latest = room.run?.mode === 'project' ? room.run.id : room.tasks.at(-1)?.runId
  const tasks = room.tasks.filter((t) => t.runId === latest)
  const done = tasks.filter((t) => t.status === 'done').length
  const item = room.handoffs.at(-1)
  const crew = team()
  const view = `<div class="ins-title"><h2>任务看板</h2><div class="grow"></div>${ib('tasks', 'History', '全部任务记录')}${ib('collapse', 'X', '关闭面板', '', 'compact')}</div>
    <section class="board">
      ${
        tasks.length
          ? `<div class="line"><small>${done === tasks.length ? '本轮任务已完成' : '任务进度'}</small><b>${done} <span>/ ${tasks.length}</span></b></div>
        <div class="meter"><i style="width:${(done / tasks.length) * 100}%"></i></div>
        <div class="tasklist">${tasks
          .map((t) =>
            btn(
              'task',
              `<span class="check ${t.status}">${icon(t.status === 'done' ? 'Check' : t.status === 'running' ? 'Loader' : t.status === 'blocked' ? 'Pause' : 'Circle', t.status === 'done' ? 12 : 16)}</span>
          <div class="col"><b>${h(t.title)}</b><small>${ava(find(t.agentId), 17)}${h(who(t.agentId))} <i>·</i> ${taskNames[t.status]}${t.revision ? ' · 返工' : ''}</small></div>${icon('ChevronRight', 15)}`,
              'task',
              t.id,
            ),
          )
          .join('')}</div>`
          : '<p class="empty">经理拆分任务后，可以在这里查看分工和进度。</p>'
      }
    </section>
    <div class="sep"></div>
    <div class="ins-title"><h2>接力记录</h2><div class="grow"></div>${btn('handoffs', '全部 ' + room.handoffs.length + icon('ChevronRight', 14), 'text-button')}</div>
    ${
      item
        ? `<section class="relay">
      <div class="duo"><div>${ava(find(item.from), 34)}${h(item.fromName || who(item.from))}</div><div class="arrow">${icon('ArrowRight', 19)}</div><div>${ava(find(item.to), 34)}${h(item.toName || who(item.to))}</div></div>
      <p>${h(item.reason)} · 已移交上下文</p>
      ${btn('handoff', icon('FileText', 14) + '查看交接内容', 'btn outline', item.id)}
    </section>`
        : '<p class="empty">遇到额度或连接问题时，下一位可用成员会接手。</p>'
    }
    <div class="sep"></div>
    <div class="ins-title"><h2>接力顺序</h2><div class="grow"></div>${ib('team', 'Settings2', '调整顺序')}</div>
    <div class="flow">${[...crew.filter((a) => !manager(a.id)), ...crew.filter((a) => manager(a.id))].map((a) => btn('member', ava(a, 29), 'person', a.id, a.name + ' · ' + health(a)[1])).join(icon('ChevronRight', 13))}</div>
    <p class="aside-note">执行任务时，先按顺序找可用成员，最后由经理接手。</p>
    ${room.demo ? `<div class="demo-note">${icon('Info', 15)}<span>本项目使用模拟回复，不消耗真实额度。${btn('help', '接入指南', 'link')}</span></div>` : ''}`
  html('#inspector', view)
}
function composer() {
  if (direct()) return dm.composer()
  const r = room.run
  if (!unfinished() && mode === 'note') mode = 'project'
  if (target && !room.agentIds.includes(target)) target = ''
  const pending = room.queue.length
  html(
    '#notice',
    `${
      unfinished()
        ? `<div class="run-notice ${busy() ? '' : 'hold'}"><span>${busy() ? icon('Activity', 16) : icon('CirclePause', 16)}${h(r.error || (busy() ? who(r.activeId) + ' · ' + (stageName[r.stage] || '准备中') : '已暂停，进度已保留'))}</span>
    ${busy() ? btn('pause', icon('Pause', 13) + '暂停', 'mini') : (r.turn ? btn('transfer', icon('ArrowLeftRight', 13) + '换人', 'mini') : '') + btn('resume', icon('Play', 13) + '继续', 'mini')}
    ${ib('stop', 'Square', '结束本轮')}</div>`
        : ''
    }${pending ? btn('queue', '排队中 ' + pending + ' 项' + icon('ChevronRight', 13), 'text-button') : ''}`,
  )
  html(
    '#tools',
    `<div class="modes">${[['project', 'ListTodo', '项目任务'], ['chat', 'MessagesSquare', '群聊'], ...(unfinished() ? [['note', 'PencilLine', '补充要求']] : [])].map(([k, ic, n]) => btn('mode', icon(ic, 15) + n, mode === k ? 'selected' : '', k)).join('')}</div>
    ${mode !== 'note' ? btn('mention', icon('AtSign', 17) + (target ? h(who(target)) : mode === 'chat' ? '全员' : ''), 'mention-btn', '', '指定成员') : ''}
    <div class="grow"></div><span class="hint">Enter 发送</span>
    ${btn('send', icon('ArrowUp', 20), 'send', '', '发送')}`,
  )
  $entry.placeholder =
    mode === 'project'
      ? unfinished()
        ? '输入下一个目标，当前任务完成后自动开始…'
        : '给团队发布任务，项目经理会自动分工…'
      : mode === 'note'
        ? '补充要求，从下一次成员调用开始生效…'
        : target
          ? '对 ' + who(target) + ' 说点什么…'
          : '和团队聊聊，或 @ 指定成员…'
}
function render() {
  layout.classList.toggle('direct', direct())
  $('#chat').setAttribute('aria-label', direct() ? '独立私聊' : '项目群聊')
  $entry.setAttribute('aria-label', direct() ? '私聊指令' : '群聊消息或项目目标')
  sidebar()
  header()
  office()
  inspector()
  composer()
  chat()
}
async function refresh() {
  const seq = ++refresh.n
  const res = await fetch('/api/state')
  if (!res.ok) throw Error('无法读取本地状态')
  const snapshot = await res.json()
  if (seq < refresh.applied) return
  refresh.applied = seq
  state = snapshot
  const selected = room?.id || sessionStorage.relayRoom || localStorage.roomId
  room = state.rooms.find((r) => r.id === selected) || state.rooms[0]
  if (room.id !== lastKey) {
    lastKey = room.id
    forceScroll = true
    scenePage = 0
    historyCount = 65
  }
  render()
}
refresh.n = refresh.applied = 0
async function act(action, data = {}) {
  const res = await fetch('/api/action', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-RelayRoom': '1' },
    body: JSON.stringify({ action, roomId: room.id, runId: room.run?.id, ownerId: room.ownerId, ...data }),
  })
  const reply = await res.json()
  if (!res.ok) throw Error(reply.error || '操作失败')
  await refresh()
  return reply
}

const field = (label, input, help = '') =>
  `<label class="field"><span>${label}</span>${input}${help ? '<small>' + help + '</small>' : ''}</label>`
const input = (name, value = '', ph = '', attrs = '') =>
  `<input name="${name}" value="${h(value)}" placeholder="${h(ph)}" ${attrs}>`
const inputArea = (name, value = '', ph = '', attrs = '') =>
  `<textarea name="${name}" placeholder="${h(ph)}" ${attrs}>${h(value)}</textarea>`
const opt = (key, name, selected = false) =>
  `<option value="${h(key)}" ${selected ? 'selected' : ''}>${h(name)}</option>`
function show(title, content, footer = '', wide = false) {
  currentForm = null
  modal.className = wide ? 'wide' : ''
  modal.innerHTML = `<form id="details"><div class="dlg-head"><h2>${h(title)}</h2>${ib('dismiss', 'X', '关闭')}</div>
    <div class="dlg-content">${content}</div>
    <div class="form-error" hidden></div>
    ${footer ? '<div class="dlg-foot">' + footer + '</div>' : ''}</form>`
  paint(modal)
  if (!modal.open) modal.showModal()
  $('.dlg-content').scrollTop = 0
  layout.classList.remove('show-nav', 'show-inspect')
}
const cancel = () => btn('dismiss', '取消', 'btn outline')
const saveBtn = (label) => `<button type="submit" class="btn solid">${label}</button>`
const textBlock = (label, text) =>
  `<div class="detail"><b>${label}</b><div class="rich">${h(text)}</div></div>`
function showMember(id) {
  const a = find(id)
  if (!a) return toast('成员已移除')
  const status = health(a)
  const hasHistory =
    !direct() &&
    room.messages.some(
      (m) =>
        m.targetId === a.id &&
        room.messages.some(
          (reply) => reply.runId === m.runId && reply.agentId === a.id && reply.kind === 'chat',
        ),
    )
  show(
    '成员详情',
    `<div class="profile">${ava(a, 56)}<div><h3>${h(a.name)} ${manager(id) ? icon('Crown', 15) : ''}</h3><p>${h(specialty(a))} · ${status[1]}</p></div></div>
    <div class="summary"><p>接入方式 <b>${h(names[a.provider])}</b></p>${a.provider !== 'demo' ? `<p>模型 / 应用 <b>${h(a.model)}</b></p>` : ''}
    <p>本机调用 <b>${a.used} 次 / ${a.limit || '不限'}</b></p></div>
    ${textBlock('角色指令', a.prompt || '尚未设置')}
    ${a.enabled ? `<div class="member-actions">${btn('dm-open', icon('MessageCircle', 16) + '发起独立私聊', 'btn solid', a.id)}${hasHistory ? btn('dm-import', '从群聊提取和我的定向问答', 'btn outline', a.id) : ''}</div>` : ''}
    <p class="sub">本机调用按尝试请求次数计算。外部平台的实际余额请在对应平台查看。恢复可用会清零本地计数，无法为外部账号充值。</p>`,
    btn('reset', '恢复可用', 'btn outline', id) +
      `<div class="grow"></div>` +
      btn('agent-edit', '编辑配置', 'btn solid', id),
  )
}
function agentList() {
  show(
    'Agent 管理',
    `<p class="sub">每个成员独立设置身份、模型和调用上限。真实成员可以加入多个项目。</p>
    ${state.agents
      .map(
        (
          a,
        ) => `<div class="list-row">${ava(a, 36)}<div class="col"><b>${h(a.name)} ${dot(a)}</b><small>${h(specialty(a))} · ${h(a.model)} · ${health(a)[1]}</small></div>
    ${a.enabled ? ib('dm-open', 'MessageCircle', '新建与 ' + a.name + ' 的私聊', a.id) : ''}${ib('member', 'Info', '查看成员', a.id)}${ib('agent-edit', 'Pencil', '编辑 ' + a.name, a.id)}${!state.rooms.some((r) => r.agentIds.includes(a.id) || r.backupId === a.id) ? ib('remove', 'Trash2', '移除成员', a.id) : ''}</div>`,
      )
      .join('')}`,
    btn('agent-new', icon('Plus', 16) + '接入 Agent', 'btn solid'),
  )
}
const providers = {
  openai: ['OpenAI 兼容 · Chat Completions', 'https://api.openai.com/v1', '示例：gpt-4.1-mini'],
  deepseek: ['DeepSeek · OpenAI 兼容', 'https://api.deepseek.com/v1', '填写服务商提供的模型 ID'],
  local: ['Ollama · 本机 OpenAI 兼容', 'http://127.0.0.1:11434/v1', '例如 qwen3:8b'],
  responses: ['OpenAI · Responses', 'https://api.openai.com/v1', '示例：gpt-4.1-mini'],
  anthropic: ['Anthropic · Messages', 'https://api.anthropic.com/v1', '填写 Claude 模型 ID'],
  dify: ['Dify · Agent / Chatflow', 'https://api.dify.ai/v1', ''],
  demo: ['本地演示 · 模拟回复', '', ''],
}
function editAgent(id) {
  const old = id ? find(id) : null
  const a = old || {
    name: '',
    role: '',
    provider: 'openai',
    avatar: state.agents.length % 8,
    enabled: true,
    prompt: '',
  }
  const demo = a.provider === 'demo'
  const list = Object.entries(providers).filter(([k]) => !old || demo === (k === 'demo'))
  const selected =
    Object.entries(providers).find(
      ([k, v]) => ['deepseek', 'local'].includes(k) && v[1] === a.baseUrl && a.provider === 'openai',
    )?.[0] || a.provider
  const footer =
    (old && !demo ? btn('test', '测试已保存配置', 'btn outline', a.id) : '') +
    '<div class="grow"></div>' +
    cancel() +
    saveBtn(old ? '保存配置' : '保存成员')
  show(
    old ? '编辑 Agent' : '接入 Agent',
    `<div class="avatars">${Array.from({ length: 8 }, (_, i) => `<label title="形象 ${i + 1}"><input type="radio" name="avatar" value="${i}" ${i === a.avatar ? 'checked' : ''} aria-label="形象 ${i + 1}">${ava({ avatar: i }, 39)}</label>`).join('')}</div>
    <div class="fields">${field('成员名称', input('name', a.name, '例如 阿洛', 'required maxlength="24"'))}
      ${field('职责', input('role', a.role, '例如 数据分析', 'required maxlength="36"'))}</div>
    ${field('角色指令', inputArea('prompt', a.prompt, '擅长什么、怎样配合其他人、有什么交付标准…', 'rows="2" maxlength="6000"'))}
    ${field('接入方式', `<select name="provider" id="provider">${list.map(([k, v]) => opt(k, v[0], k === selected)).join('')}</select>`)}
    <div id="connection"></div>
    <div class="fields">${field('本机调用上限', input('limit', a.limit ?? 0, '不限', 'type="number" min="0" max="10000000"'), '0 为不限，可随时重置。')}
      <label class="check-label"><input name="enabled" type="checkbox" ${a.enabled ? 'checked' : ''}>启用此成员</label></div>
    <p class="sub">密钥只保存在本机。项目对话和工作进度将发给加入该项目的接口，请只选可信的服务。</p>`,
    footer,
    true,
  )
  const update = () => {
    const p = $('#provider').value
    const prev = old && selected === p
    const config = providers[p]
    $('#connection').innerHTML =
      p === 'demo'
        ? '<p class="sub">本地模拟，无需配置接口或密钥。</p>'
        : field(
            '基础地址',
            input(
              'baseUrl',
              prev ? a.baseUrl : config[1],
              'https://…/v1',
              'required type="url" maxlength="500" autocomplete="off"',
            ),
            '填写包含版本路径的基础地址，系统会自动补全接口。',
          ) +
          (p === 'dify'
            ? '<p class="sub">使用已发布应用的 API Key，当前支持无必填自定义变量的对话应用。请避免会直接执行不可逆操作的工具。</p>'
            : field('模型 ID', input('model', prev ? a.model : '', config[2], 'required maxlength="128"'))) +
          field(
            p === 'dify' ? 'Dify App Key' : 'API Key',
            input(
              'apiKey',
              '',
              prev && a.hasKey
                ? '已保存 · 留空沿用原密钥'
                : p === 'local'
                  ? '本机免密服务可留空'
                  : '输入服务商签发的 API 密钥',
              'type="password" maxlength="8192" autocomplete="new-password"',
            ),
            prev && a.hasKey
              ? '切换接口或地址时需重新填写密钥。'
              : '测试连接会发出一次实际请求，可能消耗额度。',
          ) +
          (prev && a.hasKey
            ? '<label class="check-label"><input name="clearKey" type="checkbox">清除已保存的密钥（仅本机接口可留空）</label>'
            : '')
  }
  update()
  $('#provider').onchange = update
  currentForm = async (form) => {
    const data = Object.fromEntries(new FormData(form))
    data.avatar = +data.avatar
    data.provider = ['local', 'deepseek'].includes(data.provider) ? 'openai' : data.provider
    data.enabled = form.elements.enabled.checked
    if (old) data.id = old.id
    const result = await act('agent', data)
    if (old) {
      modal.close()
      toast('成员配置已保存')
      return
    }
    const real = data.provider !== 'demo'
    show(
      '成员已保存',
      `<div class="profile">${ava(find(result.id), 52)}<div><h3>${h(data.name)}</h3><p>${h(data.role)} · ${h(names[data.provider])}</p></div></div>
      <p class="sub">${real ? '可先测试连接，会发出一次真实请求。新建项目时选择参与成员，并任命项目经理。' : '演示成员只参与本地模拟。'}</p>
      ${real ? btn('test', icon('PlugZap', 15) + '测试连接', 'btn outline', result.id) : ''}`,
      btn('agent-new', '继续接入', 'btn outline') +
        btn('dm-open', '直接私聊', 'btn solid', result.id) +
        (room.demo !== real && !direct() && !unfinished()
          ? btn('include', '加入当前项目', 'btn outline', result.id)
          : '') +
        btn('room-from', '新建项目', 'btn solid', result.id),
    )
  }
}
function editRoom(existing = false, addId = '') {
  const base = existing ? room : null
  const demo =
    base?.demo ?? (addId ? find(addId).provider === 'demo' : !state.agents.some((a) => a.provider !== 'demo'))
  let pool = state.agents.filter((a) => (a.provider === 'demo') === demo)
  let ids = base
    ? [...base.agentIds]
    : pool
        .filter((a) => a.enabled)
        .slice(0, 32)
        .map((a) => a.id)
  if (addId && !ids.includes(addId)) ids.push(addId)
  let pm = base?.managerId || ids[0]
  const refreshList = () => {
    const selected = ids.map(find)
    if (!ids.includes(pm)) pm = ids[0]
    const cards = selected
      .map(
        (a, i) => `<div class="list-row config">
      <span class="order">${i + 1}</span>${ava(a, 31)}
      <div class="col"><b>${h(a.name)}</b><small>${h(specialty(a))} · ${health(a)[1]}</small></div>
      ${btn('promote', icon('Crown', 14) + (pm === a.id ? '经理' : '任命'), 'appoint ' + (pm === a.id ? 'selected' : ''), a.id, '任命 ' + a.name + ' 为项目经理')}
      ${ib('earlier', 'MoveUp', '上移 ' + a.name, a.id)}${ib('later', 'MoveDown', '下移 ' + a.name, a.id)}${ib('exclude', 'X', '移出 ' + a.name, a.id)}</div>`,
      )
      .join('')
    const other = pool.filter((a) => !ids.includes(a.id))
    $('#choices').innerHTML =
      cards +
      (other.length
        ? `<p class="sub">可加入的成员</p><div class="flex wrap">${other.map((a) => btn('pick', icon('Plus', 14) + h(a.name), 'btn outline', a.id)).join('')}</div>`
        : '')
    paint($('#choices'))
  }
  show(
    base ? '团队设置' : '新建项目',
    `${field('项目名称', input('name', base?.name, '例如 数据产品开发', 'required maxlength="48"'))}
    ${field('项目简报', inputArea('brief', base?.brief, '写下背景、目标和长期要求，所有参与成员都能看到。', 'rows="3" maxlength="4000"'))}
    <div class="label-line"><b>${demo ? '演示成员' : '项目成员'}</b>${!base ? btn('agent-new', icon('Plus', 14) + '接入 Agent', 'link') : ''}</div>
    <p class="sub">任命一位经理，其余成员按列表顺序接力。经理负责任务分派和最终验收，工作无人接手时兜底。</p>
    <div id="choices"></div>
    <div class="tip">${icon('Info', 16)}${demo ? '演示项目只使用本地模拟。接入真实 Agent 后，可单独创建真实项目。' : '成员会收到本项目的近期对话、任务和交接内容。请确认以上接口均可接收这些资料。'}</div>`,
    cancel() + saveBtn(base ? '保存设置' : '创建项目'),
    true,
  )
  refreshList()
  $('#choices').onclick = (e) => {
    const button = e.target.closest('button')
    if (!button) return
    e.stopPropagation()
    const { do: key, id } = button.dataset
    const i = ids.indexOf(id)
    if (key === 'pick') ids.push(id)
    if (key === 'exclude') ids.splice(i, 1)
    if (key === 'promote') pm = id
    if (key === 'earlier' && i > 0) [ids[i], ids[i - 1]] = [ids[i - 1], ids[i]]
    if (key === 'later' && i < ids.length - 1) [ids[i], ids[i + 1]] = [ids[i + 1], ids[i]]
    refreshList()
  }
  currentForm = async (form) => {
    const { id } = await act('room', {
      id: base?.id,
      name: form.elements.name.value,
      brief: form.elements.brief.value,
      agentIds: ids,
      managerId: pm,
    })
    modal.close()
    if (!base) switchRoom(id)
    toast(base ? '团队设置已更新' : '已创建项目')
  }
}
function switchRoom(id) {
  drafts[room.id] = { text: $entry.value, mode, target }
  const draft = drafts[id]
  $entry.value = draft?.text || ''
  target = draft?.target || ''
  mode = draft?.mode || 'project'
  sessionStorage.relayRoom = id
  localStorage.roomId = id
  room = state.rooms.find((i) => i.id === id)
  layout.classList.remove('show-nav', 'show-inspect')
  $('#mention').hidden = true
  lastKey = id
  historyCount = 65
  forceScroll = true
  scenePage = 0
  render()
}
function showTask(id) {
  const t = room.tasks.find((t) => t.id === id)
  show(
    '任务详情',
    `<h3>${h(t.title)}</h3><p class="flex">${ava(find(t.agentId), 26)} ${h(who(t.agentId))} · ${taskNames[t.status]}</p>
    ${textBlock('经理的分派', t.detail || t.title)}
    ${t.feedback ? textBlock('退回意见', t.feedback) + textBlock('上一版', t.previousResult) : ''}
    ${t.result ? textBlock('交付成果', t.result) : room.run?.taskId === id ? textBlock('当前草稿', room.run.partial || '尚未生成') : ''}`,
    btn('dismiss', '关闭', 'btn outline'),
    true,
  )
}
function showHandoff(id) {
  if (direct()) return dm.preview(id)
  const item = room.handoffs.find((i) => i.id === id)
  show(
    '交接内容',
    `<div class="flex transfer">${ava(find(item.from), 36)} ${h(item.fromName || who(item.from))} ${icon('ArrowRight')} ${ava(find(item.to), 36)} ${h(item.toName || who(item.to))}</div><p class="sub">${hh(item.at)} · ${h(item.reason)}${room.demo ? ' · 模拟交接' : ''}</p>
    ${textBlock('接手成员收到的项目上下文', item.context)}`,
    btn('copy-context', icon('Copy', 15) + '复制上下文', 'btn outline', id) +
      btn('dismiss', '完成', 'btn solid'),
    true,
  )
}
function showHistory(type) {
  const isTask = type === 'tasks'
  const rows = isTask ? room.tasks : room.handoffs
  show(
    isTask ? '全部任务' : '接力记录',
    rows.length
      ? rows
          .slice()
          .reverse()
          .map((t) =>
            btn(
              isTask ? 'task' : 'handoff',
              `<div class="col"><b>${isTask ? h(t.title) : h(t.fromName || who(t.from)) + ' → ' + h(t.toName || who(t.to))}</b><small>${isTask ? h(who(t.agentId)) + ' · ' + taskNames[t.status] : h(t.reason) + ' · ' + new Date(t.at).toLocaleString('zh-CN')}</small></div>${icon('ChevronRight', 16)}`,
              'list-row clickable',
              t.id,
            ),
          )
          .join('')
      : '<p class="sub">还没有记录。</p>',
  )
}
function guide() {
  show(
    '使用指南',
    `<h3>先私聊，再按需要交接</h3>
  ${textBlock('独立指令', '点左侧「发起私聊」或成员旁的对话图标。可以给同一成员分别开多条会话，私聊不会带入其他项目或私聊的内容。')}
  ${textBlock('一键交接', '点右侧候选人，把本条会话的原文、补充要求和中断草稿交给对方。也可以在私聊设置里预先指定一位备用成员。超过模型上下文上限时保留现场，随时可以改用更大窗口的接口。')}
  <h3>让团队开始工作</h3>
  ${textBlock('1　试一次自动接力', '点击「演示接力」。演示项目会模拟第一位执行者额度用尽，你可以打开接力记录，查看下一位实际收到的上下文。')}
  ${textBlock('2　接入自己的 Agent', '为每位成员设置接口、模型和角色指令，再新建真实项目。至少两位独立可用的成员才能接力。共用同一账户时，额度可能一起耗尽。')}
  ${textBlock('3　指定项目经理', '在团队设置中点击皇冠任命经理。项目任务会按计划依次执行，最后由经理验收。群聊模式让可用成员轮流发言，也能 @ 一人。')}
  ${textBlock('4　调整进行中的工作', '用「补充要求」给下一次调用增加约束。也可以暂停并指定另一位成员立即接手，或把下一轮任务放进队列。全部不可用时保留进度，在成员详情中恢复后点继续。')}
  ${textBlock('5　了解接力边界', '项目群聊会节选长内容。独立私聊会交接整条对话原文，长记录可能增加接口费用。看不到外部产品的私有历史、隐藏推理、浏览器或文件状态。外部工具的操作可能已经执行，请勿自动重试不可逆操作。')}
  <p class="sub">工作区保存在本机 ~/.relayroom，关闭页面后本地服务仍可执行。服务退出时会保留检查点，下次启动手动继续。</p>`,
    btn('agent-new', icon('Plus', 15) + '接入 Agent', 'btn solid'),
  )
}

function mention() {
  const p = $('#mention')
  html(
    p,
    `<b>选择发言人</b>${btn('target', icon('UsersRound', 18) + '全员讨论', 'pick')}${team()
      .map((a) =>
        btn(
          'target',
          ava(a, 25) + h(a.name) + '<small>' + h(specialty(a)) + '</small>' + dot(a),
          'pick',
          a.id,
        ),
      )
      .join('')}`,
  )
  p.hidden = false
}
function exportRoom() {
  const content = [
    '# ' + room.name,
    room.brief,
    direct() ? '## 独立私聊' : '## 项目群聊',
    ...room.messages.map(
      (m) =>
        `### ${m.role === 'user' ? '我' : m.role === 'system' ? '接力室' : (m.author || who(m.agentId)) + (m.kind === 'draft' ? ' · 中断草稿' : '')} · ${new Date(m.at).toLocaleString('zh-CN')}\n\n${m.text}`,
    ),
    ...(direct() && room.run?.partial ? ['## 未完成草稿', room.run.partial] : []),
    ...(direct() ? [] : ['## 任务成果']),
    ...room.tasks.map((t) => `### ${t.title} · ${who(t.agentId)}\n\n${t.result || taskNames[t.status]}`),
    '## 接力记录',
    ...room.handoffs.map(
      (t) =>
        `### ${t.fromName || who(t.from)} → ${t.toName || who(t.to)} · ${t.reason}\n\n${t.context || ''}`,
    ),
  ].join('\n\n')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }))
  a.download = room.name.replace(/[\\/:*?"<>|]/g, '_') + '-记录.txt'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1500)
}
function confirmDialog(title, body, action, id, ok) {
  show(title, `<p class="sub">${h(body)}</p>`, cancel() + btn(action, ok, 'btn solid', id))
}
async function send(simulate = false) {
  if (pausedUI) return
  const text = $entry.value
  let goal = simulate ? '为一款时间管理工具设计首批用户试用计划。' : text.trim()
  if (!goal) {
    $entry.focus()
    return toast('请先写下目标或消息')
  }
  const typed =
    !direct() &&
    !simulate &&
    mode !== 'note' &&
    team().find((a) => goal.startsWith('@' + a.name + ' ') || goal.startsWith('@' + a.name + '　'))
  if (typed) {
    mode = 'chat'
    target = typed.id
    goal = goal.slice(typed.name.length + 1).trim()
    $('#mention').hidden = true
    composer()
    if (!goal) return toast('请输入想对这位成员说的话')
  }
  const rid = room.id
  pausedUI = true
  forceScroll = true
  try {
    if (direct()) {
      const pending = ['paused', 'blocked'].includes(room.run?.status)
      const res = await act(pending ? 'note' : 'send', pending ? { text } : { mode: 'direct', goal: text })
      if (res.queued) toast('已排队，由接下来负责这条会话的成员处理')
      if (pending) toast('已补充。继续或交接时将带上这条要求。')
    } else if (mode === 'note' && !simulate) {
      await act('note', { text: goal })
      if (room.id === rid) {
        mode = 'project'
        composer()
      }
      toast('已补充，将在下一次调用时带给团队')
    } else {
      const response = await act('send', {
        mode: simulate ? 'project' : mode,
        targetId: simulate ? '' : target,
        goal,
        simulate,
      })
      if (response.queued) toast('已加入队列')
    }
    if (!simulate && room.id === rid && $entry.value === text) $entry.value = ''
    if (simulate) toast('模拟任务已开始，第一位执行者将中途用尽额度')
  } finally {
    pausedUI = false
  }
}
function report(e) {
  const msg = e?.message || '操作失败，请稍后再试'
  if (modal.open) {
    const el = $('.form-error')
    el.hidden = false
    el.textContent = msg
  } else toast(msg)
}
async function dispatch(key, id, el) {
  if (key.startsWith('dm-')) return dm.command(key, id, el)
  switch (key) {
    case 'nav':
      layout.classList.add('show-nav')
      break
    case 'inspect':
      layout.classList.add('show-inspect')
      break
    case 'collapse':
      layout.classList.remove('show-nav', 'show-inspect')
      break
    case 'scene':
      hideScene = !hideScene
      localStorage.scene = hideScene ? 'hide' : 'show'
      forceScroll = true
      render()
      break
    case 'scene-next':
      scenePage = (scenePage + 1) % Math.ceil(team().length / 4)
      office()
      break
    case 'scene-back':
      scenePage = (scenePage + Math.ceil(team().length / 4) - 1) % Math.ceil(team().length / 4)
      office()
      break
    case 'room-open':
      modal.close()
      switchRoom(id)
      break
    case 'room-new':
      editRoom()
      break
    case 'room-from':
      editRoom(false, id)
      break
    case 'include':
      editRoom(true, id)
      break
    case 'team':
      editRoom(true)
      break
    case 'member':
      showMember(id)
      break
    case 'agents':
      agentList()
      break
    case 'agent-new':
      editAgent()
      break
    case 'agent-edit':
      editAgent(id)
      break
    case 'reset':
      await act('reset', { id })
      modal.close()
      toast('本机计数和可用状态已重置')
      break
    case 'remove':
      confirmDialog('移除成员', '将删除 ' + who(id) + ' 的本地配置和密钥。', 'remove-ok', id, '确认移除')
      break
    case 'remove-ok':
      await act('remove', { id })
      agentList()
      break
    case 'test': {
      const label = el.innerHTML
      el.textContent = '正在测试…'
      el.disabled = true
      $('.form-error').hidden = true
      try {
        await act('test', { id })
        if (el.isConnected) {
          el.textContent = '连接成功'
          el.disabled = false
        }
      } catch (e) {
        el.innerHTML = label
        el.disabled = false
        throw e
      }
      break
    }
    case 'mode':
      mode = id
      if (id !== 'chat') target = ''
      composer()
      $entry.focus()
      break
    case 'target':
      target = id
      mode = 'chat'
      composer()
      $entry.value = $entry.value.replace(/@$/, '')
      $entry.focus()
      break
    case 'mention':
      mention()
      break
    case 'simulate':
      await send(true)
      break
    case 'send':
      await send()
      break
    case 'pause':
    case 'resume':
      await act(key)
      break
    case 'transfer': {
      const r = room.run
      const options = team().filter(
        (a) =>
          a.id !== r.turn.agentId && !r.spoken?.includes(a.id) && ['online', 'active'].includes(health(a)[0]),
      )
      show(
        '选择接手成员',
        '<p class="sub">接手者会立即收到项目上下文和草稿，继续当前步骤。上一位成员的外部操作可能已经执行。</p>' +
          (options
            .map((a) =>
              btn(
                'transfer-now',
                ava(a, 32) +
                  '<div class="col"><b>' +
                  h(a.name) +
                  '</b><small>' +
                  h(specialty(a)) +
                  '</small></div>立即接手' +
                  icon('ArrowRight', 15),
                'list-row clickable',
                a.id,
                '由 ' + a.name + ' 立即接手',
                'data-run="' + r.id + '"',
              ),
            )
            .join('') || '<p class="empty">没有可接手的成员。请先恢复额度或加入后备成员。</p>'),
      )
      break
    }
    case 'transfer-now':
      await act('transfer', { id, runId: el.dataset.run })
      modal.close()
      break
    case 'stop':
      confirmDialog(
        '结束本轮任务',
        '未完成步骤会停止，已完成的结果和对话会保留。若有排队消息，将开始下一轮。',
        'stop-ok',
        room.run.id,
        '结束本轮',
      )
      break
    case 'stop-ok':
      if (room.run.id === id) await act('stop')
      modal.close()
      break
    case 'queue':
      show(
        '待处理队列',
        room.queue
          .map(
            (t) =>
              `<div class="list-row"><div class="col"><b>${h(t.goal)}</b><small>${t.mode === 'chat' ? '群聊' : t.mode === 'direct' ? '独立私聊' : '项目任务'}</small></div>${ib('dequeue', 'X', '移出队列', t.id)}</div>`,
          )
          .join(''),
      )
      break
    case 'dequeue':
      await act('dequeue', { id })
      modal.close()
      break
    case 'copy-context':
    case 'copy': {
      const text =
        key === 'copy'
          ? room.messages.find((m) => m.id === id)?.text
          : room.handoffs.find((m) => m.id === id)?.context
      await navigator.clipboard.writeText(text)
      if (el.closest('dialog')) el.textContent = '已复制'
      else toast('已复制')
      break
    }
    case 'help':
      guide()
      break
    case 'handoff':
      await showHandoff(id)
      break
    case 'task':
      showTask(id)
      break
    case 'handoffs':
    case 'tasks':
      showHistory(key)
      break
    case 'dismiss':
      modal.close()
      break
    case 'more': {
      const chatEl = $('#chat'),
        top = chatEl.scrollTop,
        height = chatEl.scrollHeight
      historyCount += 65
      chat()
      chatEl.scrollTop = chatEl.scrollHeight - height + top
      break
    }
    case 'export':
      exportRoom()
      break
  }
}
document.addEventListener('click', (e) => {
  const button = e.target.closest('[data-do]')
  if ((!e.target.closest('#mention') && button?.dataset.do !== 'mention') || button?.dataset.do === 'target')
    $('#mention').hidden = true
  if (button) dispatch(button.dataset.do, button.dataset.id, button).catch(report)
  if (e.target === modal) {
    const box = modal.getBoundingClientRect()
    if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom)
      modal.close()
  }
})
$('#chat').addEventListener('scroll', (event) => {
  const el = event.currentTarget
  el.classList.toggle('scrolled', el.scrollTop > 8)
})
modal.addEventListener('submit', async (e) => {
  e.preventDefault()
  if (!currentForm) return
  const submit = e.target.querySelector('button[type="submit"]')
  if (submit?.disabled) return
  if (submit) submit.disabled = true
  try {
    await currentForm(e.target)
  } catch (error) {
    report(error)
  } finally {
    if (submit) submit.disabled = false
  }
})
modal.addEventListener('close', () => {
  if (!modal.open) {
    currentForm = null
    modal.replaceChildren()
  }
})
$entry.addEventListener('keydown', (e) => {
  if (e.isComposing || e.keyCode === 229) return
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault()
    send().catch(report)
  }
  if (e.key === 'Escape') $('#mention').hidden = true
})
$entry.addEventListener('input', () => {
  if (!direct() && $entry.value.endsWith('@') && mode !== 'note') mention()
  else $('#mention').hidden = true
})
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !modal.open) layout.classList.remove('show-nav', 'show-inspect')
})
const dm = directUI({
  room: () => room,
  state: () => state,
  h,
  icon,
  btn,
  ib,
  ava,
  html,
  health,
  find,
  show,
  act,
  toast,
  switchRoom,
  field,
  input,
  inputArea,
  opt,
  cancel,
  saveBtn,
  setForm: (fn) => (currentForm = fn),
  scrollDown: () => (forceScroll = true),
  paint,
})
let timer
const events = new EventSource('/api/events')
events.onmessage = () => {
  document.body.classList.remove('disconnected')
  if (!timer)
    timer = setTimeout(() => {
      timer = 0
      refresh().catch(report)
    }, 55)
}
events.onerror = () => document.body.classList.add('disconnected')
setInterval(() => {
  if (room && !document.hidden) {
    sidebar()
    office()
  }
}, 10000)
refresh().catch(report)
