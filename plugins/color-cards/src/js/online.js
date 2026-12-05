/**
 * online.js —— 「配色大全」的联网补充数据。
 *
 * 站点是第三方页面，解析只能贴着当前结构写；这里负责把 HTTP 与 HTML 解析隔离在一个模块，
 * 解析失败统一抛「站点结构可能已变化」，界面据此提示而不清空已有的本地结果。
 * 请求优先走宿主 enest.net.fetch（受控、https-only、走用户代理）；无宿主桥时回退浏览器 fetch，
 * 供独立预览与截图使用。
 */

const BASE = 'https://peiseka.com'
const LIST_PATH = '/index-index-index.html'
const PAGE_SIZE_HINT = 11

/** 统一的请求函数：宿主桥优先，其次浏览器 fetch。 */
async function request(path, timeoutMs = 15_000) {
  const url = `${BASE}${path}`
  const bridge = globalThis.enest?.net?.fetch || globalThis.zapi?.net?.fetch
  if (typeof bridge === 'function') {
    const response = await bridge({ url, timeoutMs })
    if (response?.status !== 200) throw new Error(`配色站返回 ${response?.status ?? '错误'}`)
    return response.body
  }
  const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) })
  if (!response.ok) throw new Error(`配色站返回 ${response.status}`)
  return response.text()
}

function text(value) {
  return String(value ?? '')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()
}

function normalizeHex(value) {
  const raw = String(value ?? '').trim().toLowerCase()
  if (/^#[0-9a-f]{6}$/.test(raw)) return raw
  if (/^#[0-9a-f]{3}$/.test(raw)) return `#${raw[1]}${raw[1]}${raw[2]}${raw[2]}${raw[3]}${raw[3]}`
  return ''
}

/**
 * 解析列表页：卡片是 <a class="item …" … href="/index-index-peise-id-N.html">，
 * 属性顺序不固定（style 可能排在 href 前），所以先抓开标签再单独取 href。
 *
 * 卡片内部含 <div class="tc"> 与多个 <span>，用非贪婪的 </a> 截断容易在嵌套结构上失手，
 * 所以按开标签位置切段：每张卡的范围是「本卡开标签」到「下一张卡开标签」。
 * 名称与编号在两个 <span> 里，色块是 .tc 下的 <i style="background:#xxxxxx">。
 */
export function parseListPage(html) {
  const cards = []
  const openRe = /<a\b[^>]*class="item[^"]*"[^>]*>/g
  const opens = [...html.matchAll(openRe)]
  for (let index = 0; index < opens.length; index += 1) {
    const open = opens[index][0]
    const no = /\bpeise-id-(\d+)\.html/.exec(open)?.[1]
    if (!no) continue
    const start = opens[index].index + open.length
    const end = index + 1 < opens.length ? opens[index + 1].index : html.length
    const body = html.slice(start, end)
    const spans = [...body.matchAll(/<span[^>]*>([\s\S]*?)<\/span>/g)].map(item => text(item[1]))
    const name = (spans.find(value => value && !/配色卡No/.test(value)) ?? '').replace(/配色$/, '').trim()
    // 站点的背景值常写成 "background:#CDC4BB;"，结尾可能带分号，这里一并允许。
    const colors = [...body.matchAll(/<i[^>]*style="background:\s*(#[0-9a-fA-F]{3,8})\s*;?\s*"/g)]
      .map(item => normalizeHex(item[1]))
      .filter(Boolean)
    if (!colors.length) continue
    cards.push({
      id: `online-${no}`,
      category: 'online',
      categoryLabel: '配色大全',
      kind: 'palette',
      name: name || `配色卡 No.${no}`,
      colors,
      no: Number(no),
      href: `${BASE}/index-index-peise-id-${no}.html`
    })
  }
  if (!cards.length) throw new Error('配色站列表结构可能已变化，未解析到任何配色卡')
  return cards
}

/** 从分页链接里读最大页码，再结合当前页条目数估算总条数；读不到就返回 null。 */
export function parsePager(html) {
  const pages = [...html.matchAll(/[?&]page=(\d+)/g)].map(match => Number(match[1])).filter(Number.isFinite)
  if (!pages.length) return null
  const total = Math.max(...pages)
  return { totalPages: total, estimatedCount: total * PAGE_SIZE_HINT }
}

export async function fetchList(page = 1) {
  const safePage = Math.max(1, Math.floor(Number(page) || 1))
  const html = await request(safePage === 1 ? LIST_PATH : `${LIST_PATH}?page=${safePage}`)
  return { page: safePage, cards: parseListPage(html), pager: parsePager(html) }
}

/**
 * 按色值搜索站内配色：站点用 /search-color-XXXXXX.html。
 * 只在本地检索命中太少时调用，避免每次输入都发请求。
 */
export async function searchByColor(hex) {
  const value = String(hex ?? '').replace('#', '').trim()
  if (!/^[0-9a-fA-F]{6}$/.test(value)) throw new Error('色值搜索需要 6 位十六进制颜色')
  const html = await request(`/search-color-${value.toUpperCase()}.html`)
  return parseListPage(html)
}

/** 网络失败原因分档，界面用来给出可操作的提示。 */
export function describeFailure(error) {
  const message = String(error?.message ?? error)
  if (/permission|denied|not granted|未授权|授权/i.test(message)) return '尚未授权联网（net.fetch）。到设置里允许后才能加载配色大全。'
  if (/timeout|超时/i.test(message)) return '配色站响应超时，稍后再试。'
  if (/结构|未解析/.test(message)) return message
  return `联网失败：${message}`
}
