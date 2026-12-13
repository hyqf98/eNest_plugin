/** 编辑器、设置页和速记共享一份文稿。文件写入、外部重读与切换按顺序处理。 */
import { call, onBackendEvent } from './rpc.js'
import { createDraft } from './privateText.js'

export function createDocumentSession({ host, textRef, settingsRef, dirtyRef, revisionRef, syncDirty, load, setFile, setStatus, setDialog, toast }) {
  const draft = createDraft(host, 'md.document.draft')
  let handle = null
  let name = '未命名'
  let version = null
  let writable = false
  let dialog = null
  let confirmSwitch = null
  let switching = false
  let choosing = false
  let resolving = false
  let timer = 0
  let tail = Promise.resolve()
  let disposed = false

  function enqueue(operation) {
    const pending = tail.then(operation)
    tail = pending.catch(() => {})
    return pending
  }

  function mark(dirty, status) {
    dirtyRef.current = dirty
    setStatus(status)
    syncDirty()
  }

  function show(next) {
    dialog = next
    setDialog(next)
  }

  function release(file) {
    if (!file?.id || file.id === handle?.id) return
    void call('doc.unwatch', file.id).catch(() => {})
    void host.localFiles?.release?.([file.id]).catch(() => {})
  }

  function adopt(file, diskVersion, editable, suggestedName = '未命名') {
    const previous = handle
    clearTimeout(timer)
    revisionRef.current++
    handle = file
    version = diskVersion
    writable = editable
    name = file?.name || suggestedName
    setFile(file?.displayPath || '', name, editable)
    release(previous)
  }

  function restore() {
    return enqueue(async () => {
      try {
        const stored = await draft.read()
        if (!stored || disposed) return
        adopt(null, null, false, stored.name)
        load(stored.text, '')
        mark(true, 'draft')
        toast('已恢复草稿，请另存为文件')
      } catch { toast('旧草稿未读出，请另存新稿', 'error') }
    })
  }

  async function backup() {
    if (!dirtyRef.current) return
    const text = textRef.current
    try {
      await draft.write({ name, text })
      if (!dialog && textRef.current === text) setStatus('draft')
    } catch (error) {
      setStatus('error')
      toast('草稿未保存，请另存为文件', 'error')
      throw error
    }
  }

  async function conflict(diskVersion) {
    clearTimeout(timer)
    confirmSwitch?.(false)
    confirmSwitch = null
    show({ kind: 'conflict', path: handle.displayPath, version: diskVersion, writable })
    mark(true, 'conflict')
    await backup()
  }

  async function write(target, copy, expected) {
    const text = textRef.current
    setStatus('saving')
    let result
    try {
      result = await call(copy ? 'doc.saveAs' : 'doc.save', target.id, text, expected)
      if (result.conflict) {
        if (target.displayPath !== handle?.displayPath) throw new Error('目标文件已变更')
        await conflict(result.version)
        return false
      }
      if (!result.version) throw new Error('未取得保存回执')
    } catch (error) {
      await backup()
      setStatus('error')
      toast('文件未保存，请检查权限或另存', 'error')
      throw error
    }
    if (copy) adopt(target, result.version, true)
    else version = result.version
    show(null)
    if (textRef.current !== text) { changed(); return false }
    mark(false, 'saved')
    await draft.write(null).catch(() => toast('文件已保存，旧草稿未清除', 'error'))
    return !dirtyRef.current
  }

  const automatic = () => writable && settingsRef.current.autoSave === true && !dialog && !choosing

  function checkpoint(closing = false) {
    clearTimeout(timer)
    if (closing) return backup()
    return enqueue(async () => {
      if (!dirtyRef.current || disposed) return
      if (automatic() && await write(handle, false, version)) return
      const text = textRef.current
      await backup()
      if (text !== textRef.current) throw new Error('文稿仍在编辑')
    })
  }

  function changed() {
    if (!handle && !textRef.current && name === '未命名') {
      clearTimeout(timer)
      mark(false, 'saved')
      void enqueue(() => draft.write(null)).catch(() => toast('旧草稿未清除', 'error'))
      return
    }
    mark(true, 'dirty')
    clearTimeout(timer)
    timer = setTimeout(() => void checkpoint().catch(() => {}), 500)
  }

  async function save(copy, choice = null) {
    if (disposed || choosing || dialog !== choice || (switching && !choice)) return false
    const revision = revisionRef.current
    if (!copy && writable) {
      return enqueue(() => {
        if (disposed || revision !== revisionRef.current || dialog !== choice) return false
        return !dirtyRef.current || write(handle, false, choice?.version ?? version)
      }).catch(() => false)
    }
    choosing = true
    let target
    try {
      const defaultName = /\.(?:md|markdown|mdown|mkd)$/i.test(name) ? name : `${name}.md`
      target = await host.localFiles.pickSave({ defaultName })
      if (!target) return false
      if (!target.id || target.kind !== 'file') throw new Error('无效的保存位置')
      return await enqueue(async () => {
        if (disposed || revision !== revisionRef.current || dialog !== choice) return false
        const sameFile = target.displayPath === handle?.displayPath
        if (sameFile && choice?.kind === 'conflict') { toast('请为副本选择其他位置'); return false }
        return write(target, true, sameFile ? version : null)
      }).catch(() => false)
    } catch { toast('请选择可写的文件位置', 'error'); return false }
    finally {
      choosing = false
      release(target)
    }
  }

  async function beforeSwitch() {
    await tail
    if (disposed || dialog) return false
    if (!dirtyRef.current) return true
    if (automatic()) {
      await checkpoint()
      return !dirtyRef.current && !dialog
    }
    return new Promise(resolve => {
      confirmSwitch = resolve
      show({ kind: 'switch', name, writable })
    })
  }

  async function switchDocument(select, editable = false) {
    if (disposed || switching || choosing || dialog) return false
    switching = true
    let target
    try {
      if (select) {
        target = await select()
        if (!target) return false
        if (target.kind !== 'file' || !target.id || !target.displayPath) throw new Error('无效的文件')
      }
      if (!await beforeSwitch()) return false
      return await enqueue(async () => {
        if (disposed || dirtyRef.current || dialog) return false
        const result = target ? await call('doc.open', target.id) : { text: '', version: null }
        if (disposed || dirtyRef.current || dialog) return false
        if (typeof result.text !== 'string' || (target && !result.version)) throw new Error('文稿读取不完整')
        const sameFile = !!target && target.displayPath === handle?.displayPath
        adopt(target || null, result.version, editable)
        load(result.text, target?.displayPath || '', sameFile)
        mark(false, 'saved')
        return true
      })
    } catch (error) {
      if (!dirtyRef.current) toast(error.message?.includes('文稿过大') ? '文稿过大，请先拆分文件' : '打开失败，请重新选择文稿', 'error')
      return false
    } finally {
      switching = false
      release(target)
    }
  }

  async function reload(discard = false) {
    const original = textRef.current
    let result
    try {
      result = await call('doc.read', handle.id)
      if (typeof result.text !== 'string' || !result.version) throw new Error('文稿读取不完整')
    } catch { await conflict(null); return }
    if (!discard && result.version === version) return
    if (textRef.current !== original || (!discard && dirtyRef.current)) { await conflict(result.version); return }
    clearTimeout(timer)
    revisionRef.current++
    version = result.version
    load(result.text, handle.displayPath, true)
    show(null)
    mark(false, 'saved')
    if (discard) await draft.write(null).catch(() => toast('旧草稿未清除', 'error'))
  }

  async function resolveDialog(choice) {
    const current = dialog
    if (!current || resolving) return
    resolving = true
    try {
      if (current.kind === 'switch') {
        const proceed = choice === 'save' && await save(false, current)
        if (current === dialog) show(null)
        confirmSwitch?.(proceed)
        confirmSwitch = null
      } else if (choice === 'disk' || choice === 'draft') {
        await enqueue(async () => {
          if (current !== dialog) return
          if (choice === 'disk') return reload(true)
          await backup()
          adopt(null, null, false, name)
          show(null)
          mark(true, 'draft')
        })
      } else if (choice === 'copy' || (choice === 'mine' && current.version && current.writable)) {
        await save(choice === 'copy', current)
      }
    } catch { toast('未能处理冲突，请另存一份', 'error') }
    finally { resolving = false }
  }

  function listen() {
    const off = onBackendEvent(({ event, data }) => {
      if (event !== 'doc.changed' || !handle || data?.handleId !== handle.id) return
      void enqueue(() => {
        if (!disposed && data.handleId === handle?.id) return reload()
      }).catch(() => {})
    })
    return () => {
      disposed = true
      clearTimeout(timer)
      confirmSwitch?.(false)
      off()
      const previous = handle
      handle = null
      release(previous)
    }
  }

  return {
    restore, listen, changed, checkpoint, resolveDialog,
    blocked: () => !!dialog,
    save: () => save(false),
    saveAs: () => save(true),
    newDoc: () => switchDocument(),
    pick: () => switchDocument(async () => (await host.localFiles.pick({ kind: 'file', multiple: false, access: 'write' }))[0], true),
    drop: file => switchDocument(async () => (await host.localFiles.fromDrop([file]))[0]),
    open: path => switchDocument(async () => (await host.localFiles.confirmPaths([path]))[0]),
    openHandle: file => {
      if (dialog || choosing || switching) { release(file); toast('请先处理当前文稿'); return }
      return switchDocument(() => file)
    },
  }
}
