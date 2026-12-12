/**
 * store.js —— 环境数据的载入、持久化与全部变更入口。
 * 不依赖 React，也不直接碰 window.enest：存储通过构造时传入的适配器访问，
 * 所以整层数据逻辑可以在 Node 里测。
 *
 * 全部数据放在一个存储键里：环境通常只有几个，每个环境几百字节，远低于单值 512KiB 上限。
 * activeId 是「当前查看项」，switchedTo 是「已写入系统的环境」，两者互不影响。
 */

import {
  COMMON_ID, STORAGE_KEY, SYSTEM_ID, composeContent, makeEmptyState, makeEnvironment,
  normalizeState, starterContent, validateName,
} from './model.js'

/**
 * @param storage  { get(key), set(key, value), flush() }，生产环境传 enest.storage
 * @param hooks    { onLoadError(message), onSaveError(error) }
 */
export function createStore(storage, hooks = {}) {
  const memory = new Map()

  const read = async key => {
    if (storage?.get) return storage.get(key)
    return memory.has(key) ? structuredClone(memory.get(key)) : null
  }

  const write = async value => {
    if (storage?.set) {
      await storage.set(STORAGE_KEY, structuredClone(value))
      if (storage.flush) await storage.flush()
      return
    }
    memory.set(STORAGE_KEY, structuredClone(value))
  }

  const state = { data: makeEmptyState(), ready: false, blocked: false }
  const listeners = new Set()
  const notify = reason => { for (const listener of [...listeners]) { try { listener(reason) } catch { /* 订阅方的错误不影响数据层 */ } } }

  /** 写入按顺序排队。存储确认后才替换界面所读的数据，失败时保留原值和编辑草稿。 */
  let saveChain = Promise.resolve()
  const persist = (reason, update) => {
    const run = async () => {
      guard()
      const next = structuredClone(state.data)
      const result = update(next)
      try {
        await write(next)
      } catch (error) {
        hooks.onSaveError?.(error)
        throw error
      }
      state.data = next
      notify(reason)
      return result
    }
    saveChain = saveChain.catch(() => {}).then(run)
    return saveChain
  }

  const guard = () => {
    if (state.blocked) throw new Error('数据载入失败，已停止写入以免覆盖原有内容')
  }

  const needEnvironment = (id, data = state.data) => {
    const found = data.environments.find(item => item.id === id)
    if (!found) throw new Error('环境不存在')
    return found
  }

  const api = {
    state,

    get data() { return state.data },
    get ready() { return state.ready },
    get blocked() { return state.blocked },

    subscribe(listener) {
      if (typeof listener !== 'function') return () => {}
      listeners.add(listener)
      return () => listeners.delete(listener)
    },

    async load() {
      let raw = null
      try {
        raw = await read(STORAGE_KEY)
      } catch {
        state.blocked = true
        hooks.onLoadError?.('读取本地数据失败，未做任何改动。')
        return false
      }
      state.data = raw === null || raw === undefined ? makeEmptyState() : normalizeState(raw)
      state.ready = true
      notify('load')
      return true
    },

    /* ---------- 环境 ---------- */

    /** 新建环境并设为当前查看项。返回新环境。 */
    createEnvironment(name) {
      return persist('create', next => {
        const error = validateName(name, next.environments)
        if (error) throw new Error(error)
        const environment = makeEnvironment(name, starterContent(normalize(name)))
        next.environments.push(environment)
        next.activeId = environment.id
        return structuredClone(environment)
      })
    },

    renameEnvironment(id, name) {
      return persist('rename', next => {
        const environment = needEnvironment(id, next)
        const error = validateName(name, next.environments, id)
        if (error) throw new Error(error)
        environment.name = normalize(name)
      })
    },

    deleteEnvironment(id) {
      return persist('delete', next => {
        needEnvironment(id, next)
        next.environments = next.environments.filter(item => item.id !== id)
        if (next.activeId === id) next.activeId = next.environments[0]?.id ?? SYSTEM_ID
        if (next.switchedTo === id) next.switchedTo = null
      })
    },

    /** 保存某个环境或公共内容的文本。target 是环境 id 或 COMMON_ID。 */
    saveContent(target, content) {
      return persist('save', next => {
        const text = typeof content === 'string' ? content : ''
        if (target === COMMON_ID) next.common = text
        else needEnvironment(target, next).content = text
      })
    },

    /** 记录「哪个环境已写入系统」。系统文件写入成功后调用。 */
    markSwitched(id) {
      return persist('switch', next => {
        needEnvironment(id, next)
        next.switchedTo = id
        next.switched = true
      })
    },

    /* ---------- 查询 ---------- */

    environment(id) {
      const found = state.data.environments.find(item => item.id === id)
      return found ? structuredClone(found) : null
    },

    /** 拼出某个环境要写进系统的完整内容 */
    contentFor(id) {
      return composeContent(state.data.common, needEnvironment(id).content)
    },

    /** 当前查看项：环境 id、COMMON_ID 或 SYSTEM_ID */
    get selected() { return state.data.activeId || SYSTEM_ID },
  }

  function normalize(name) {
    return String(name ?? '').trim()
  }

  return api
}

export { COMMON_ID, STORAGE_KEY, SYSTEM_ID }
