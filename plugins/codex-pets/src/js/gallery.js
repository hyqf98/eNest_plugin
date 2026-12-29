/**
 * gallery — 宠物市场页：搜索 / 排序 / 筛选 / 分页 / 卡片网格 / hover 动效。
 */
import { listPets, normalizePet } from './api.js'
import { fetchImageBlob } from './netbin.js'
import { bindPetPreview } from './petPreview.js'
import { installPet, listInstalled } from './installer.js'
import { logDebug, errorText } from '@enest/plugin-kit/log'
import { pkIcon } from '@enest/plugin-kit/icons'
import {
  GALLERY_SORTS, FILTER_TAGS, KIND_OPTIONS, FORMAT_OPTIONS, CONTENT_MODES,
  DEFAULT_GALLERY_STATE
} from './config.js'

const installing = new Set()
const TAG_NAMES = {
  cute: '可爱', pixel: '像素', animated: '动态', 'hand-drawn': '手绘', robot: '机器人', retro: '复古',
  weird: '古怪', minimal: '极简', game: '游戏', object: '物品', animal: '动物', person: '人物',
  creature: '生物', clippy: '回形针', anime: '动漫', spooky: '怪谈', soft: '软萌', chaotic: '混乱',
  utility: '实用', mascot: '吉祥物', celeb: '名人', nsfw: '成人内容',
}

export async function refreshInstalledMarks() {
  try {
    return new Set((await listInstalled()).map(item => item.id))
  } catch (e) {
    // 无法核对本地安装状态时，仍可浏览详情，重试读取后再决定安装或更新。
    logDebug('install', `已安装标记刷新失败：${errorText(e)}`)
    return null
  }
}

export function galleryStateFromHash() {
  const params = new URLSearchParams(location.hash.replace(/^#\/?/, '').split('?')[1] ?? '')
  const state = { ...DEFAULT_GALLERY_STATE }
  const q = params.get('q')
  if (q) state.query = q
  state.tags = params.getAll('tag').filter(t => FILTER_TAGS.includes(t) || t === 'nsfw')
  const sort = params.get('sort')
  if (GALLERY_SORTS.some(s => s.id === sort)) state.sort = sort
  const page = Number(params.get('page'))
  if (Number.isInteger(page) && page > 0) state.page = page
  const kind = params.get('kind')
  if (KIND_OPTIONS.some(k => k.id === kind)) state.kind = kind
  const format = params.get('format')
  if (FORMAT_OPTIONS.some(f => f.id === format)) state.format = format
  const content = params.get('content')
  if (content === 'all') state.content = 'all'
  return state
}

export function galleryHash(state) {
  const params = new URLSearchParams()
  if (state.query) params.set('q', state.query)
  for (const tag of state.tags) params.append('tag', tag)
  if (state.sort !== DEFAULT_GALLERY_STATE.sort) params.set('sort', state.sort)
  if (state.page !== DEFAULT_GALLERY_STATE.page) params.set('page', String(state.page))
  if (state.kind !== DEFAULT_GALLERY_STATE.kind) params.set('kind', state.kind)
  if (state.format !== DEFAULT_GALLERY_STATE.format) params.set('format', state.format)
  if (state.content !== DEFAULT_GALLERY_STATE.content) params.set('content', state.content)
  const suffix = params.toString()
  return suffix ? `#/?${suffix}` : '#/'
}

/** 宠物市场页渲染入口 */
export async function renderGallery(body, kit, { onNavigate, toolbar, countEl }) {
  const state = galleryStateFromHash()
  const activeSort = GALLERY_SORTS.find(sort => sort.id === state.sort)
  const filterCount = state.tags.length + Number(Boolean(state.query)) +
    Number(state.kind !== DEFAULT_GALLERY_STATE.kind) + Number(state.format !== DEFAULT_GALLERY_STATE.format) +
    Number(state.content !== DEFAULT_GALLERY_STATE.content)
  const clearFilters = () => onNavigate(galleryHash({ ...DEFAULT_GALLERY_STATE, sort: state.sort }))
  toolbar.innerHTML = `
    <form class="cp-search shell-only" id="g-search" role="search">
      <input id="g-q" type="search" placeholder="搜索宠物、作者或标签" aria-keyshortcuts="Control+k Meta+k" value="${escapeHtml(state.query)}" aria-label="搜索宠物" />
      <button type="submit" class="cp-search-submit" aria-label="查找" title="查找">查找</button>
    </form>
    <button type="button" class="cp-btn" id="g-sort" aria-haspopup="menu" aria-expanded="false" aria-label="排序：${activeSort.label}" title="排序：${activeSort.label}">
      排序 · <span>${activeSort.label}</span><span class="cp-caret" aria-hidden="true">${pkIcon('chevronDown')}</span>
    </button>
    <button type="button" class="cp-btn" id="g-filters" aria-haspopup="dialog" title="搜索与筛选" aria-label="搜索与筛选${filterCount ? '，已选 ' + filterCount + ' 项' : ''}">
      <span class="cp-filter-label"><span class="quick-only">搜索</span>筛选</span>
      ${filterCount ? '<strong>' + filterCount + '</strong>' : ''}
    </button>
    ${filterCount ? '<button type="button" class="cp-reset" id="g-reset" aria-label="清除筛选" title="清除筛选">' + pkIcon('close', 15) + '</button>' : ''}
  `
  body.innerHTML = `
    <div class="cp-grid" id="g-grid"><div class="pk-loading-state" role="status">正在加载宠物…</div></div>
    <dialog id="g-filters-dlg" class="cp-filters-dlg" aria-labelledby="g-filter-title"><form class="cp-filters-body"></form></dialog>
  `

  const grid = body.querySelector('#g-grid')
  // 分页容器在底栏（App.jsx 的 footer 内），不随视图重建。
  const pager = document.querySelector('#g-pager')
  pager.replaceChildren()

  // 搜索
  toolbar.querySelector('#g-search').addEventListener('submit', event => {
    event.preventDefault()
    const q = toolbar.querySelector('#g-q').value.trim()
    onNavigate(galleryHash({ ...state, query: q, page: 1 }))
  })

  toolbar.querySelector('#g-reset')?.addEventListener('click', clearFilters)
  const sortButton = toolbar.querySelector('#g-sort')
  sortButton.addEventListener('click', () => {
    window.PluginKit.openMenu(sortButton, GALLERY_SORTS.map(sort => ({ key: sort.id, label: sort.label, checked: sort.id === state.sort })),
      sort => onNavigate(galleryHash({ ...state, sort, page: 1 })), { ariaLabel: '宠物排序' })
  })

  // 筛选抽屉
  toolbar.querySelector('#g-filters').addEventListener('click', () => openFilters(body, {
    ...state, query: toolbar.querySelector('#g-q').value.trim(),
  }, onNavigate, clearFilters))

  // 先展示搜索栏，读取本地安装标记与请求市场列表并行。
  let data, installedIds
  try {
    const result = await Promise.all([listPets(state), refreshInstalledMarks()])
    data = result[0]
    installedIds = result[1]
  } catch (err) {
    if (!grid.isConnected) return
    grid.innerHTML = `<div class="pk-empty-state" role="alert"><strong class="pk-empty-title">无法加载宠物</strong><p class="pk-empty-hint">${escapeHtml(err.message)}</p><button type="button" class="cp-btn" data-retry>重试</button></div>`
    grid.querySelector('[data-retry]').addEventListener('click', () => onNavigate(galleryHash(state)))
    return
  }
  if (!grid.isConnected) return
  const pets = (data.pets ?? []).map(normalizePet)
  const totalPages = Math.max(1, data.totalPages ?? 1)
  const total = data.total ?? pets.length
  if (pets.length === 0) {
    grid.innerHTML = filterCount
      ? '<div class="pk-empty-state"><strong class="pk-empty-title">没有匹配的宠物</strong><p class="pk-empty-hint">换个关键词或减少筛选条件。</p><button type="button" class="cp-btn" data-clear>清除筛选</button></div>'
      : '<div class="pk-empty-state"><strong class="pk-empty-title">暂无宠物</strong></div>'
    grid.querySelector('[data-clear]')?.addEventListener('click', clearFilters)
    return
  }

  countEl.textContent = `${Number(total).toLocaleString()} 只宠物`
  renderCards(grid, pets, kit, { onNavigate, installedIds })
  renderPager(pager, data.page ?? state.page, totalPages, next => onNavigate(galleryHash({ ...state, page: next })))

  // 只观察当前列表，页面切换时断开旧观察器。
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue
      observer.unobserve(entry.target)
      loadPoster(entry.target)
    }
  }, { rootMargin: '200px' })
  for (const el of grid.querySelectorAll('.cp-card-poster[data-poster]')) observer.observe(el)
  body.addEventListener('dispose', () => observer.disconnect(), { once: true })
}

function renderCards(grid, pets, kit, { onNavigate, installedIds }) {
  grid.innerHTML = ''
  for (const pet of pets) {
    const card = document.createElement('article')
    card.className = 'cp-card'
    card.dataset.petId = pet.id
    card.innerHTML = `
      <div class="cp-card-stage">
        <img class="cp-card-poster" data-poster="${escapeHtml(pet.posterUrl)}" alt="" loading="lazy" decoding="async" draggable="false" />
        <div class="cp-card-sprite" aria-hidden="true"></div>
        ${installedIds?.has(pet.id) ? `<span class="cp-installed-mark" title="已安装到本机 Codex">已安装</span>` : ''}
        ${pet.spriteVersionNumber === 1 ? '<span class="cp-legacy-mark">V1 · 旧版</span>' : ''}
      </div>
      <div class="cp-card-info">
        <h2 class="cp-card-title"><button type="button" data-detail title="${escapeHtml(pet.displayName)} · 查看详情">${escapeHtml(pet.displayName)}</button></h2>
        <p class="cp-card-by" title="${escapeHtml(pet.description)}">${escapeHtml(pet.ownerName || pet.ownerHandle || '匿名')}</p>
      </div>
      <div class="cp-card-actions">
        <button type="button" class="cp-btn ghost" data-detail>详情</button>
        ${pet.tags.length ? '<button type="button" class="cp-btn ghost cp-card-filter" aria-haspopup="menu" title="按标签筛选">同标签</button>' : ''}
        <button type="button" class="cp-btn" data-install>${installedIds ? installedIds.has(pet.id) ? '更新' : '安装' : '待核对'}</button>
      </div>
    `
    for (const button of card.querySelectorAll('[data-detail]')) {
      button.addEventListener('click', () => onNavigate(`#/pets/${encodeURIComponent(pet.id)}`))
    }
    const tagButton = card.querySelector('.cp-card-filter')
    tagButton?.addEventListener('click', () => {
      const state = galleryStateFromHash()
      const options = pet.tags.map(tag => ({ key: tag, label: TAG_NAMES[tag] || tag, checked: state.tags.includes(tag) }))
      window.PluginKit.openMenu(tagButton, options, tag => {
        const tags = state.tags.includes(tag) ? state.tags.filter(item => item !== tag) : [...state.tags, tag]
        onNavigate(galleryHash({ ...state, tags, page: 1 }))
      }, { ariaLabel: '按宠物标签筛选', align: 'end' })
    })
    bindPetPreview(card, pet)
    // 安装
    card.querySelector('[data-install]').addEventListener('click', async event => {
      event.stopPropagation()
      if (!installedIds) {
        onNavigate(galleryHash(galleryStateFromHash()))
        return
      }
      await runInstall(pet, kit, card)
    })
    grid.append(card)
  }
}

async function loadPoster(img) {
  const url = img.dataset.poster
  if (!url || !img.isConnected) return
  try {
    const src = await fetchImageBlob('poster', url)
    if (!img.isConnected) return
    img.src = src
    img.classList.add('is-loaded')
  } catch {
    img.classList.add('is-error')
  }
}

/** 底栏的页码输入支持回车跳转。 */
function renderPager(pager, page, totalPages, go) {
  pager.innerHTML = `
    <button type="button" class="cp-pager-btn" data-prev ${page <= 1 ? 'disabled' : ''} aria-label="上一页" title="上一页">上一页</button>
    <span class="cp-pager-num">第 <input type="number" min="1" max="${totalPages}" value="${page}" aria-label="页码" /> / ${totalPages} 页</span>
    <button type="button" class="cp-pager-btn" data-next ${page >= totalPages ? 'disabled' : ''} aria-label="下一页" title="下一页">下一页</button>
  `
  pager.querySelector('[data-prev]').addEventListener('click', () => { if (page > 1) go(page - 1) })
  pager.querySelector('[data-next]').addEventListener('click', () => { if (page < totalPages) go(page + 1) })
  // 输入页码后回车即跳转（底栏空间紧，不放"跳转"按钮）
  pager.querySelector('input').addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return
    const value = Number(event.currentTarget.value)
    if (Number.isInteger(value) && value >= 1 && value <= totalPages) go(value)
  })
}

function openFilters(body, state, onNavigate, clearFilters) {
  const dlg = body.querySelector('#g-filters-dlg')
  const wrap = dlg.querySelector('.cp-filters-body')
  const groups = [
    ['kind', '类型', KIND_OPTIONS],
    ['format', '格式', FORMAT_OPTIONS],
    ['content', '内容', CONTENT_MODES],
  ]
  wrap.innerHTML = `
    <h3 id="g-filter-title">搜索与筛选</h3>
    <div class="cp-filter-scroll">
    <label class="cp-filter-query">
      <span>关键词</span>
      <input class="pk-input" id="g-filter-query" type="search" placeholder="名称、描述、作者或标签" value="${escapeHtml(state.query)}" />
    </label>
    <div class="cp-filter-group">
      <h4>标签（可多选，任一命中）</h4>
      <div class="cp-filter-tags">
        ${FILTER_TAGS.map(tag => `<button type="button" class="cp-tag${state.tags.includes(tag) ? ' is-active' : ''}" data-tag="${tag}" aria-pressed="${state.tags.includes(tag)}" title="${tag}">${TAG_NAMES[tag] || tag}</button>`).join('')}
      </div>
    </div>
    ${groups.map(([key, label, choices]) => `<div class="cp-filter-group">
      <h4>${label}</h4>
      <div class="cp-filter-seg" role="group" aria-label="${label}">
        ${choices.map(choice => `<button type="button" class="cp-seg${state[key] === choice.id ? ' is-active' : ''}" data-filter-key="${key}" data-filter-value="${choice.id}" aria-pressed="${state[key] === choice.id}">${choice.label}</button>`).join('')}
      </div>
    </div>`).join('')}
    </div>
    <div class="cp-filter-actions">
      <button type="button" class="cp-btn ghost" data-clear>清除并应用</button>
      <button type="button" class="cp-btn ghost" data-close>取消</button>
      <button type="submit" class="cp-btn primary">应用</button>
    </div>
  `
  const next = { ...state, tags: [...state.tags] }
  const setPressed = (button, pressed) => {
    button.classList.toggle('is-active', pressed)
    button.setAttribute('aria-pressed', String(pressed))
  }
  for (const btn of wrap.querySelectorAll('[data-tag]')) {
    btn.addEventListener('click', () => {
      const tag = btn.dataset.tag
      const index = next.tags.indexOf(tag)
      if (index >= 0) next.tags.splice(index, 1)
      else next.tags.push(tag)
      setPressed(btn, index < 0)
    })
  }
  for (const btn of wrap.querySelectorAll('[data-filter-key]')) {
    btn.addEventListener('click', () => {
      const { filterKey, filterValue } = btn.dataset
      next[filterKey] = filterValue
      for (const sibling of btn.parentElement.children) setPressed(sibling, sibling === btn)
    })
  }
  wrap.onsubmit = (event) => {
    event.preventDefault()
    const query = wrap.querySelector('#g-filter-query').value.trim()
    dlg.close()
    onNavigate(galleryHash({ ...next, query, page: 1 }))
  }
  wrap.querySelector('[data-clear]').addEventListener('click', () => { dlg.close(); clearFilters() })
  wrap.querySelector('[data-close]').addEventListener('click', () => dlg.close())
  dlg.showModal()
}

/** 卡片/详情共用安装流程（含确认对话框与状态反馈） */
export async function runInstall(pet, kit, cardOrPanel) {
  const label = cardOrPanel?.querySelector('[data-install]')
  if (label?.disabled || installing.has(pet.id)) return
  installing.add(pet.id)
  const original = label?.textContent
  const steps = {
    detect: '检测 Codex…',
    download: '下载宠物包…',
    verify: '校验包…',
    write: '等待确认写入…'
  }
  try {
    const runner = document.createElement('span')
    runner.className = 'enest-runner'
    runner.setAttribute('aria-hidden', 'true')
    if (label) { label.disabled = true; label.replaceChildren(runner, '检测中…') }
    const result = await installPet(pet, (step) => {
      if (label && steps[step]) label.replaceChildren(runner, steps[step])
    })
    if (label) { label.textContent = '已安装'; label.disabled = true }
    kit.toast(`已安装「${pet.displayName}」到 ~/.codex/pets/${result.petId}。在 Codex 设置 → Pets 或 /pet 命令中选择它。`, 'success')
  } catch (err) {
    if (label) { label.textContent = original || '安装'; label.disabled = false }
    kit.toast(`安装失败：${err.message}`, 'error')
  } finally { installing.delete(pet.id) }
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
}
