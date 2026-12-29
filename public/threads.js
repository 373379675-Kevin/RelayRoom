import { drawDesk } from './desk.js'

const direct = (r) => r?.kind === 'direct'
const connection = (a) => a.connectionId || a.id
const nowRunning = (r) => ['queued', 'running'].includes(r.run?.status)
const paused = (r) => ['paused', 'blocked'].includes(r.run?.status)
const engine = (a) => (a.provider === 'demo' ? '本地演示' : a.model)
const display = (a) => (a.role === '项目经理' ? '项目统筹' : a.role)
const time = (at) =>
  new Date(at).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
const messages = (r) => r.messages.filter((m) => m.role !== 'system')
const canSend = (r) => r.messages.some((m) => m.role === 'user')
const usage = (r) => {
  const history = messages(r)
  return {
    count: history.length + (r.run?.partial ? 1 : 0),
    length: history.reduce((sum, m) => sum + m.text.length, 0) + (r.run?.partial?.length || 0),
  }
}

export function directUI({
  room,
  state,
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
  setForm,
  scrollDown,
  paint,
}) {
  const $ = (s) => document.querySelector(s)
  const modal = $('#dialog')
  let posting = false
  const inbox = () =>
    state()
      .rooms.filter(direct)
      .sort((a, b) => b.updatedAt - a.updatedAt)
  const usable = (a) => a && ['online', 'active'].includes(health(a)[0])
  const owner = () => find(room().ownerId)
  const mismatched = () => room().ownerConnection !== connection(owner())
  const candidates = () => {
    const r = room()
    return state()
      .agents.filter((a) => a.id !== r.ownerId && (a.provider === 'demo') === r.demo)
      .sort(
        (a, b) =>
          Number(b.id === r.backupId) - Number(a.id === r.backupId) ||
          Number(usable(b)) - Number(usable(a)) ||
          Number(b.id === 'lu') - Number(a.id === 'lu'),
      )
  }
  const hasBackup = (r) =>
    r.backupId && find(r.backupId) && connection(find(r.backupId)) === r.backupConnection
  const status = (r) =>
    nowRunning(r)
      ? '正在回复'
      : r.run?.status === 'paused'
        ? '已暂停'
        : r.run?.status === 'blocked'
          ? ['quota', 'limit'].includes(r.run.errorCode)
            ? '额度用尽'
            : '待处理'
          : r.run?.status === 'done'
            ? '已回复'
            : '待命'
  const badge = (r) =>
    `<span class="dm-state ${paused(r) ? 'amber' : nowRunning(r) ? 'live' : ''}">${status(r)}</span>`
  const agentRow = (a, key, label, attrs = '') =>
    btn(
      key,
      `${ava(a, 34)}<div class="col"><b>${h(a.name)} ${a.provider === 'demo' ? '<small>演示</small>' : ''}</b><small>${h(display(a))} · ${h(engine(a))}</small></div><span class="pick-cta">${label} ${icon('ChevronRight', 14)}</span>`,
      'list-row clickable dm-pick',
      a.id,
      '',
      attrs,
    )
  function listItem(r) {
    const a = find(r.ownerId)
    return btn(
      'room-open',
      `${ava(a, 30)}<div class="col"><b>${h(r.name)}</b><small>${h(a.name)} · ${h(status(r))}</small></div>${nowRunning(r) || paused(r) ? '<i class="dot ' + (paused(r) ? 'empty' : 'active') + '"></i>' : ''}`,
      'member thread-row ' + (r.id === room().id ? 'sel' : ''),
      r.id,
      r.name + ' · ' + a.name,
    )
  }
  function sidebar() {
    const all = inbox()
    const current = room()
    const items = all.slice(0, 4)
    if (direct(current) && !items.some((t) => t.id === current.id)) items[items.length - 1] = current
    return `<div class="side-title dm-label">独立私聊 <span>${all.length}</span>${ib('dm-new', 'Plus', '新建私聊')}</div>
      ${items.map(listItem).join('')}
      ${all.length > 4 ? btn('dm-inbox', '全部会话 ' + all.length + icon('ChevronRight', 14), 'nav-row create') : ''}
      ${btn('dm-new', icon('MessageSquareText', 16) + '发起私聊', 'nav-row dm-start')}
      ${!all.some((t) => t.tutorial) && state().agents.filter((a) => a.enabled && a.provider === 'demo').length >= 2 ? btn('dm-demo', icon('CirclePlay', 15) + '体验一键交接', 'nav-row dm-demo') : ''}
      <div class="side-line"></div>`
  }
  function renderTop() {
    const r = room(),
      a = owner()
    html(
      '#top',
      `${ib('nav', 'Menu', '会话与项目', '', 'mobile')}${ava(a, 36)}<div class="dm-heading col"><h1>${h(r.name)}</h1><div><small>${h(a.name)} · ${h(engine(a))}</small>${badge(r)}</div></div>
    ${ib('dm-options', 'Settings2', '私聊设置')}
    ${canSend(r) ? btn('dm-choose', icon('ArrowRightLeft', 16) + '转交任务', 'btn solid', '', '转交任务') : ''}
    ${ib('inspect', 'PanelRight', '负责人和交接记录', '', 'compact')}`,
    )
    html(
      '#chatnav',
      `<div class="private-tag">${icon('LockKeyhole', 14)}独立私聊</div><div class="dm-caption">${r.demo ? '模拟回复 · 不消耗真实额度' : '当前只发给 ' + h(a.name)}</div>
    <div class="grow"></div>${ib('dm-search', 'Search', '搜索全部私聊记录')}${ib('dm-view', 'FileText', '预览完整上下文')}${ib('export', 'Download', '导出私聊全文')}`,
    )
  }
  // Capture the exact sender, recipient, endpoint version and active round shown at click time.
  const transferAttrs = (r, a) =>
    `data-from="${h(r.ownerId)}" data-connection="${h(connection(a))}" data-run="${h(r.run?.id)}" data-room="${h(r.id)}"`
  function quick(a) {
    const r = room()
    return btn(
      'dm-pass',
      `${ava(a, 24)}交给 ${h(a.name)} 继续${icon('ArrowRight', 15)}`,
      'btn solid pass-now',
      a.id,
      '交给 ' + a.name + ' 继续',
      transferAttrs(r, a),
    )
  }
  function targetList(full = false) {
    const r = room()
    const list = candidates().filter((a) => full || usable(a))
    if (!list.length)
      return `<p class="aside-note">暂无可用的接手成员。${btn(r.demo ? 'agents' : 'agent-new', r.demo ? '管理成员' : '接入 Agent', 'link')}</p>`
    return (full ? list : list.slice(0, 3))
      .map((a) => {
        const yes = usable(a)
        return btn(
          'dm-pass',
          `${ava(a, full ? 36 : 31)}
        <div class="col"><b>${h(a.name)} ${a.id === r.backupId && hasBackup(r) ? '<small class="backup-tag">备用</small>' : ''}</b>
        <small>${h(full ? display(a) + ' · ' + engine(a) : r.demo ? display(a) : engine(a))}</small></div>
        <span class="pass-label">${yes ? '交接 ' + icon('ArrowRight', 13) : health(a)[1]}</span>`,
          'dm-target',
          a.id,
          yes ? '交给 ' + a.name + ' 接手' : a.name + ' · ' + health(a)[1],
          transferAttrs(r, a) + (yes ? '' : ' disabled'),
        )
      })
      .join('')
  }
  function inspector() {
    const r = room(),
      a = owner(),
      info = usage(r)
    const item = r.handoffs.at(-1)
    const view = `<div class="ins-title dm-ins"><h2>当前负责人</h2><div class="grow"></div>${ib('member', 'Info', '成员详情', a.id)}${ib('collapse', 'X', '关闭面板', '', 'compact')}</div>
      <canvas id="desk" aria-label="${h(a.name)}的个人工位"></canvas>
      <div class="desk-name"><div class="col"><b>${h(a.name)}</b><small>${h(display(a))} · ${h(engine(a))}</small></div>${badge(r)}</div>
      <div class="sep"></div>
      <div class="ins-title"><h2>一键交接</h2><div class="grow"></div>${btn('dm-options', icon('Settings2', 14) + '备用', 'text-button', '', '设置备用成员')}</div>
      ${
        canSend(r)
          ? `<p class="dm-info">点击成员即转交全部原文和草稿。后续指令也交给对方。${r.demo ? '' : '调用可能计费。'}</p>
        <div class="targets">${targetList()}</div>${candidates().length > 3 ? btn('dm-choose', '全部候选人 ' + icon('ChevronRight', 12), 'link') : ''}`
          : '<p class="dm-info">先发出第一条命令。可以随时指定新成员，从同一段对话继续。</p>'
      }
      <div class="sep"></div><div class="ins-title"><h2>会话档案</h2><div class="grow"></div>${ib('dm-view', 'FileText', '查看完整原文')}</div>
      ${btn('dm-view', `<div><b>${info.count}</b> 条消息</div><div><b>${info.length.toLocaleString('zh-CN')}</b> 字符</div>${icon('ChevronRight', 15)}`, 'dm-metrics')}
      ${btn('dm-options', icon('ClipboardCheck', 15) + `<span>${r.brief ? h(r.brief) : '置顶长期要求'}</span>` + icon('Pencil', 14), 'pin')}
      ${item ? `<div class="line mini-transfer">${btn('handoff', icon('ArrowLeftRight', 14) + h(item.fromName) + ' → ' + h(item.toName), 'link', item.id)}${btn('handoffs', '全部 ' + r.handoffs.length + icon('ChevronRight', 13), 'text-button')}</div>` : ''}`
    if (html('#inspector', view))
      drawDesk($('#desk'), { avatar: a.avatar, active: nowRunning(r), blocked: paused(r) })
  }
  function composer() {
    const r = room(),
      a = owner(),
      run = r.run
    const b = candidates().find(usable)
    let bar = ''
    if (mismatched()) {
      bar = `<div class="dm-hold">${icon('TriangleAlert', 17)}<span>接口已变化，历史尚未发往新地址。</span>${btn('dm-authorize', '核对接口', 'mini')}</div>`
    } else if (paused(r)) {
      bar = `<div class="dm-hold"><div><b>${icon('CirclePause', 15)}${h(a.name)} · ${status(r)}</b><small>${h(run.error || '已保留当前进度，可以继续或带上对话原文转交。')}</small></div>
        ${b ? quick(b) : btn('dm-choose', '选择接手人', 'btn outline')}</div>`
    } else if (nowRunning(r)) {
      bar = `<div class="run-notice"><span>${icon('Activity', 15)}${h(a.name)} 正在回复</span>${btn('pause', icon('Pause', 14) + '暂停', 'mini')}${ib('stop', 'Square', '结束本轮')}</div>`
    }
    html(
      '#notice',
      bar +
        (r.queue.length
          ? btn('queue', '待处理 ' + r.queue.length + icon('ChevronRight', 13), 'text-button')
          : ''),
    )
    const fallback = hasBackup(r) && find(r.backupId)
    html(
      '#tools',
      `${paused(r) ? btn('resume', icon('Play', 14) + '继续', 'mini') + ib('stop', 'Square', '结束本轮') : btn('dm-options', icon('Settings2', 15) + `<span>${fallback ? '额度不足时交给 ' + h(fallback.name) : '手动交接'}</span>`, 'mention-btn dm-config')}
       ${r.backupId && !fallback ? '<span class="notice-error">备用接口已变更</span>' : ''}<div class="grow"></div>
       <span class="hint">${paused(r) ? '补充到当前任务' : nowRunning(r) ? '下一条将排队' : 'Enter 发送'}</span>
       ${btn('send', icon('ArrowUp', 20), 'send', '', paused(r) ? '补充要求' : '发送')}`,
    )
    $('#entry').placeholder = paused(r)
      ? '按发送补充要求，交接时一并带上…'
      : nowRunning(r)
        ? '写下下一条指令，当前回复后自动执行…'
        : '单独给 ' + a.name + ' 下达指令…'
  }
  function welcome() {
    const a = owner()
    return `<div class="dm-welcome">${ava(a, 66)}<h3>单独交给 ${h(a.name)}</h3><p>在这里给我指令，不经过项目经理。<br>需要换人时，选择接手成员就能从原对话继续。</p>
      <div class="flex">${btn('dm-options', icon('ClipboardList', 15) + '写下长期要求', 'btn outline')}
      ${room().demo ? btn('dm-demo', icon('CirclePlay', 15) + '体验一键交接', 'btn soft') : ''}</div></div>`
  }
  function showPicker() {
    const list = state()
      .agents.filter((a) => a.enabled)
      .sort((a, b) => Number(a.provider === 'demo') - Number(b.provider === 'demo'))
    show(
      '发起独立私聊',
      `<p class="sub">选一位成员直接下达指令。每次新建都是独立会话，不会带入项目或其他私聊内容。</p>
      ${list.map((a) => agentRow(a, 'dm-open', '开始私聊')).join('')}`,
      btn('agent-new', icon('Plus', 16) + '接入 Agent', 'btn outline') +
        btn('dm-demo', icon('CirclePlay', 16) + '体验一键交接', 'btn soft'),
    )
  }
  function options() {
    const r = room(),
      all = candidates().filter(usable)
    const current = hasBackup(r) && all.find((a) => a.id === r.backupId)
    show(
      '私聊设置',
      `${field('会话名称', input('name', r.name, '', 'maxlength="64" required'))}
      ${field('长期要求', inputArea('brief', r.brief, '例如，受众、预算、决策和交付格式…', 'maxlength="6000" rows="4"'), '每次回复都会带上，接手人也能看到。')}
      ${field('当前成员额度用尽时', `<select name="backupId">${opt('', '等我选择接手人', !current)}${all.map((a) => opt(a.id, '自动交给 ' + a.name + ' · ' + engine(a), a.id === current?.id)).join('')}</select>`, '只对本会话生效。自动转交一次后恢复手动选择。')}
      <div class="tip">${icon('Info', 15)}指定备用成员后，额度用尽时会把整段对话发给对方并立即调用其接口。限流或超长不会触发自动转交。${r.demo ? '当前为演示会话。' : '真实调用可能产生费用。'}</div>`,
      cancel() + saveBtn('保存设置'),
    )
    const connections = new Map(all.map((a) => [a.id, connection(a)]))
    setForm(async (f) => {
      const data = Object.fromEntries(new FormData(f))
      await act('direct-options', {
        ...data,
        roomId: r.id,
        ownerId: r.ownerId,
        connection: connections.get(data.backupId),
      })
      modal.close()
      toast('已保存私聊设置')
    })
  }
  function choose() {
    const r = room(),
      info = usage(r)
    show(
      '转交任务',
      `<div class="pass-summary">${ava(owner(), 38)}<div class="col"><b>${h(r.name)}</b><small>${h(owner().name)} · ${info.count} 条消息 · ${info.length.toLocaleString()} 字符</small></div></div>
      <p class="sub">点选后立即带上全部对话、长期要求和草稿交给对方。后续消息和排队指令也由新成员接收。${r.demo ? '此处仅使用本机模拟。' : '对方的接口将收到原文并可能计费。'}</p>
      ${targetList(true)}`,
      cancel() + btn('dm-view', '预览原文', 'btn soft'),
    )
  }
  let loadedText = ''
  async function preview(id) {
    const r = room()
    const item = r.handoffs.find((i) => i.id === id)
    const { context } = await act('direct-view', { id })
    if (room().id !== r.id) return
    loadedText = context
    show(
      item ? '交接原文' : '完整上下文',
      `<div class="line"><b>${item ? h(item.fromName) + ' → ' + h(item.toName) : h(r.name)}</b><small>${context.length.toLocaleString()} 字符</small></div>
      <p class="sub">${item ? time(item.at) + ' · ' + h(item.reason) + ' · 按交接时的记录还原' : '当前私聊的上下文预览。正式交接时将追加接手人及交接原因。'}</p>
      <pre class="archive">${h(context)}</pre>`,
      btn('dm-copy', icon('Copy', 15) + '复制原文', 'btn outline') +
        (canSend(r) && !item
          ? btn('dm-choose', '转交任务', 'btn solid')
          : btn('dismiss', '关闭', 'btn solid')),
      true,
    )
  }
  function search() {
    const r = room()
    show(
      '搜索私聊记录',
      `<input class="dm-filter" type="search" id="filter" aria-label="搜索私聊原文" placeholder="查找早期要求、改动和草稿…" maxlength="160"><div id="hits"></div>`,
      '',
      true,
    )
    const filter = $('#filter')
    const update = () => {
      const q = filter.value.trim().toLowerCase()
      const hits = messages(r)
        .filter((m) => !q || m.text.toLowerCase().includes(q))
        .reverse()
      html(
        '#hits',
        `<p class="sub">共 ${hits.length} 条记录</p>` +
          hits
            .slice(0, 80)
            .map((m) => {
              const pos = Math.max(0, m.text.toLowerCase().indexOf(q) - 24)
              return btn(
                'dm-hit',
                `<div class="col"><b>${m.role === 'user' ? '我' : h(m.author)} · ${time(m.at)}</b><small>${h(m.text.slice(pos, pos + 110))}</small></div>${icon('ChevronRight', 15)}`,
                'list-row clickable',
                m.id,
              )
            })
            .join(''),
      )
    }
    filter.oninput = update
    filter.focus()
    update()
  }
  async function command(key, id, el) {
    if (posting) return
    switch (key) {
      case 'dm-new':
        showPicker()
        break
      case 'dm-inbox':
        show('全部私聊', inbox().map(listItem).join(''), btn('dm-new', '发起私聊', 'btn solid'))
        break
      case 'dm-open':
      case 'dm-demo':
      case 'dm-import': {
        posting = true
        try {
          const { id: rid } = await act(key === 'dm-demo' ? 'direct-demo' : 'direct-new', {
            id,
            connection: el.dataset.connection,
            importRoom: key === 'dm-import' ? room().id : undefined,
          })
          modal.close()
          switchRoom(rid)
          $('#entry').focus()
        } finally {
          posting = false
        }
        break
      }
      case 'dm-options':
        options()
        break
      case 'dm-choose':
        choose()
        break
      case 'dm-view':
        await preview(id)
        break
      case 'dm-search':
        search()
        break
      case 'dm-hit': {
        const m = room().messages.find((m) => m.id === id)
        if (m)
          show(
            m.role === 'user' ? '我的指令' : m.author || '成员回复',
            `<p class="sub">${time(m.at)}</p><div class="rich">${h(m.text)}</div>`,
            btn('dm-search', '返回搜索', 'btn outline') + btn('dismiss', '关闭', 'btn solid'),
          )
        break
      }
      case 'dm-copy':
        await navigator.clipboard.writeText(loadedText)
        el.textContent = '已复制'
        break
      case 'dm-authorize': {
        const a = owner()
        show(
          '确认接收接口',
          `<p class="sub">下一次调用会把全部私聊原文发给以下接口。请核对变更后的服务。</p><div class="rich">${h([a.name, a.baseUrl, a.model].join('\n'))}</div>`,
          cancel() +
            btn(
              'dm-auth-ok',
              '允许使用此接口',
              'btn solid',
              a.id,
              '',
              'data-connection="' + h(connection(a)) + '"',
            ),
        )
        break
      }
      case 'dm-auth-ok':
        await act('direct-authorize', { ownerId: id, connection: el.dataset.connection })
        modal.close()
        break
      case 'dm-pass': {
        const { room: roomId, connection: token, from, run } = el.dataset
        if (roomId !== room().id) return
        posting = true
        try {
          scrollDown()
          await act('direct-transfer', { roomId, runId: run, ownerId: from, connection: token, id })
          modal.close()
          $('#workspace').classList.remove('show-inspect')
          toast('已转交给 ' + find(id).name + '，可从交接记录核对原文')
        } finally {
          posting = false
        }
        break
      }
    }
  }
  return { sidebar, renderTop, inspector, composer, welcome, command, preview }
}
