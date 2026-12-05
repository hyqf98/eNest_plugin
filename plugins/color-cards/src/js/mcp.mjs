/**
 * mcp.mjs —— 配色卡 MCP 工具处理器注册。
 *
 * handler 键集合必须与 plugin.json contributes.mcpTools 完全一致（宿主注册握手逐一对比，
 * 不符即拒绝）。页面数据就绪后立即注册一次、不等 onEnter：MCP 冷启动页面是隐藏的。
 * 所有工具都走 library.js / color.js 的同一套读取与换算，不另写一份检索逻辑；
 * 收藏的写入复用界面的持久化路径，保证 MCP 改动与界面看到的一致。
 */
import { CATEGORIES, categoryStats, getCard, randomCards, searchLocal, readFavorites, addFavorite, removeFavorite } from './library.js'
import { contrastRatio, harmony, parseColor, toHex, toHslString, toOklchString, toRgbString } from './color.js'

const CATEGORY_IDS = CATEGORIES.filter(item => !item.remote).map(item => item.id)

const ok = (text, structured) => ({
  content: [{ type: 'text', text }],
  ...(structured !== undefined ? { structuredContent: structured } : {})
})

const err = (message) => ({ isError: true, content: [{ type: 'text', text: `执行失败：${message}` }] })

/** 参数或业务失败与内部异常统一转 isError 文本，绝不弹交互框。 */
function wrap(run) {
  return async (args) => {
    try {
      return await run(args || {})
    } catch (error) {
      return err(error?.message || String(error))
    }
  }
}

function optStr(value, field, max) {
  if (value === undefined || value === null) return undefined
  const text = String(value).trim().slice(0, max)
  return text || undefined
}

function reqStr(value, field, max) {
  const text = optStr(value, field, max)
  if (!text) throw new Error(`${field} 不能为空`)
  return text
}

function intArg(value, { min, max, fallback }) {
  if (value === undefined || value === null || value === '') return fallback
  const number = Number(value)
  if (!Number.isFinite(number) || Math.floor(number) !== number) throw new Error('数值参数无效')
  return Math.max(min, Math.min(number, max))
}

function requireColor(value, field) {
  const text = reqStr(value, field, 40)
  const parsed = parseColor(text)
  if (!parsed) throw new Error(`${field} 不是有效颜色，支持 #hex / rgb() / hsl()`)
  return toHex(parsed)
}

/** 卡片对外形状：省掉内部字段，只保留能复用的标识与颜色。 */
const shape = card => ({
  id: card.id,
  name: card.name,
  category: card.category,
  kind: card.kind,
  colors: card.colors,
  ...(card.gradient ? { gradient: card.gradient } : {})
})

export function registerColorCardsMcp() {
  const host = globalThis.enest || globalThis.zapi
  if (!host?.mcp?.registerHandlers) return Promise.resolve(false)
  const handlers = {
    'cards.categories': wrap(async () => {
      const rows = await categoryStats()
      return ok(`内置分类 ${rows.filter(row => !row.remote).length} 个，联网分类 1 个`, { categories: rows })
    }),
    'cards.search': wrap(async (args) => {
      const keyword = optStr(args.keyword, 'keyword', 80) ?? ''
      const category = optStr(args.category, 'category', 24)
      if (category && !CATEGORY_IDS.includes(category)) throw new Error(`category 仅支持 ${CATEGORY_IDS.join(' / ')}`)
      const limit = intArg(args.limit, { min: 1, max: 200, fallback: 40 })
      const offset = intArg(args.offset, { min: 0, max: 100000, fallback: 0 })
      const matches = await searchLocal(keyword, category)
      const page = matches.slice(offset, offset + limit).map(shape)
      return ok(
        `匹配 ${matches.length} 条，返回 ${page.length} 条${offset + limit < matches.length ? '（可用 offset/limit 翻页）' : ''}`,
        { total: matches.length, offset, limit, truncated: offset + page.length < matches.length, cards: page }
      )
    }),
    'cards.get': wrap(async (args) => {
      const id = reqStr(args.id, 'id', 120)
      const card = await getCard(id)
      if (!card) throw new Error(`未找到配色卡 ${id}`)
      return ok(`配色卡「${card.name || id}」，${card.colors.length} 个颜色`, shape(card))
    }),
    'cards.random': wrap(async (args) => {
      const category = optStr(args.category, 'category', 24)
      if (category && !CATEGORY_IDS.includes(category)) throw new Error(`category 仅支持 ${CATEGORY_IDS.join(' / ')}`)
      const count = intArg(args.count, { min: 1, max: 50, fallback: 6 })
      const cards = (await randomCards(count, category)).map(shape)
      return ok(`随机取 ${cards.length} 张配色卡`, { cards })
    }),
    'cards.harmony': wrap(async (args) => {
      const base = requireColor(args.color, 'color')
      const result = harmony(base)
      if (!result) throw new Error('无法为该颜色生成和谐色')
      // 无彩色没有色相，基准被换成了暖色；把这件事说清楚，调用方不会误以为返回的是原色的搭配。
      const lead = result.achromatic
        ? `${base} 是无彩色，没有色相可旋转，已改用暖色 ${result.base} 作基准`
        : `以 ${base} 为基准`
      return ok(`${lead}的互补、三角、类似与明度阶`, result)
    }),
    'cards.contrast': wrap(async (args) => {
      const foreground = requireColor(args.foreground, 'foreground')
      const background = requireColor(args.background, 'background')
      const result = contrastRatio(foreground, background)
      if (!result) throw new Error('对比度计算失败，请检查颜色')
      const verdict = result.aaNormal ? (result.aaaNormal ? '通过 AAA' : '通过 AA') : '未通过 AA'
      return ok(`${foreground} 对 ${background} 的对比度 ${result.ratio}:1，正文${verdict}`, {
        foreground, background, ...result
      })
    }),
    'cards.convert': wrap(async (args) => {
      const text = reqStr(args.color, 'color', 40)
      const rgb = parseColor(text)
      if (!rgb) throw new Error('无法解析该颜色，支持 #hex / rgb() / hsl()')
      const result = {
        hex: toHex(rgb, { withAlpha: true, alpha: rgb.a }),
        rgb: toRgbString(rgb, true),
        hsl: toHslString(rgb, true),
        oklch: toOklchString(rgb)
      }
      return ok([result.hex, result.rgb, result.hsl, result.oklch].join(' · '), result)
    }),
    'favorites.list': wrap(async () => {
      const list = await readFavorites()
      return ok(`共 ${list.length} 个收藏`, {
        total: list.length,
        favorites: list.map(item => ({
          id: item.id, name: item.name, category: item.category, kind: item.kind, colors: item.colors
        }))
      })
    }),
    'favorites.add': wrap(async (args) => {
      const id = reqStr(args.id, 'id', 120)
      const card = await getCard(id)
      if (!card) throw new Error(`未找到配色卡 ${id}，无法收藏`)
      const result = await addFavorite(card)
      return ok(
        result.existed ? `配色卡「${card.name}」本来就在收藏里` : `已将「${card.name}」加入收藏`,
        { id: card.id, existed: result.existed, total: result.list.length }
      )
    }),
    'favorites.remove': wrap(async (args) => {
      const id = reqStr(args.id, 'id', 120)
      const result = await removeFavorite(id)
      return ok(result.missing ? `收藏里没有 ${id}` : `已从收藏移除 ${id}`, {
        id, missing: result.missing, total: result.list.length
      })
    })
  }
  return host.mcp.registerHandlers(handlers).then(() => true)
}
