/**
 * Codex 宠物市场 —— React 版（原 src/js/main.js 路由装配 + detail.js/installed.js 逻辑等价迁移）
 * sprite.js 逐帧引擎与 api/netbin/installer/config/demo 业务通道原样复用。
 * hash 路由：#/ 宠物市场 · #/pets/<id> 详情 · #/installed 已安装，等价迁移。
 */
import * as React from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createToolSettings } from '@enest/plugin-kit/tool-settings'
import '@enest/plugin-kit/tool-settings.css'
import { pkIcon } from '@enest/plugin-kit/icons'
import * as UI from '../ui/index.jsx'
import { createKit } from '../js/kit.js'
import { logWarn, errorText } from '@enest/plugin-kit/log'
import { renderGallery, runInstall } from '../js/gallery.js'
import { bindPetPreview } from '../js/petPreview.js'
import { getPet, normalizePet, formatCount, petImportCommand, INSTALL_HINT, listPets } from '../js/api.js'
import { fetchImageBlob, downloadBinary, toDataUrl } from '../js/netbin.js'
import { detailTabs, lookCell, applySpriteStyle } from '../js/sprite.js'
import { SPRITE_CELL_W } from '../js/config.js'
import { detectCodex, listInstalled, listInstalledAssets, deleteInstalled } from '../js/installer.js'

const { SettingsFrame, SettingsGroup, SettingsSwitch, usePreferences } = createToolSettings(React, UI)
const DISPLAY_DEFAULTS = { animatePreviews: true }
const normalizeDisplay = prefs => ({ animatePreviews: prefs.animatePreviews !== false })

const escapeHtmlLocal = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

export function App() {
  const bodyRef = useRef(null)
  const toolbarRef = useRef(null)
  const kitRef = useRef(null)
  const listOrigin = useRef({ hash: '#/', top: 0, id: '' })
  const [settingsOpen, setSettingsOpen] = useState(false)
  const display = usePreferences('display.v1', DISPLAY_DEFAULTS, normalizeDisplay)

  if (!kitRef.current) kitRef.current = createKit({})
  const kit = kitRef.current

  const onNavigate = useCallback((hash) => {
    if (hash.startsWith('#/pets/') && !location.hash.startsWith('#/pets/')) {
      listOrigin.current = {
        hash: location.hash || '#/', top: bodyRef.current?.scrollTop || 0,
        id: decodeURIComponent(hash.slice('#/pets/'.length))
      }
    }
    if (location.hash === hash) routeRef.current()
    else location.hash = hash
  }, [])

  /** 详情页渲染（原 detail.js renderDetail 逐行等价：容器换成 ref 目标） */
  const renderDetailInto = useCallback(async (body, petId) => {
    body.innerHTML = '<div class="pk-loading-state" role="status">正在加载宠物详情…</div>'
    let pet
    try {
      pet = await getPet(petId)
      if (!body.isConnected) return
    } catch (err) {
      body.innerHTML = `<div class="pk-empty-state" role="alert"><strong class="pk-empty-title">无法加载宠物详情</strong><p class="pk-empty-hint">${escapeHtmlLocal(err.message)}</p></div>`
      return
    }
    if (!pet) {
      body.innerHTML = '<div class="pk-empty-state"><strong class="pk-empty-title">宠物不存在</strong><p class="pk-empty-hint">该宠物可能已从市场移除。</p></div>'
      return
    }

    const rows = detailTabs(pet.spriteVersionNumber)
    const installed = await isInstalled(pet.id)
    if (!body.isConnected) return

    body.innerHTML = `
      <div class="cp-detail">
        <article class="cp-detail-hero">
          <p class="cp-detail-id">来源 · Codex Pets · <strong>${escapeHtmlLocal(pet.id)}</strong> · 作者 ${escapeHtmlLocal(pet.ownerName || pet.ownerHandle || '匿名')}</p>
          <h1 class="cp-detail-title">${escapeHtmlLocal(pet.displayName)}</h1>
          <p class="cp-muted">${installed === null ? '本机安装状态待核对' : installed ? '本机已安装' : '本机未安装'}</p>
          <p class="cp-detail-desc">${escapeHtmlLocal(pet.description)}</p>
          <div class="cp-card-tags">${pet.tags.map((t) => `<span class="cp-tag">${escapeHtmlLocal(t)}</span>`).join('')}</div>
          <p class="cp-card-stats">
            <span title="浏览">浏览 ${formatCount(pet.viewCount)}</span>
            <span title="点赞">点赞 ${formatCount(pet.likeCount)}</span>
            <span title="下载">下载 ${formatCount(pet.downloadCount)}</span>
            <span title="格式">V${pet.spriteVersionNumber}${pet.spriteVersionNumber === 1 ? ' · 旧版' : ''}</span>
          </p>
          <div class="cp-stage">
            <div class="cp-stage-frame"><div class="sprite"></div></div>
            <button type="button" class="cp-btn ghost cp-look-toggle" id="d-look">${pkIcon('eye')}试试它的 16 个视线方向</button>
          </div>
          <div class="cp-tabs" role="tablist" aria-label="动画状态">
            ${rows.map((r, i) => `<button type="button" role="tab" class="cp-tab${i === 0 ? ' is-active' : ''}" data-row="${r.row}" data-frames="${r.frames}" aria-selected="${i === 0}">${escapeHtmlLocal(r.label)}</button>`).join('')}
          </div>
          <div class="cp-look-dial" id="d-dial" hidden>
            <div class="cp-look-ring"></div>
          </div>
          <div class="cp-detail-share">
            <span class="cp-share-url" title="原站链接">codex-pets.net/pets/${escapeHtmlLocal(pet.id)}</span>
            <button type="button" class="cp-btn" id="d-copy-link">复制原站链接</button>
            <button type="button" class="cp-btn" id="d-open">打开原站</button>
          </div>
        </article>

        <article class="cp-detail-install">
          <h3>安装到 Codex</h3>
          <p class="cp-muted">${INSTALLED_HINT(installed)}</p>
          <button type="button" class="cp-btn primary cp-install-main" data-install ${installed ? 'data-reinstall' : ''}>${installed === null ? '重新核对安装状态' : installed ? '更新' : '安装到 Codex'}</button>
          <div class="cp-cmd">
            <div class="cp-cmd-head">
              <span>终端安装命令</span>
              <div class="cp-cmd-modes">
                <button type="button" class="cp-seg is-active" data-mode="cli">CLI</button>
                <button type="button" class="cp-seg" data-mode="curl">curl</button>
              </div>
              <button type="button" class="cp-btn" id="d-copy-cmd">复制命令</button>
            </div>
            <pre class="cp-cmd-body"><code id="d-cmd"></code></pre>
          </div>
          <button type="button" class="cp-btn" id="d-export">导出安装包</button>
          <p class="cp-muted cp-install-hint">${escapeHtmlLocal(INSTALL_HINT)}</p>
        </article>
      </div>
      <section class="cp-more">
        <h2>更多宠物</h2>
        <div class="cp-more-grid" id="d-more"></div>
      </section>
    `

    // 图片可异步加载，安装状态核对与页面返回不依赖预览。
    body.querySelector('.cp-install-main').addEventListener('click', () => {
      if (installed === null) onNavigate(location.hash)
      else void runInstall(pet, kit, body)
    })

    // hero 舞台：加载 spritesheet 并播放选中行
    const stageSprite = body.querySelector('.cp-stage-frame .sprite')
    let sheetUrl = null
    try {
      sheetUrl = await fetchImageBlob('spritesheet', pet.spritesheetUrl)
    } catch (err) {
      kit.toast(`spritesheet 加载失败：${err.message}`, 'error')
    }
    if (!body.isConnected) return
    const playRow = (row) => {
      if (!sheetUrl) return
      applySpriteStyle(stageSprite, { url: sheetUrl, row: row.row, frames: row.frames, version: pet.spriteVersionNumber })
    }
    // 图集加载成功也要确认尺寸够切帧：预览夹具用单张海报顶替图集时，
    // 背景位置会落到图外，舞台变成一块空底。此时按「不可用」处理。
    const probe = new Image()
    probe.onload = () => {
      const cellWidth = probe.naturalWidth / 8
      if (!Number.isFinite(cellWidth) || cellWidth < SPRITE_CELL_W) {
        showStageUnavailable(body)
        return
      }
      playRow(rows[0])
    }
    probe.onerror = () => showStageUnavailable(body)
    if (sheetUrl) probe.src = sheetUrl
    else showStageUnavailable(body)
    const tabs = body.querySelectorAll('.cp-tab')
    for (const tab of tabs) {
      tab.addEventListener('keydown', event => {
        if (!['ArrowRight', 'ArrowLeft'].includes(event.key)) return
        event.preventDefault()
        const next = [...tabs].indexOf(tab) + (event.key === 'ArrowRight' ? 1 : -1)
        const target = tabs[(next + tabs.length) % tabs.length]
        target.focus()
        target.click()
      })
      tab.addEventListener('click', () => {
        for (const item of tabs) {
          item.classList.toggle('is-active', item === tab)
          item.setAttribute('aria-selected', String(item === tab))
        }
        playRow({ row: Number(tab.dataset.row), frames: Number(tab.dataset.frames) })
        body.querySelector('#d-dial').hidden = true
      })
    }

    // 16 视线罗盘
    const dial = body.querySelector('#d-dial')
    const lookToggle = body.querySelector('#d-look')
    lookToggle.hidden = pet.spriteVersionNumber !== 2
    lookToggle.addEventListener('click', () => {
      dial.hidden = !dial.hidden
      if (!dial.hidden) buildLookDial(dial, stageSprite, sheetUrl, pet.spriteVersionNumber)
    })

    // 分享
    body.querySelector('#d-copy-link').addEventListener('click', () => kit.copy(`https://codex-pets.net/#/pets/${pet.id}`))
    body.querySelector('#d-open').addEventListener('click', async () => {
      const enest = window.enest || window.zapi
      await enest.shell.openExternal(`https://codex-pets.net/#/pets/${pet.id}`)
    })

    // 安装命令切换 + 复制
    const cmdEl = body.querySelector('#d-cmd')
    let cmdMode = 'cli'
    const renderCmd = () => { cmdEl.textContent = petImportCommand(pet, cmdMode) }
    renderCmd()
    for (const btn of body.querySelectorAll('.cp-cmd-modes .cp-seg')) {
      btn.addEventListener('click', () => {
        cmdMode = btn.dataset.mode
        for (const b of body.querySelectorAll('.cp-cmd-modes .cp-seg')) b.classList.toggle('is-active', b === btn)
        renderCmd()
      })
    }
    body.querySelector('#d-copy-cmd').addEventListener('click', () => kit.copy(cmdEl.textContent))

    // 导出 zip（宿主保存对话框）
    body.querySelector('#d-export').addEventListener('click', async (event) => {
      const btn = event.currentTarget
      btn.disabled = true
      try {
        const bytes = await downloadBinary(pet.downloadUrl)
        const enest = window.enest || window.zapi
        const result = await enest.shell.saveFile({ defaultName: `${pet.id}.codex-pet.zip`, dataUrl: toDataUrl(bytes, 'application/zip') })
        if (result?.ok) kit.toast(`已导出到 ${result.path}`, 'success')
      } catch (err) {
        kit.toast(`导出失败：${err.message}`, 'error')
      } finally {
        btn.disabled = false
      }
    })

    // 更多宠物（随机 3 只）
    try {
      const more = await listPets({ sort: 'random', page: 1 })
      const grid = body.querySelector('#d-more')
      for (const raw of (more.pets ?? []).slice(0, 3)) {
        const p = normalizePet(raw)
        if (p.id === pet.id) continue
        const card = document.createElement('button')
        card.type = 'button'
        card.className = 'cp-more-card'
        card.innerHTML = `
          <img class="cp-more-poster" alt="" loading="lazy" />
          <span class="cp-more-name">${escapeHtmlLocal(p.displayName)}</span>
          <span class="cp-more-by">by ${escapeHtmlLocal(p.ownerName || p.ownerHandle || '匿名')}</span>
        `
        card.addEventListener('click', () => onNavigate(`#/pets/${encodeURIComponent(p.id)}`))
        grid.append(card)
        fetchImageBlob('poster', p.posterUrl).then((url) => { card.querySelector('img').src = url }).catch(() => {})
      }
    } catch (e) { logWarn('recommend', `推荐区加载失败：${errorText(e)}`) }
  }, [kit, onNavigate])

  /** 已安装管理（原 installed.js renderInstalled 逐行等价） */
  const renderInstalledInto = useCallback(async (body) => {
    body.innerHTML = '<div class="pk-loading-state" role="status">正在检测本机 Codex…</div>'

    let detected
    try {
      detected = await detectCodex()
    } catch (err) {
      body.innerHTML = `<div class="pk-empty-state" role="alert"><strong class="pk-empty-title">无法检测 Codex</strong><p class="pk-empty-hint">${escapeHtmlLocal(err.message)}</p></div>`
      return
    }
    if (!detected.installed) {
      body.innerHTML = `
        <div class="pk-empty-state">
          <strong class="pk-empty-title">未检测到 Codex</strong>
          <p class="pk-empty-hint">请先安装并运行一次 Codex CLI。Windows 端无法识别 WSL 内的 Codex。</p>
        </div>`
      return
    }

    let items
    try {
      items = await listInstalled()
    } catch (err) {
      body.innerHTML = `<div class="pk-empty-state" role="alert"><strong class="pk-empty-title">无法读取已安装宠物</strong><p class="pk-empty-hint">${escapeHtmlLocal(err.message)}</p></div>`
      return
    }

    if (items.length === 0) {
      body.innerHTML = `
        <div class="pk-empty-state">
          <strong class="pk-empty-title">暂无已安装宠物</strong>
          <p class="pk-empty-hint">去宠物市场挑一只，再点击「安装」。</p>
          <button type="button" class="cp-btn primary" data-gallery>去宠物市场</button>
        </div>`
      body.querySelector('[data-gallery]').addEventListener('click', () => onNavigate('#/'))
      return
    }

    const totalBytes = await sumBytes()
    let remaining = items.length
    body.innerHTML = `
      <div class="cp-installed-head">
        <p>本机已安装 <strong>${items.length}</strong> 只宠物 · 占用约 ${formatSize(totalBytes)}</p>
        <p class="cp-muted">在 Codex 设置 → Pets 或 /pet 命令中选择宠物</p>
      </div>
      <div class="cp-grid" id="i-grid"></div>
    `
    const grid = body.querySelector('#i-grid')
    for (const item of items) {
      if (!body.isConnected) return
      const card = document.createElement('article')
      card.className = 'cp-card cp-installed-card'
      card.dataset.petId = item.id
      card.innerHTML = `
        <div class="cp-card-stage">
          <img class="cp-card-poster" alt="" loading="lazy" />
          <div class="cp-card-sprite" aria-hidden="true"></div>
          <span class="cp-installed-mark">${pkIcon('check')}已装</span>
        </div>
        <div class="cp-card-info">
          <h2 class="cp-card-title">${escapeHtmlLocal(item.id)}</h2>
          <p class="cp-card-by" data-meta>本地安装于 ${new Date(item.modifiedAt).toLocaleString()}</p>
          <p class="cp-card-desc" data-desc></p>
        </div>
        <div class="cp-card-actions">
          <button type="button" class="cp-btn ghost" data-detail>详情</button>
          <button type="button" class="cp-btn ghost" data-install data-reinstall>更新</button>
          <button type="button" class="cp-btn ghost" data-tone="danger" data-delete>删除本机宠物</button>
        </div>
      `
      grid.append(card)

      // 安装信息和删除按钮可立即使用，线上补全在已有网络并发限额内排队。
      const detail = card.querySelector('[data-detail]')
      const reinstall = card.querySelector('[data-reinstall]')
      detail.disabled = true
      reinstall.disabled = true
      void getPet(item.id).then(pet => {
        if (!card.isConnected) return
        if (pet) {
          card.querySelector('.cp-card-title').textContent = pet.displayName
          card.querySelector('[data-meta]').textContent = `by ${pet.ownerName || pet.ownerHandle || '匿名'} · V${pet.spriteVersionNumber} · 浏览 ${formatCount(pet.viewCount)}`
          card.querySelector('[data-desc]').textContent = pet.description
          detail.disabled = false
          reinstall.disabled = false
          bindPetPreview(card, pet)
          card.querySelector('[data-detail]').addEventListener('click', () => onNavigate(`#/pets/${encodeURIComponent(pet.id)}`))
          card.querySelector('[data-reinstall]').addEventListener('click', () => runInstall(pet, kit, card))
        } else {
          card.querySelector('[data-desc]').textContent = '（线上已下架，仅本地存在）'
          card.querySelector('[data-reinstall]').disabled = true
          card.querySelector('[data-detail]').disabled = true
        }
      }).catch(() => {
        if (card.isConnected) card.querySelector('[data-desc]').textContent = '暂时无法读取线上详情'
      })

      card.querySelector('[data-delete]').addEventListener('click', async (event) => {
        const btn = event.currentTarget
        btn.disabled = true
        try {
          await deleteInstalled(item.id)
          kit.toast(`已删除 ${item.id}`, 'success')
          card.remove()
          remaining -= 1
          if (remaining === 0 && grid.isConnected) onNavigate('#/installed')
        } catch (err) {
          btn.disabled = false
          kit.toast(`删除失败：${err.message}`, 'error')
        }
      })
    }
  }, [kit, onNavigate])

  // 路由每次使用单独容器。网络回包与动画只更新发起请求时那一页。
  const route = useCallback(async () => {
    const host = bodyRef.current
    if (!host) return
    const body = document.createElement('div')
    body.className = 'cp-route'
    host.firstElementChild?.dispatchEvent(new Event('dispose'))
    host.querySelectorAll('dialog[open]').forEach(dialog => dialog.close())
    host.replaceChildren(body)
    host.scrollTop = 0
    // 搜索栏随路由更换，和下方宠物列表共用本次筛选条件。
    const toolbar = toolbarRef.current
    toolbar.replaceChildren()
    const statusEl = document.getElementById('foot-status')
    // 底栏分页是常驻容器：非市场视图必须主动清空，否则切到「已安装」后
    // 上一次的页码会留在底栏（容器不随 body.innerHTML 重建）。
    const pagerEl = document.getElementById('g-pager')
    const hash = location.hash || '#/'
    syncNav(hash)
    try {
      if (hash.startsWith('#/pets/')) {
        const petId = decodeURIComponent(hash.slice('#/pets/'.length).split('?')[0])
        if (pagerEl) pagerEl.innerHTML = ''
        statusEl.textContent = `宠物详情 · ${petId}`
        const back = document.createElement('button')
        back.className = 'cp-btn'
        back.type = 'button'
        back.textContent = '返回原列表'
        back.onclick = () => onNavigate(listOrigin.current.hash)
        toolbar.append(back)
        await renderDetailInto(body, petId)
      } else if (hash.startsWith('#/installed')) {
        if (pagerEl) pagerEl.innerHTML = ''
        statusEl.textContent = '已安装管理'
        await renderInstalledInto(body)
      } else {
        statusEl.textContent = '宠物市场'
        await renderGallery(body, kit, { onNavigate, toolbar, countEl: statusEl })
      }
      const origin = listOrigin.current
      if (body.isConnected && origin.id && origin.hash === hash) {
        host.scrollTop = origin.top
        const card = [...body.querySelectorAll('[data-pet-id]')].find(item => item.dataset.petId === origin.id)
        card?.scrollIntoView({ block: 'nearest' })
        card?.querySelector('[data-detail]')?.focus({ preventScroll: true })
        listOrigin.current = { hash: '#/', top: 0, id: '' }
      }
    } catch (err) {
      if ((location.hash || '#/') !== hash) return
      body.innerHTML = `<div class="pk-empty-state" role="alert"><strong class="pk-empty-title">无法显示页面</strong><p class="pk-empty-hint">${escapeHtmlLocal(err?.message ?? String(err))}</p></div>`
    }
  }, [kit, onNavigate, renderDetailInto, renderInstalledInto])
  const routeRef = useRef(route)
  routeRef.current = route

  useEffect(() => {
    const onSearch = event => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k' || event.defaultPrevented || settingsOpen) return
      if (document.querySelector('dialog[open]')) return
      const input = toolbarRef.current?.querySelector('#g-q')
      if (!input?.getClientRects().length) return
      event.preventDefault()
      input.focus()
      input.select()
    }
    window.addEventListener('keydown', onSearch)
    return () => window.removeEventListener('keydown', onSearch)
  }, [settingsOpen])

  const [navActive, setNavActive] = useState('#/')
  const syncNav = (hash) => {
    setNavActive(hash.startsWith('#/installed') ? '#/installed' : '#/')
  }

  useEffect(() => {
    const host = bodyRef.current
    const navigate = routeRef.current
    window.addEventListener('hashchange', navigate)
    void navigate()
    return () => {
      host?.firstElementChild?.dispatchEvent(new Event('dispose'))
      window.removeEventListener('hashchange', navigate)
    }
  }, [])

  const openOrigin = async (event) => {
    event.preventDefault()
    const enest = window.enest || window.zapi
    try {
      await enest.shell.openExternal('https://codex-pets.net/')
    } catch (err) {
      kit.toast(err?.message ?? '无法打开外部链接', 'error')
    }
  }

  return (
    <>
      <div className="cp" id="app" data-animate-previews={display.value.animatePreviews}>
        <nav className="cp-nav" aria-label="宠物页面">
          <button type="button" className="cp-home" data-route="#/" aria-label="宠物市场" title="宠物市场"
            aria-current={navActive === '#/' ? 'page' : undefined} onClick={() => onNavigate('#/')}>
            <img src="./assets/market/icon.svg" alt="" width="34" height="34" />
            <span>宠物市场</span>
          </button>
          <div className="cp-toolbar" ref={toolbarRef} />
          <div className="cp-nav-foot">
            <button type="button" className="cp-nav-btn" data-route="#/installed" aria-label="已安装" title="已安装"
              aria-current={navActive === '#/installed' ? 'page' : undefined} onClick={() => onNavigate('#/installed')}>
              <span aria-hidden dangerouslySetInnerHTML={{ __html: pkIcon('archive', 17) }} />
              <span>已安装</span>
            </button>
            <a className="cp-nav-origin" id="origin-link" href="https://codex-pets.net/" title="打开 codex-pets.net" aria-label="在浏览器打开原站" onClick={openOrigin}>
              <span aria-hidden dangerouslySetInnerHTML={{ __html: pkIcon('external', 16) }} />
            </a>
            <button type="button" className="cp-nav-settings" aria-label="宠物市场设置" title="宠物市场设置" onClick={() => setSettingsOpen(true)}>
              <span aria-hidden dangerouslySetInnerHTML={{ __html: pkIcon('settings', 17) }} />
            </button>
          </div>
        </nav>

        <div className="cp-main">
          <section className="cp-body" id="body" ref={bodyRef}>{/* 路由视图渲染 */}</section>
          <footer className="cp-foot">
            <span id="foot-status" role="status">就绪</span>
            <nav className="cp-pager" id="g-pager" aria-label="分页"></nav>
          </footer>
        </div>
      </div>

      {/* 通用浮层宿主 */}
      <dialog id="dlg"></dialog>
      <SettingsFrame open={settingsOpen} onClose={() => setSettingsOpen(false)} title="Codex 宠物设置" status={display.status}>
        <SettingsGroup title="宠物预览">
          <SettingsSwitch label="播放预览动画" note="关闭后在宠物市场和详情中显示静止帧，不影响安装后的宠物。"
            checked={display.value.animatePreviews} disabled={!display.ready}
            onChange={value => void display.setPreference('animatePreviews', value)} />
        </SettingsGroup>
      </SettingsFrame>
    </>
  )
}

function INSTALLED_HINT(installed) {
  if (installed === null) return '无法读取本机宠物，请重新核对后再安装。'
  if (installed) return '已安装到本机。可重新安装以更新到线上最新版本。'
  return '将下载宠物包并安装到本机（写入前会弹出确认）。'
}

async function isInstalled(petId) {
  try {
    const list = await listInstalled()
    return list.some((item) => item.id === petId)
  } catch {
    return null
  }
}

function buildLookDial(dial, stageSprite, sheetUrl, version) {
  if (version !== 2) {
    dial.innerHTML = '<p class="cp-muted">V1 旧版宠物没有 16 方向视线行。</p>'
    return
  }
  dial.innerHTML = '<div class="cp-look-ring"></div>'
  const ring = dial.querySelector('.cp-look-ring')
  for (let i = 0; i < 16; i += 1) {
    const cell = lookCell(i)
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'cp-look-cell'
    btn.title = cell.name
    const angle = i * (360 / 16)
    btn.style.setProperty('--angle', `${angle}deg`)
    btn.addEventListener('click', () => {
      if (!sheetUrl) return
      applySpriteStyle(stageSprite, { url: sheetUrl, row: cell.row, frames: 8, version, staticFrame: cell.frame })
    })
    ring.append(btn)
  }
}

/** 图集缺失或尺寸不足时，舞台里给出文字占位，不留一块空底。 */
function showStageUnavailable(body) {
  const holder = body.querySelector('.cp-stage-frame')
  if (!holder) return
  holder.classList.add('is-unavailable')
  if (!holder.querySelector('.cp-stage-empty')) {
    holder.insertAdjacentHTML('beforeend', '<div class="cp-stage-empty pk-empty-state is-compact" role="alert"><span>动画图集未能加载</span></div>')
  }
}

async function sumBytes() {
  try {
    const res = await listInstalledAssets()
    return (res?.entries ?? []).reduce((sum, e) => sum + (Number(e.size) || 0), 0)
  } catch {
    return 0
  }
}

function formatSize(bytes) {
  const n = Number(bytes) || 0
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`
  if (n >= 1024) return `${Math.round(n / 1024)} KB`
  return `${n} B`
}
