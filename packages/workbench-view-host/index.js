import { createHash, randomUUID } from 'node:crypto'
import { open, realpath } from 'node:fs/promises'
import { constants } from 'node:fs'
import { dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path'
import { createServer } from 'node:http'

const mime = new Map(Object.entries({ '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.jpeg': 'image/jpeg', '.jpg': 'image/jpeg', '.gif': 'image/gif', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.otf': 'font/otf' }))
const inside = (root, file) => { const path = relative(root, file); return path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path) }
const safeAsset = path => path.split('/').every(segment => /^[\w][\w.-]{0,127}$/.test(segment) && segment !== '.' && segment !== '..')
const safeKey = value => typeof value === 'string' && /^[a-z][\w.-]{0,127}$/i.test(value)

function parentOrigin(input) {
  if (input === 'enest://plugin') return input
  if (URL.canParse(input)) { const url = new URL(input); if (['http:', 'https:'].includes(url.protocol) && url.origin === input) return input }
  throw new Error('当前页面不支持显示扩展视图')
}

export function createWorkbenchViewHost({ runtime, host, pageOrigin, assertCurrent, onClose }) {
  const sessions = new Map(), opening = new Set()
  let disposed = false
  function current() { assertCurrent(); if (disposed) throw new Error('扩展视图已关闭') }

  async function close({ token } = {}) {
    const item = sessions.get(token)
    if (!item) return
    sessions.delete(token)
    const closed = new Promise(done => item.server.close(done))
    item.server.closeAllConnections()
    const results = await Promise.allSettled([closed, host('endpoint.revoke', { token }), Promise.resolve().then(() => onClose?.(token))])
    await item.grant.release()
    const failure = results.find(result => result.status === 'rejected')
    if (failure && !disposed) throw failure.reason
  }

  async function start({ id, viewId, type = 'view' } = {}) {
    current()
    if (!safeKey(id) || !safeKey(viewId) || !['view', 'settings'].includes(type)) throw new Error('无效的扩展页面')
    const ancestor = parentOrigin(pageOrigin)
    const grant = await runtime.view(id, viewId)
    if (!grant) throw new Error('驱动未启用、未信任或未声明此页面')
    const token = randomUUID(), route = `/${randomUUID()}/`
    let server, listening = false, registered = false, origin, authority, serving = 0
    try {
      current()
      if (grant.type !== type) throw new Error('页面类型与已验证驱动清单不匹配')
      if (!safeAsset(grant.entry) || extname(grant.entry) !== '.html') throw new Error('无效的页面入口')
      const root = await realpath(grant.root), entry = resolve(root, grant.entry), assets = dirname(entry)
      if (!inside(root, entry) || await realpath(entry) !== entry) throw new Error('无效的页面资源目录')
      const page = grant.entry.split('/').at(-1), actions = [...new Set(grant.actions || [])]
      server = createServer(async (request, response) => {
        if (++serving > 8) { serving--; response.writeHead(429).end(); return }
        try {
          current()
          if (!registered || !['GET', 'HEAD'].includes(request.method) || request.headers.host !== authority || !request.url.startsWith(route)) throw new Error('Denied')
          const name = request.url.slice(route.length)
          if (!name || !safeAsset(name) || name.length > 512) throw new Error('Denied')
          const path = resolve(assets, name), extension = extname(path).toLowerCase(), type = mime.get(extension)
          const key = relative(root, path).split(sep).join('/')
          if (!type || !Object.hasOwn(grant.files, key) || extension === '.html' && name !== page || !inside(assets, path) || await realpath(path) !== path) throw new Error('Denied')
          const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
          try {
            const info = await file.stat()
            if (!info.isFile() || info.size > 4 * 1024 * 1024) throw new Error('Denied')
            const bytes = Buffer.alloc(info.size + 1)
            let offset = 0
            while (offset < bytes.length) { const chunk = await file.read(bytes, offset, bytes.length - offset, offset); if (!chunk.bytesRead) break; offset += chunk.bytesRead }
            const contents = bytes.subarray(0, offset)
            if (!registered || !sessions.has(token) || offset !== info.size || createHash('sha256').update(contents).digest('hex') !== grant.files[key]) throw new Error('Denied')
            response.writeHead(200, { 'Content-Type': type, 'Content-Length': info.size, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Access-Control-Allow-Origin': '*', 'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), clipboard-read=(), clipboard-write=()', 'Content-Security-Policy': `default-src 'none'; sandbox allow-scripts; script-src ${origin}; script-src-attr 'none'; style-src ${origin}; img-src ${origin}; font-src ${origin}; connect-src 'none'; frame-src 'none'; worker-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'; frame-ancestors ${ancestor}` })
            response.end(request.method === 'HEAD' ? undefined : contents)
          } finally { await file.close() }
        } catch { if (!response.headersSent) response.writeHead(404, { 'Cache-Control': 'no-store' }); response.end() } finally { serving-- }
      })
      server.maxConnections = 12; server.headersTimeout = 7000; server.requestTimeout = 10000; server.keepAliveTimeout = 1000
      await new Promise((ready, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', ready) }); listening = true
      current()
      authority = `127.0.0.1:${server.address().port}`; origin = `http://${authority}`
      const url = `${origin}${route}${page}`
      await host('endpoint.allow', { token, url, kind: 'subFrame', pid: process.pid }); registered = true
      current()
      sessions.set(token, { id, viewId, type, actions, server, grant })
      return { token, url, title: grant.title || viewId, actions }
    } catch (error) {
      if (listening) { server.closeAllConnections(); await new Promise(done => server.close(done)) }
      try { if (registered) await host('endpoint.revoke', { token }) } finally { await grant.release() }
      throw error
    }
  }

  return {
    open(input) {
      if (opening.size + sessions.size >= 12) return Promise.reject(new Error('同时打开的扩展页面过多'))
      const promise = start(input); opening.add(promise); return promise.finally(() => opening.delete(promise))
    }, close,
    authorize(token, operation) {
      current(); const item = sessions.get(token)
      if (!item || item.type !== 'view' || !item.actions.includes(operation)) throw new Error('扩展页面无权执行该操作')
      return { id: item.id, viewId: item.viewId }
    },
    async dispose() { disposed = true; await Promise.allSettled([...opening]); await Promise.allSettled([...sessions.keys()].map(token => close({ token }))) }
  }
}
