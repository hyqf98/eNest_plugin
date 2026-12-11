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

  /** 写入按顺序排队：两次变更紧挨着发生时，后一次不能先落盘。 */
  let saveChain = Promise.resolve()
  const persist = () => {
    const run = async () => {
      try {
        await write(state.data)
      } catch (error) {
        hooks.onSaveError?.(error)
      }
    }
    saveChain = saveChain.catch(() => {}).then(run)
    return saveChain
  }

  const guard = () => {
    if (state.blocked) throw new Error('数据载入失败，已停止写入以免覆盖原有内容')
  }

  const needEnvironment = id => {
    const found = state.data.environments.find(item => item.id === id)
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
    async createEnvironment(name) {
      guard()
      const error = validateName(name, state.data.environments)
      if (error) throw new Error(error)
      const environment = makeEnvironment(name, starterContent(normalize(name)))
      state.data.environments.push(environment)
      state.data.activeId = environment.id
      notify('create')
      await persist()
      return structuredClone(environment)
    },

    renameEnvironment(id, name) {
      guard()
      const environment = needEnvironment(id)
      const error = validateName(name, state.data.environments, id)
      if (error) throw new Error(error)
      environment.name = normalize(name)
      notify('rename')
      return persist()
    },

    async deleteEnvironment(id) {
      guard()
      needEnvironment(id)
      state.data.environments = state.data.environments.filter(item => item.id !== id)
      if (state.data.activeId === id) state.data.activeId = state.data.environments[0]?.id ?? SYSTEM_ID
      // 删掉的是生效中的环境时，系统 hosts 不动，但插件不再认它为生效环境
      if (state.data.switchedTo === id) state.data.switchedTo = null
      notify('delete')
      await persist()
    },

    /** 保存某个环境或公共内容的文本。target 是环境 id 或 COMMON_ID。 */
    async saveContent(target, content) {
      guard()
      const text = typeof content === 'string' ? content : ''
      if (target === COMMON_ID) state.data.common = text
      else needEnvironment(target).content = text
      notify('save')
      await persist()
    },

    /** 记录「哪个环境已写入系统」。系统文件写入成功后调用。 */
    async markSwitched(id) {
      guard()
      state.data.switchedTo = id
      state.data.switched = true
      notify('switch')
      await persist()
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
