/**
 * live.ts — 从应用现有配置文件里读出「已经配好的供应商」
 *
 * 列表只回传展示字段（名称、端点、模型、是否有密钥、是否当前选中），
 * 密钥不随列表返回；用户点编辑时再按需经 live.key 回读单个供应商的密钥用于表单回显。
 * 各应用的字段位置对照 cc-switch 原版与 magpie 的读写实现。
 */
import type { AgentAdapter, AgentLiveKeyResult, AgentLiveProvider, AgentLiveResult } from './contracts'

export interface LiveFsDeps {
  existsSync(path: string): boolean
  readFileSync(path: string, encoding: BufferEncoding): string
}

const str = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')
const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {})
/** 一行文本是否以注释开头 */
const commented = (line: string): boolean => /^\s*#/.test(line)

/** 解析 TOML 的两层结构：顶层键与 [table] / [table.sub] 下的键；只取字符串值，够读供应商表用 */
function tomlTables(text: string): { top: Record<string, string>; tables: Map<string, Record<string, string>> } {
  const top: Record<string, string> = {}
  const tables = new Map<string, Record<string, string>>()
  let current: Record<string, string> | null = null
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim()
    if (!line || commented(line)) continue
    const header = /^\[\[?([^\]]+)\]\]?/.exec(line)
    if (header) {
      const name = header[1].trim().replace(/^["']|["']$/g, '')
      // 子表（如 model_providers.magpie.http_headers）归到它的直接父表名下
      if (!tables.has(name)) tables.set(name, {})
      current = tables.get(name) ?? null
      continue
    }
    const pair = /^([A-Za-z0-9_"'.-]+?)\s*=\s*(.+)$/.exec(line)
    if (!pair) continue
    const value = pair[2].trim()
    const quoted = /^["']([^"']*)["']\s*(#.*)?$/.exec(value)
    if (quoted) {
      const key = pair[1].replace(/^["']|["']$/g, '')
      if (current) current[key] = quoted[1]
      else top[key] = quoted[1]
    }
  }
  return { top, tables }
}

/** 去掉 JSON 里的双斜杠行注释、斜杠星块注释和尾逗号（.jsonc 文件用）；字符串内部不动 */
function stripJsonComments(text: string): string {
  let out = ''
  let inString = false
  let quote = ''
  let mode: 'code' | 'line' | 'block' = 'code'
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    const next = text[i + 1]
    if (mode === 'line') { if (ch === '\n') { mode = 'code'; out += ch } ; continue }
    if (mode === 'block') { if (ch === '*' && next === '/') { mode = 'code'; i++ } ; continue }
    if (inString) {
      out += ch
      if (ch === '\\') { out += next ?? ''; i++ }
      else if (ch === quote) inString = false
      continue
    }
    if (ch === '"' || ch === "'") { inString = true; quote = ch; out += ch; continue }
    if (ch === '/' && next === '/') { mode = 'line'; i++; continue }
    if (ch === '/' && next === '*') { mode = 'block'; i++; continue }
    out += ch
  }
  return out.replace(/,(\s*[}\]])/g, '$1')
}

function parseJson(text: string): Record<string, unknown> {
  try {
    return record(JSON.parse(text))
  } catch {
    return record(JSON.parse(stripJsonComments(text)))
  }
}

/** 顶层 `key: value` 的字符串值（YAML 保守读法，只够读标量）；indent 限定行首缩进，用来取嵌套段里的键 */
function yamlString(text: string, key: string, indent = 0): string {
  const hit = new RegExp(`^ {${indent}}${key}\\s*:\\s*(.+)$`, 'm').exec(text)
  if (!hit) return ''
  return hit[1].trim().replace(/^["']|["']\s*(#.*)?$/g, '').replace(/\s+#.*$/, '').trim()
}

type LiveParser = (adapter: AgentAdapter, fs: LiveFsDeps) => AgentLiveResult

/** 键名像密钥：token、key、secret、password、authorization 及其常见组合 */
const SECRET_KEY = /^(?:.*(?:api[_-]?key|auth[_-]?token|bearer[_-]?token|access[_-]?token|refresh[_-]?token|id[_-]?token|secret|password|authorization|credential))$/i
/** 显式不是密钥的键：env_key 的值是环境变量名（密钥在 auth.json 里），各类引用、地址也不是密钥 */
const NOT_SECRET_KEY = /^(?:env_key|keyRef|secretRef|tokenUrl|apiKeyUrl|token_url|api_key_url)$/i

/** 递归清洗 JSON：命中密钥键的字符串值换成空串；其余原样保留 */
/** 判断配置键名是否属于需要隐藏的密钥字段 */
export function isSecretKey(key: string): boolean {
  return SECRET_KEY.test(key) && !NOT_SECRET_KEY.test(key)
}

export function redactJson(value: unknown): { data: unknown; redacted: boolean } {
  let hit = false
  const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(walk)
    if (!node || typeof node !== 'object') return node
    const out: Record<string, unknown> = {}
    for (const [key, child] of Object.entries(node as Record<string, unknown>)) {
      if (typeof child === 'string' && child && SECRET_KEY.test(key) && !NOT_SECRET_KEY.test(key)) {
        out[key] = ''
        hit = true
      } else {
        out[key] = walk(child)
      }
    }
    return out
  }
  return { data: walk(value), redacted: hit }
}

/** 清洗 TOML / YAML 文本里的密钥行：`key = "..."`、`key = '...'`、`key: ...`；保留键与行尾注释 */
export function redactText(text: string, format: 'toml' | 'yaml'): { data: string; redacted: boolean } {
  let hit = false
  const data = text.split('\n').map(line => {
    const pair = format === 'toml'
      ? /^(\s*["']?[A-Za-z0-9_.-]+["']?)\s*=\s*(.*)$/.exec(line)
      : /^(\s*[A-Za-z0-9_.-]+)\s*:\s*(.*)$/.exec(line)
    if (!pair) return line
    const key = pair[1].trim().replace(/^["']|["']$/g, '')
    if (!SECRET_KEY.test(key) || NOT_SECRET_KEY.test(key)) return line
    const value = pair[2].trim()
    // 值为空或引用变量（${VAR}）时不算泄露；数组、表等复合值不处理
    if (!value || value.startsWith('[') || value.startsWith('{') || /^\$\{[A-Za-z0-9_]+\}$/.test(value)) return line
    hit = true
    const comment = /(?:\s+#.*)?$/.exec(value)?.[0].trimStart() ?? ''
    return format === 'toml' ? `${pair[1]} = ""${comment}` : `${pair[1]}: ""${comment}`
  }).join('\n')
  return { data, redacted: hit }
}

const base = (app: string): AgentLiveResult => ({ app, providers: [], model: null, error: null })
const read = (path: string, fs: LiveFsDeps): string | null => (fs.existsSync(path) ? fs.readFileSync(path, 'utf-8') : null)
const hasKey = (...values: unknown[]): boolean => values.some(value => typeof value === 'string' && value.trim().length > 0)
/** 端点的主机名；端点写得不规范（解析不了）时原样返回，不让整次回读失败 */
const safeHost = (url: string): string => {
  try {
    return new URL(url).host || url
  } catch {
    return url
  }
}

/** Claude Code：settings.json 的 env.ANTHROPIC_BASE_URL，只有一个生效端点 */
const claudeCode: LiveParser = (adapter, fs) => {
  const out = base(adapter.app)
  const text = read(adapter.configPaths[0], fs)
  if (text === null) return out
  let doc: Record<string, unknown>
  try {
    doc = parseJson(text)
  } catch {
    out.error = 'settings.json 不是有效的 JSON'
    return out
  }
  const env = record(doc.env)
  const baseUrl = str(env.ANTHROPIC_BASE_URL)
  out.model = str(env.ANTHROPIC_MODEL) || str(doc.model)
  out.providers = [{
    id: 'claude-code',
    name: baseUrl ? safeHost(baseUrl) : '官方默认',
    baseUrl,
    model: out.model,
    hasKey: hasKey(env.ANTHROPIC_AUTH_TOKEN, env.ANTHROPIC_API_KEY),
    current: true
  }]
  return out
}

/** Codex：config.toml 的 [model_providers.<id>]，顶层 model_provider 指向当前选中的那个 */
const codex: LiveParser = (adapter, fs) => {
  const out = base(adapter.app)
  const text = read(adapter.configPaths[0], fs)
  if (text === null) return out
  const { top, tables } = tomlTables(text)
  const selected = top.model_provider || 'openai'
  out.model = top.model || null
  const seen = new Set<string>()
  for (const [name, body] of tables) {
    if (!name.startsWith('model_providers.')) continue
    const id = name.slice('model_providers.'.length)
    // 子表（http_headers 等）不单独算一个供应商
    if (id.includes('.') || seen.has(id) || !body.base_url) continue
    seen.add(id)
    const isCurrent = id === selected
    out.providers.push({
      id,
      name: body.name || id,
      baseUrl: body.base_url,
      // 应用级的模型只属于当前选中的供应商，其它供应商没有单独的模型设置
      model: isCurrent ? out.model ?? '' : '',
      // 只看这个供应商自己的表：有没有直接写令牌，或者用 env_key 指向环境变量
      hasKey: Boolean(body.experimental_bearer_token) || Boolean(body.env_key),
      current: isCurrent
    })
  }
  // 没有 model_provider 时走官方：顶层 openai_base_url 指向哪里就是哪里
  if (!seen.has(selected)) {
    const officialUrl = selected === 'openai' ? top.openai_base_url || '' : ''
    out.providers.unshift({
      id: selected,
      name: officialUrl ? safeHost(officialUrl) : 'OpenAI 官方',
      baseUrl: officialUrl,
      model: out.model ?? '',
      hasKey: Boolean(officialUrl),
      current: true
    })
  }
  return out
}

/** ZCode：provider_config.json 的 providerRules（新版）；config.json 的 provider 段（旧版） */
const zcode: LiveParser = (adapter, fs) => {
  const out = base(adapter.app)
  const rulesText = read(adapter.configPaths[0], fs)
  const legacyText = read(adapter.configPaths[1], fs)
  const providers: AgentLiveProvider[] = []
  const order: string[] = []
  if (rulesText !== null) {
    try {
      const doc = parseJson(rulesText)
      const rules = record(record(doc.config).providerConfigRules).providerRules
      for (const raw of Array.isArray(rules) ? rules : []) {
        const rule = record(raw)
        const config = record(rule.config)
        const api = record(config.api)
        // account: 开头的是套餐登录态，不是配置出来的供应商，不列
        const ruleId = str(rule.providerId)
        if (!ruleId || ruleId.startsWith('account:')) continue
        // 没有自定义端点的（走供应商自己的固定地址）端点留空，界面显示「官方默认」
        const baseUrl = str(api.baseUrl)
        providers.push({
          id: ruleId,
          name: str(rule.providerName) || ruleId,
          baseUrl,
          model: (Array.isArray(config.personalModelIds) ? config.personalModelIds.map(str).filter(Boolean) : []).slice(0, 1).join(''),
          hasKey: hasKey(record(config.access).apiKey),
          current: rule.enabled !== false
        })
        order.push(ruleId)
      }
    } catch {
      out.error = 'provider_config.json 不是有效的 JSON'
    }
  }
  if (legacyText !== null) {
    try {
      const doc = parseJson(legacyText)
      for (const [id, raw] of Object.entries(record(doc.provider))) {
        if (order.includes(id)) continue
        const entry = record(raw)
        const options = record(entry.options)
        if (!str(options.baseURL)) continue
        providers.push({
          id,
          name: str(entry.name) || id,
          baseUrl: str(options.baseURL),
          model: Object.keys(record(entry.models))[0] || '',
          hasKey: hasKey(options.apiKey),
          current: entry.enabled !== false
        })
        order.push(id)
      }
    } catch {
      out.error ??= 'config.json 不是有效的 JSON'
    }
  }
  out.providers = providers
  return out
}

/** Gemini CLI：.env 里的 GOOGLE_GEMINI_BASE_URL（cc-switch 的写法），settings.json 的 env 段作补充 */
const gemini: LiveParser = (adapter, fs) => {
  const out = base(adapter.app)
  const envText = read(adapter.configPaths[0].replace(/settings\.json$/, '.env'), fs)
  const envOf = (text: string | null, key: string): string => {
    if (text === null) return ''
    const hit = new RegExp(`^\\s*(?:export\\s+)?${key}\\s*=\\s*(.*)$`, 'm').exec(text)
    return hit ? hit[1].trim().replace(/^["']|["']$/g, '') : ''
  }
  let baseUrl = envOf(envText, 'GOOGLE_GEMINI_BASE_URL')
  let model = envOf(envText, 'GEMINI_MODEL')
  let hasSecret = hasKey(envOf(envText, 'GEMINI_API_KEY'), envOf(envText, 'GOOGLE_API_KEY'))
  const text = read(adapter.configPaths[0], fs)
  if (text !== null) {
    try {
      const doc = parseJson(text)
      const env = record(doc.env)
      baseUrl ||= str(env.GOOGLE_GEMINI_BASE_URL)
      model ||= str(env.GEMINI_MODEL) || str(record(doc.model).name)
      hasSecret ||= hasKey(env.GOOGLE_API_KEY, env.GEMINI_API_KEY)
    } catch {
      out.error = 'settings.json 不是有效的 JSON'
    }
  }
  out.model = model || null
  out.providers = [{ id: 'gemini-cli', name: baseUrl ? safeHost(baseUrl) : '官方默认', baseUrl, model, hasKey: hasSecret, current: true }]
  return out
}

/** Grok Build：config.toml 顶层的 model 与 base_url（供应商自定义表也读） */
const grok: LiveParser = (adapter, fs) => {
  const out = base(adapter.app)
  const text = read(adapter.configPaths[0], fs)
  if (text === null) return out
  const { top, tables } = tomlTables(text)
  out.model = top.model || null
  const baseUrl = top.base_url || ''
  out.providers = [{ id: 'grok-build', name: baseUrl ? safeHost(baseUrl) : '官方默认', baseUrl, model: out.model ?? '', hasKey: false, current: true }]
  for (const [name, body] of tables) {
    if (!name.startsWith('model_providers.') || !body.base_url) continue
    const id = name.slice('model_providers.'.length)
    if (id.includes('.')) continue
    out.providers.push({ id, name: body.name || id, baseUrl: body.base_url, model: '', hasKey: Boolean(body.env_key), current: top.model_provider === id })
  }
  return out
}

/** OpenCode：provider.<id>.options.baseURL（兼容带注释的 opencode.jsonc） */
const opencode: LiveParser = (adapter, fs) => {
  const out = base(adapter.app)
  const text = read(adapter.configPaths[0], fs) ?? read(adapter.configPaths[1], fs)
  if (text === null) return out
  let doc: Record<string, unknown>
  try {
    doc = parseJson(text)
  } catch {
    out.error = 'opencode 配置不是有效的 JSON'
    return out
  }
  // OpenCode 的顶层 model 是 `providerID/modelID` 字符串；旧数据/兼容对象写法也读取
  const rawModel = doc.model
  const modelRef = str(rawModel)
  const modelObj = record(rawModel)
  const selectedProvider = modelObj.providerID || (modelRef.includes('/') ? modelRef.slice(0, modelRef.indexOf('/')) : '')
  out.model = str(modelObj.name) || str(modelObj.modelID) || (modelRef.includes('/') ? modelRef.slice(modelRef.indexOf('/') + 1) : modelRef) || null
  for (const [id, raw] of Object.entries(record(doc.provider))) {
    const entry = record(raw)
    const models = record(entry.models)
    out.providers.push({
      id,
      name: id,
      baseUrl: str(record(entry.options).baseURL),
      model: Object.keys(models)[0] || '',
      hasKey: hasKey(record(entry.options).apiKey),
      current: id === selectedProvider
    })
  }
  return out
}

/** OpenClaw：models.providers.<id> 的 baseUrl 与 api */
const openclaw: LiveParser = (adapter, fs) => {
  const out = base(adapter.app)
  const text = read(adapter.configPaths[0], fs)
  if (text === null) return out
  let doc: Record<string, unknown>
  try {
    doc = parseJson(text)
  } catch {
    out.error = 'openclaw.json 不是有效的 JSON'
    return out
  }
  const models = record(doc.models)
  out.model = str(record(models).default) || null
  for (const [id, raw] of Object.entries(record(models.providers))) {
    const entry = record(raw)
    out.providers.push({ id, name: id, baseUrl: str(entry.baseUrl), model: str(entry.model), hasKey: hasKey(entry.apiKey), current: Boolean(entry.default) })
  }
  return out
}

/**
 * Hermes：config.yaml
 *   model: { default, provider, base_url }  当前用的供应商
 *   custom_providers: [{ name, base_url, api_key, model, models }]  共存的自定义供应商（列表）
 * 另有 v12 起的 providers: 映射，由 Hermes 自己的界面管理，cc-switch 也只读不写。
 */
const hermes: LiveParser = (adapter, fs) => {
  const out = base(adapter.app)
  const text = read(adapter.configPaths[0], fs)
  if (text === null) return out
  const model = yamlString(text, 'default', 2)
  const currentId = yamlString(text, 'provider', 2)
  const currentUrl = yamlString(text, 'base_url', 2)
  out.model = model || null
  const providers: AgentLiveProvider[] = [{
    id: 'current',
    name: currentId || (currentUrl ? safeHost(currentUrl) : '官方默认'),
    baseUrl: currentUrl,
    model,
    hasKey: false,
    current: true
  }]
  // 列表段：`custom_providers:` 之后、下一个顶层键之前；每一项以 `- ` 开头，项内字段缩进 2 格
  const section = /(?:^|\n)custom_providers:[ \t]*\n([\s\S]*?)(?=\n[A-Za-z_][\w-]*:|\s*$)/.exec(text)
  if (section) {
    let entry: AgentLiveProvider | null = null
    let apiKey = ''
    const flush = () => {
      if (!entry) return
      entry.hasKey = Boolean(apiKey)
      // 当前供应商在这里也有定义时，用定义里的端点补全
      if (entry.name === currentId && !providers[0].baseUrl) providers[0].baseUrl = entry.baseUrl
      providers.push(entry)
      entry = null
    }
    for (const line of section[1].split('\n')) {
      const item = /^ {0,2}-\s+name:\s*(.+)$/.exec(line)
      if (item) {
        flush()
        apiKey = ''
        entry = { id: item[1].trim().replace(/^["']|["']$/g, ''), name: item[1].trim().replace(/^["']|["']$/g, ''), baseUrl: '', model: '', hasKey: false, current: false }
        continue
      }
      if (!entry) {
        // `- name:` 之前先出现了别的键（如 `- base_url:`）：先建条目，名字稍后补
        const first = /^ {0,2}-\s+([A-Za-z_]+):\s*(.*)$/.exec(line)
        if (!first) continue
        entry = { id: '', name: '', baseUrl: '', model: '', hasKey: false, current: false }
      }
      const pair = /^ {2,4}([A-Za-z_]+):\s*(.*)$/.exec(line)
      if (!pair) continue
      const value = pair[2].trim().replace(/^["']|["']$/g, '')
      if (pair[1] === 'name') { entry.name = value; entry.id = value }
      else if (pair[1] === 'base_url') entry.baseUrl = value
      else if (pair[1] === 'api_key') apiKey = value
      else if (pair[1] === 'model') entry.model = value
    }
    flush()
  }
  // 当前供应商通常也定义在列表里：有同名的就用它，不再单独留一条
  const defined = providers.findIndex((item, index) => index > 0 && item.name === currentId)
  if (defined > 0) {
    providers[defined].current = true
    providers[defined].model ||= model
    providers.splice(0, 1)
  }
  out.providers = providers
  return out
}

/** Pi：models.json 的 providers.<id>.baseUrl 与 models 列表；settings.json 的默认供应商 */
const pi: LiveParser = (adapter, fs) => {
  const out = base(adapter.app)
  const modelsText = read(adapter.configPaths[0], fs)
  const settingsText = read(adapter.configPaths[1], fs)
  const settingsDoc = (() => {
    if (settingsText === null) return {}
    try {
      return parseJson(settingsText)
    } catch {
      out.error = 'settings.json 不是有效的 JSON'
      return {}
    }
  })()
  const currentId = str(settingsDoc.defaultProvider)
  out.model = str(settingsDoc.defaultModel) || null
  if (modelsText === null) return out
  let doc: Record<string, unknown>
  try {
    doc = parseJson(modelsText)
  } catch {
    out.error = 'models.json 不是有效的 JSON'
    return out
  }
  for (const [id, raw] of Object.entries(record(doc.providers))) {
    const entry = record(raw)
    const modelList = Array.isArray(entry.models) ? entry.models : []
    out.providers.push({
      id,
      name: str(entry.name) || id,
      baseUrl: str(entry.baseUrl),
      model: str(record(modelList[0]).id),
      hasKey: hasKey(entry.apiKey),
      current: id === currentId
    })
  }
  return out
}

/** MiniMax Code：config.yaml 顶层（或 model 段）的 base_url 与 model，只有一个生效端点 */
const minimax: LiveParser = (adapter, fs) => {
  const out = base(adapter.app)
  const text = read(adapter.configPaths[0], fs)
  if (text === null) return out
  const baseUrl = yamlString(text, 'base_url') || yamlString(text, 'baseUrl')
  out.model = yamlString(text, 'model') || null
  out.providers = [{ id: 'minimax-code', name: baseUrl ? safeHost(baseUrl) : '官方默认', baseUrl, model: out.model ?? '', hasKey: false, current: true }]
  return out
}

/* —— 按需读取现有配置里的密钥（编辑回显用，不随 live 列表批量返回） —— */
const firstNonEmpty = (...values: unknown[]): string => {
  for (const value of values) {
    const text = str(value)
    if (text) return text
  }
  return ''
}

function yamlBlockString(text: string, block: string, key: string): string {
  if (!block) return ''
  const hit = new RegExp(`^[ \\t]+${key}\\s*:\\s*(.+)$`, 'm').exec(block)
  if (!hit) return ''
  return hit[1].trim().replace(/^["']|["']$/g, '').replace(/\s+#.*$/, '').trim()
}

function hermesKeyEntries(text: string): Array<{ name: string; apiKey: string }> {
  const section = /(?:^|\n)custom_providers:[ \t]*\n([\s\S]*?)(?=\n[A-Za-z_][\w-]*:|\s*$)/.exec(text)
  if (!section) return []
  const entries: Array<{ name: string; apiKey: string }> = []
  let entry: { name: string; apiKey: string } | null = null
  const flush = () => { if (entry) entries.push(entry); entry = null }
  for (const line of section[1].split('\n')) {
    const item = /^ {0,2}-\s+name:\s*(.+)$/.exec(line)
    if (item) {
      flush()
      entry = { name: item[1].trim().replace(/^["']|["']$/g, ''), apiKey: '' }
      continue
    }
    if (!entry) {
      if (!/^ {0,2}-\s+([A-Za-z_]+):/.test(line)) continue
      entry = { name: '', apiKey: '' }
    }
    const pair = /^ {2,4}([A-Za-z_]+):\s*(.*)$/.exec(line)
    if (!pair) continue
    const value = pair[2].trim().replace(/^["']|["']$/g, '')
    if (pair[1] === 'name') entry.name = value
    else if (pair[1] === 'api_key') entry.apiKey = value
  }
  flush()
  return entries
}

type LiveKeyReader = (adapter: AgentAdapter, providerId: string, fs: LiveFsDeps) => string

const LIVE_KEY_READERS: Record<string, LiveKeyReader> = {
  'claude-code': (adapter, _id, fs) => {
    const text = read(adapter.configPaths[0], fs)
    if (text === null) return ''
    const env = record(parseJson(text).env)
    return firstNonEmpty(env.ANTHROPIC_AUTH_TOKEN, env.ANTHROPIC_API_KEY)
  },
  codex: (adapter, id, fs) => {
    const text = read(adapter.configPaths[0], fs)
    const { top, tables } = text === null ? { top: {} as Record<string, string>, tables: new Map<string, Record<string, string>>() } : tomlTables(text)
    const body = tables.get('model_providers.' + id)
    const direct = firstNonEmpty(body?.experimental_bearer_token, body?.api_key, body?.apiKey)
    if (direct) return direct
    const selected = top.model_provider || 'openai'
    if (id !== selected && id !== 'openai') return ''
    const auth = read(adapter.configPaths[1], fs)
    return auth === null ? '' : firstNonEmpty(parseJson(auth).OPENAI_API_KEY)
  },
  zcode: (adapter, id, fs) => {
    const rulesText = read(adapter.configPaths[0], fs)
    if (rulesText !== null) {
      const doc = parseJson(rulesText)
      const rules = record(record(doc.config).providerConfigRules).providerRules
      for (const raw of Array.isArray(rules) ? rules : []) {
        const rule = record(raw)
        if (str(rule.providerId) !== id) continue
        const config = record(rule.config)
        return firstNonEmpty(record(config.access).apiKey, record(config.api).apiKey)
      }
    }
    const legacyText = read(adapter.configPaths[1], fs)
    if (legacyText === null) return ''
    const doc = parseJson(legacyText)
    return firstNonEmpty(record(record(record(doc.provider)[id]).options).apiKey)
  },
  'gemini-cli': (adapter, _id, fs) => {
    const envText = read(adapter.configPaths[0].replace(/settings\.json$/, '.env'), fs)
    const envOf = (text: string | null, key: string): string => {
      if (text === null) return ''
      const hit = new RegExp(`^\\s*(?:export\\s+)?${key}\\s*=\\s*(.*)$`, 'm').exec(text)
      return hit ? hit[1].trim().replace(/^["']|["']$/g, '') : ''
    }
    const fromEnv = firstNonEmpty(envOf(envText, 'GEMINI_API_KEY'), envOf(envText, 'GOOGLE_API_KEY'))
    if (fromEnv) return fromEnv
    const text = read(adapter.configPaths[0], fs)
    if (text === null) return ''
    const env = record(parseJson(text).env)
    return firstNonEmpty(env.GEMINI_API_KEY, env.GOOGLE_API_KEY)
  },
  'grok-build': (adapter, id, fs) => {
    const text = read(adapter.configPaths[0], fs)
    if (text === null) return ''
    const { top, tables } = tomlTables(text)
    if (id === 'grok-build') return firstNonEmpty(top.api_key, top.apiKey, top.experimental_bearer_token)
    const body = tables.get('model_providers.' + id)
    return firstNonEmpty(body?.experimental_bearer_token, body?.api_key, body?.apiKey)
  },
  opencode: (adapter, id, fs) => {
    const text = read(adapter.configPaths[0], fs) ?? read(adapter.configPaths[1], fs)
    if (text === null) return ''
    const doc = parseJson(text)
    return firstNonEmpty(record(record(record(doc.provider)[id]).options).apiKey)
  },
  openclaw: (adapter, id, fs) => {
    const text = read(adapter.configPaths[0], fs)
    if (text === null) return ''
    const doc = parseJson(text)
    const providers = record(record(doc.models).providers)
    return firstNonEmpty(record(providers[id]).apiKey)
  },
  hermes: (adapter, id, fs) => {
    const text = read(adapter.configPaths[0], fs)
    if (text === null) return ''
    const entry = hermesKeyEntries(text).find(item => item.name === id)
    if (entry?.apiKey) return entry.apiKey
    if (id !== 'current') return ''
    const modelSection = /(?:^|\n)model:[ \t]*\n([\s\S]*?)(?=\n[A-Za-z_][\w-]*:|\s*$)/.exec(text)
    return firstNonEmpty(yamlString(text, 'api_key'), yamlString(text, 'apiKey'), yamlBlockString(text, modelSection?.[1] || '', 'api_key'))
  },
  pi: (adapter, id, fs) => {
    const text = read(adapter.configPaths[0], fs)
    if (text === null) return ''
    const doc = parseJson(text)
    return firstNonEmpty(record(record(doc.providers)[id]).apiKey)
  },
  'minimax-code': (adapter, _id, fs) => {
    const text = read(adapter.configPaths[0], fs)
    if (text === null) return ''
    return firstNonEmpty(yamlString(text, 'api_key'), yamlString(text, 'apiKey'), yamlString(text, 'api_key', 2))
  }
}

const LIVE_PARSERS: Record<string, LiveParser> = {
  'claude-code': claudeCode,
  codex,
  zcode,
  'gemini-cli': gemini,
  'grok-build': grok,
  opencode,
  openclaw,
  hermes,
  pi,
  'minimax-code': minimax
}

/** 读出某应用配置里现有的供应商；没有解析器的应用返回空列表 */
export function createLiveService(fs: LiveFsDeps) {
  function agentLive(adapter: AgentAdapter): AgentLiveResult {
    const parse = LIVE_PARSERS[adapter.app]
    if (!parse) return base(adapter.app)
    try {
      return parse(adapter, fs)
    } catch (error) {
      // 解析器自身出错（如端点不是合法网址）也不能把配置原文带出去
      return { ...base(adapter.app), error: error instanceof Error ? error.name : '解析失败' }
    }
  }
  function agentLiveKey(adapter: AgentAdapter, providerId: string): AgentLiveKeyResult {
    const id = String(providerId || '')
    const reader = LIVE_KEY_READERS[adapter.app]
    if (!reader || !id) return { app: adapter.app, id, apiKey: '' }
    try {
      return { app: adapter.app, id, apiKey: String(reader(adapter, id, fs) || '') }
    } catch {
      // 配置解析失败时不把原文带出，按无密钥处理，由用户手动填写
      return { app: adapter.app, id, apiKey: '' }
    }
  }
  return { agentLive, agentLiveKey }
}
