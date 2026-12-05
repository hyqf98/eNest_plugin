/**
 * app/color-picker.js — 连接颜色的色轮面板：HSV 圆盘 + 明度滑杆 + 预设色卡 + 十六进制输入
 *
 * 自绘 canvas 而不用 <input type=color>：系统色轮在 mac/win 都是原生弹层，与纸面主题无关且关不掉。
 * 面板 fixed 定位：表单的 .modal-body 是滚动容器，absolute 弹层会被裁掉；坐标按触发器与视口空间计算。
 */
import { $ } from './core.js'
import { normalizeHexColor, hsvToHex, hexToHsv } from '../services/color.js'
import { colorSwatchesHtml } from '../templates/color-picker.js'

let wheelHue = 0, wheelSat = 1, wheelVal = 1, wheelPainted = false
let colorPopBound = false

export function setColorValue(hex) {
  const input = $('f-color')
  if (!input) return
  const norm = normalizeHexColor(hex)
  input.value = hex || norm || ''
  renderColorSwatches()
}

/** 触发器上的当前色预览：色块 + 色值文本（空值显示「未设置」并留虚线空块）。 */
export function renderColorTrigger() {
  const chip = $('f-color-chip'), label = $('f-color-value')
  if (!chip || !label) return
  const cur = normalizeHexColor($('f-color')?.value)
  chip.dataset.empty = cur ? 'false' : 'true'
  chip.style.background = cur || ''
  label.textContent = cur || '未设置'
}

function paintColorWheel() {
  const canvas = $('f-color-wheel')
  if (!canvas) return
  const ctx = canvas.getContext('2d'), size = canvas.width, radius = size / 2 - 1
  ctx.clearRect(0, 0, size, size)
  // 色相环：逐角度扇形填充（1° 步长在小尺寸下已看不出接缝）
  for (let angle = 0; angle < 360; angle++) {
    ctx.beginPath()
    ctx.moveTo(radius + 1, radius + 1)
    ctx.arc(radius + 1, radius + 1, radius, (angle - 0.7) * Math.PI / 180, (angle + 1) * Math.PI / 180)
    ctx.closePath()
    ctx.fillStyle = hsvToHex(angle, 1, wheelVal)
    ctx.fill()
  }
  // 饱和度渐变：中心白 → 边缘透明黑，叠出「越外越纯」的观感
  const gradient = ctx.createRadialGradient(radius + 1, radius + 1, 0, radius + 1, radius + 1, radius)
  gradient.addColorStop(0, 'rgba(255,255,255,1)')
  gradient.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = gradient
  ctx.beginPath(); ctx.arc(radius + 1, radius + 1, radius, 0, Math.PI * 2); ctx.fill()
  // 当前选中点
  if (wheelSat > 0) {
    const rad = wheelHue * Math.PI / 180, dist = wheelSat * radius
    const x = radius + 1 + Math.cos(rad) * dist, y = radius + 1 + Math.sin(rad) * dist
    ctx.beginPath(); ctx.arc(x, y, 6, 0, Math.PI * 2)
    ctx.strokeStyle = wheelVal > 0.6 ? 'rgba(20,20,20,.8)' : 'rgba(255,255,255,.9)'; ctx.lineWidth = 2; ctx.stroke()
  }
  wheelPainted = true
}

export function syncWheelFromValue() {
  const hsv = hexToHsv($('f-color')?.value)
  if (hsv) { wheelHue = hsv.h; wheelSat = hsv.s; wheelVal = Math.max(0.05, hsv.v) }
  const brightness = $('f-color-brightness')
  if (brightness) brightness.value = String(Math.round(wheelVal * 100))
  paintColorWheel()
}

function pickFromWheel(event) {
  const canvas = $('f-color-wheel')
  if (!canvas) return
  const rect = canvas.getBoundingClientRect(), radius = canvas.width / 2 - 1
  const dx = (event.clientX - rect.left) * (canvas.width / rect.width) - (radius + 1)
  const dy = (event.clientY - rect.top) * (canvas.height / rect.height) - (radius + 1)
  const dist = Math.hypot(dx, dy)
  if (dist > radius) return
  wheelHue = (Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360
  wheelSat = Math.min(1, dist / radius)
  setColorValue(hsvToHex(wheelHue, wheelSat, wheelVal))
}

function bindColorWheel() {
  const canvas = $('f-color-wheel')
  if (canvas && !canvas.dataset.bound) {
    canvas.dataset.bound = '1'
    let dragging = false
    canvas.addEventListener('pointerdown', (event) => { dragging = true; canvas.setPointerCapture(event.pointerId); pickFromWheel(event) })
    canvas.addEventListener('pointermove', (event) => { if (dragging) pickFromWheel(event) })
    canvas.addEventListener('pointerup', (event) => { dragging = false; if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId) })
    canvas.addEventListener('pointercancel', () => { dragging = false })
  }
  const brightness = $('f-color-brightness')
  if (brightness && !brightness.dataset.bound) {
    brightness.dataset.bound = '1'
    brightness.addEventListener('input', () => { wheelVal = Math.max(0.05, Number(brightness.value) / 100); paintColorWheel(); if (wheelSat > 0) setColorValue(hsvToHex(wheelHue, wheelSat, wheelVal)) })
  }
}

export function renderColorSwatches() {
  const wrap = $('f-color-swatches')
  if (!wrap) return
  const cur = normalizeHexColor($('f-color')?.value)
  wrap.innerHTML = colorSwatchesHtml(cur)
  wrap.onclick = (ev) => {
    const btn = ev.target.closest('.swatch')
    if (!btn) return
    const next = btn.dataset.color
    const curNow = normalizeHexColor($('f-color')?.value)
    setColorValue(curNow === next ? '' : next)
    syncWheelFromValue()
    renderColorTrigger()
  }
  renderColorTrigger()
}

/** 面板用 fixed 定位，按触发器位置与视口空间计算坐标；下方放不下就上翻 */
function placeColorPop() {
  const pop = $('f-color-pop'), trigger = $('f-color-trigger')
  if (!pop || !trigger || pop.hidden) return
  const rect = trigger.getBoundingClientRect(), margin = 8
  const width = pop.offsetWidth, height = pop.offsetHeight
  const left = Math.max(margin, Math.min(window.innerWidth - width - margin, rect.left))
  // 触发器在视口下半部分时优先上翻：向下会盖住弹框底部的保存/取消按钮。
  const below = window.innerHeight - rect.bottom - margin, above = rect.top - margin
  const up = above >= height || (rect.top > window.innerHeight * 0.55 && above > below)
  const top = up ? Math.max(margin, rect.top - height - 6) : Math.min(window.innerHeight - height - margin, rect.bottom + 6)
  pop.style.left = `${left}px`
  pop.style.top = `${Math.max(margin, top)}px`
  pop.style.maxHeight = `${Math.max(200, window.innerHeight - margin * 2)}px`
}

export function setColorPopOpen(open) {
  const pop = $('f-color-pop'), trigger = $('f-color-trigger')
  if (!pop || !trigger) return
  pop.hidden = !open
  trigger.setAttribute('aria-expanded', String(!!open))
  if (!open) return
  bindColorWheel()
  renderColorSwatches()
  syncWheelFromValue()
  placeColorPop()
}

export function bindColorPop() {
  if (colorPopBound) return
  colorPopBound = true
  $('f-color-trigger')?.addEventListener('click', (ev) => {
    ev.preventDefault()
    setColorPopOpen($('f-color-pop')?.hidden !== false)
  })
  document.addEventListener('pointerdown', (ev) => {
    if ($('f-color-pop')?.hidden !== false) return
    if (ev.target.closest('#f-color-pop,#f-color-trigger')) return
    setColorPopOpen(false)
  })
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && $('f-color-pop')?.hidden === false) { ev.stopPropagation(); setColorPopOpen(false) }
  })
  // 表单滚动或窗口尺寸变化时跟随触发器，避免面板与触发器错位。
  const reposition = () => placeColorPop()
  window.addEventListener('resize', reposition)
  document.querySelector('.modal-body')?.addEventListener('scroll', reposition, { passive: true })
}
