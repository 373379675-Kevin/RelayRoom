import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Workspace, InputError } from './lib/workspace.mjs'

const root = fileURLToPath(new URL('./public/', import.meta.url))
const types = {
  css: 'text/css',
  html: 'text/html',
  js: 'text/javascript',
  svg: 'image/svg+xml',
  txt: 'text/plain',
  png: 'image/png',
}
const json = (res, data, status = 200) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(data))
}
async function parse(req) {
  let length = 0
  const chunks = []
  for await (const chunk of req) {
    length += chunk.length
    if (length > 131072) throw new InputError('请求超过 128 KB')
    chunks.push(chunk)
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (value && typeof value.action === 'string') return value
  } catch {}
  throw new InputError('操作格式无效')
}

export async function createApp({
  dir = process.env.RELAYROOM_DATA || join(homedir(), '.relayroom'),
  port = Number(process.env.PORT || 4317),
  provider,
} = {}) {
  const clients = new Set()
  let version = 0
  let app
  const notify = () => {
    version++
    for (const stream of clients) stream.write('data: ' + version + '\n\n')
  }
  const server = createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'; connect-src 'self'",
    )
    try {
      const host = req.headers.host
      // Permit opening the empty HTML shell from a link. State, events and actions remain same-origin.
      const landing = req.method === 'GET' && req.url === '/' && req.headers['sec-fetch-mode'] === 'navigate'
      if (
        !['127.0.0.1:' + port, 'localhost:' + port].includes(host) ||
        (req.headers.origin && req.headers.origin !== 'http://' + host) ||
        (!landing && ![undefined, 'same-origin', 'none'].includes(req.headers['sec-fetch-site']))
      )
        return json(res, { error: '仅允许本机同源请求' }, 403)
      const path = req.url.split('?')[0]
      if (req.method === 'POST' && path === '/api/action') {
        if (
          req.headers['x-relayroom'] !== '1' ||
          !/^application\/json\b/.test(req.headers['content-type'] || '')
        )
          return json(res, { error: '请求来源无效' }, 403)
        const result = await app.action(await parse(req))
        return json(res, result)
      }
      if (req.method !== 'GET') return json(res, { error: '不支持该操作' }, 405)
      if (path === '/api/state') return json(res, { ...app.state, version })
      if (path === '/api/events') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        })
        res.write('retry: 1500\ndata: ' + version + '\n\n')
        clients.add(res)
        res.once('close', () => clients.delete(res))
        return
      }
      const file = path === '/' ? 'index.html' : path.slice(1)
      if (!/^(?:art\/)?[a-zA-Z0-9_-]+\.(html|css|js|svg|txt|png)$/.test(file))
        return json(res, { error: '未找到' }, 404)
      const content = readFileSync(join(root, file))
      res.writeHead(200, { 'Content-Type': types[file.split('.').pop()] })
      res.end(content)
    } catch (e) {
      if (e instanceof InputError) return json(res, { error: e.message }, 400)
      if (e.code === 'ENOENT') return json(res, { error: '未找到' }, 404)
      return json(res, { error: '服务异常，请检查本地数据目录是否可写。' }, 500)
    }
  })
  await new Promise((ok, no) => server.once('error', no).listen(port, '127.0.0.1', ok))
  port = server.address().port
  try {
    app = new Workspace(dir, notify, provider)
  } catch (error) {
    server.close()
    throw error
  }
  const heartbeat = setInterval(() => {
    for (const s of clients) s.write(': keepalive\n\n')
  }, 18000)
  heartbeat.unref()
  return {
    app,
    url: 'http://127.0.0.1:' + port,
    async close() {
      clearInterval(heartbeat)
      for (const s of clients) s.end()
      const closed = new Promise((ok) => server.close(ok))
      await closed
      await app.close()
    },
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.umask(0o077)
  const instance = await createApp()
  console.log('RelayRoom · 接力室  ' + instance.url)
  const stop = async () => {
    await instance.close()
    process.exit(0)
  }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
}
