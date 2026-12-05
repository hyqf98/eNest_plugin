#!/usr/bin/env node
/**
 * 从 peiseka.com 抓取可离线发布的色卡数据，写成 src/data/*.json。
 *
 * 这是**手动重跑**的维护脚本，不进构建链：站点改版后重新执行它并检查条数，
 * 运行时不访问网络取这几类数据。抓取目标只包含静态渲染的页面；
 * 「配色大全」的三千多张卡改版风险高，留在插件里按需联网获取。
 *
 * 用法：node scripts/generate-color-data.mjs [--check]
 *   --check  只比对现有文件与重新抓取的结果，不落盘；不一致时以非零码退出。
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const BASE = 'https://peiseka.com'
const OUTPUT_DIR = new URL('../src/data/', import.meta.url)

/** 抓取策略：单页整表，失败重试一次。来源页面与解析器一一对应。 */
const SOURCES = [
  {
    file: 'classic.json', source: 'classic', label: '经典配色',
    url: '/jingdianpeise.html', parse: parseClassic
  },
  {
    file: 'gradients.json', source: 'gradients', label: '渐变色卡',
    url: '/jianbianse.html', parse: parseGradients
  },
  {
    file: 'trad-cn.json', source: 'trad-cn', label: '中国传统色',
    url: '/zhongguochuantongse.html', parse: html => parseTraditional(html, 'cn')
  },
  {
    file: 'trad-jp.json', source: 'trad-jp', label: '日本传统色',
    url: '/ribenchuantongse.html', parse: html => parseTraditional(html, 'jp')
  },
  {
    file: 'brands.json', source: 'brands', label: '品牌配色',
    url: '/pinpaipeise.html', parse: parseBrands, chunk: 200
  }
]

async function grab(path, attempt = 0) {
  try {
    const response = await fetch(BASE + path, {
      headers: { 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36' },
      signal: AbortSignal.timeout(30_000)
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    return await response.text()
  } catch (error) {
    if (attempt >= 1) throw new Error(`${path} 抓取失败：${error.message}`)
    return grab(path, attempt + 1)
  }
}

/* ———— 解析器：正则只认站点当前结构，改版后这里最先失效 ———— */

/** 经典配色：<div id="17949"><div class="palette-colors"><div class="color" style="background: #08ffc8"> */
function parseClassic(html) {
  const items = []
  const colorRe = /<div class="color[^"]*"[^>]*style="background:\s*(#[0-9a-fA-F]{3,8})"/g
  // 按“带数字 id 的卡片容器”切段：每段里的 .color 色块都属于同一张卡。
  const segments = html.split(/<div class="col-md-\d+ mt30" id="(\d+)">/)
  for (let index = 1; index < segments.length; index += 2) {
    const no = segments[index]
    const body = segments[index + 1] ?? ''
    const colors = [...body.matchAll(colorRe)].map(color => normalizeHex(color[1]))
    // 源站只给编号没有色名。名称只留编号：分类名由 categoryLabel 承载，
    // 写进名称会在一百多像素宽的卡片上被截成「经典配色 No.179…」，编号反而看不到。
    if (colors.length >= 2) items.push({ id: `classic-${no}`, name: `No.${no}`, colors, no: Number(no) })
  }
  return { source: 'classic', kind: 'palette', items }
}

/** 渐变色卡：<div class="item" style="background: linear-gradient(...)"><p class="code">…</p><p class="name">Grade Grey</p> */
function parseGradients(html) {
  const items = []
  const re = /<div class="item"\s+style="(background:\s*linear-gradient\([^"]+?\))\s*;?\s*"[^>]*>([\s\S]*?)<\/div>/g
  for (const match of html.matchAll(re)) {
    const [, gradient, body] = match
    const name = text(matchIn(body, /<p class="name">([\s\S]*?)<\/p>/))
    const colors = [...gradient.matchAll(/rgb\((\d{1,3}),\s*(\d{1,3}),\s*(\d{1,3})\)/g)]
      .map(rgb => hsvToHex(Number(rgb[1]), Number(rgb[2]), Number(rgb[3])))
    if (!name || colors.length < 2) continue
    items.push({ id: `gradient-${slug(name)}`, name, colors, gradient: gradient.replace(/\s+/g, ' ').trim() })
  }
  return { source: 'gradients', kind: 'gradient', items }
}

/**
 * 传统色（中国 / 日本共用结构）：<div class="item c333|cfff" style="background:#fff"><h3>精白</h3><p>#fff</p>
 *  类名只决定文字深浅：c333 用于浅底，cfff 用于深底，解析时都要接受。
 *  两个分类存在同名同色条目（精白、绯红等），所以 ID 必须带分类前缀，
 *  否则「全部」把它们拼在一起时会出现重复 key，React 列表会渲染出多余节点。
 */
function parseTraditional(html, prefix) {
  const items = []
  const re = /<div class="item c(?:333|fff)" style="background:\s*(#[0-9a-fA-F]{3,8})[^"]*">\s*<h3>([\s\S]*?)<\/h3>\s*<p>([\s\S]*?)<\/p>/g
  for (const match of html.matchAll(re)) {
    const [, bg, name, value] = match
    const color = normalizeHex(/^#[0-9a-fA-F]{3,8}$/.test(value.trim()) ? value.trim() : bg)
    const label = text(name)
    if (!label) continue
    items.push({ id: `${prefix}-${color.slice(1, 7)}`, name: label, colors: [color] })
  }
  return { source: 'traditional', kind: 'solid', items }
}

/** 品牌配色：<article class="brand"><h1 class="brand-title">Adobe</h1><button class="color" data-clipboard-text="ff0000"> */
function parseBrands(html) {
  const items = []
  const re = /<article class="brand"[^>]*>([\s\S]*?)<\/article>/g
  for (const match of html.matchAll(re)) {
    const body = match[1]
    const name = text(matchIn(body, /<h1[^>]*class="brand-title[^"]*"[^>]*>([\s\S]*?)<\/h1>/))
    const colors = [...body.matchAll(/data-clipboard-text="([0-9a-fA-F]{3,8})"/g)]
      .map(color => normalizeHex(`#${color[1]}`))
    if (!name || !colors.length) continue
    items.push({ id: `brand-${slug(name)}`, name, colors })
  }
  return { source: 'brands', kind: 'palette', items }
}

/* ———— 小工具 ———— */

function matchIn(text, re) { return text.match(re)?.[1] ?? '' }

function text(value) {
  return value
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
}

function normalizeHex(value) {
  const raw = value.trim().toLowerCase()
  if (/^#[0-9a-f]{3}$/.test(raw)) return `#${raw[1]}${raw[1]}${raw[2]}${raw[2]}${raw[3]}${raw[3]}`
  if (/^#[0-9a-f]{6}$/.test(raw)) return raw
  if (/^#[0-9a-f]{8}$/.test(raw)) return raw.slice(0, 7)
  return raw
}

function hsvToHex(r, g, b) {
  const clamp = value => Math.max(0, Math.min(255, Math.round(value)))
  return `#${[r, g, b].map(channel => clamp(channel).toString(16).padStart(2, '0')).join('')}`
}

/** 稳定的 ASCII 标识：保留字母数字，中文名用 Unicode 码点编码，避免重跑时漂移。 */
function slug(name) {
  const ascii = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  if (ascii) return ascii
  return [...name].map(char => char.codePointAt(0).toString(16)).join('-')
}

function serialize({ source, kind, label, items }) {
  return JSON.stringify({
    source,
    label,
    kind,
    fetchedAt: FETCHED_AT,
    count: items.length,
    items: uniqueIds(items)
  }, null, 0) + '\n'
}

/** 去掉 fetchedAt 行用于内容比较；其余字段逐字节一致才算“无变化”。 */
function withoutFetchDate(text) {
  return text.replace(/"fetchedAt":"[^"]*",?/, '')
}

/**
 * 站点里存在同名同色的条目（传统色重名、品牌重复收录），按源页顺序生成稳定后缀。
 * ID 是收藏与 MCP 的唯一键，不能依赖数组下标，所以只对重复项追加序号。
 * 注意 base 必须先用原 ID 统计：若直接用上一轮改写后的 id，第三次同名时又会撞回 base。
 */
function uniqueIds(items) {
  const seen = new Set()
  const used = new Set()
  return items.map(item => {
    let id = item.id
    if (seen.has(item.id) || used.has(id)) {
      let suffix = 2
      while (used.has(`${item.id}-${suffix}`)) suffix += 1
      id = `${item.id}-${suffix}`
    }
    seen.add(item.id)
    used.add(id)
    return id === item.id ? item : { ...item, id }
  })
}

/* ———— 主流程 ———— */

const args = process.argv.slice(2)
if (args.some(arg => arg !== '--check')) throw new Error('用法：node scripts/generate-color-data.mjs [--check]')
const check = args.includes('--check')
const FETCHED_AT = new Date().toISOString().slice(0, 10)

const stale = []
for (const spec of SOURCES) {
  const html = await grab(spec.url)
  const parsed = spec.parse(html)
  if (!parsed.items.length) throw new Error(`${spec.label}：解析结果为空，站点结构可能已改版`)
  const content = serialize({ ...parsed, label: spec.label })
  const target = resolve(fileURLToPath(OUTPUT_DIR), spec.file)
  const current = existsSync(target) ? readFileSync(target, 'utf8') : undefined
  // fetchedAt 只是抓取日期，不参与比较：否则跨天重跑会让所有文件都“有变化”。
  const sameAsCurrent = current !== undefined && withoutFetchDate(current) === withoutFetchDate(content)
  if (sameAsCurrent) {
    console.log(`${spec.file}: ${parsed.items.length} 条，无变化`)
    continue
  }
  if (check) {
    stale.push(spec.file)
    console.log(`${spec.file}: 需要重新生成（本次解析 ${parsed.items.length} 条）`)
    continue
  }
  writeFileSync(target, content)
  console.log(`${spec.file}: 写入 ${parsed.items.length} 条`)
}
if (check && stale.length) throw new Error(`色卡数据已过期：${stale.join(', ')}`)
