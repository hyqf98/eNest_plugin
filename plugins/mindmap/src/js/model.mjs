/**
 * model.mjs —— 思维导图数据模型与纯逻辑
 * 一张导图存一个键（mindmap.doc.<id>），避免大图撞存储单值 512KiB 上限；
 * 顺序与活动导图另存索引键。节点是嵌套树，界面、MCP、导出共用这里的
 * 派生计算，不在调用方各写一份。
 */

export const INDEX_KEY = 'mindmap.index.v1'
export const docKey = id => `mindmap.doc.${id}`

export const TEXT_MAX = 500
export const NOTE_MAX = 4000
export const NAME_MAX = 60
export const TAG_MAX = 8
export const PRIORITIES = ['none', 'high', 'medium', 'low']
export const LAYOUTS = ['mindmap', 'outline']
/* 单张导图的节点上限：布局是 O(n)，不设上限时粘贴一段超长大纲会把页面卡死。 */
export const NODE_LIMIT = 5000
/* 撤销栈深度，与甘特图一致。 */
export const HISTORY_LIMIT = 60
/* 新建主题的占位文字。编辑框靠它判断要不要全选（见 NodeEditor 的 selectAll）。 */
export const DEFAULT_TOPIC_TEXT = '新建主题'

let idSeq = 0
export function genId(prefix = 'n') {
  idSeq = (idSeq + 1) % 1679616 // 36^4
  return `${prefix}${Date.now().toString(36)}${String(idSeq).padStart(4, '0')}${Math.random().toString(36).slice(2, 5)}`
}

const clip = (value, max) => String(value ?? '').slice(0, max)
const isPlainObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value)

export function normalizePriority(value) {
  return PRIORITIES.includes(value) ? value : 'none'
}

/** 标签：去空、去重，每条截断，最多 TAG_MAX 个。 */
export function normalizeTags(value) {
  const list = Array.isArray(value) ? value : String(value ?? '').split(/[,，]/)
  return [...new Set(list.map(tag => clip(String(tag).trim(), 24)).filter(Boolean))].slice(0, TAG_MAX)
}

/** 链接只保留 http(s)，其余一律丢弃：界面会用它开外部地址，不能放脚本协议。 */
export function normalizeLink(value) {
  const text = clip(String(value ?? '').trim(), 2048)
  return /^https?:\/\//i.test(text) ? text : ''
}

/* ---------- 构造与归一化 ---------- */

/**
 * 新建单个节点，不处理子树：children 一律为空。
 * 需要带子树时用 normalizeTree({ ...字段, children }, { keepId: false })，
 * 那里有节点上限保护，也会给每个子节点生成新 id。
 */
export function makeNode({ text, note, link, tags, priority, collapsed, createdAt } = {}) {
  return {
    id: genId('n'),
    text: clip(String(text ?? '').trim() || DEFAULT_TOPIC_TEXT, TEXT_MAX),
    note: clip(note, NOTE_MAX),
    link: normalizeLink(link),
    tags: normalizeTags(tags),
    priority: normalizePriority(priority),
    collapsed: Boolean(collapsed),
    children: [],
    createdAt: createdAt || new Date().toISOString(),
  }
}

/**
 * 读入归一化：字段缺失或类型不对时补默认值，不信任存储与导入来的任何形状。
 * 保留已有 id（MCP 与撤销栈靠 id 定位）。只处理本层，子节点交给 normalizeTree：
 * 那里带节点上限，超深输入不会被无保护地递归。
 */
export function normalizeNode(raw, { keepId = true, date } = {}) {
  const source = isPlainObject(raw) ? raw : {}
  const node = makeNode({
    text: source.text,
    note: source.note,
    link: source.link,
    tags: source.tags,
    priority: source.priority,
    collapsed: source.collapsed,
    createdAt: source.createdAt || date,
  })
  if (keepId && typeof source.id === 'string' && source.id) node.id = clip(source.id, 64)
  return node
}

/**
 * 深拷贝并归一化整棵树，超过节点上限的部分丢弃。
 * 用显式栈迭代：一条几千层的链也能处理，不依赖调用栈深度。
 * keepId 为 false 时每个节点都换新 id（粘贴子树、从大纲新建时用，避免 id 重复）。
 */
export function normalizeTree(raw, options = {}) {
  const root = normalizeNode(raw, options)
  let count = 1
  // pending 里放「原始节点 → 已归一化的同一个节点」，子节点从原始节点上读。
  const pending = [[isPlainObject(raw) ? raw : {}, root]]
  while (pending.length) {
    const [source, target] = pending.pop()
    const children = Array.isArray(source.children) ? source.children : []
    for (let i = children.length - 1; i >= 0; i -= 1) {
      if (count >= NODE_LIMIT) break
      if (!isPlainObject(children[i])) continue
      count += 1
      const next = normalizeNode(children[i], options)
      target.children.unshift(next)
      pending.push([children[i], next])
    }
  }
  return root
}

export function makeMap({ name, layout, root, id, createdAt, updatedAt } = {}) {
  const now = new Date().toISOString()
  return {
    id: id || genId('m'),
    name: clip(String(name ?? '').trim() || '未命名导图', NAME_MAX),
    layout: LAYOUTS.includes(layout) ? layout : 'mindmap',
    root: normalizeTree(root || makeNode({ text: '中心主题' }), { keepId: Boolean(root) }),
    createdAt: createdAt || now,
    updatedAt: updatedAt || now,
  }
}

/** 索引：{ maps: [{ id, name, updatedAt, nodeCount }], activeId } */
export function makeIndex() {
  return { maps: [], activeId: null }
}

export function normalizeIndex(raw) {
  const source = isPlainObject(raw) ? raw : {}
  const seen = new Set()
  const maps = (Array.isArray(source.maps) ? source.maps : [])
    .filter(isPlainObject)
    .filter(item => typeof item.id === 'string' && item.id && !seen.has(item.id) && seen.add(item.id))
    .map(item => ({
      id: clip(item.id, 64),
      name: clip(String(item.name ?? '').trim() || '未命名导图', NAME_MAX),
      updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : new Date().toISOString(),
      nodeCount: Number.isInteger(item.nodeCount) && item.nodeCount >= 1 ? item.nodeCount : 1,
    }))
  return { maps, activeId: maps.some(item => item.id === source.activeId) ? source.activeId : maps[0]?.id || null }
}

/** 存储读入的导图是否还能用：id 与根节点在、children 都是数组。 */
export function isValidMap(raw) {
  if (!isPlainObject(raw) || typeof raw.id !== 'string' || !raw.id) return false
  if (typeof raw.name !== 'string') return false
  const ok = node => isPlainObject(node) && typeof node.text === 'string' && typeof node.id === 'string' && Array.isArray(node.children) && node.children.every(ok)
  return ok(raw.root)
}

/* ---------- 读取：遍历与查找 ---------- */

/** 先序遍历全部可见节点（跳过折叠节点的子孙）。 */
export function walkVisible(root, visit) {
  const stack = [root]
  while (stack.length) {
    const node = stack.pop()
    visit(node)
    // 逆序入栈，出栈顺序才与 children 一致。
    for (let i = node.children.length - 1; i >= 0; i -= 1) stack.push(node.children[i])
  }
}

/** 先序遍历全部节点，不管是否折叠。返回节点数组。 */
export function flattenTree(root) {
  const out = []
  const stack = [root]
  while (stack.length) {
    const node = stack.pop()
    out.push(node)
    for (let i = node.children.length - 1; i >= 0; i -= 1) stack.push(node.children[i])
  }
  return out
}

export const countNodes = root => {
  let n = 0
  const stack = [root]
  while (stack.length) {
    const node = stack.pop()
    n += 1
    for (const child of node.children) stack.push(child)
  }
  return n
}

/** 找到节点及其祖先链（从根到父），找不到返回 null。迭代实现，深树不爆栈。 */
export function findPath(root, id) {
  const path = []
  const descend = (node, depth) => {
    path.length = depth
    if (node.id === id) {
      path.push(node)
      return true
    }
    for (const child of node.children) {
      path[depth] = node
      if (descend(child, depth + 1)) return true
    }
    return false
  }
  return descend(root, 0) ? path : null
}

export const findNode = (root, id) => findPath(root, id)?.at(-1) || null

export const depthOf = (root, id) => {
  const path = findPath(root, id)
  return path ? path.length - 1 : -1
}

/** 节点所属的一级分支 id：根节点与一级节点返回自己。 */
export const branchOf = (root, id) => findPath(root, id)?.[1]?.id || id

/** 关键词匹配（不区分大小写）：命中文字、备注或标签。 */
export function matchesKeyword(node, keyword) {
  const needle = String(keyword ?? '').trim().toLocaleLowerCase()
  if (!needle) return true
  if (node.text.toLocaleLowerCase().includes(needle)) return true
  if (node.note.toLocaleLowerCase().includes(needle)) return true
  return node.tags.some(tag => tag.toLocaleLowerCase().includes(needle))
}

/** 整棵子树的文字，用于复制、拖拽预览与搜索摘要。 */
export function subtreeText(node, separator = ' / ') {
  const out = []
  const stack = [node]
  while (stack.length) {
    const current = stack.pop()
    out.push(current.text)
    for (let i = current.children.length - 1; i >= 0; i -= 1) stack.push(current.children[i])
  }
  return out.join(separator)
}

/* ---------- 写入：不可变更新 ----------
   全部返回新树，未改动的子树保持原引用，布局与 React 才能按引用跳过重算。
   契约：目标不存在时返回 null；replacer 返回 null 表示移除该节点。
   递归深度等于树的深度，normalizeTree 已把节点数封顶，不会栈溢出。 */

/** 用 replacer 的返回值替换 id 对应的节点。 */
export function updateNode(root, id, replacer) {
  if (root.id === id) return replacer(root)
  for (let i = 0; i < root.children.length; i += 1) {
    if (root.children[i].id !== id) continue
    const next = replacer(root.children[i])
    const children = root.children.slice()
    if (next) children[i] = next
    else children.splice(i, 1)
    return { ...root, children }
  }
  for (let i = 0; i < root.children.length; i += 1) {
    const child = updateNode(root.children[i], id, replacer)
    if (child === null) continue
    const children = root.children.slice()
    children[i] = child
    return { ...root, children }
  }
  return null
}

/** 在 parent 下 index 位置插入 nodes（越界时钳到两端，省略 index 追加到末尾）。 */
export function insertNodes(root, parentId, nodes, index) {
  if (!nodes.length) return root
  return updateNode(root, parentId, parent => {
    const at = Number.isInteger(index) ? Math.max(0, Math.min(index, parent.children.length)) : parent.children.length
    return { ...parent, children: [...parent.children.slice(0, at), ...nodes, ...parent.children.slice(at)] }
  })
}

/**
 * 删除节点及其整棵子树，返回 { root, removed }；删根节点或目标不存在返回 null。
 * 根节点是整张图的锚点，不允许删。
 */
export function removeNode(root, id) {
  if (root.id === id) return null
  let removed = null
  const next = updateNode(root, id, node => {
    removed = node
    return null
  })
  return next ? { root: next, removed } : null
}

/** 调整某个父节点下子节点的顺序：把 from 位置的子节点挪到 to 位置。返回 null 表示越界。 */
export function reorderChild(root, parentId, from, to) {
  let ok = false
  const next = updateNode(root, parentId, parent => {
    const list = parent.children
    if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return parent
    const children = list.slice()
    const [moved] = children.splice(from, 1)
    children.splice(to, 0, moved)
    ok = true
    return { ...parent, children }
  })
  return next && ok ? next : null
}

/**
 * 把 id 节点（连同子树）移到 newParentId 下第 index 位置。
 * 以下情况返回 null：目标不存在、新父节点在自身子树内（会成环）、新父节点就是自己。
 * 结果里 id 仍保持唯一，调用方按 id 重新 findPath 即可拿到新位置。
 */
export function moveNode(root, id, newParentId, index) {
  if (id === root.id || id === newParentId) return null
  const hit = removeNode(root, id)
  if (!hit) return null
  // 从「已移除」的树里找新父节点：它若在被移除的子树里，这里就找不到。
  const moved = insertNodes(hit.root, newParentId, [hit.removed], index)
  return moved || null
}
