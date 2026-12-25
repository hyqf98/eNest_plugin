/**
 * 翻译：把 SKILL.md 切成块，每块单独翻，结果缓存。
 * 切块翻译是为了让译文和原文结构一一对应（标题对标题、列表对列表、表格对表格），
 * 左右对照时格式才能保持一样。代码块和开头的信息头不翻。
 * 两种接口：free（谷歌免费接口，失败降级 MyMemory，不需要密钥）；llm（OpenAI 兼容的国内大模型，需要接口地址和密钥）。
 * 网络全部走宿主 hostFetch。密钥只经宿主 secret.resolve 解析，不落日志。
 */
import { hostFetchText, logMessage, storageGet, storageSet } from './runtime.ts'

export type BlockKind = 'frontmatter' | 'heading' | 'paragraph' | 'list' | 'code' | 'table' | 'quote' | 'other'
export interface Block { kind: BlockKind; text: string; translatable: boolean }

const BLOCK_MAX = 4000
const CONCURRENCY = 3
const CACHE_VERSION = 2

/** 把 Markdown 切成块。每块是一段可以独立翻译的完整单元。 */
export function splitBlocks(markdown: string): Block[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  const blocks: Block[] = []
  let i = 0
  const push = (kind: BlockKind, text: string, translatable = true) => { if (text.trim()) blocks.push({ kind, text, translatable }) }
  if (lines[0] === '---') {
    const end = lines.indexOf('---', 1)
    if (end > 0) { push('frontmatter', lines.slice(0, end + 1).join('\n'), false); i = end + 1 }
  }
  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) { i++; continue }
    if (/^```|^~~~/.test(line)) {
      const fence = line.match(/^(```|~~~)/)![1]
      let j = i + 1
      while (j < lines.length && !lines[j].startsWith(fence)) j++
      push('code', lines.slice(i, Math.min(j + 1, lines.length)).join('\n'), false)
      i = j + 1
      continue
    }
    if (/^#{1,6}\s/.test(line)) { push('heading', line); i++; continue }
    if (/^>\s?/.test(line)) {
      let j = i
      while (j < lines.length && /^>\s?/.test(lines[j])) j++
      push('quote', lines.slice(i, j).join('\n')); i = j; continue
    }
    if (/^\|.*\|\s*$/.test(line)) {
      let j = i
      while (j < lines.length && /^\|.*\|\s*$/.test(lines[j])) j++
      push('table', lines.slice(i, j).join('\n')); i = j; continue
    }
    if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
      let j = i
      while (j < lines.length && (/^\s*([-*+]|\d+[.)])\s+/.test(lines[j]) || /^\s{2,}\S/.test(lines[j]))) j++
      push('list', lines.slice(i, j).join('\n')); i = j; continue
    }
    if (/^(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { push('other', line, false); i++; continue }
    let j = i
    while (j < lines.length && lines[j].trim() && !/^(#{1,6}\s|```|~~~|>\s?|\||\s*([-*+]|\d+[.)])\s)/.test(lines[j])) j++
    push('paragraph', lines.slice(i, j).join('\n')); i = j
  }
  return blocks
}

/* ---------------- 免费：谷歌 / MyMemory ---------------- */

const GOOGLE = 'https://translate.googleapis.com/translate_a/single?client=gtx&dt=t&sl=auto&tl={tl}&q='
// MyMemory 不接受 auto 作为源语言，必须写明。技能绝大多数是英文写的，源语言定 en。
const MYMEMORY = 'https://api.mymemory.translated.net/get?q={q}&langpair=en|{tl}'

function googleLang(targetLang: string): string {
  const m = /^([a-z]{2})/i.exec(targetLang)
  return m ? m[1].toLowerCase() : 'zh'
}

/**
 * 校验译文是不是目标语言。免费接口不可信：实测 MyMemory 会把警告文本、甚至别的语言当译文返回。
 * 目标是中文却一个汉字都没有，就当失败，绝不让垃圾上屏。
 */
function looksLikeTarget(text: string, tl: string): boolean {
  const scripts: Record<string, RegExp> = {
    zh: /[\u4e00-\u9fff]/, ja: /[\u3040-\u30ff\u4e00-\u9fff]/, ko: /[\uac00-\ud7af]/,
    ru: /[\u0400-\u04ff]/, ar: /[\u0600-\u06ff]/, th: /[\u0e00-\u0e7f]/, he: /[\u0590-\u05ff]/,
  }
  const re = scripts[tl]
  // 拉丁字母的语言（en、fr、de、es 等）没有可靠的判据，不校验
  if (!re) return true
  return re.test(text)
}

function assertTargetLanguage(text: string, tl: string, engine: string): void {
  if (!looksLikeTarget(text, tl)) throw new Error(`${engine} 返回的不是目标语言`)
}

async function googleTranslate(text: string, tl: string): Promise<string> {
  const url = GOOGLE.replace('{tl}', tl) + encodeURIComponent(text.slice(0, 4500))
  const { status, text: body } = await hostFetchText(url, { headers: { Accept: 'application/json' } })
  // 谷歌限流时返回 302 跳到验证码页，宿主的网络通道会跟随重定向，最终拿到的是 HTML
  if (status !== 200) throw new Error(`谷歌翻译 HTTP ${status}`)
  if (!body.trim().startsWith('[')) throw new Error('谷歌翻译返回了验证码页（本机 IP 被限流）')
  const arr = JSON.parse(body)
  const parts = Array.isArray(arr?.[0]) ? arr[0] : []
  const out = parts.map((p: unknown) => Array.isArray(p) ? String(p[0] ?? '') : '').join('')
  if (!out.trim()) throw new Error('谷歌翻译返回空')
  assertTargetLanguage(out, tl, '谷歌翻译')
  return out
}

async function mymemoryTranslate(text: string, tl: string): Promise<string> {
  const url = MYMEMORY.replace('{tl}', tl).replace('{q}', encodeURIComponent(text.slice(0, 480)))
  const { status, text: body } = await hostFetchText(url)
  if (status !== 200) throw new Error(`MyMemory HTTP ${status}`)
  const data = JSON.parse(body)?.responseData
  const out = typeof data?.translatedText === 'string' ? data.translatedText : ''
  // 每日免费额度用完后它不报错，而是把一段警告当译文返回。必须识别出来，否则会把警告当中文显示
  if (/MYMEMORY WARNING/i.test(out)) throw new Error('MyMemory 今日免费额度已用完')
  if (!out.trim()) throw new Error('MyMemory 返回空')
  assertTargetLanguage(out, tl, 'MyMemory')
  return out
}

/* ---------------- 国内大模型（OpenAI 兼容） ---------------- */

export interface LlmConfig { endpoint: string; secret: string; model: string }

async function llmTranslate(text: string, targetLang: string, cfg: LlmConfig): Promise<string> {
  const langName: Record<string, string> = { zh: '简体中文', en: '英语', ja: '日语', ko: '韩语', fr: '法语', de: '德语', es: '西班牙语' }
  const name = langName[/^([a-z]{2})/i.exec(targetLang)?.[1]?.toLowerCase() ?? ''] ?? targetLang
  const system = `你是一个 Markdown 翻译器。把用户给的 Markdown 片段翻译成${name}。严格保留结构：标题还是标题、列表项数量不变、表格行列数不变、行内代码和链接原样保留、不增删内容。只输出译文，不要解释。`
  const url = cfg.endpoint.replace(/\/+$/, '') + '/chat/completions'
  const { status, text: body } = await hostFetchText(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.secret}` },
    body: JSON.stringify({ model: cfg.model, temperature: 0, messages: [{ role: 'system', content: system }, { role: 'user', content: text }] }),
    timeoutMs: 60_000,
  })
  if (status !== 200) throw new Error(`大模型接口 HTTP ${status}`)
  const out = JSON.parse(body)?.choices?.[0]?.message?.content
  if (typeof out !== 'string' || !out.trim()) throw new Error('大模型返回空')
  return out.trim()
}

/* ---------------- 对外 ---------------- */

export interface TranslateOptions {
  engine: 'free' | 'llm'
  targetLang: string
  llm?: LlmConfig
}

async function translateOne(text: string, opt: TranslateOptions): Promise<string> {
  const clean = text.trim()
  if (!clean) return ''
  if (clean.length > BLOCK_MAX) return clean   // 太长的块不翻，原样返回
  if (opt.engine === 'llm' && opt.llm) return llmTranslate(clean, opt.targetLang, opt.llm)
  // 免费：先谷歌，失败降级 MyMemory。两个都可能因为限流、配额或返回垃圾而失败，都失败就抛出去让这块标失败
  const tl = googleLang(opt.targetLang)
  const lineCount = (s: string) => s.split('\n').length
  const tryOne = async (fn: () => Promise<string>): Promise<string> => {
    const out = await fn()
    // 对照排版要求译文和原文结构一致：行数变了（免费接口常把多行压成一行）就当失败
    if (lineCount(out) !== lineCount(clean)) throw new Error('译文行数和原文不一致')
    return out
  }
  try { return await tryOne(() => googleTranslate(clean, tl)) }
  catch (googleError) {
    logMessage('warn', 'skill-manager', `谷歌翻译失败，降级 MyMemory：${(googleError as Error).message}`)
    try { return await tryOne(() => mymemoryTranslate(clean, tl)) }
    catch (myMemoryError) {
      throw new Error(`免费接口都不可用（${(myMemoryError as Error).message}），请在设置里切换国内大模型`)
    }
  }
}

/** 缓存键：引擎 + 目标语言 + 原文。原文不变就直接用缓存。大模型的缓存键带上模型名，换模型不命中旧缓存。 */
function cacheKey(text: string, opt: TranslateOptions): string {
  const llmPart = opt.engine === 'llm' && opt.llm ? `.${opt.llm.model}` : ''
  return `tr.${CACHE_VERSION}.${opt.engine}${llmPart}.${opt.targetLang}.${hash(text)}`
}
function hash(s: string): string {
  let h = 5381
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0
  return (h >>> 0).toString(36) + '.' + s.length.toString(36)
}

/**
 * 翻译一篇 Markdown，返回和原文块一一对应的译文块。
 * 不翻译的块（信息头、代码）译文等于原文。某一块失败时译文等于原文，并在 failed 里标出序号。
 */
export async function translateMarkdown(markdown: string, opt: TranslateOptions, onBlock?: (index: number, text: string) => void): Promise<{ translated: Block[]; failed: number[] }> {
  const blocks = splitBlocks(markdown)
  const translated: Block[] = blocks.map(b => ({ ...b }))
  const failed: number[] = []
  const todo = blocks.map((b, i) => ({ b, i })).filter(x => x.b.translatable && x.b.text.trim())
  // 先查缓存，命中的立刻填上
  const pending: Array<{ b: Block; i: number; key: string }> = []
  for (const { b, i } of todo) {
    const key = cacheKey(b.text, opt)
    const hit = await storageGet<string>(key)
    if (typeof hit === 'string' && hit) { translated[i].text = hit; onBlock?.(i, hit) }
    else pending.push({ b, i, key })
  }
  // 没命中的并发翻，受 CONCURRENCY 限制
  let cursor = 0
  const worker = async (): Promise<void> => {
    while (cursor < pending.length) {
      const { b, i, key } = pending[cursor++]
      try {
        const text = await translateOne(b.text, opt)
        translated[i].text = text
        onBlock?.(i, text)
        void storageSet(key, text).catch(() => { /* 缓存失败不影响结果 */ })
      } catch (error) {
        failed.push(i)
        logMessage('warn', 'skill-manager', `第 ${i} 块翻译失败：${(error as Error).message}`)
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, pending.length) }, worker))
  return { translated, failed }
}
