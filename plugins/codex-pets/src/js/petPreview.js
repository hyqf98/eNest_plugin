// 海报按可见区域载入，完整动作图集只在用户停留或主动放大时请求。
import { pkIcon } from '@enest/plugin-kit/icons'
import { fetchImageBlob } from './netbin.js'
import { applySpriteStyle, detailTabs, galleryCardState } from './sprite.js'
import { SPRITE_CELL_W, SPRITE_ATLAS_COLUMNS, spriteSheetHeight } from './config.js'

function animationAllowed(card) {
  return !card.closest('[data-animate-previews="false"]') && !matchMedia('(prefers-reduced-motion: reduce)').matches
}

async function loadSheet(pet) {
  const url = await fetchImageBlob('spritesheet', pet.spritesheetUrl)
  const probe = new Image()
  probe.src = url
  await probe.decode()
  if (probe.naturalWidth !== SPRITE_CELL_W * SPRITE_ATLAS_COLUMNS || probe.naturalHeight !== spriteSheetHeight(pet.spriteVersionNumber)) return null
  return url
}

export function bindPetPreview(card, pet) {
  const stage = card.querySelector('.cp-card-stage')
  const poster = stage.querySelector('.cp-card-poster')
  const layer = stage.querySelector('.cp-card-sprite')
  if (!poster.hasAttribute('data-poster') && pet.posterUrl) {
    void fetchImageBlob('poster', pet.posterUrl).then(url => {
      if (!card.isConnected) return
      poster.src = url
      poster.classList.add('is-loaded')
    }).catch(() => poster.classList.add('is-error'))
  }
  const zoom = document.createElement('button')
  zoom.type = 'button'
  zoom.className = 'cp-enlarge'
  zoom.title = '放大预览'
  zoom.setAttribute('aria-label', '放大预览 ' + pet.displayName)
  zoom.setAttribute('aria-haspopup', 'dialog')
  zoom.innerHTML = pkIcon('expand', 16)
  stage.append(zoom)

  let timer
  let generation = 0
  const stop = () => {
    clearTimeout(timer)
    generation++
    layer.classList.remove('is-playing')
    layer.replaceChildren()
  }
  const play = () => {
    stop()
    if (!animationAllowed(card) || !pet.spritesheetUrl) return
    const intent = generation
    timer = setTimeout(async () => {
      if (!card.isConnected || document.hidden) return
      try {
        const url = await loadSheet(pet)
        if (!url || intent !== generation || !card.isConnected || !animationAllowed(card)) return
        const sprite = document.createElement('div')
        sprite.className = 'sprite'
        const { row, frames } = galleryCardState(pet)
        applySpriteStyle(sprite, { url, row, frames, version: pet.spriteVersionNumber })
        layer.replaceChildren(sprite)
        layer.classList.add('is-playing')
      } catch { /* 图集暂不可用时继续展示海报。 */ }
    }, 200)
  }
  stage.addEventListener('pointerenter', play)
  stage.addEventListener('pointerleave', stop)
  zoom.addEventListener('focus', play)
  zoom.addEventListener('blur', stop)
  zoom.addEventListener('click', () => {
    stop()
    showPreview(card, pet, poster)
  })
}

function showPreview(card, pet, poster) {
  const dialog = document.createElement('dialog')
  dialog.className = 'cp-pet-preview'
  dialog.setAttribute('aria-label', pet.displayName)
  dialog.innerHTML =
    '<header><strong></strong><button type="button" class="cp-btn ghost" autofocus aria-label="关闭预览">' + pkIcon('close', 18) + '</button></header>' +
    '<div class="cp-preview-stage"><img alt="" /></div>' +
    '<div class="cp-preview-actions" role="group" aria-label="动作预览" hidden></div>'
  dialog.querySelector('strong').textContent = pet.displayName
  const image = dialog.querySelector('img')
  if (poster.src) image.src = poster.src
  else if (pet.posterUrl) {
    void fetchImageBlob('poster', pet.posterUrl).then(url => { if (dialog.open) image.src = url }).catch(() => {})
  }
  image.alt = pet.displayName
  dialog.querySelector('button').onclick = () => dialog.close()
  dialog.addEventListener('close', () => dialog.remove(), { once: true })
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close() })
  card.closest('.cp-route').append(dialog)
  dialog.showModal()
  if (!animationAllowed(card) || !pet.spritesheetUrl) return
  void loadSheet(pet).then(url => {
    if (!url || !dialog.isConnected || !dialog.open || !animationAllowed(card)) return
    const sprite = document.createElement('div')
    sprite.className = 'sprite'
    image.replaceWith(sprite)
    const actions = dialog.querySelector('.cp-preview-actions')
    const states = detailTabs(pet.spriteVersionNumber).slice(0, 9)
    const choose = item => {
      applySpriteStyle(sprite, { url, row: item.row, frames: item.frames, version: pet.spriteVersionNumber })
      for (const button of actions.children) button.setAttribute('aria-pressed', String(button.dataset.state === item.id))
    }
    for (const item of states) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'cp-tag'
      button.dataset.state = item.id
      button.textContent = item.label
      button.onclick = () => choose(item)
      actions.append(button)
    }
    choose(states[0])
    actions.hidden = false
  }).catch(() => { /* 保留能放大的原始海报。 */ })
}
