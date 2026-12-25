// 探针打包脚本：把 backend 的一个 .ts 打成能在 Node 直接跑的 .mjs。
// 宿主通道（runtime.ts）换成用 Node 自带 fetch 的替身，只在隔离测试里用。
// 用法：node build-probe.mjs <入口.ts 的绝对路径> <输出.mjs 的绝对路径>
import { build } from '/Users/haijun/Work/eNest/eNest_plugin/node_modules/esbuild/lib/main.js'

const [entry, outfile] = process.argv.slice(2)
if (!entry || !outfile) { console.error('usage: build-probe.mjs <entry.ts> <out.mjs>'); process.exit(2) }

const STUB = `
export async function hostFetch(url, init = {}) {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), init.timeoutMs || 20000)
  try {
    const res = await fetch(url, { method: init.method || 'GET', headers: init.headers, body: init.body, signal: ctrl.signal })
    const buf = new Uint8Array(await res.arrayBuffer())
    const headers = {}
    res.headers.forEach((v, k) => { headers[k] = v })
    return { status: res.status, headers, bodyBase64: Buffer.from(buf).toString('base64'), size: buf.length }
  } finally { clearTimeout(t) }
}
export async function hostFetchText(url, init = {}) {
  const r = await hostFetch(url, init)
  return { status: r.status, headers: r.headers, text: Buffer.from(r.bodyBase64, 'base64').toString('utf8') }
}
export async function logMessage() {}
export async function storageGet() { return null }
export async function storageSet() {}
`

const stubHost = {
  name: 'stub-host',
  setup(b) {
    // onResolve 的 filter 匹配的是导入说明符（./runtime.ts），不是绝对路径
    b.onResolve({ filter: /runtime\.ts$/ }, args => args.importer.includes('/backend/') ? ({ path: 'runtime-stub', namespace: 'stub' }) : undefined)
    b.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: STUB, loader: 'js' }))
  },
}

await build({
  entryPoints: [entry], bundle: true, format: 'esm', platform: 'node', target: 'node22',
  outfile, external: ['electron'], plugins: [stubHost], logLevel: 'warning',
})
console.log('built', outfile)
