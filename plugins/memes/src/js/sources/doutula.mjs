/**
 * doutula — 斗图啦数据源适配器（搜索扩展源，尽力而为）。
 * 无公开 API，解析列表页与搜索页 HTML。图片在 `data-backup`（与 src 同链），
 * CDN 无防盗链，直取即可。
 *
 * 列表页 /photo/list/?page=N：每页约 68 条，带 alt 标题。
 * 搜索页 /search?type=photo&more=1&keyword=…&page=N：每页约 72 条；
 *   只有带 type=photo&more=1 时 page 才生效，只给 keyword 会一直返回第一页。
 *
 * 内容口径：站点列表页含不适合入包的内容，插件只做纯结构解析、不筛不渲染任何标签，
 * 因此这里按固定白名单主题走搜索页，不提供「全站最新」列表入口。
 */

import { fetchText } from '../api.mjs'

const HOST = 'https://www.doutula.com'
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36'

/**
 * 首页主题词：只取站内常见表情主题，避免拉综合列表。
 * 数量决定不选关键词时首屏的规模（每主题一页约 72 张，合并去重后通常 400+）。
 */
const TOPICS = [
  '熊猫头', '蘑菇头', '猫和老鼠', '奥特曼', '小黄脸', '沙雕',
  '金馆长', '滑稽', '你这瓜保熟吗', '鲁迅', '柴犬', '表情包',
]

let seq = 0

function extractAttr(tag, name) {
  const m = new RegExp(`${name}\\s*=\\s*["']([^"']*)["']`).exec(tag)
  return m ? m[1] : ''
}

function decodeEntities(text) {
  return text
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
}

/** 从列表/搜索页提取表情条目。两种页面的卡片类名不同（image_dta / image_dtb），一起认。 */
function parseItems(html) {
  const items = []
  const imgRe = /<img[^>]*class="[^"]*image_dt[ab][^"]*"[^>]*>/g
  let match
  while ((match = imgRe.exec(html)) !== null) {
    const tag = match[0]
    const url = extractAttr(tag, 'data-backup') || extractAttr(tag, 'data-original') || extractAttr(tag, 'src')
    if (!/^https?:\/\//.test(url)) continue
    if (!/\.(gif|png|jpe?g|webp)(\?|$)/i.test(url)) continue
    const label = decodeEntities(extractAttr(tag, 'alt') || extractAttr(tag, 'title') || '')
      .replace(/\s*表情(图片|包)?\s*$/, '')
      .trim()
    seq += 1
    items.push({
      id: `dtl:${seq}:${url}`,
      source: 'dtl',
      label,
      imageUrl: url,
      thumbUrl: url,
      width: 0,
      height: 0,
      animated: /\.gif(\?|$)/i.test(url),
      category: '',
    })
  }
  return items
}

/**
 * 列表：有关键词走搜索页；没有关键词时同时拉白名单里的多个主题并合并去重。
 *
 * 不按 pageSize 截断：站点一页就是 72 张，截到 60 会把每页多出来的 12 张直接丢掉。
 * 分页完全交给站点的 page 参数，视图层的 pageSize 对这类源无效。
 *
 * 为什么要多主题合并：单个主题一页只有 72 张，首屏显得图库很小；站点不提供
 * 「全部最新」的干净列表（综合列表页混有不该进插件的内容），所以用固定主题集合
 * 横向铺开，首屏就有几百张，翻页时每个主题各往后一页。
 */
async function list({ keyword = '', page = 1 } = {}) {
  const kw = keyword.trim()
  // 有关键词：单主题搜索
  if (kw) {
    const url = `${HOST}/search?type=photo&more=1&keyword=${encodeURIComponent(kw)}&page=${page}`
    const html = await fetchText({ url, headers: { 'User-Agent': UA, Referer: HOST }, timeoutMs: 30000 })
    const items = parseItems(html)
    return { items, hasMore: items.length > 0 }
  }
  // 无关键词：并行拉多个主题，合并去重
  const results = await Promise.allSettled(TOPICS.map(async topic => {
    const url = `${HOST}/search?type=photo&more=1&keyword=${encodeURIComponent(topic)}&page=${page}`
    const html = await fetchText({ url, headers: { 'User-Agent': UA, Referer: HOST }, timeoutMs: 30000 })
    return parseItems(html)
  }))
  const seen = new Set()
  const items = []
  let anyOk = false
  for (const result of results) {
    if (result.status !== 'fulfilled') continue
    anyOk = true
    for (const item of result.value) {
      if (seen.has(item.imageUrl)) continue
      seen.add(item.imageUrl)
      items.push(item)
    }
  }
  // 全部主题都失败时才报错，部分成功照常展示
  if (!anyOk) throw new Error('斗图啦数据源暂时不可用')
  return { items, hasMore: items.length > 0 }
}

export const doutulaSource = {
  id: 'dtl',
  name: '斗图啦',
  description: '斗图啦图库，按主题搜索',
  homepage: HOST,
  list,
  getFilters: async () => ([
    { key: 'hotword', name: '热门', options: TOPICS.map(word => ({ value: word, name: word })) },
  ]),
  /** 没有分类维度；hotword 视为一次搜索 */
  listKeywordAsFilter: true,
  refresh() {},
}
