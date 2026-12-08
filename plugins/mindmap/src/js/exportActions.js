/**
 * exportActions.js —— 五种导出格式的生成与落盘
 * 从 App 里分出来：App 只管「用户点了哪种格式」，怎么生成、怎么存放在这里。
 * 图片走 render.mjs（与 MCP 截图共用同一套画法），文本走 outline / freemind。
 * 落盘用 kit 的 saveFile（二进制）与 saveText（文本），都是基础能力，不需要声明权限；
 * 用户在保存框点了取消时不再做任何事。
 */

import { toOutlineText } from './outline.mjs'
import { toFreeMind } from './freemind.mjs'
import { sceneToImage, sceneToSvg } from './render.mjs'

/** 导出用的主题：跟随当前界面的深浅色。 */
export const EXPORT_THEMES = {
  light: { surface: '#ffffff', text: '#292c2e', text2: '#666c70', dark: false },
  dark: { surface: '#17191b', text: '#eef0f3', text2: '#c3c8d0', dark: true },
}

/* 文件名里不能出现的字符，换成下划线。 */
const safeName = name => String(name || '导图').replace(/[\\/:*?"<>|\r\n]+/g, '_').trim().slice(0, 60) || '导图'

const dateStamp = () => {
  const d = new Date()
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`
}

/**
 * 落盘并归一结果。kit.saveText / saveFile 原样返回宿主的结果：
 * 成功是 { ok: true, path }，用户在保存框取消是 null，失败时 Promise 拒绝（向上抛）。
 * 成功时 kit 自己已经弹了「已保存」，这里不再提示。
 */
const settle = (result, kind) => (result?.ok ? { ok: true, format: kind, path: result.path } : { ok: false, canceled: true, format: kind })

/**
 * 执行一次导出。
 * @param kind   'png' | 'svg' | 'markdown' | 'freemind' | 'text'
 * @param doc    当前导图文档
 * @param deps
 *   scene        当前导图的视图模型（图片两种格式要用）
 *   sceneFor     (doc) => scene，导出时重新生成一次，保证用的是最新内容
 *   kit          PluginKit.create() 的实例（saveFile / saveText）
 *   dark         是否深色模式
 *   fontFamily   界面当前字体
 *   scale        图片倍率，默认 2
 *   canvasFactory, pathType   可选：指定用什么造画布（页面里不用传；Node 测试或后台才需要）
 * @returns { ok: boolean, canceled?: boolean, format?: string }  canceled 表示用户在保存框取消
 */
export async function exportAs(kind, doc, deps) {
  const { kit, dark = false, fontFamily, scale = 2, canvasFactory, pathType } = deps
  const name = safeName(doc?.name)
  const stamp = dateStamp()
  const theme = dark ? EXPORT_THEMES.dark : EXPORT_THEMES.light

  if (kind === 'markdown' || kind === 'text' || kind === 'freemind') {
    const content = kind === 'freemind' ? toFreeMind(doc.root) : toOutlineText(doc.root, kind === 'text' ? 'text' : 'headings')
    const ext = kind === 'freemind' ? 'mm' : kind === 'text' ? 'txt' : 'md'
    return settle(await kit.saveText(`${name}-${stamp}.${ext}`, content), kind)
  }

  const scene = deps.sceneFor ? deps.sceneFor(doc) : deps.scene
  if (!scene) return { ok: false, canceled: false, format: kind, error: '没有可导出的内容' }

  if (kind === 'svg') {
    const svg = sceneToSvg(scene, theme, { fontFamily })
    return settle(await kit.saveText(`${name}-${stamp}.svg`, svg), kind)
  }

  // PNG：把场景重画到一个浅色或深色底的位图上。
  const image = await sceneToImage(scene, { theme, fontFamily, scale, pathType: pathType ?? globalThis.Path2D, canvasFactory })
  const result = settle(await kit.saveFile(`${name}-${stamp}.png`, image.dataUrl), kind)
  return result.ok ? { ...result, width: image.width, height: image.height } : result
}

/** 某种格式对应的说明，给提示条用。 */
export const formatLabel = { png: 'PNG 图片', svg: 'SVG 矢量图', markdown: 'Markdown 大纲', freemind: 'FreeMind 文件', text: '纯文本大纲' }
