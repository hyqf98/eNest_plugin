/**
 * 测试用的最小 DOM 环境：linkedom 提供文档，补上组件依赖但 linkedom 没有的几个接口。
 * 只在测试脚本里用，不进插件代码。目的就是在 Node 里真正挂载 React 并跑副作用，
 * 抓出「静态检查全过、一挂载就抛错」的问题（例如 Radix 组件缺 Provider）。
 */
import * as linkedom from 'linkedom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'

export async function setupDom({ width = 1200, height = 800 } = {}) {
  const { window, document, navigator, MutationObserver } = linkedom.parseHTML(
    '<!doctype html><html><head></head><body><div id="root"></div></body></html>',
  )
  // 布局测量：linkedom 不做排版，所有盒子都给 0。需要真实尺寸的测试再单独桩。
  window.innerWidth = width
  window.innerHeight = height
  window.requestAnimationFrame = callback => setTimeout(() => callback(Date.now()), 0)
  window.cancelAnimationFrame = clearTimeout
  window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })
  window.getComputedStyle = element => ({
    getPropertyValue: () => '',
    fontSize: '13px', lineHeight: '19.5px', fontFamily: 'sans-serif', color: '', display: 'block', visibility: 'visible',
  })
  window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
  window.DOMRect = class { constructor(x = 0, y = 0, w = 0, h = 0) { this.x = x; this.y = y; this.width = w; this.height = h; this.top = y; this.left = x; this.right = x + w; this.bottom = y + h } }
  // linkedom 不做排版：给一个可控的盒子尺寸，画布据此计算视口。
  window.Element.prototype.getBoundingClientRect = function () { return new window.DOMRect(0, 0, width, height) }
  window.Element.prototype.setPointerCapture = () => {}
  window.Element.prototype.releasePointerCapture = () => {}
  window.Element.prototype.scrollIntoView = () => {}
  // linkedom 的输入框没有选区：给一个只记录范围的空实现。
  window.HTMLInputElement.prototype.setSelectionRange = function (start, end) { this.selectionStart = start; this.selectionEnd = end }
  window.HTMLTextAreaElement.prototype.setSelectionRange = function (start, end) { this.selectionStart = start; this.selectionEnd = end }

  // Radix 的 FocusScope 打开对话框时用 createTreeWalker 找可聚焦元素，需要这几个全局常量。
  const NodeFilter = { SHOW_ELEMENT: 1, SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_SKIP: 3, FILTER_REJECT: 2 }
  // Radix 的组件会用到各种 DOM 构造器（HTMLFormElement、HTMLInputElement…）做类型判断。
  // linkedom 都导出了，一次全部挂到全局，免得每遇到一个缺一个。
  const expose = {
    window, document, navigator, MutationObserver, NodeFilter,
    innerWidth: width, innerHeight: height,
    getComputedStyle: window.getComputedStyle.bind(window),
    requestAnimationFrame: window.requestAnimationFrame.bind(window),
    cancelAnimationFrame: window.cancelAnimationFrame.bind(window),
    ResizeObserver: window.ResizeObserver, DOMRect: window.DOMRect,
  }
  for (const name of Object.keys(linkedom)) {
    // 只要构造器（函数），不要 parseHTML / booleanAttributes 这类工具与常量。
    if (typeof linkedom[name] === 'function' && !expose[name]) expose[name] = linkedom[name]
  }
  // DocumentFragment 在 linkedom 里是门面类，直接 new 或子类化都会抛「Illegal constructor」
  // （它在构造器内部检查 new.target），只能从文档上创建。
  // Radix 的 Select 挂载时会 new DocumentFragment()，所以给一个「构造即从文档取片段」的替身：
  // 构造函数显式返回对象时，new 的结果就是这个对象。
  expose.DocumentFragment = function DocumentFragment() { return document.createDocumentFragment() }
  for (const [key, value] of Object.entries(expose)) {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true })
  }
  globalThis.IS_REACT_ACT_ENVIRONMENT = true

  const host = document.getElementById('root')
  const root = createRoot(host)
  const errors = []
  // React 把渲染期间的错误通过 reportError / console.error 往外抛，收集起来由测试断言。
  const originalError = console.error
  console.error = (...args) => { errors.push(args.map(a => (a && a.stack) || String(a)).join(' ')); originalError(...args) }
  window.addEventListener('error', event => errors.push(event.error?.stack || event.message || 'window error'))

  const render = async (element, props) => {
    await act(async () => { root.render(React.createElement(element, props)) })
  }
  const click = async element => {
    if (!element) throw new Error('要点击的元素不存在')
    await act(async () => { element.click() })
  }
  const type = async (element, value) => {
    // React 只在「节点当前值」和它挂在节点上的 _valueTracker 记的值不同时，
    // 才把 input 事件当成 onChange。在 linkedom 里给 value 赋值会连带更新追踪器，
    // 所以要反过来：先改值，再把追踪器设成一个不同的值，然后派发事件。
    element.value = value
    element._valueTracker?.setValue('\u0000')
    element.dispatchEvent(new window.Event('input', { bubbles: true }))
    await act(async () => {})
  }
  const unmount = async () => { await act(async () => { root.unmount() }) }

  return { window, document, host, root, render, click, type, unmount, errors, act, width, height }
}
