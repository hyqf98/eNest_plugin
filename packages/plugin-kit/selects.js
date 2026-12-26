/**
 * selects.js — 原生 select 的增量增强、属性监听和生命周期回收；弱引用与观察器属于同一适配器闭包。
 */
import { createSelectView, renderSelectOptions } from './select-templates.js'

export function createSelectAdapter() {
  // —— 自定义下拉：隐藏原生 <select>，保留其 DOM/取值/change 契约，UI 由 kit 接管 —— //
  const selectInstances = new WeakMap()
  const selectRefs = new Set()
  const selectArtifacts = new WeakSet()
  const selectWrappers = new WeakSet()
  const optionWrites = new WeakMap()
  const selectAttached = native => native.isConnected && native.ownerDocument === document
  /** 带盒样式的表单控件类不能拷到 wrapper：wrapper 是纯布局壳，拷过去会与内部
   *  trigger 的自带边框叠成双框（如 select 上写 pk-input → .pk-select.pk-input 两层框）。 */
  const SELECT_WRAPPER_EXCLUDED_CLASSES = new Set(['pk-input', 'pk-btn', 'input', 'select', 'textarea', 'pk-textarea'])
  function observeSelectWrites(element, prototype, keys, notify) {
    const restore = []
    for (const key of keys) {
      const descriptor = Object.getOwnPropertyDescriptor(prototype, key)
      if (!descriptor?.set || Object.hasOwn(element, key) || !Object.isExtensible(element)) continue
      const set = function (value) { descriptor.set.call(this, value); if (this === element) notify() }
      Object.defineProperty(element, key, { ...descriptor, set })
      restore.push(() => { if (Object.getOwnPropertyDescriptor(element, key)?.set === set) delete element[key] })
    }
    return () => restore.forEach(release => release())
  }
  function watchOptionWrites(option) {
    let watcher = optionWrites.get(option)
    if (!watcher) {
      watcher = { refs: 0, restore: observeSelectWrites(option, HTMLOptionElement.prototype, ['selected'], () => selectInstances.get(option.closest('select'))?.scheduleSync()) }
      optionWrites.set(option, watcher)
    }
    watcher.refs++
    return () => {
      if (--watcher.refs) return
      watcher.restore()
      optionWrites.delete(option)
    }
  }
  function buildSelect(native) {
    const originalClass = native.className
    native.classList.add('pk-select-native')
    const { wrapper, trigger, valueEl, menu } = createSelectView(native, originalClass, SELECT_WRAPPER_EXCLUDED_CLASSES)
    selectWrappers.add(wrapper)
    for (const artifact of [wrapper, valueEl, menu]) selectArtifacts.add(artifact)
    native.insertAdjacentElement('afterend', wrapper)

    const listeners = new AbortController(), { signal } = listeners
    const ref = new WeakRef(native)
    selectRefs.add(ref)
    const watchedOptions = new Map()
    let open = false, activeIndex = -1, renderedOptions = [], disposed = false, syncQueued = false
    const readOptions = () => {
      const list = []
      const walk = (parent, group, disabled) => {
        for (const node of parent.children) {
          if (node.tagName === 'OPTGROUP') walk(node, node.label, disabled || node.disabled)
          else if (node.tagName === 'OPTION') list.push({ value: node.value, label: node.label, disabled: disabled || node.disabled, group })
        }
      }
      walk(native, '', false)
      return list
    }
    const optionEls = () => [...menu.querySelectorAll('.pk-select-option')]
    const sync = () => {
      const label = (native.selectedOptions[0] || native.options[0])?.label || ''
      if (valueEl.textContent !== label) valueEl.textContent = label
      if (trigger.disabled !== native.disabled) trigger.disabled = native.disabled
      if (trigger.disabled && open) close()
      const value = native.value
      for (const el of optionEls()) {
        const selected = el.dataset.value === value
        if (el.getAttribute('aria-selected') !== String(selected)) {
          el.classList.toggle('selected', selected)
          el.setAttribute('aria-selected', String(selected))
        }
      }
    }
    const scheduleSync = () => {
      if (syncQueued) return
      syncQueued = true
      queueMicrotask(() => { syncQueued = false; if (!disposed) sync() })
    }
    const choose = value => {
      close()
      if (native.value !== value) {
        native.value = value
        native.dispatchEvent(new Event('input', { bubbles: true })) // 与原生 select 行为对齐：input + change 都派发
        native.dispatchEvent(new Event('change', { bubbles: true }))
      }
      trigger.focus()
    }
    const setActive = (index, scroll = true) => {
      activeIndex = index
      const els = optionEls()
      els.forEach((el, i) => el.classList.toggle('active', i === index))
      if (scroll) els[index]?.scrollIntoView({ block: 'nearest' })
    }
    /**
     * 会裁掉菜单的最近祖先：overflow 不是 visible 的元素（滚动容器、自带裁剪的弹窗体）。
     * 菜单是 absolute 挂在 .pk-select 里，超出这类祖先的部分会被裁掉；
     * 没有这样一层时返回 null，可用空间就是整个视口。
     */
    const clipParent = () => {
      for (let node = wrapper.parentElement; node && node !== document.body; node = node.parentElement) {
        const { overflowY, overflowX } = getComputedStyle(node)
        if (/(auto|scroll|hidden|clip)/.test(overflowY + overflowX)) return node
      }
      return null
    }
    const position = () => {
      const rect = trigger.getBoundingClientRect()
      menu.style.minWidth = rect.width + 'px'
      const clipper = clipParent()
      // 可用空间的上下界：有裁剪祖先时取它与视口的交集（祖先自己也可能只占视口的一部分）
      const top = clipper ? Math.max(0, clipper.getBoundingClientRect().top) : 0
      const bottom = clipper ? Math.min(window.innerHeight, clipper.getBoundingClientRect().bottom) : window.innerHeight
      const below = bottom - rect.bottom - 12, above = rect.top - top - 12
      // 此刻菜单必须已可见：display:none 时 scrollHeight 为 0，量不到真实内容高度
      const content = Math.min(menu.scrollHeight, 280)
      // 与壳 Radix Select 同策略：仅当下方真正放不下、且上方更宽裕时才向上翻。
      // 比的是裁剪祖先（滚动中的弹窗体等）内的空间，不是视口：贴近它底边的菜单往下会被裁掉。
      // 两侧都放不下完整高度时，仍朝较宽的一侧展开并由 maxHeight 约束（菜单内部滚动）
      const up = below < content && above > below
      menu.classList.toggle('up', up)
      const room = Math.max(up ? above : below, 48)
      menu.style.maxHeight = Math.min(280, room) + 'px'
    }
    const openMenu = () => {
      refresh()
      if (trigger.disabled || open || !selectAttached(native)) return
      open = true
      document.addEventListener('pointerdown', onDocPointer)
      // 先显示再定位：隐藏状态下量不到内容高度（见 position）
      menu.hidden = false
      position()
      trigger.setAttribute('aria-expanded', 'true')
      const selected = optionEls().findIndex(el => el.classList.contains('selected'))
      setActive(selected >= 0 ? selected : 0)
    }
    const close = () => {
      open = false
      document.removeEventListener('pointerdown', onDocPointer)
      menu.hidden = true
      trigger.setAttribute('aria-expanded', 'false')
    }
    const refresh = () => {
      if (disposed) return
      const currentOptions = new Set(native.options)
      for (const [option, release] of watchedOptions) {
        if (!currentOptions.has(option)) { release(); watchedOptions.delete(option) }
      }
      for (const option of currentOptions) {
        if (!watchedOptions.has(option)) watchedOptions.set(option, watchOptionWrites(option))
      }
      const options = readOptions()
      const changed = options.length !== renderedOptions.length || options.some((option, index) => {
        const previous = renderedOptions[index]
        return option.value !== previous.value || option.label !== previous.label || option.disabled !== previous.disabled || option.group !== previous.group
      })
      if (changed) {
        renderSelectOptions(menu, options)
        renderedOptions = options
      }
      sync()
      if (changed && open) {
        setActive(Math.min(activeIndex, options.length - 1), false)
        position()
      }
    }
    const onDocPointer = event => { if (!wrapper.contains(event.target)) close() }
    trigger.addEventListener('click', () => (open ? close() : openMenu()), { signal })
    trigger.addEventListener('keydown', event => {
      if (event.isComposing) return
      const els = optionEls()
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        if (!open) return openMenu()
        const delta = event.key === 'ArrowDown' ? 1 : -1
        let next = activeIndex + delta
        while (els[next] && els[next].classList.contains('disabled')) next += delta
        if (next >= 0 && next < els.length) setActive(next)
      } else if ((event.key === 'Enter' || event.key === ' ') && open) {
        event.preventDefault()
        els[activeIndex]?.click()
      } else if (event.key === 'Escape' && open) {
        event.preventDefault()
        close()
      } else if (event.key === 'Home' && open) {
        event.preventDefault(); setActive(0)
      } else if (event.key === 'End' && open) {
        event.preventDefault(); setActive(els.length - 1)
      } else if (open && event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey) {
        const key = event.key.toLowerCase()
        const hit = els.findIndex(el => !el.classList.contains('disabled') && el.textContent.trim().toLowerCase().startsWith(key))
        if (hit >= 0) setActive(hit)
      }
    }, { signal })
    menu.addEventListener('click', event => {
      const item = event.target.closest?.('.pk-select-option')
      if (item && !item.classList.contains('disabled')) choose(item.dataset.value)
    }, { signal })
    menu.addEventListener('mousemove', event => {
      const item = event.target.closest?.('.pk-select-option')
      if (item) setActive(optionEls().indexOf(item), false)
    }, { signal })
    native.addEventListener('input', sync, { signal })
    native.addEventListener('change', sync, { signal })
    const restoreWrites = observeSelectWrites(native, HTMLSelectElement.prototype, ['value', 'selectedIndex'], scheduleSync)
    const optionObserver = new MutationObserver(refresh)
    optionObserver.observe(native, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['disabled', 'label', 'selected', 'value'] })
    refresh()
    return {
      el: wrapper, trigger, refresh, sync, scheduleSync, attached: selectAttached(native),
      destroy: () => {
        if (disposed) return
        disposed = true
        if (open) close()
        optionObserver.disconnect()
        listeners.abort()
        restoreWrites()
        for (const release of watchedOptions.values()) release()
        watchedOptions.clear()
        selectInstances.delete(native)
        selectRefs.delete(ref)
        selectWrappers.delete(wrapper)
        wrapper.remove()
        native.classList.remove('pk-select-native')
      }
    }
  }
  let selectsDisposed = false
  const collectSelects = (scope, candidates) => {
    if (scope.tagName === 'SELECT') candidates.add(scope)
    for (const native of scope.querySelectorAll('select')) candidates.add(native)
  }
  function eachSelect(visit) {
    for (const ref of selectRefs) {
      const native = ref.deref(), instance = native && selectInstances.get(native)
      if (instance) visit(native, instance)
      else selectRefs.delete(ref)
    }
  }
  function pruneSelects(candidates) {
    eachSelect((native, instance) => {
      const attached = selectAttached(native)
      if ((instance.attached && !attached) || native.nextElementSibling !== instance.el) {
        instance.destroy()
        if (attached) candidates?.add(native)
      }
    })
  }
  function ensureSelect(native, refresh = false) {
    if (!native.parentNode || native.ownerDocument !== document || native.closest('template') || native.hasAttribute('data-pk-native')) return null
    // Radix 为表单提交生成的隐藏 select 已有可见触发器，再升级会多出一排重复下拉框。
    if (native.getAttribute('aria-hidden') === 'true' && native.tabIndex === -1) return null
    const existing = selectInstances.get(native)
    if (existing) {
      existing.attached ||= selectAttached(native)
      if (refresh) existing.refresh()
      return null
    }
    const instance = buildSelect(native)
    selectInstances.set(native, instance)
    return instance
  }
  /** 把作用域内的原生 <select> 升级为自定义下拉（幂等；动态插入的会自动升级） */
  function upgradeSelects(scope = document) {
    if (selectsDisposed) return []
    const candidates = new Set(), made = []
    pruneSelects(candidates)
    collectSelects(scope || document, candidates)
    for (const native of candidates) {
      const instance = ensureSelect(native, true)
      if (instance) made.push(instance)
    }
    return made
  }
  const selectObserver = new MutationObserver(records => {
    const candidates = new Set()
    let removed = false
    for (const record of records) {
      if (selectArtifacts.has(record.target)) continue
      for (const node of record.addedNodes) {
        if (node.nodeType === Node.ELEMENT_NODE && selectAttached(node) && !selectArtifacts.has(node)) collectSelects(node, candidates)
      }
      if (!removed) for (const node of record.removedNodes) {
        if (node.nodeType !== Node.ELEMENT_NODE) continue
        if (selectWrappers.has(node) || (!selectArtifacts.has(node) && (node.tagName === 'SELECT' || node.querySelector('select, .pk-select')))) { removed = true; break }
      }
    }
    if (removed) pruneSelects(candidates)
    for (const native of candidates) ensureSelect(native)
  })
  const initializeSelects = () => upgradeSelects()
  const onSelectReset = event => queueMicrotask(() => eachSelect((native, instance) => { if (native.form === event.target) instance.sync() }))
  selectObserver.observe(document.documentElement, { childList: true, subtree: true })
  document.addEventListener('reset', onSelectReset)
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initializeSelects, { once: true })
  else initializeSelects()

  function bindSelectLifecycle(hostMirror) {
    let offSelectDestroy
    const disposeSelects = () => {
      if (selectsDisposed) return
      selectsDisposed = true
      selectObserver.disconnect()
      document.removeEventListener('DOMContentLoaded', initializeSelects)
      document.removeEventListener('reset', onSelectReset)
      window.removeEventListener('pagehide', hideSelects)
      offSelectDestroy?.()
      eachSelect((_native, instance) => instance.destroy())
    }
    const hideSelects = event => { if (!event.persisted) disposeSelects() }
    offSelectDestroy = hostMirror?.onDestroy?.(disposeSelects)
    window.addEventListener('pagehide', hideSelects)
    return disposeSelects
  }

  return { upgradeSelects, bindSelectLifecycle }
}
