import { setTimeout as delay } from 'node:timers/promises'

// Provider errors can contain request bodies, debug traces and even API keys.
// Only the classification and a local, fixed message may leave this module.
const notices = {
  context: '本次输入超过服务商可接收的长度，原文已保留。请换用支持更长上下文的成员。',
  quota: '可用额度已耗尽，请检查账户余额或项目限额。',
  rate: '请求过于频繁，请稍后重试。',
  auth: '身份验证失败，请检查密钥和模型访问权限。',
  temporary: '模型服务暂不可用或回答中断，可稍后重试。',
  config: '模型配置或请求不受支持，请检查接口、模型和输入。',
  aborted: '本轮已中止。',
}

class ProviderError extends Error {
  constructor(code, message = notices[code], retryAfterMs) {
    super(message)
    this.code = code
    if (Number.isFinite(retryAfterMs) && retryAfterMs >= 0 && retryAfterMs <= 31_536_000_000)
      this.retryAfterMs = retryAfterMs
    delete this.stack
  }
}

export function validateBaseUrl(value) {
  const invalid = () =>
    new ProviderError('config', '基础地址必须为 HTTPS 或本机 HTTP，且不能包含凭证、查询参数或锚点。')
  if (
    typeof value !== 'string' ||
    !/^https?:\/\//i.test(value.trim()) ||
    /[?#\\\u0000-\u001f\u007f]/.test(value)
  )
    throw invalid()
  let url
  try {
    url = new URL(value.trim())
  } catch {
    throw invalid()
  }
  const local = ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)
  if (url.username || url.password || (url.protocol !== 'https:' && !local)) throw invalid()
  return url.href.replace(/\/+$/, '')
}

const endpoints = {
  openai: 'chat/completions',
  responses: 'responses',
  anthropic: 'messages',
  dify: 'chat-messages',
}

function requestFor(agent, messages, stream, direct) {
  const { provider, model, id } = agent
  const key = (agent.apiKey || '').trim()
  if (
    !Object.hasOwn(endpoints, provider) ||
    !Array.isArray(messages) ||
    !messages.length ||
    !/^[\x21-\x7e]*$/.test(key) ||
    (provider !== 'dify' && !model?.trim())
  ) {
    throw new ProviderError('config')
  }
  const base = validateBaseUrl(agent.baseUrl || (provider === 'dify' ? 'https://api.dify.ai/v1' : ''))
  const url = base + '/' + endpoints[provider]
  const headers = {
    'Content-Type': 'application/json',
    Accept: stream ? 'text/event-stream, application/json' : 'application/json',
  }
  if (key) {
    if (provider === 'anthropic') headers['x-api-key'] = key
    else headers.Authorization = 'Bearer ' + key
  }
  // The final user turn of a direct conversation contains its entire transcript.
  // Keep content intact and never send internal metadata, secrets or other rooms.
  const turns = messages.map(({ role, content }) => {
    if (!['system', 'user', 'assistant'].includes(role) || typeof content !== 'string')
      throw new ProviderError('config')
    return { role, content }
  })
  let body
  if (provider === 'dify') {
    if (!id) throw new ProviderError('config', 'Dify 接入需要一个稳定的成员标识。')
    // No conversation_id. Context always comes from the current room.
    body = {
      inputs: {},
      response_mode: 'streaming',
      user: String(id),
      auto_generate_name: false,
      query: turns.map(({ role, content }) => '[' + role + ']\n' + content).join('\n\n'),
    }
  } else if (provider === 'anthropic') {
    headers['anthropic-version'] = '2023-06-01'
    const system = turns
      .filter((m) => m.role === 'system')
      .map((m) => m.content)
      .join('\n\n')
    body = { model, stream, max_tokens: 4096, messages: turns.filter((m) => m.role !== 'system') }
    if (system) body.system = system
  } else if (provider === 'responses') {
    body = { model, stream, store: false, input: turns }
    if (direct) body.truncation = 'disabled'
  } else {
    body = { model, stream, messages: turns }
  }
  return { url, headers, body: JSON.stringify(body) }
}

function retryDelay(headers, info) {
  const milliseconds = headers.get('retry-after-ms')
  if (milliseconds && /^\d+$/.test(milliseconds)) return Number(milliseconds)
  const retry = headers.get('retry-after')
  if (retry) {
    if (/^\d+(?:\.\d+)?$/.test(retry)) return Math.ceil(Number(retry) * 1000)
    const date = Date.parse(retry)
    if (Number.isFinite(date)) return Math.max(0, date - Date.now())
  }
  const seconds = info?.error?.retry_after ?? info?.retry_after
  if (typeof seconds === 'number') return Math.ceil(seconds * 1000)
}

// These signals describe rejected inputs. An output stop_reason such as
// model_context_window_exceeded is handled separately in checkStop.
function oversizeInput(http, text) {
  // A per-minute budget cannot be fixed by changing the context window.
  if (http === 429 && /tokens per min|requests per min|\btpm\b|\brpm\b/.test(text)) return false
  return (
    http === 413 ||
    /(?:context|input|prompt) (?:length|window|size|tokens?) (?:limit )?exceeded/.test(text) ||
    /(?:prompt|input|request|payload|context|messages?|query)(?: (?:is|was|are|tokens?|body|length|size|window|content)){0,3} too (?:long|large)/.test(
      text,
    ) ||
    /(?:maximum|max) context (?:length|window|size)|too many (?:input|prompt) tokens/.test(text) ||
    /exceed(?:s|ed)? .{0,48}(?:context (?:length|window|size|limit)|input (?:length|limit|size|tokens?))/.test(
      text,
    ) ||
    /(?:输入|上下文|请求体|提示词|对话|消息).{0,15}(?:过长|太长|超长|超限|超[过出].{0,8}(?:限制|上限|最大|长度|范围|窗口))/.test(
      text,
    )
  )
}

function classify(status, info, headers) {
  const err = info?.response?.error || info?.error || info
  const text = [info?.code, err?.code, err?.type, err?.message, typeof err === 'string' ? err : '']
    .join(' ')
    .toLowerCase()
    .replace(/[-_]/g, ' ')
  const http = Number(err?.status ?? info?.status) || status
  let code
  const outOfCredit =
    /insufficient (quota|balance|credits?)|credit balance (is too low|exhausted)|quota (exceeded|exhausted|depleted)|exceeded your current quota|spend limit exceeded|billing hard limit|out of credits|not enough credits|余额不足|额度(已)?(耗尽|不足|用尽)|积分不足/
  if (oversizeInput(http, text)) code = 'context'
  else if (http === 402 || outOfCredit.test(text)) code = 'quota'
  else if (
    http === 401 ||
    http === 403 ||
    /authentication|unauthorized|invalid (?:api )?key|permission denied/.test(text)
  )
    code = 'auth'
  else if (http === 429 || /rate limit|too many requests|频率过高|请求过于频繁/.test(text)) code = 'rate'
  else if (
    [408, 409, 425].includes(http) ||
    http >= 500 ||
    /overloaded|server error|timeout|temporarily unavailable/.test(text)
  )
    code = 'temporary'
  else code = 'config'
  return new ProviderError(code, notices[code], retryDelay(headers, info))
}

const MAX_BODY = 4 * 1024 * 1024
const MAX_OUTPUT = 128 * 1024

async function readText(response, limit = MAX_BODY) {
  let raw = ''
  if (!response.body) return raw
  for await (const part of response.body.pipeThrough(new TextDecoderStream())) {
    raw += part
    if (raw.length > limit) {
      if (response.ok) throw new ProviderError('config', '接口返回内容过长，请缩小任务范围。')
      return raw.slice(0, limit)
    }
  }
  return raw
}

// Parse SSE independently of network packet boundaries and UTF-8 character
// boundaries. A blank line terminates an event, not each data: line.
async function* events(body) {
  const decoder = new TextDecoder()
  let pending = '',
    event = '',
    lines = [],
    size = 0
  for await (const chunk of body) {
    pending += decoder.decode(chunk, { stream: true })
    const parts = pending.split(/\r\n|\n|\r(?!\n|$)/)
    pending = parts.pop()
    if (pending.length > MAX_BODY) throw new ProviderError('temporary')
    for (const line of parts) {
      if (!line) {
        if (lines.length) yield { event, data: lines.join('\n') }
        event = ''
        lines = []
        size = 0
      } else if (line.startsWith('event:')) {
        event = line.slice(6).trim()
      } else if (line.startsWith('data:')) {
        size += line.length
        if (size > MAX_BODY) throw new ProviderError('temporary')
        lines.push(line.slice(5).replace(/^ /, ''))
      }
    }
  }
  const tail = (pending + decoder.decode()).trimEnd()
  if (tail.startsWith('data:')) lines.push(tail.slice(5).trimStart())
  if (lines.length) yield { event, data: lines.join('\n') }
}

function parse(text) {
  try {
    return JSON.parse(text)
  } catch {
    throw new ProviderError('temporary', '模型服务未返回有效的数据。')
  }
}

function contentText(value) {
  if (typeof value === 'string') return value
  if (!Array.isArray(value)) return ''
  return value
    .filter((p) => ['text', 'output_text'].includes(p?.type))
    .map((p) => p.text || '')
    .join('')
}

function responseText(data) {
  return (
    data?.output_text ||
    (data?.output || [])
      .filter((p) => p?.type === 'message')
      .map((p) => contentText(p.content))
      .join('')
  )
}

// Keep a potential secret prefix between frames. Even an endpoint that echoes
// the Authorization header across multiple packets cannot publish this key.
function outputBuffer(key, onDelta) {
  let text = '',
    pending = ''
  const redact = (str) => (key ? str.replaceAll(key, '〔密钥已隐藏〕') : str)
  const push = (str) => {
    if (!str) return
    if (text.length + str.length > MAX_OUTPUT) throw new ProviderError('config', '回答过长，请拆分任务。')
    text += str
    onDelta?.(str)
  }
  return {
    add(str) {
      if (typeof str !== 'string' || !str) return
      const safe = redact(pending + str)
      let start = key ? safe.indexOf(key[0], Math.max(0, safe.length - key.length + 1)) : -1
      while (start >= 0 && !key.startsWith(safe.slice(start))) start = safe.indexOf(key[0], start + 1)
      pending = start >= 0 ? safe.slice(start) : ''
      push(safe.slice(0, safe.length - pending.length))
    },
    // Dify's new Agent sends deltas, then a final full message. The final
    // message is authoritative, including when it was moderated upstream.
    complete(str) {
      if (typeof str !== 'string') return
      const safe = redact(str)
      if (safe.length > MAX_OUTPUT) throw new ProviderError('config', '回答过长，请拆分任务。')
      if (safe.startsWith(text + pending)) this.add(safe.slice(text.length + pending.length))
      else {
        text = safe
        pending = ''
      }
    },
    finish() {
      const last = pending
      pending = ''
      push(last)
      if (!text.trim()) throw new ProviderError('temporary', '未收到可用的文本回复。')
      return text
    },
    get partial() {
      // A trailing character that happens to match the first character of
      // the key is safe once the stream has ended. There is no next packet.
      return text + (pending.length > 8 ? '〔密钥片段已隐藏〕' : pending)
    },
  }
}

function checkFailure(data, event, headers) {
  if (
    data?.error ||
    data?.response?.error ||
    ['error', 'response.failed'].includes(event) ||
    data?.status === 'failed' ||
    (typeof data?.status === 'number' && data.status >= 400)
  ) {
    throw classify(200, data, headers)
  }
  if (event === 'workflow_finished' && data.data?.status === 'failed') {
    throw classify(200, data.data, headers)
  }
}

function checkStop(reason) {
  if (
    ['length', 'max_tokens', 'max_output_tokens', 'incomplete', 'model_context_window_exceeded'].includes(
      reason,
    )
  ) {
    throw new ProviderError('temporary', '回答达到长度限制，已保留收到的内容。')
  }
  if (
    ['content_filter', 'refusal', 'tool_use', 'tool_calls', 'function_call', 'pause_turn'].includes(reason)
  ) {
    throw new ProviderError('config', '该请求没有生成可直接交付的文本答案。')
  }
}

function readResult(provider, data, out, headers) {
  checkFailure(data, data?.type || data?.event, headers)
  if (provider === 'dify') out.add(data.answer)
  else if (provider === 'responses') {
    out.add(responseText(data))
    checkStop(data.status)
  } else if (provider === 'anthropic') {
    out.add(contentText(data.content))
    checkStop(data.stop_reason)
  } else {
    const choice = data.choices?.[0]
    out.add(contentText(choice?.message?.content))
    checkStop(choice?.finish_reason)
  }
}

async function readStream(provider, response, out) {
  let agentDeltas = false
  for await (const frame of events(response.body)) {
    const raw = frame.data.trim()
    if (frame.event === 'ping' || !raw) continue
    if (raw === '[DONE]') return
    const data = parse(raw)
    const kind = frame.event === 'error' ? 'error' : data.event || data.type || frame.event
    checkFailure(data, kind, response.headers)
    switch (provider) {
      case 'openai': {
        const choice = data.choices?.[0]
        out.add(contentText(choice?.delta?.content))
        checkStop(choice?.finish_reason)
        if (choice?.finish_reason === 'stop') return
        break
      }
      case 'responses':
        if (kind === 'response.output_text.delta') out.add(data.delta)
        if (kind === 'response.incomplete') checkStop('incomplete')
        if (kind === 'response.completed') {
          if (!out.partial) out.complete(responseText(data.response))
          return
        }
        break
      case 'anthropic':
        if (kind === 'content_block_start' && data.content_block?.type === 'text')
          out.add(data.content_block.text)
        if (kind === 'content_block_delta' && data.delta?.type === 'text_delta') out.add(data.delta.text)
        if (kind === 'message_delta') checkStop(data.delta?.stop_reason)
        if (kind === 'message_stop') return
        break
      case 'dify':
        if (kind === 'agent_message') {
          agentDeltas = true
          out.add(data.answer)
        }
        if (kind === 'message' && !agentDeltas) out.add(data.answer)
        if (kind === 'message_replace' || (kind === 'message' && agentDeltas)) out.complete(data.answer)
        if (kind === 'message_end') return
        if (['workflow_paused', 'human_input_required'].includes(kind)) {
          throw new ProviderError('config', '此 Dify 流程需要人工输入，当前仅支持自动完成的对话应用。')
        }
        break
    }
  }
  // A clean TCP close without the protocol terminator is still a failed job.
  throw new ProviderError('temporary', '模型在完成回答前断开连接。')
}

async function request(agent, messages, signal, out, direct, stream = true) {
  const { url, headers, body } = requestFor(agent, messages, stream, direct)
  const res = await fetch(url, { method: 'POST', headers, body, signal, redirect: 'manual' })
  if (res.status >= 300 && res.status < 400) {
    await res.body?.cancel()
    throw new ProviderError('config', '接口发生重定向，请填写服务的最终基础地址。')
  }
  if (!res.ok) {
    const text = await readText(res, 32 * 1024)
    let info
    try {
      info = JSON.parse(text)
    } catch {
      info = text
    }
    const error = classify(res.status, info, res.headers)
    // Only retry a request explicitly rejected before any model output.
    if (
      stream &&
      agent.provider !== 'dify' &&
      [400, 422].includes(res.status) &&
      error.code === 'config' &&
      /stream(?:ing)?["']?.{0,40}(?:not supported|unsupported|must be false|not allowed)|(?:unsupported|does not support).{0,40}stream/i.test(
        text,
      )
    ) {
      return request(agent, messages, signal, out, direct, false)
    }
    throw error
  }
  if (res.headers.get('content-type')?.includes('text/event-stream')) {
    await readStream(agent.provider, res, out)
  } else {
    readResult(agent.provider, parse(await readText(res)), out, res.headers)
  }
}

const relayIntro = '我接着上一份草稿补齐方案。'

// Used only for short quotations in the offline demo. Network requests never
// pass through this formatter and contain the full, unchanged transcript.
function demoQuote(input) {
  const line = String(input || '')
    .trim()
    .replace(/\s+/g, ' ')
  const chars = Array.from(line)
  return chars.length <= 64 ? line : chars.slice(0, 40).join('') + '…' + chars.slice(-18).join('')
}

function directDemo(meta) {
  const history = meta.history || []
  const userTurns = history.filter((m) => m.role === 'user' && m.text).map((m) => m.text)
  if (meta.goal && !meta.continuation && !meta.notes && userTurns.at(-1) !== meta.goal)
    userTurns.push(meta.goal)
  const first = userTurns[0] || ''
  const latest = meta.notes || userTurns.at(-1) || ''
  const owner = meta.handoffFrom || meta.previousSpeaker?.name || '上一位成员'
  const draft = meta.draft ?? (meta.handoffFrom && history.findLast((m) => m.kind === 'draft')?.text)
  const takeover = !!(meta.handoff || meta.handoffFrom || draft)
  const notice = '\n\n（本地模拟回复，未调用真实模型）'
  if (meta.continuation && !draft && !meta.notes) {
    const last = history.findLast((m) => m.role === 'agent')
    if (last?.kind === 'direct') {
      return (
        '我接手了' +
        owner +
        '的对话。上次已经交付了「' +
        demoQuote(latest) +
        '」的回复。下一步可以告诉我还想调整哪一处，我会沿用之前确认的要求。' +
        notice
      )
    }
  }

  // Use the first brief for the brand and the latest revision for the offer.
  // Changing any of these details exits the canned example.
  if (first.includes('岛屿来信') && /冷萃|咖啡/.test(first)) {
    if (latest === first && /风格|构思/.test(latest)) {
      return (
        '我会把「岛屿来信」的新品海报写成一张海边寄来的明信片。\n\n' +
        '开头可以写「天气一热，就想给你寄一杯凉的。」配一张有冰块和手写邮戳的近照。' +
        '还没确定的口味和价格先留白，等你定了再把它们写进落款。' +
        notice
      )
    }
    if (
      /无糖柚子冷萃/.test(latest) &&
      /26\s*元/.test(latest) &&
      /不打折/.test(latest) &&
      /海报|标题/.test(latest)
    ) {
      const poster = [
        '海报标题\n岛屿来信，寄一杯柚香给你',
        '正文\n柚香先到，冷萃的回甘慢一点。天气一热，就想给你寄一杯凉的。\n无糖柚子冷萃 · 26 元一杯',
        '行动引导\n今天来店里，取你的第一封夏日来信。',
      ].join('\n\n')
      let note = '保留明信片的语气，按你最新的要求标价 26 元，不打折。'
      if (draft && poster.startsWith(draft))
        note = '我沿用了' + owner + '草稿的开头，补全了正文和行动引导。' + note
      else if (draft) note = '参考了' + owner + '的草稿「' + demoQuote(draft) + '」。' + note
      else if (takeover) note = '我接手了' + owner + '的对话。' + note
      return poster + '\n\n' + note + notice
    }
  }

  const lines = []
  if (draft) lines.push('我从' + owner + '留下的「' + demoQuote(draft) + '」继续。')
  else if (takeover) lines.push('我接手了' + owner + '的对话。')
  if (first && first !== latest) lines.push('最初的任务是「' + demoQuote(first) + '」。')
  const correction = meta.notes ? userTurns.at(-1) : userTurns.at(-2)
  if (correction && correction !== first && correction !== latest) {
    lines.push('中途你补充了「' + demoQuote(correction) + '」。')
  }
  if (latest) lines.push('这次按「' + demoQuote(latest) + '」来处理。')
  if (/开发|功能|代码|接口|测试/.test(latest)) {
    lines.push('我建议先把最新要求写成一条验收用例，列出输入、预期结果和一个失败场景，再检查已有实现。')
  } else if (/文案|标题|海报|文章|改写/.test(latest)) {
    lines.push('我会先让标题说清楚读者能得到什么，正文保留已确认的细节，最后只留一个行动提示。')
  } else {
    lines.push('我会逐项对照最新要求，保留已确认的部分，把有冲突的地方列出来，再补齐剩下的内容。')
  }
  return lines.join('\n') + notice
}

// Deliberately deterministic for offline demos. Never call the network or
// fabricate interview results, publications or successful external actions.
function demoReply(agent, purpose, meta) {
  if (purpose === 'direct') return directDemo(meta)
  const { team = [], task, tasks = [], managerId } = meta
  const topic = Array.from(
    String(meta.goal || '产品发布')
      .replace(/\s+/g, ' ')
      .replace(/[。！？]+$/, ''),
  )
    .slice(0, 48)
    .join('')
  const dev = /开发|代码|编程|网站|接口|程序|测试|agent/i.test(topic)
  const rows = dev
    ? [
        [
          '明确首个使用场景',
          '列出最小输入、预期结果和失败条件',
          '先写一条可复现的用例。用户提交一项任务，离开后再回来，应看到同一份进度和结果。异常用例是网络在生成中途断开。',
        ],
        [
          '设计最小可用流程',
          '说明操作路径、状态变化和恢复方式',
          '先做提交、处理中、查看结果三个状态。保存任务编号和最近一次进度，断开时保留原任务，让用户从最近的保存点恢复。',
        ],
        [
          '制定验收清单',
          '给出能重复执行的正常和异常测试',
          '分别测试正常提交、重复点击、断网后恢复。三次都检查结果是否可追溯，同一编号只能有一份最终交付。',
        ],
      ]
    : [
        [
          '圈定试用人群',
          '给出招募标准和一条访谈问题',
          '先约 10 位每周都会碰到这个问题的人。请他们演示上一次怎么处理，记下最费时的一步。这是招募建议，访谈还没开始。',
        ],
        [
          '设计首次体验',
          '描述新用户从进入到获得结果的最短路径',
          '首页放一个可直接试用的示例，让体验者先看到结果，再换成自己的内容。记录他们第一次停下来求助的位置。',
        ],
        [
          '制定首周验证计划',
          '确定渠道、观察指标和停止条件',
          '先从两个相关社群各招募 5 人。第一天记下独立完成的人数，第二天看有多少人主动回来。若多数人在第一步卡住，就暂停扩量。',
        ],
      ]
  if (purpose === 'plan') {
    const peers = team.filter((member) => member.id !== (managerId || agent.id))
    if (!peers.length) peers.push(agent)
    const parts = rows.map(([title, detail], i) => ({
      title,
      detail: '围绕「' + topic + '」，' + detail + '。',
      agentId: peers[i % peers.length].id,
    }))
    const assignments = parts.map((item, i) => peers[i % peers.length].name + '负责' + item.title)
    return JSON.stringify({
      message: '「' + topic + '」分三步走。' + assignments.join('，') + '。我最后验收。',
      tasks: parts,
    })
  }
  if (purpose === 'review') {
    const lines = tasks
      .map((t) => t.result)
      .filter(Boolean)
      .map((s) => String(s).replace(relayIntro, '').split('。')[0])
      .filter(Boolean)
    const conclusion = dev ? '先验证恢复流程，再扩展功能。' : '等拿到试用记录，再决定要不要扩大范围。'
    return JSON.stringify({
      message: '「' + topic + '」的建议已汇总。' + lines.map((s) => s + '。').join('') + conclusion,
    })
  }
  if (purpose === 'work') {
    const row = rows.find((r) => r[0] === task?.title)
    const prefix = task?.originalAgentId && task.originalAgentId !== agent.id ? relayIntro : ''
    return prefix + (row?.[2] || '关于「' + (task?.title || topic) + '」，' + rows[0][2])
  }
  const prev = meta.previousSpeaker
  const lead = prev ? prev.name + '，' : '关于「' + topic + '」，'
  if (agent.id === managerId || (!managerId && /经理|协调/.test(agent.role))) {
    return lead + '我建议先定一个可以观察到的完成标准。大家各提一个最担心的风险，最后一起排优先级。'
  }
  if (/研究|调研/.test(agent.role)) {
    return (
      lead +
      '我最担心我们猜错了需求。先找三位目标用户，请他们把上一次实际操作的步骤走一遍，看看哪里最费时间。'
    )
  }
  if (/设计|产品/.test(agent.role)) {
    const proposal = /研究|调研/.test(prev?.role)
      ? prev.name + '，访谈时能带一页可点的样例吗？'
      : '我会把「' + topic + '」做成一页可点的样例。'
    return proposal + '试用时先不解释，观察用户会不会自己找到第一步。'
  }
  if (/运营|增长/.test(agent.role)) {
    const proposal = /设计|产品/.test(prev?.role)
      ? '等' + prev.name + '的样例做好，可以先招募一小组人试用。'
      : lead + '我补一个判断办法。'
    return proposal + '记录首次独立完成的人数，隔天再看主动回来的人有多少，两个数字一起看。'
  }
  return (
    lead +
    '从' +
    (agent.role || '执行') +
    '的角度，我建议先做最小样例，把输入和预期结果一起写下，方便下一位接手。'
  )
}

async function demo(agent, options, out) {
  const { purpose, meta = {}, signal, demoMs = purpose === 'direct' ? 2200 : 1500 } = options
  const chars = Array.from(demoReply(agent, purpose, meta))
  const size = Math.max(1, Math.ceil(chars.length / 14))
  const interval = Math.max(0, Math.floor(demoMs / Math.ceil(chars.length / size)))
  for (let i = 0; i < chars.length; i += size) {
    if (interval) await delay(interval, undefined, { signal })
    signal?.throwIfAborted()
    out.add(chars.slice(i, i + size).join(''))
  }
}

/**
 * Emit only user-visible answer deltas. On a failed stream the partial
 * answer remains available on the sanitized exception for the next agent.
 */
export async function invoke(agent, options = {}) {
  const { signal, messages, onDelta, timeoutMs = 120_000 } = options
  const out = outputBuffer(String(agent.apiKey || '').trim(), onDelta)
  let timeout
  try {
    signal?.throwIfAborted()
    if (agent.provider === 'demo') {
      await demo(agent, options, out)
    } else {
      timeout = AbortSignal.timeout(timeoutMs)
      const combined = signal ? AbortSignal.any([signal, timeout]) : timeout
      await request(agent, messages, combined, out, options.purpose === 'direct')
    }
    signal?.throwIfAborted()
    return out.finish()
  } catch (err) {
    let safe
    if (signal?.aborted) safe = new ProviderError('aborted')
    else if (timeout?.aborted) safe = new ProviderError('temporary', '等待模型回复超时。')
    else if (err instanceof ProviderError) safe = err
    else if (Object.hasOwn(notices, err?.code))
      safe = new ProviderError(err.code, notices[err.code], err.retryAfterMs)
    else safe = new ProviderError('temporary')
    if (out.partial) safe.partial = out.partial
    throw safe
  }
}
