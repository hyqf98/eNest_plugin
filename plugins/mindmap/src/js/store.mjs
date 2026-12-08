/**
 * store.mjs —— 思维导图的数据层：载入、持久化、撤销栈与全部变更入口
 * 不依赖 React，也不直接碰 window.enest：存储通过构造时传入的适配器访问，
 * 所以整层数据逻辑可以在 Node 里测。界面与 MCP 工具调的是同一批方法，
 * 因此 MCP 的改动同样进撤销栈、同样立即落盘。
 *
 * 存储布局：每张导图占一个键 mindmap.doc.<id>，顺序与活动导图存在索引键里。
 * 单值有 512KiB 上限，一张大图放进「全部导图」那种单键会被拒绝，所以按图分键。
 * 一次变更把「导图键 + 索引键」放进同一个 commit，不会出现索引指向一张不存在的图。
 */

import {
  INDEX_KEY, docKey, NAME_MAX, HISTORY_LIMIT, NODE_LIMIT,
  makeMap, makeIndex, makeNode, normalizeTree, normalizeIndex, isValidMap,
  countNodes, findNode, updateNode, insertNodes, removeNode, reorderChild, moveNode, genId,
} from './model.mjs'
import { outlineToTree, buildTree } from './outline.mjs'

/* 导图数量上限：每插件只有 1000 个键，留出备份与后续扩展的余量。 */
export const MAP_LIMIT = 300

const now = () => new Date().toISOString()
const copy = value => structuredClone(value)

/**
 * @param storage  { get(key), commit(operations) }，生产环境传 enest.storage
 * @param hooks    { onLoadError(message), onSaveError(error, recoverable), log(level, message) }
 */
export function createStore(storage, hooks = {}) {
  const log = (level, message) => { try { hooks.log?.(level, message) } catch { /* 日志不能影响业务 */ } }
  const memory = new Map()

  const read = async key => {
    if (storage?.get) return storage.get(key)
    return memory.has(key) ? structuredClone(memory.get(key)) : null
  }
  /** 把一批操作落盘。适配器有 commit 就走事务提交，否则退化为逐个 set（测试与旧宿主）。 */
  const write = async operations => {
    if (!operations.length) return
    if (storage?.commit) return storage.commit(operations)
    for (const op of operations) {
      if (op.op === 'set') { if (storage?.set) await storage.set(op.key, op.value); else memory.set(op.key, structuredClone(op.value)) }
      else if (storage?.remove) await storage.remove(op.key)
      else memory.delete(op.key)
    }
    if (storage?.flush) await storage.flush()
  }

  const state = {
    index: makeIndex(),
    /* 当前导图文档，键是导图 id */
    docs: new Map(),
    ready: false,
    /* 载入失败时置为 true：此后拒绝一切写入，宁可这一屏打不开也不覆盖用户数据 */
    blocked: false,
  }

  /* ---------- 变更通知 ---------- */
  /* 界面靠它跟上数据层的变化：用户在界面上的操作会自己调 sync，
     但 MCP 工具是绕过界面直接改 store 的，没有通知的话界面就停在旧内容上。
     每次内存状态变了（提交、撤销重做、新建、切换活动导图）之后发一次。 */
  const listeners = new Set()
  const notify = reason => { for (const listener of [...listeners]) { try { listener(reason) } catch { /* 订阅方的错误不影响数据层 */ } } }

  /* ---------- 撤销栈 ---------- */
  /* 一条历史记录是「这次变更之前的 { index, doc }」，撤销时整体换回去。
     快照与恢复出来的文档都是深拷贝：内存里的文档之后被改动，不会连累栈里的历史。 */
  const history = { undo: [], redo: [] }
  const snapshot = mapId => ({ index: copy(state.index), docId: mapId, doc: copy(state.docs.get(mapId) || null) })
  const pushHistory = entry => {
    history.undo.push(entry)
    if (history.undo.length > HISTORY_LIMIT) history.undo.shift()
    history.redo.length = 0
  }
  const restore = async entry => {
    const operations = []
    const current = state.docs.get(entry.docId)
    if (entry.doc) {
      const doc = copy(entry.doc)
      state.docs.set(entry.docId, doc)
      operations.push({ op: 'set', key: docKey(entry.docId), value: copy(doc) })
    } else if (current) {
      state.docs.delete(entry.docId)
      operations.push({ op: 'remove', key: docKey(entry.docId) })
    }
    state.index = copy(entry.index)
    operations.push({ op: 'set', key: INDEX_KEY, value: copy(state.index) })
    notify('history')
    await persistOperations(operations)
  }

  /* ---------- 持久化 ---------- */
  let saveChain = Promise.resolve()
  /** 写入按顺序排队：两次变更紧挨着发生时，后一次不能先落盘。 */
  const persistOperations = operations => {
    const run = async () => {
      try {
        await write(operations)
      } catch (error) {
        const message = error?.message || String(error)
        log('error', `保存失败：${message}`)
        // 内存里已是新值：告诉界面「这次修改重启后可能丢失」，但不要回滚内存，
        // 否则用户刚做的操作凭空消失，反而以为没生效。
        hooks.onSaveError?.(error)
      }
    }
    saveChain = saveChain.catch(() => {}).then(run)
    return saveChain
  }

  /** 导图摘要：索引里只放列表要用的字段，不放整棵树。 */
  const brief = doc => ({ id: doc.id, name: doc.name, updatedAt: doc.updatedAt, nodeCount: countNodes(doc.root) })

  const syncIndex = () => {
    const seen = new Set()
    const maps = []
    for (const item of state.index.maps) {
      const doc = state.docs.get(item.id)
      if (!doc) continue
      seen.add(item.id)
      maps.push(brief(doc))
    }
    // 索引里没有但文档存在的导图（索引损坏后重建）追加到末尾。
    for (const doc of state.docs.values()) if (!seen.has(doc.id)) maps.push(brief(doc))
    state.index = { maps, activeId: state.docs.has(state.index.activeId) ? state.index.activeId : maps[0]?.id || null }
  }

  /**
   * 提交一次变更：同步更新内存并压入撤销栈，返回「落盘完成」的 Promise。
   * 调用方拿到返回值就是最新文档；需要等真正写入磁盘时再 await 返回的 Promise。
   *
   * @param nextDoc  新的导图文档；传 null 表示这张导图被删除
   * @param options  recordHistory 是否进撤销栈；touch 是否刷新 updatedAt；
   *                 entry 是调用方在改动内存之前取好的历史快照——新建、删除这类
   *                 「调用前就得先改索引或先放文档」的操作必须传它，否则快照记的是改完的状态。
   * @returns {{ doc: object|null, saved: Promise<void> }}
   */
  // 写入保护不在这里：每个变更入口一开始就经过 needDoc 或显式的 guard()，
  // 在动任何数据之前拦住。这里再查一遍是够不到的冗余。
  const commit = (mapId, nextDoc, { recordHistory = true, touch = true, entry } = {}) => {
    if (recordHistory) pushHistory(entry || snapshot(mapId))
    const operations = []
    let doc = null
    if (nextDoc) {
      doc = touch ? { ...nextDoc, updatedAt: now() } : nextDoc
      state.docs.set(mapId, doc)
      operations.push({ op: 'set', key: docKey(mapId), value: copy(doc) })
    } else {
      state.docs.delete(mapId)
      operations.push({ op: 'remove', key: docKey(mapId) })
    }
    syncIndex()
    operations.push({ op: 'set', key: INDEX_KEY, value: copy(state.index) })
    notify('commit')
    return { doc, saved: persistOperations(operations) }
  }

  /* ---------- 载入 ---------- */
  const load = async () => {
    let rawIndex = null
    try { rawIndex = await read(INDEX_KEY) } catch (error) {
      state.blocked = true
      log('error', `索引读取失败：${error?.message || error}`)
      hooks.onLoadError?.('读取本地数据失败，未做任何改动。请检查磁盘空间或稍后重试。')
      return false
    }
    if (rawIndex === null || rawIndex === undefined) {
      // 首次使用：建一张空白导图。根节点文字留给界面显示，这里只给「中心主题」。
      const doc = makeMap({ name: '未命名导图' })
      state.docs.set(doc.id, doc)
      syncIndex()
      try {
        await write([{ op: 'set', key: docKey(doc.id), value: copy(doc) }, { op: 'set', key: INDEX_KEY, value: copy(state.index) }])
      } catch (error) { log('warn', `首次保存空白导图失败：${error?.message || error}`) }
      state.ready = true
      return true
    }

    const index = normalizeIndex(rawIndex)
    const failed = []
    for (const item of index.maps) {
      let raw = null
      try { raw = await read(docKey(item.id)) } catch (error) {
        state.blocked = true
        log('error', `导图 ${item.id} 读取失败：${error?.message || error}`)
        hooks.onLoadError?.('读取本地数据失败，未做任何改动。请检查磁盘空间或稍后重试。')
        return false
      }
      if (raw === null || raw === undefined) { failed.push(item.id); continue }
      if (!isValidMap(raw)) {
        // 校验失败绝不直接覆盖：先把原始内容原样备份到独立键，备份成功才重建。
        // 键里带上导图 id：同一毫秒内两张坏图也不会备份到同一个键互相覆盖。
        const backupKey = `${docKey(item.id)}.backup.${item.id}.${Date.now()}`
        try { await write([{ op: 'set', key: backupKey, value: raw }]) } catch (error) {
          state.blocked = true
          log('error', `原数据备份失败，已停止载入：${error?.message || error}`)
          hooks.onLoadError?.('有导图的数据格式异常，且备份失败。为避免覆盖原数据，已停止载入。')
          return false
        }
        log('warn', `导图 ${item.id} 格式异常，已重建为空白导图，原数据备份在 ${backupKey}`)
        // 文档里还是合法值的字段尽量保留（名字、布局方式），只有树坏了才丢。
        const salvage = raw && typeof raw === 'object' ? raw : {}
        raw = {
          id: item.id,
          name: typeof salvage.name === 'string' && salvage.name.trim() ? salvage.name : item.name,
          layout: salvage.layout,
          createdAt: salvage.createdAt,
          root: null,
        }
      }
      const doc = {
        ...raw,
        name: String(raw.name || '未命名导图').slice(0, NAME_MAX),
        layout: raw.layout === 'outline' ? 'outline' : 'mindmap',
        createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : now(),
        updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : now(),
        root: normalizeTree(raw.root || makeNode({ text: '中心主题' }), { keepId: true }),
      }
      state.docs.set(doc.id, doc)
    }
    // 索引里有、文档却读不到的条目：不悄悄删，从索引里摘掉并记一条日志。
    if (failed.length) log('warn', `有 ${failed.length} 张导图在索引里但读不到文档，已从列表移除：${failed.join(', ')}`)
    syncIndex()
    if (failed.length) {
      try { await write([{ op: 'set', key: INDEX_KEY, value: copy(state.index) }]) } catch (error) { log('warn', `索引修正写回失败：${error?.message || error}`) }
    }
    state.ready = true
    return true
  }

  /* ---------- 内部校验 ---------- */
  const activeId = () => state.index.activeId
  const getDoc = mapId => state.docs.get(mapId || activeId()) || null
  /** 载入失败后拒绝一切写入：宁可这一屏打不开，也不能覆盖用户原有的数据。 */
  const guard = () => {
    if (state.blocked) throw new Error('数据载入失败，已停止写入以免覆盖原有内容')
  }
  const needDoc = mapId => {
    guard()
    const doc = getDoc(mapId)
    if (!doc) throw new Error('导图不存在')
    return doc
  }
  const needNode = (doc, nodeId) => {
    const node = findNode(doc.root, nodeId)
    if (!node) throw new Error('节点不存在')
    return node
  }
  /** 一次要加进来的节点总数不能把导图顶过上限。 */
  const assertCapacity = (doc, incoming) => {
    if (countNodes(doc.root) + incoming > NODE_LIMIT) throw new Error(`节点总数不能超过 ${NODE_LIMIT}`)
  }
  /** 改一棵树并提交，返回最新文档；落盘已在后台排队。 */
  const change = (doc, root, options) => commit(doc.id, { ...doc, root }, options).doc

  /* ---------- 变更入口（界面与 MCP 共用） ----------
     约定：同步方法返回提交后的文档（落盘在后台排队）；会改变「哪张导图是活动导图」
     或依赖前一步落盘的方法是异步的。所有内容修改都进撤销栈。
     节点类方法的末尾参数是 { mapId }：省略时作用于活动导图。 */

  const putDoc = doc => copy(state.docs.get(doc.id))

  const api = {
    state, history, load, getDoc,
    get active() { return getDoc() },
    get index() { return state.index },
    get blocked() { return state.blocked },

    listMaps: () => copy(state.index.maps),
    canUndo: () => history.undo.length > 0,
    /** 订阅数据层的变化（reason: commit | history | maps）。返回取消订阅函数。 */
    subscribe(listener) {
      if (typeof listener !== 'function') return () => {}
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    canRedo: () => history.redo.length > 0,

    /* ---------- 导图 ---------- */

    /** 新建导图并落盘；默认设为活动导图。root 可给一棵子树，它的根就是中心主题。 */
    async createMap({ name, layout, root, activate = true } = {}) {
      guard()
      if (state.docs.size >= MAP_LIMIT) throw new Error(`导图数量不能超过 ${MAP_LIMIT} 张`)
      const tree = root ? buildTree(root) : null
      if (tree && countNodes(tree) > NODE_LIMIT) throw new Error(`节点总数不能超过 ${NODE_LIMIT}`)
      const doc = makeMap({ name, layout, ...(tree ? { root: tree } : {}) })
      // 历史快照要在新文档进入内存之前取：这样撤销「新建」时这张导图才会被移除。
      const entry = { index: copy(state.index), docId: doc.id, doc: null }
      state.docs.set(doc.id, doc)
      await commit(doc.id, doc, { touch: false, entry }).saved
      // 活动导图的变化要并入同一条历史：撤销时 restore 会把索引整体换回快照。
      const next = { ...state.index, activeId: activate ? doc.id : state.index.activeId }
      state.index = next
      await persistOperations([{ op: 'set', key: INDEX_KEY, value: copy(next) }])
      notify('maps')
      return putDoc(doc)
    },

    renameMap(mapId, name) {
      const doc = needDoc(mapId)
      const text = String(name ?? '').trim().slice(0, NAME_MAX)
      if (!text) throw new Error('名称不能为空')
      return putDoc(commit(doc.id, { ...doc, name: text }).doc)
    },

    async setActive(mapId) {
      guard()
      if (!state.docs.has(mapId)) throw new Error('导图不存在')
      // 切换活动导图不进撤销栈：它是视图状态，不是对内容的修改。
      const next = { ...state.index, activeId: mapId }
      await persistOperations([{ op: 'set', key: INDEX_KEY, value: copy(next) }])
      state.index = next
      notify('maps')
    },

    async deleteMap(mapId) {
      // 保护要排在数量检查前面：否则载入失败时报的是「至少保留一张」，误导用户。
      guard()
      if (state.docs.size <= 1) throw new Error('至少保留一张导图')
      const doc = needDoc(mapId)
      // 先取历史快照（此时索引还没变），再决定新的活动导图。
      const entry = snapshot(doc.id)
      if (state.index.activeId === doc.id) {
        const remaining = state.index.maps.filter(item => item.id !== doc.id)
        state.index = { ...state.index, activeId: remaining[0].id }
      }
      await commit(doc.id, null, { entry }).saved
    },

    setLayout(mapId, layout) {
      const doc = needDoc(mapId)
      if (layout !== 'mindmap' && layout !== 'outline') throw new Error('布局方式无效')
      return putDoc(commit(doc.id, { ...doc, layout }).doc)
    },

    /* ---------- 节点 ---------- */

    /**
     * 加一个节点（可带整棵子树）到 parentId 下。
     * index 省略时追加到末尾。children 里的每个节点都会换新 id。
     */
    addNode(parentId, { text, note, link, tags, priority, children, index } = {}, { mapId } = {}) {
      const doc = needDoc(mapId)
      needNode(doc, parentId)
      const tree = buildTree({ text: text ?? '', note, link, tags, priority, children: Array.isArray(children) ? children : [] })
      assertCapacity(doc, countNodes(tree))
      return putDoc(change(doc, insertNodes(doc.root, parentId, [tree], index)))
    },

    /** 改一个节点的文字、备注、链接、标签、优先级或折叠状态；只改给出的字段。 */
    updateNode(nodeId, patch = {}, { mapId } = {}) {
      const doc = needDoc(mapId)
      const node = needNode(doc, nodeId)
      const allowed = ['text', 'note', 'link', 'tags', 'priority', 'collapsed']
      const given = allowed.filter(key => key in patch)
      if (!given.length) throw new Error(`至少提供 ${allowed.join('/')} 之一`)
      // 用 model 的归一化处理这些字段（截断、去重、丢弃非法链接），子树原样保留。
      const normalized = normalizeTree({ ...node, ...Object.fromEntries(given.map(key => [key, patch[key]])), children: [] }, { keepId: true })
      return putDoc(change(doc, updateNode(doc.root, nodeId, () => ({ ...normalized, children: node.children }))))
    },

    deleteNode(nodeId, { mapId } = {}) {
      const doc = needDoc(mapId)
      const node = needNode(doc, nodeId)
      if (node.id === doc.root.id) throw new Error('中心主题不能删除')
      return putDoc(change(doc, removeNode(doc.root, node.id).root))
    },

    /** 调整 parentId 下子节点的顺序：把第 from 个移到第 to 个位置。 */
    reorderChild(parentId, from, to, { mapId } = {}) {
      const doc = needDoc(mapId)
      needNode(doc, parentId)
      const next = reorderChild(doc.root, parentId, from, to)
      if (!next) throw new Error('位置超出范围或位置没有变化')
      return putDoc(change(doc, next))
    },

    /** 把节点连同子树移到 newParentId 下；index 是目标位置，省略则追加到末尾。 */
    moveNode(nodeId, newParentId, { index, mapId } = {}) {
      const doc = needDoc(mapId)
      const node = needNode(doc, nodeId)
      needNode(doc, newParentId)
      // 顺序很重要：先拦住根节点，再做移动。moveNode 对根返回 null，错误信息会误导。
      if (node.id === doc.root.id) throw new Error('中心主题不能移动')
      const next = moveNode(doc.root, node.id, newParentId, index)
      if (!next) throw new Error('不能把节点移到它自己或它的子节点下')
      return putDoc(change(doc, next))
    },

    /**
     * 用一段 Markdown / 缩进大纲写入导图。
     * replace：整张图换成这段大纲（第一行成为中心主题）。
     * append：把这段大纲作为 parentId 下的一个新分支，大纲第一行是这个分支的标题。
     */
    applyOutline(outlineText, { mode = 'replace', parentId, mapId } = {}) {
      const doc = needDoc(mapId)
      const tree = outlineToTree(outlineText)
      if (!tree) throw new Error('大纲内容为空或无法识别')
      if (mode === 'replace') return putDoc(change(doc, tree))
      if (mode === 'append') {
        needNode(doc, parentId)
        assertCapacity(doc, countNodes(tree))
        return putDoc(change(doc, insertNodes(doc.root, parentId, [tree])))
      }
      throw new Error('mode 只支持 replace 或 append')
    },

    /** 用一棵已归一化的树整图替换（导入 FreeMind 用）。 */
    replaceRoot(root, { mapId } = {}) {
      const doc = needDoc(mapId)
      if (countNodes(root) > NODE_LIMIT) throw new Error(`节点总数不能超过 ${NODE_LIMIT}`)
      return putDoc(change(doc, root))
    },

    /** 整图展开或折叠：有子节点的全部设为 collapsed，叶子一律为未折叠。 */
    setAllCollapsed(collapsed, { mapId } = {}) {
      const doc = needDoc(mapId)
      const walk = node => (node.children.length
        ? { ...node, collapsed: Boolean(collapsed), children: node.children.map(walk) }
        : { ...node, collapsed: false })
      return putDoc(change(doc, walk(doc.root)))
    },

    /* ---------- 撤销 / 重做 ---------- */

    async undo() {
      const entry = history.undo.pop()
      if (!entry) return false
      history.redo.push(snapshot(entry.docId))
      await restore(entry)
      return true
    },
    async redo() {
      const entry = history.redo.pop()
      if (!entry) return false
      history.undo.push(snapshot(entry.docId))
      await restore(entry)
      return true
    },
  }
  return api
}
