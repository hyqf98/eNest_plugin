import { listProviders, activeProvider, activeReasoningEffort, REASONING_EFFORTS, effortName } from './models.mjs'
import { setUiPref } from '../store.js'

const MENU_ID = 'database-ai-model-menu'
const EDGE = 8
const GAP = 6
const CHEVRON = '<svg class="dbai-model-chevron" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5L6 7.5L9 4.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>'
const CHECK = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="m3.5 8.5 3 3 6-6.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>'
const esc = (text) => String(text ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;')

function displayName(provider) {
  return provider?.model || provider?.name || '配置模型'
}

export function mountModelMenu(root) {
  let providers = []
  let loading = null
  let menu = null
  let pane = 'root'
  let search = null
  let results = null
  let highlighted = -1

  const trigger = document.createElement('button')
  trigger.type = 'button'
  trigger.className = 'dbai-model-trigger'
  trigger.setAttribute('aria-haspopup', 'menu')
  trigger.setAttribute('aria-expanded', 'false')
  root.append(trigger)

  function renderTrigger() {
    const provider = activeProvider(providers)
    const model = displayName(provider)
    const effort = provider?.reasoningEfforts?.length ? effortName(activeReasoningEffort(provider)) : ''
    trigger.innerHTML = `<span class="dbai-model-name">${esc(model)}</span>${effort ? `<span class="dbai-model-effort">${esc(effort)}</span>` : ''}${CHEVRON}`
    trigger.title = effort ? `${model} · ${effort}` : model
    trigger.classList.toggle('dbai-unset', !provider)
  }

  function refresh() {
    if (loading) return loading
    loading = listProviders().then((next) => {
      providers = next
      renderTrigger()
    }).catch(() => {}).finally(() => { loading = null })
    return loading
  }

  function positionMenu() {
    if (!menu) return
    const bounds = trigger.getBoundingClientRect()
    const width = Math.min(264, window.innerWidth - EDGE * 2)
    const above = Math.max(0, bounds.top - GAP - EDGE)
    const below = Math.max(0, window.innerHeight - bounds.bottom - GAP - EDGE)
    menu.style.width = `${width}px`
    menu.style.maxHeight = `${Math.min(320, Math.max(above, below))}px`
    const preferAbove = above >= Math.min(menu.scrollHeight, 320) || above >= below
    menu.style.maxHeight = `${Math.min(320, preferAbove ? above : below)}px`
    menu.style.left = `${Math.max(EDGE, Math.min(bounds.right - width, window.innerWidth - width - EDGE))}px`
    menu.style.top = `${preferAbove ? bounds.top - GAP - menu.offsetHeight : bounds.bottom + GAP}px`
  }

  function close(restoreFocus = false) {
    const previousMenu = menu
    if (!previousMenu) return
    menu = null
    search = null
    results = null
    previousMenu.remove()
    trigger.removeAttribute('aria-controls')
    trigger.setAttribute('aria-expanded', 'false')
    document.removeEventListener('pointerdown', onOutside, true)
    window.removeEventListener('resize', positionMenu)
    if (restoreFocus) trigger.focus({ preventScroll: true })
  }

  function onOutside(event) {
    if (!menu?.contains(event.target) && !trigger.contains(event.target)) close()
  }

  function rows() {
    return [...(menu?.querySelectorAll('button[role]') || [])]
  }

  function focusInitial(source = null) {
    const selected = rows().find((button) => button.dataset.pane === source || button.getAttribute('aria-checked') === 'true')
    const target = search || selected || rows()[0] || menu
    target?.focus({ preventScroll: true })
  }

  function highlight(index) {
    const items = rows()
    highlighted = items.length ? (index + items.length) % items.length : -1
    items.forEach((item, itemIndex) => item.toggleAttribute('data-highlighted', itemIndex === highlighted))
    if (!search) return
    const active = items[highlighted]
    if (active) {
      search.setAttribute('aria-activedescendant', active.id)
      active.scrollIntoView({ block: 'nearest' })
    } else search.removeAttribute('aria-activedescendant')
  }

  function option({ attribute, value, label, hint, selected, id }) {
    return `<button type="button" tabindex="-1" role="menuitemradio" aria-checked="${selected}" class="dbai-menu-option" ${attribute}="${esc(value)}"${id ? ` id="${esc(id)}"` : ''}>
      <span class="dbai-option-copy"><span class="dbai-option-name">${esc(label)}</span>${hint ? `<span class="dbai-option-meta">${esc(hint)}</span>` : ''}</span>
      <span class="dbai-option-check" aria-hidden="true">${selected ? CHECK : ''}</span>
    </button>`
  }

  function renderModels() {
    const current = activeProvider(providers)
    const query = search?.value.trim().toLowerCase() || ''
    const groups = new Map()
    for (const provider of providers) {
      if (query && !`${provider.name} ${provider.model} ${provider.baseUrl}`.toLowerCase().includes(query)) continue
      const group = provider.name || '供应商'
      if (!groups.has(group)) groups.set(group, [])
      groups.get(group).push(option({ attribute: 'data-provider', value: provider.id, label: displayName(provider), selected: current?.id === provider.id, id: `${MENU_ID}-provider-${provider.id}` }))
    }
    results.innerHTML = [...groups.entries()].map(([name, options]) => `
      <div class="dbai-menu-group" role="group" aria-label="${esc(name)}">
        <div class="dbai-menu-group-label" aria-hidden="true">${esc(name)}</div>${options.join('')}
      </div>`).join('') || `<div class="dbai-menu-empty">${providers.length ? '没有匹配的模型' : '尚未配置模型'}</div>`
    positionMenu()
    if (search) highlight(Math.max(0, rows().findIndex((button) => button.dataset.provider === current?.id)))
  }

  function renderPane(next, source) {
    pane = next
    search = null
    results = null
    highlighted = -1
    const provider = activeProvider(providers)
    const effort = activeReasoningEffort(provider)

    if (pane === 'root') {
      menu.innerHTML = `
        <button type="button" tabindex="-1" role="menuitem" class="dbai-menu-cell" data-pane="model">
          <span class="dbai-cell-label">模型</span><span class="dbai-cell-value">${esc(provider ? displayName(provider) : '未配置')}</span>${CHEVRON}
        </button>
        ${provider?.reasoningEfforts?.length ? `<button type="button" tabindex="-1" role="menuitem" class="dbai-menu-cell" data-pane="effort">
          <span class="dbai-cell-label">思考程度</span><span class="dbai-cell-value">${esc(effortName(effort))}</span>${CHEVRON}
        </button>` : ''}
        <button type="button" tabindex="-1" role="menuitem" class="dbai-menu-cell dbai-menu-config" data-pane="settings">配置供应商…</button>`
    } else if (pane === 'model') {
      menu.innerHTML = `${providers.length > 4 ? `<div class="dbai-menu-search"><input type="search" aria-controls="${MENU_ID}-results" placeholder="搜索模型" aria-label="搜索模型"></div>` : ''}
        <div class="dbai-menu-results" id="${MENU_ID}-results"></div>`
      search = menu.querySelector('input')
      results = menu.querySelector('.dbai-menu-results')
      search?.addEventListener('input', renderModels)
      renderModels()
    } else {
      menu.innerHTML = REASONING_EFFORTS.filter(({ id }) => id === undefined || provider?.reasoningEfforts?.includes(id))
        .map(({ id, name, hint }) => option({ attribute: 'data-effort', value: id ?? '', label: name, hint, selected: id === effort })).join('')
    }
    positionMenu()
    focusInitial(source)
  }

  async function openMenu() {
    if (menu) return
    menu = document.createElement('div')
    menu.id = MENU_ID
    menu.tabIndex = -1
    menu.className = 'dbai-model-menu'
    menu.setAttribute('role', 'menu')
    menu.setAttribute('aria-label', 'AI 模型设置')
    document.body.append(menu)
    trigger.setAttribute('aria-controls', MENU_ID)
    trigger.setAttribute('aria-expanded', 'true')
    menu.addEventListener('keydown', onKeyDown)
    menu.addEventListener('click', onMenuClick)
    menu.addEventListener('focusout', (event) => {
      if (event.relatedTarget && !menu?.contains(event.relatedTarget) && !trigger.contains(event.relatedTarget)) close()
    })
    document.addEventListener('pointerdown', onOutside, true)
    window.addEventListener('resize', positionMenu)
    const opening = menu
    renderPane('root')
    const openingProviders = providers
    await refresh()
    if (opening !== menu || openingProviders === providers) return
    if (pane === 'root') {
      renderPane('root', document.activeElement?.dataset?.pane)
    } else if (pane === 'model' && search) {
      renderModels()
    } else if (pane === 'model') {
      renderPane('model')
    }
  }

  function onMenuClick(event) {
    const button = event.target.closest('button')
    if (!button) return
    const { pane: next, provider, effort } = button.dataset
    if (next === 'settings') {
      close()
      document.dispatchEvent(new CustomEvent('database-open-settings', { detail: { section: 'ai' } }))
    } else if (next) {
      renderPane(next)
    } else if (provider !== undefined || effort !== undefined) {
      if (provider !== undefined) setUiPref('aiModelProviderId', provider)
      else setUiPref('aiReasoningEffort', effort || undefined)
      renderTrigger()
      close(true)
    }
  }

  function onKeyDown(event) {
    if (event.isComposing || event.keyCode === 229 || event.defaultPrevented) return
    if (event.key === 'Escape' || (event.key === 'Tab' && event.shiftKey)) {
      event.preventDefault()
      event.stopPropagation()
      if (pane === 'root') close(true)
      else renderPane('root', pane)
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const offset = event.key === 'ArrowDown' ? 1 : -1
      if (search) {
        highlight(highlighted + offset)
        search.focus({ preventScroll: true })
        return
      }
      const items = rows()
      if (!items.length) return
      const index = items.indexOf(document.activeElement)
      const next = index < 0 ? (offset > 0 ? 0 : items.length - 1) : (index + offset + items.length) % items.length
      items[next].focus()
    } else if (search && document.activeElement === search && (event.key === 'Enter' || event.key === 'Tab')) {
      const active = rows()[highlighted]
      if (active || event.key === 'Enter') event.preventDefault()
      if (active) active.click()
      else if (event.key === 'Tab') close(true)
    } else if (event.key === 'Tab') {
      const focused = document.activeElement
      if (rows().includes(focused)) {
        event.preventDefault()
        focused.click()
      } else close(true)
    }
  }

  trigger.onclick = () => { if (menu) close(true); else void openMenu() }
  trigger.addEventListener('keydown', (event) => {
    if (menu) onKeyDown(event)
    else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      void openMenu()
    }
  })
  renderTrigger()

  return { refresh, close }
}
