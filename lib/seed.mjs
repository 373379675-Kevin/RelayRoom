// Read-only fixture text. All later runs go through the same scheduler as connected agents.
export function seed(now = Date.now()) {
  const agents = [
    ['lin', '林澈', '项目统筹', '明确验收标准，把需求拆成有先后关系的小任务，协调分工，检查缺漏。'],
    ['xia', '夏禾', '用户研究', '关注用户真正遇到的困难，区分证据和假设，提出验证方式。'],
    ['lu', '陆屿', '产品设计', '把目标转成具体的交互流程和可执行的设计方案。'],
    ['qiao', '乔安', '增长运营', '设计小规模增长实验和发布渠道，明确怎么判断成效。'],
  ].map(([id, name, role, prompt], avatar) => ({
    id,
    name,
    role,
    prompt,
    provider: 'demo',
    model: '本地演示',
    avatar,
    baseUrl: '',
    enabled: true,
    status: 'ready',
    cooldownUntil: 0,
    limit: 0,
    used: 0,
    hasKey: false,
  }))
  const goal = '为我们的时间管理工具准备一份首发计划，先小范围验证，再决定是否扩大投放。'
  const results = [
    '首轮找 10 位同时跟进多个项目的自由职业者，观察他们怎样从聊天记录里整理当天待办。人数是计划值，尚未访谈。',
    '首页只留一个入口「导入一段对话」，生成待办后允许用户逐项确认。先用三段示例对话走通流程。',
    '先在两个创作者社群招募体验者。第一周只看一件事：有多少人第二天还会主动把对话变成待办。',
  ]
  const tasks = ['确定首批体验人群', '设计首次体验流程', '制定首发推广计划'].map((title, i) => ({
    title,
    detail: ['明确目标用户和验证场景', '明确第一次使用时的核心动作', '列出招募渠道与观察指标'][i],
    agentId: ['lu', 'lu', 'qiao'][i],
    originalAgentId: agents[i + 1].id,
    status: 'done',
    result: results[i],
    id: 's' + i,
    runId: 'example',
  }))
  const handoffs = [
    {
      id: 'examplehandoff',
      runId: 'example',
      taskId: 's0',
      from: 'xia',
      to: 'lu',
      reason: '额度用尽',
      code: 'quota',
      at: now - 4 * 60000,
      context: [
        '目标',
        goal,
        '',
        '当前任务',
        '确定首批体验人群。明确目标用户和验证场景。',
        '',
        '夏禾的未完成草稿',
        '先访谈同时跟进多个项目的自由职业者，关注他们如何从聊天记录里整理任务。',
        '',
        '接手要求',
        '沿用这个人群，补充验证方法。没有真实访谈结果，避免把假设当成事实。',
      ].join('\n'),
    },
  ]
  const entries = [
    ['', 'goal', goal],
    [
      'lin',
      'plan',
      '我来协调。夏禾先确定体验人群，陆屿接着做首次体验流程，乔安负责招募方案。我最后一起验收。',
    ],
    ['', 'handoff', '夏禾的演示额度已用尽，陆屿接手了当前任务。'],
    ['lu', 'work', results[0]],
    ['lu', 'work', results[1]],
    ['qiao', 'work', results[2]],
    ['lin', 'review', '三项准备工作都完成了。建议先邀请 10 人试用，等拿到次日留存数据，再决定是否扩大投放。'],
  ]
  const messages = entries.map(([agentId, kind, text], i) => ({
    id: 'sample' + i,
    runId: 'example',
    role: agentId ? 'agent' : i === 0 ? 'user' : 'system',
    agentId,
    kind,
    text,
    at: now - (6 - i) * 60000,
    ...(i === 2 ? { handoffId: 'examplehandoff' } : {}),
  }))
  const room = {
    id: 'studio',
    name: '产品发布计划',
    brief: '为独立开发的时间管理工具规划小范围首发，优先收集反馈。',
    managerId: 'lin',
    agentIds: agents.map((a) => a.id),
    demo: true,
    createdAt: now,
    updatedAt: now,
    tasks,
    messages,
    handoffs,
    queue: [],
    run: {
      id: 'example',
      goal,
      mode: 'project',
      targetId: '',
      status: 'done',
      stage: 'done',
      activeId: '',
      error: '',
      createdAt: now - 6 * 60000,
    },
  }
  return { agents, rooms: [room] }
}
