/**
 * mcp.mjs —— 思维导图 MCP 工具的处理器
 * handler 的键集合必须与 plugin.json contributes.mcpTools 完全一致（宿主注册握手逐一比对，
 * 不符即拒绝）。数据就绪后立即注册一次、不等页面可见：MCP 冷启动的页面是隐藏的。
 *
 * 所有工具都走 store（与界面同一条路径），所以 MCP 的改动同样进撤销栈、立即落盘。
 * 绝不弹交互：没有对话框、没有文件选择器，保存文件这类动作不在工具面里。
 * 截图在离屏画布上合成，不依赖窗口可见。
 */

import { countNodes } from './model.mjs'
import { toOutlineText } from './outline.mjs'
import { buildScene, sceneStats } from './scene.mjs'
import { sceneToImage, LIGHT_THEME, DARK_THEME } from './render.mjs'

/* 结果体积上限：宿主的硬限制是 1 MiB（含 JSON 封装），这里留出余量。 */
export const RESULT_LIMIT = 1024 * 1024 - 16 * 1024

const ok = (text, structured) => ({
  content: [{ type: 'text', text }],
  ...(structured !== undefined ? { structuredContent: structured } : {}),
})

const err = message => ({ isError: true, content: [{ type: 'text', text: `执行失败：${message}` }] })

/** 参数校验、业务失败与内部异常统一转 isError 文本。 */
const wrap = run => async (args) => {
  try { return await run(args || {}) } catch (error) { return err(error?.message || String(error)) }
}

const text = (value, field, { min = 0, max = 500, required = false } = {}) => {
  const out = String(value ?? '').trim().slice(0, max)
  if (required && out.length < Math.max(1, min)) throw new Error(`${field} 不能为空`)
  return out
}

const intArg = (value, { min, max, fallback }) => {
  if (value === undefined || value === null || value === '') return fallback
  const n = Number(value)
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`参数超出范围，应为 ${min}–${max} 的整数`)
  return n
}

/** 节点对外形状：默认不带备注正文，缩小结果。 */
function shapeNode(node, { includeNotes, maxDepth, depth = 0 }) {
  const out = { id: node.id, text: node.text }
  if (includeNotes && node.note) out.note = node.note
  if (node.link) out.link = node.link
  if (node.tags.length) out.tags = node.tags
  if (node.priority !== 'none') out.priority = node.priority
  if (node.collapsed) out.collapsed = true
  if (maxDepth !== undefined && depth >= maxDepth) {
    if (node.children.length) out.childrenTruncated = countNodes(node) - 1
    out.children = []
    return out
  }
  out.children = node.children.map(child => shapeNode(child, { includeNotes, maxDepth, depth: depth + 1 }))
  return out
}

/** 递归子树用自引用结构，宿主校验入参时不展开无限层；这里手动确认每层都带文字。 */
const TOPIC_FIELDS = ['text', 'note', 'link', 'tags', 'priority', 'collapsed', 'children']
function sanitizeTopics(value, field = 'root') {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${field} 应为对象`)
  const out = {}
  for (const key of TOPIC_FIELDS) if (value[key] !== undefined) out[key] = value[key]
  if (out.children !== undefined) {
    if (!Array.isArray(out.children)) throw new Error(`${field}.children 应为数组`)
    out.children = out.children.map((child, i) => sanitizeTopics(child, `${field}.children[${i}]`))
  }
  return out
}

/** 一段文本的 UTF-8 字节数（data URL 的 base64 部分解码后）。 */
const base64Bytes = data => Math.floor(String(data).length * 0.75) - (String(data).endsWith('==') ? 2 : String(data).endsWith('=') ? 1 : 0)

/**
 * 注册全部工具。
 * @param deps
 *   store     数据层（createStore 的实例）
 *   getTheme  () => 当前主题（截图取色用；冷启动时可能只有兜底值）
 *   host      宿主桥，省略时取 window.enest
 * @returns Promise<boolean> 是否注册成功
 */
export function registerMindmapMcp({ store, getTheme, host } = {}) {
  const api = host || globalThis.enest || globalThis.zapi
  if (!api?.mcp?.registerHandlers) return Promise.resolve(false)
  if (!store) return Promise.resolve(false)

  const docOf = mapId => (mapId ? store.getDoc(mapId) : store.active) || null
  const needDoc = mapId => docOf(mapId) || (() => { throw new Error('导图不存在') })()
  const brief = doc => ({ id: doc.id, name: doc.name, topicCount: countNodes(doc.root), updatedAt: doc.updatedAt, layout: doc.layout })

  const handlers = {
    'maps.list': wrap(async () => {
      const maps = store.listMaps().map(item => {
        const doc = store.getDoc(item.id)
        return { id: item.id, name: item.name, topicCount: item.nodeCount, updatedAt: item.updatedAt, layout: doc?.layout || 'mindmap' }
      })
      return ok(`共 ${maps.length} 张导图`, { activeMapId: store.active?.id ?? null, maps })
    }),

    'map.create': wrap(async args => {
      const root = args.root ? sanitizeTopics(args.root) : null
      const doc = await store.createMap({ name: text(args.name, 'name', { max: 60 }) || undefined, layout: args.layout, root, activate: args.activate !== false })
      return ok(`已新建导图「${doc.name}」(${doc.id})`, brief(doc))
    }),

    'map.get': wrap(async args => {
      const doc = needDoc(args.mapId)
      const maxDepth = intArg(args.maxDepth, { min: 1, max: 32, fallback: undefined })
      const tree = shapeNode(doc.root, { includeNotes: args.includeNotes === true, maxDepth })
      return ok(`「${doc.name}」共 ${countNodes(doc.root)} 个主题`, { ...brief(doc), stats: sceneStats(doc), root: tree })
    }),

    'map.export_text': wrap(async args => {
      const doc = needDoc(args.mapId)
      const format = ['markdown', 'list', 'text'].includes(args.format) ? args.format : 'markdown'
      const body = toOutlineText(doc.root, format === 'text' ? 'text' : format === 'list' ? 'list' : 'headings', { withTags: args.withTags !== false })
      return ok(`「${doc.name}」的 ${format} 文本`, { mapId: doc.id, name: doc.name, format, text: body })
    }),

    'map.capture': wrap(async args => {
      const doc = needDoc(args.mapId)
      const format = args.format === 'jpeg' ? 'jpeg' : 'png'
      const themeWanted = args.theme === 'dark' ? DARK_THEME : LIGHT_THEME
      let maxDim = intArg(args.maxDim, { min: 320, max: 2400, fallback: 1600 })
      let scale = args.scale === undefined ? 2 : Math.min(3, Math.max(1, Number(args.scale)))
      if (!Number.isFinite(scale)) scale = 2
      const scene = buildScene(doc, { accent: themeWanted.dark ? '#e98654' : '#bd542b', dark: themeWanted.dark })
      // 先按请求的参数出图；超过结果上限就逐步降采样重来。
      for (let attempt = 0; attempt < 6; attempt += 1) {
        const image = await sceneToImage(scene, { format, maxDim, scale, theme: themeWanted })
        if (base64Bytes(image.data) <= RESULT_LIMIT) {
          return {
            content: [
              { type: 'text', text: `「${doc.name}」渲染为 ${image.width}×${image.height} 的 ${format.toUpperCase()}` },
              { type: 'image', data: image.data, mimeType: image.mimeType },
            ],
            structuredContent: { mapId: doc.id, name: doc.name, width: image.width, height: image.height, mimeType: image.mimeType, bytes: base64Bytes(image.data) },
          }
        }
        // 仍然太大：缩小最长边与细节倍率后再试。
        maxDim = Math.max(320, Math.round(maxDim * 0.8))
        scale = Math.max(1, scale * 0.85)
      }
      // 超限不是可重试错误：返回业务失败，说明怎么缩小。
      return err(`图片超过 1 MiB 上限。可以减少主题数量、把 maxDim 调到 ${maxDim} 以下、或改用 format: jpeg。`)
    }),

    'map.rename': wrap(async args => {
      const doc = store.renameMap(text(args.mapId, 'mapId', { max: 64, required: true }), text(args.name, 'name', { max: 60, required: true }))
      return ok(`已重命名为「${doc.name}」`, brief(doc))
    }),

    'map.delete': wrap(async args => {
      const mapId = text(args.mapId, 'mapId', { max: 64, required: true })
      const doc = needDoc(mapId)
      await store.deleteMap(mapId)
      return ok(`已删除导图「${doc.name}」`, { id: doc.id, name: doc.name, topicCount: countNodes(doc.root) })
    }),

    'node.add': wrap(async args => {
      const parentId = text(args.parentId, 'parentId', { max: 64, required: true })
      const children = Array.isArray(args.children) ? args.children.map((child, i) => sanitizeTopics(child, `children[${i}]`)) : undefined
      const label = text(args.text, 'text', { required: true })
      const index = intArg(args.index, { min: 0, max: 5000, fallback: undefined })
      // index 属于节点数据（决定插在兄弟里的哪个位置），不是选项；传到选项里会被静默忽略。
      const doc = store.addNode(parentId, {
        text: label, note: args.note, link: args.link, tags: args.tags, priority: args.priority,
        children: children || [], index,
      }, { mapId: args.mapId })
      // 新节点在父节点的子节点里：指定了位置就是那个位置，否则是最后一个。
      const siblings = findNodeById(doc.root, parentId)?.children || []
      const added = siblings[index === undefined ? siblings.length - 1 : Math.min(index, siblings.length - 1)]
      return ok(`已添加主题「${added?.text ?? label}」`, { mapId: doc.id, node: added ? shapeNode(added, { includeNotes: true }) : null })
    }),

    'node.update': wrap(async args => {
      const id = text(args.id, 'id', { max: 64, required: true })
      const patch = {}
      for (const key of ['text', 'note', 'link', 'tags', 'priority', 'collapsed']) if (args[key] !== undefined) patch[key] = args[key]
      if (!Object.keys(patch).length) throw new Error('至少提供 text/note/link/tags/priority/collapsed 之一')
      const doc = store.updateNode(id, patch, { mapId: args.mapId })
      const node = findNodeById(doc.root, id)
      return ok(`已更新主题「${node.text}」`, { mapId: doc.id, node: shapeNode(node, { includeNotes: true }) })
    }),

    'node.delete': wrap(async args => {
      const id = text(args.id, 'id', { max: 64, required: true })
      const before = needDoc(args.mapId)
      const target = findNodeById(before.root, id)
      if (!target) throw new Error('节点不存在')
      const removed = countNodes(target)
      const doc = store.deleteNode(id, { mapId: args.mapId })
      return ok(`已删除主题「${target.text}」及 ${removed - 1} 个子主题`, { mapId: doc.id, removed })
    }),

    'node.move': wrap(async args => {
      const id = text(args.id, 'id', { max: 64, required: true })
      const options = { mapId: args.mapId }
      if (args.index !== undefined) options.index = intArg(args.index, { min: 0, max: 5000, fallback: undefined })
      let doc
      if (args.newParentId !== undefined) {
        doc = store.moveNode(id, text(args.newParentId, 'newParentId', { max: 64, required: true }), options)
      } else {
        if (args.index === undefined) throw new Error('需要提供 newParentId 或 index 之一')
        // 只给 index：在当前父节点下重新排序。
        const current = needDoc(args.mapId)
        const path = findPathById(current.root, id)
        if (!path) throw new Error('节点不存在')
        const parent = path.at(-2)
        if (!parent) throw new Error('中心主题不能移动')
        const from = parent.children.findIndex(child => child.id === id)
        doc = store.reorderChild(parent.id, from, options.index, { mapId: args.mapId })
      }
      return ok('已移动主题', { mapId: doc.id, node: shapeNode(findNodeById(doc.root, id), { includeNotes: false }) })
    }),

    'map.apply_outline': wrap(async args => {
      const outline = text(args.outline, 'outline', { max: 200000, required: true })
      // mode 缺省是 replace；给了值就必须是声明的两个之一。
      // 不能把不认识的值「当成 replace」：replace 会清掉整张导图，拼错一个词就丢数据。
      const mode = args.mode === undefined ? 'replace' : args.mode
      if (mode !== 'replace' && mode !== 'append') throw new Error('mode 只支持 replace 或 append')
      const parentId = text(args.parentId, 'parentId', { max: 64, required: mode === 'append' })
      const doc = store.applyOutline(outline, { mode, parentId, mapId: args.mapId })
      const added = countNodes(doc.root)
      return ok(`已写入大纲，「${doc.name}」现有 ${added} 个主题`, { mapId: doc.id, topicCount: added, mode })
    }),
  }

  return api.mcp.registerHandlers(handlers).then(() => true).catch(() => false)
}

/* ---------- 小工具 ---------- */

const findNodeById = (root, id) => {
  const stack = [root]
  while (stack.length) {
    const node = stack.pop()
    if (node.id === id) return node
    for (const child of node.children) stack.push(child)
  }
  return null
}

const findPathById = (root, id) => {
  const path = []
  const descend = (node, depth) => {
    path.length = depth
    if (node.id === id) { path.push(node); return true }
    for (const child of node.children) { path[depth] = node; if (descend(child, depth + 1)) return true }
    return false
  }
  return descend(root, 0) ? path : null
}
