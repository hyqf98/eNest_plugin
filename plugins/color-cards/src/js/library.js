/**
 * library.js —— 内置色卡库与收藏的读写层。
 *
 * 五个分类各自一个 JSON 文件，用动态 import 按需加载：首屏只拉当前分类，
 * 不给入口包塞进全部 200KB 数据。加载结果按分类缓存在模块内，切换分类不重复请求。
 * 收藏走宿主 KV，存的是卡片快照而不是只存 ID，避免以后重跑生成脚本换掉 ID 就丢收藏。
 */

/**
 * 分类目录是界面与 MCP 共用的稳定清单；顺序即侧边栏顺序。
 * mark 是分类的短标识（单字），折叠成图标条时显示在原位，比统一的小圆点更容易分辨。
 */
export const CATEGORIES = [
  { id: 'classic', label: '经典配色', hint: '四色组合', kind: 'palette', mark: '经' },
  { id: 'gradients', label: '渐变色卡', hint: '双色渐变', kind: 'gradient', mark: '渐' },
  { id: 'trad-cn', label: '中国传统色', hint: '传统色名', kind: 'solid', mark: '中' },
  { id: 'trad-jp', label: '日本传统色', hint: '传统色名', kind: 'solid', mark: '日' },
  { id: 'brands', label: '品牌配色', hint: '品牌标准色', kind: 'palette', mark: '牌' },
  { id: 'online', label: '配色大全', hint: '联网补充', kind: 'palette', remote: true, mark: '网' }
]

const LOADERS = {
  classic: () => import('../data/classic.json'),
  gradients: () => import('../data/gradients.json'),
  'trad-cn': () => import('../data/trad-cn.json'),
  'trad-jp': () => import('../data/trad-jp.json'),
  brands: () => import('../data/brands.json')
}

const cache = new Map()

/** 单条记录的展示形状：分类、来源文件与源站编号都保留，便于收藏与 MCP 回取。 */
function decorate(categoryId, record) {
  const category = CATEGORIES.find(item => item.id === categoryId)
  return {
    id: record.id,
    category: categoryId,
    categoryLabel: category?.label ?? categoryId,
    kind: record.kind ?? category?.kind ?? 'palette',
    name: record.name ?? '',
    colors: Array.isArray(record.colors) ? record.colors : [],
    gradient: record.gradient ?? '',
    no: record.no
  }
}

/** 加载一个内置分类（已缓存则直接返回）。 */
export async function loadCategory(categoryId) {
  const loader = LOADERS[categoryId]
  if (!loader) return []
  if (!cache.has(categoryId)) {
    const pending = loader()
      .then(module => (module.default?.items ?? []).map(record => decorate(categoryId, record)))
      .catch(error => {
        cache.delete(categoryId)
        throw new Error(`读取「${CATEGORIES.find(item => item.id === categoryId)?.label}」失败：${error.message}`)
      })
    cache.set(categoryId, pending)
  }
  return cache.get(categoryId)
}

/** 全部内置分类的条目数，用于侧栏与 MCP 的 categories 工具。 */
export async function categoryStats() {
  const rows = []
  for (const category of CATEGORIES) {
    if (category.remote) {
      rows.push({ id: category.id, label: category.label, count: 0, remote: true })
      continue
    }
    try {
      const items = await loadCategory(category.id)
      rows.push({ id: category.id, label: category.label, count: items.length, remote: false })
    } catch {
      rows.push({ id: category.id, label: category.label, count: 0, remote: false, failed: true })
    }
  }
  return rows
}

/**
 * 检索：关键词同时匹配名称与每个色值。
 * 关键词是 3/6 位十六进制时按色值前缀比较，否则按名称子串比较（大小写不敏感）。
 */
export function filterCards(items, keyword) {
  const text = String(keyword ?? '').trim()
  if (!text) return items
  const hexQuery = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text)
  if (hexQuery) {
    const needle = hexQuery[1].toLowerCase()
    return items.filter(card => card.colors.some(color => color.toLowerCase().includes(needle)))
  }
  const needle = text.toLowerCase()
  return items.filter(card => card.name.toLowerCase().includes(needle))
}

/** 跨分类检索：只查指定的内置分类，联网分类另行处理。 */
export async function searchLocal(keyword, categoryId) {
  const targets = categoryId && LOADERS[categoryId] ? [categoryId] : Object.keys(LOADERS)
  const results = await Promise.all(targets.map(async id => filterCards(await loadCategory(id), keyword)))
  return results.flat()
}

/** 按 ID 在全部内置分类里查找一条；收藏里存的是自己的快照，不依赖它。 */
export async function getCard(id) {
  for (const categoryId of Object.keys(LOADERS)) {
    const items = await loadCategory(categoryId)
    const found = items.find(card => card.id === id)
    if (found) return found
  }
  return null
}

/** 随机取 N 条：先限定分类，再按 Fisher-Yates 抽取，不修改原数组。 */
export async function randomCards(count, categoryId) {
  const pool = categoryId && LOADERS[categoryId]
    ? await loadCategory(categoryId)
    : (await Promise.all(Object.keys(LOADERS).map(id => loadCategory(id)))).flat()
  const copy = [...pool]
  const size = Math.min(Math.max(1, count), copy.length)
  for (let index = 0; index < size; index += 1) {
    const swap = index + Math.floor(Math.random() * (copy.length - index))
    ;[copy[index], copy[swap]] = [copy[swap], copy[index]]
  }
  return copy.slice(0, size)
}

/* ———— 收藏 ———— */

const FAVORITES_KEY = 'colorcards.favorites.v1'
/** 收藏变更广播：MCP 工具与界面都走 addFavorite/removeFavorite，写完后统一通知一次。 */
const favoriteListeners = new Set()

export function onFavoritesChange(callback) {
  favoriteListeners.add(callback)
  return () => favoriteListeners.delete(callback)
}

function publishFavorites(list) {
  for (const callback of favoriteListeners) {
    try {
      callback(list)
    } catch { /* 单个订阅者出错不影响存储与其它订阅者 */ }
  }
}

function host() {
  return globalThis.enest || globalThis.zapi
}

/** 收藏记录：{ id, category, categoryLabel, kind, name, colors, gradient, addedAt }。 */
export async function readFavorites() {
  try {
    const stored = await host()?.storage?.get?.(FAVORITES_KEY)
    if (!Array.isArray(stored)) return []
    return stored.filter(item => item && typeof item.id === 'string').map(item => ({
      id: item.id,
      category: item.category ?? 'favorites',
      categoryLabel: item.categoryLabel ?? '收藏',
      kind: item.kind ?? 'palette',
      name: item.name ?? '',
      colors: Array.isArray(item.colors) ? item.colors : [],
      gradient: item.gradient ?? '',
      addedAt: Number(item.addedAt) || 0
    }))
  } catch {
    return []
  }
}

/** 整体写回：收藏是几十条量级，不做逐条事务；失败时抛出由界面提示。 */
async function writeFavorites(list) {
  const bridge = host()
  if (!bridge?.storage?.set) throw new Error('当前宿主不支持插件存储，请升级 eNest')
  await bridge.storage.set(FAVORITES_KEY, list)
  if (bridge.storage.flush) await bridge.storage.flush()
  return list
}

/** 加入收藏：已存在时原样返回并标记 existed，不做重复写入。 */
export async function addFavorite(card) {
  const list = await readFavorites()
  if (list.some(item => item.id === card.id)) return { existed: true, list }
  const entry = {
    id: card.id,
    category: card.category,
    categoryLabel: card.categoryLabel,
    kind: card.kind,
    name: card.name,
    colors: card.colors,
    gradient: card.gradient ?? '',
    addedAt: Date.now()
  }
  const next = [entry, ...list]
  await writeFavorites(next)
  publishFavorites(next)
  return { existed: false, entry, list: next }
}

/** 移出收藏：不存在时返回 missing，不写库。 */
export async function removeFavorite(id) {
  const list = await readFavorites()
  const next = list.filter(item => item.id !== id)
  if (next.length === list.length) return { missing: true, list }
  await writeFavorites(next)
  publishFavorites(next)
  return { missing: false, list: next }
}
