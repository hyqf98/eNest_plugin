/**
 * 整页挂载的思维导图插件：把 entry.js 之外的整棵组件树在 linkedom 里挂起来。
 * 桩掉宿主接口：window.PluginKit（create / openMenu / useAppearanceLayout）、
 * enest.storage（内存版，模拟真实的 get / commit）、enest.localFiles。
 * 目的是抓接线错误：回调名对不上、状态没传到位、挂载时抛错。
 */
import { setupDom } from './dom-env.mjs'
import { compileJsx } from './compile-jsx.mjs'

const ROOT = new URL('../', import.meta.url)

/** 内存版存储：不存在的键 get 返回 null；commit 原子写入。 */
export function memoryStorage(seed = {}) {
  const data = structuredClone(seed)
  const commits = []
  return {
    data, commits,
    async get(key) { return key in data ? structuredClone(data[key]) : null },
    async set(key, value) { data[key] = structuredClone(value); return true },
    async remove(key) { delete data[key]; return true },
    async flush() { return { commitId: 'f', committedAt: 1, committedKeys: 0 } },
    async commit(operations) {
      commits.push(structuredClone(operations))
      for (const op of operations) { if (op.op === 'set') data[op.key] = structuredClone(op.value); else delete data[op.key] }
      return { commitId: 'c' + commits.length, committedAt: Date.now(), committedKeys: operations.length }
    },
  }
}

/**
 * @param storage  内存版存储
 * @param options  { toasts: [] }  收集提示条
 */
export async function mountApp(storage, { width = 1200, height = 800 } = {}) {
  const env = await setupDom({ width, height })
  // linkedom 造出来的 canvas 没有 2D 上下文；量宽要用真的画布，这里注入 @napi-rs/canvas 的。
  const { createCanvas, Path2D } = await import('@napi-rs/canvas')
  globalThis.Path2D = Path2D
  env.window.Path2D = Path2D
  env.document.createElement = new Proxy(env.document.createElement, {
    apply(target, thisArg, args) {
      if (args[0] === 'canvas') return createCanvas(300, 150)
      return Reflect.apply(target, thisArg, args)
    },
  })
  const { resetFontCache } = await import('../src/js/measure.mjs')
  resetFontCache({ context: createCanvas(8, 8).getContext('2d'), root: null })
  const toasts = []
  const menus = []
  const registeredMcp = []
  const appearanceListeners = new Set()

  // —— 宿主桥（window.enest）——
  const host = {
    storage,
    localFiles: { pick: async () => [], read: async () => { throw new Error('测试里不读文件') } },
    getLaunchMode: () => 'shell',
    mcp: { registerHandlers: async handlers => { registeredMcp.push(handlers) }, isRegistered: () => false },
    theme: { getAppearance: async () => null, onAppearanceChange: () => () => {} },
    onDestroy: () => () => {},
    onBeforeClose: () => () => {}, onBeforeSuspend: () => () => {},
    onModeChange: () => () => {}, onEnter: () => () => {},
  }
  env.window.enest = host
  Object.defineProperty(globalThis, 'enest', { value: host, configurable: true, writable: true })
  env.window.navigator.platform = 'MacIntel'
  Object.defineProperty(globalThis, 'navigator', { value: env.window.navigator, configurable: true, writable: true })

  // —— PluginKit：只桩思维导图用到的几个方法 ——
  // 真的 kit 在加载时会把 window.PluginKit 换成自己，所以桩要定义成「取值时返回」的属性：
  // 即使模块导入触发了真 kit 的初始化，组件拿到的仍是这里的桩。
  const PluginKit = {
    // create 返回的 kit：数据层靠它拿 storage 与报错，界面靠它弹提示。
    create: () => ({ api: host, mode: 'shell', toast: (message, type) => toasts.push({ message, type }), settings: {} }),
    openMenu: (source, items) => { menus.push({ source, items }); return env.document.createElement('div') },
    useAppearanceLayout: () => ({
      onChange: listener => { appearanceListeners.add(listener); return () => appearanceListeners.delete(listener) },
      destroy() {},
    }),
    escape: value => String(value ?? ''),
  }
  for (const target of [env.window, globalThis]) {
    Object.defineProperty(target, 'PluginKit', { get: () => PluginKit, configurable: true })
  }
  // 真 kit 的 appearance 适配器要读 location.search；给个空查询串。
  if (typeof env.window.location === 'object' && env.window.location) env.window.location.search = ''
  Object.defineProperty(globalThis, 'location', { value: { search: '', href: 'http://127.0.0.1:5231/', pathname: '/' }, configurable: true, writable: true })

  // —— 编译并加载：整棵组件树 ——
  // appearance.js 在模块顶层就调用真的 useAppearanceLayout（会读 location、动 document）。
  // 测试里用一个替身模块顶替它：App 只需要它导出的 appearance.onChange。
  const stub = "export const appearance = { onChange(listener) { globalThis.__mmAppearanceListeners ??= new Set(); globalThis.__mmAppearanceListeners.add(listener); return () => globalThis.__mmAppearanceListeners.delete(listener) }, destroy() {} }\n"
  const { writeFileSync } = await import('node:fs')
  writeFileSync(new URL('src/appearance.tmp-app.mjs', ROOT), stub)
  globalThis.__tmpExtra_app = ['src/appearance.tmp-app.mjs']
  const compiled = await compileJsx(ROOT, [
    'src/jsx/icons.jsx',
    'src/jsx/MindMapSvg.jsx',
    'src/jsx/MindMapCanvas.jsx',
    'src/jsx/OutlinePanel.jsx',
    'src/jsx/InspectorPanel.jsx',
    'src/jsx/NodeEditor.jsx',
    'src/jsx/SearchBar.jsx',
    'src/jsx/Dialogs.jsx',
    'src/ui/index.jsx',
    'src/jsx/App.jsx',
  ], 'app', { '../appearance.js': '../appearance.tmp-app.mjs' })
  // 入口里的样式导入与 appearance 登记：appearance 模块会真的调 useAppearanceLayout，桩已就位。
  const { App } = await compiled.load('src/jsx/App.jsx')
  const React = (await import('react')).default
  await env.render(App)

  /**
   * 派发一次按键。keydown 从 target 冒泡到 window：
   * 编辑框有自己的 onKeyDown（React 委托在根容器上），所以作用在输入框上的按键
   * 要从那个元素派发，才走的是用户真实按下时的路径。默认目标是画布。
   */
  const press = async (key, over = {}, target = null) => {
    const event = new env.window.Event('keydown', { bubbles: true, cancelable: true })
    for (const [name, value] of Object.entries({ key, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, isComposing: false, ...over })) {
      Object.defineProperty(event, name, { value })
    }
    const el = target || q('.mm-canvas') || env.document.body
    await env.act(async () => { el.dispatchEvent(event) })
  }
  const q = selector => env.document.querySelector(selector)
  const qa = selector => [...env.document.querySelectorAll(selector)]

  /** 等防抖的场景重算落定。 */
  const settle = async (ms = 90) => { await env.act(async () => { await new Promise(resolve => setTimeout(resolve, ms)) }) }
  const nodeTexts = () => qa('.mm-node').map(el => el.textContent.replace(/\s+/g, '').replace(/\u00a0/g, ''))
  const outlineTexts = () => qa('.mm-outline-item .mm-outline-text').map(el => el.textContent)
  /** 选中的节点文字（选中框画在场景节点上，从大纲里的高亮行读更直接）。 */
  const selectedText = () => q('.mm-outline-item.is-active .mm-outline-text')?.textContent ?? null
  const pushAppearance = async () => { await env.act(async () => { for (const listener of globalThis.__mmAppearanceListeners || []) listener({}) }) }

  return { ...env, toasts, menus, registeredMcp, press, settle, q, qa, nodeTexts, outlineTexts, selectedText, pushAppearance, storage, React, bridge: host }
}
