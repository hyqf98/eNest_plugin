import { storageGet, storageSet, agentWrite } from './api.js'
import {
  effectiveClaudeModel,
  stripOneMMarker,
  normalizeModelMeta,
  normalizeCustomKv,
  customKvToObject,
  compactModelFetch,
  inferModelMeta,
  formatTokenCount,
} from './models.js'
/**
 * com.github.eNest.ccswitch — 供应商模型与切换语义
 * 应用元数据：11 应用 + 切换式/共存式 + 各应用 changes 构造器（对齐 cc-switch provider 适配层与宿主 live 解析）。
 * 供应商 store：storage.local 持久化；顺序、默认供应商、通用供应商。
 * 命名空间挂 window.CCS.providers。
 */

/* —— 应用元数据（app id 对齐 @enest/agent-config-backend 适配器）—— */
const APPS = [
  { id: 'claude-code', name: 'Claude Code', mode: 'switch', color: '#d97757' },
  { id: 'claude-desktop', name: 'Claude Desktop', mode: 'switch', color: '#b7828e' },
  { id: 'codex', name: 'Codex CLI', mode: 'switch', color: '#10a37f' },
  { id: 'gemini-cli', name: 'Gemini CLI', mode: 'switch', color: '#4285f4' },
  { id: 'grok-build', name: 'Grok Build', mode: 'switch', color: '#666' },
  { id: 'opencode', name: 'OpenCode', mode: 'additive', color: '#8b5cf6' },
  { id: 'openclaw', name: 'OpenClaw', mode: 'additive', color: '#f59e0b' },
  { id: 'hermes', name: 'Hermes', mode: 'switch', color: '#0ea5e9' },
  { id: 'pi', name: 'Pi', mode: 'switch', color: '#84cc16' },
  { id: 'minimax-code', name: 'MiniMax Code', mode: 'switch', color: '#ef4444' },
  { id: 'zcode', name: 'ZCode', mode: 'switch', color: '#7c5cfc' }
]
const APP_MAP = Object.fromEntries(APPS.map(a => [a.id, a]))

/* —— changes 构造器：供应商（名称/端点/key/模型/参数）→ 应用配置顶层键 —— */

/** 思考强度选项：'' 表示不写入该应用的思考配置 */
const REASONING_EFFORTS = [
  { value: '', label: '默认（不写入）' },
  { value: 'none', label: '关闭（none）' },
  { value: 'minimal', label: '极低（minimal）' },
  { value: 'low', label: '低（low）' },
  { value: 'medium', label: '中（medium）' },
  { value: 'high', label: '高（high）' },
  { value: 'xhigh', label: '极高（xhigh）' },
  { value: 'max', label: '最大（max）' }
]

/** Claude Code 的 effortLevel 旧顶层键只接受 low/medium/high；环境变量支持 max */
function claudeEffortTop(value) {
  if (value === 'high' || value === 'xhigh' || value === 'max') return 'high'
  if (value === 'low' || value === 'minimal' || value === 'none') return 'low'
  return 'medium'
}
function claudeEffortEnv(value) {
  if (value === 'max') return 'max'
  if (value === 'high' || value === 'xhigh') return 'high'
  if (value === 'medium') return 'medium'
  if (value === 'low' || value === 'minimal' || value === 'none') return 'low'
  return ''
}

const CLAUDE_TIER_ENV = [
  'ANTHROPIC_DEFAULT_SONNET_MODEL',
  'ANTHROPIC_DEFAULT_OPUS_MODEL',
  'ANTHROPIC_DEFAULT_HAIKU_MODEL',
  'ANTHROPIC_DEFAULT_FABLE_MODEL',
]
const CLAUDE_TIER_NAME_ENV = [
  'ANTHROPIC_DEFAULT_SONNET_MODEL_NAME',
  'ANTHROPIC_DEFAULT_OPUS_MODEL_NAME',
  'ANTHROPIC_DEFAULT_HAIKU_MODEL_NAME',
  'ANTHROPIC_DEFAULT_FABLE_MODEL_NAME',
]

/** Claude Code 显示名默认取去掉 [1m] 的模型 ID，仿 cc-switch 的 displayName 同步规则 */
function claudeDisplayName(p) {
  const custom = String(p.modelDisplayName || '').trim()
  if (custom) return custom
  const base = stripOneMMarker(p.model).trim()
  return base
}

/** claude-code：settings.json env 覆盖型（ANTHROPIC_BASE_URL / 模型档位 / [1m] / 窗口 / KV） */
function changesForClaudeCode(p) {
  const env = { ...(p.extraEnv || {}) }
  if (p.baseUrl) env.ANTHROPIC_BASE_URL = p.baseUrl
  const meta = modelMetaOf(p)
  const model = String(p.model || '').trim()
  const effective = effectiveClaudeModel(model, meta)
  const base = stripOneMMarker(model).trim()
  if (effective) {
    env.ANTHROPIC_MODEL = effective
    for (const key of CLAUDE_TIER_ENV) env[key] = effective
    env.CLAUDE_CODE_SUBAGENT_MODEL = effective
    const display = claudeDisplayName(p)
    if (display) for (const key of CLAUDE_TIER_NAME_ENV) env[key] = display
  }
  // Claude Code 对非 claude-* 模型默认按 200K 处理；窗口双键钉住上下文与自动压缩窗口
  if (meta.contextWindow > 0 && base && !/^claude-/i.test(base)) {
    env.CLAUDE_CODE_MAX_CONTEXT_TOKENS = String(meta.contextWindow)
    env.CLAUDE_CODE_AUTO_COMPACT_WINDOW = String(meta.contextWindow)
  }
  if (meta.maxOutputTokens > 0) env.CLAUDE_CODE_MAX_OUTPUT_TOKENS = String(meta.maxOutputTokens)
  if (p.reasoningEffort) {
    const effort = claudeEffortEnv(p.reasoningEffort)
    if (effort) env.CLAUDE_CODE_EFFORT_LEVEL = effort
  }
  // 自定义 KV 最后合并，允许覆盖上面生成的环境变量（含思考强度/窗口/输出）
  for (const [key, value] of Object.entries(customKvToObject(p.customKv))) env[key] = String(value)
  const changes = { env }
  if (p.reasoningEffort) changes.effortLevel = claudeEffortTop(p.reasoningEffort)
  return changes
}
/** claude-desktop：claude_desktop_config.json 无供应商语义（仅 MCP），返回 null 表示不支持 */
function changesForClaudeDesktop() { return null }

/** codex：config.toml 顶层 model/model_provider + [model_providers.custom] */
function changesForCodex(p) {
  const changes = {}
  const meta = modelMetaOf(p)
  const model = String(p.model || '').trim()
  if (model) changes.model = model
  if (p.reasoningEffort) changes.model_reasoning_effort = p.reasoningEffort
  if (meta.contextWindow > 0) changes.model_context_window = meta.contextWindow
  if (meta.maxOutputTokens > 0) changes.model_max_output_tokens = meta.maxOutputTokens
  if (p.baseUrl) {
    changes.model_provider = 'custom'
    changes.model_providers = {
      custom: {
        name: p.name || 'custom',
        base_url: p.baseUrl,
        wire_api: 'responses',
        requires_openai_auth: true,
      }
    }
  } else {
    changes.model_provider = 'openai'
  }
  Object.assign(changes, topLevelCustomKv(p))
  return changes
}
/** codex auth.json：OPENAI_API_KEY（$file 指定） */
function changesForCodexAuth() { return { $file: 'auth.json' } }

/** gemini-cli：settings.json 顶层 env（GOOGLE_GEMINI_BASE_URL 等） */
function changesForGemini(p) {
  const env = { ...(p.extraEnv || {}) }
  if (p.baseUrl) env.GOOGLE_GEMINI_BASE_URL = p.baseUrl
  if (p.model) env.GEMINI_MODEL = stripOneMMarker(p.model).trim()
  if (p.reasoningEffort) env.GEMINI_THINKING_LEVEL = p.reasoningEffort
  for (const [key, value] of Object.entries(customKvToObject(p.customKv))) env[key] = String(value)
  return { env }
}
/** grok-build：config.toml 顶层键（base_url / model / reasoning_effort） */
function changesForGrok(p) {
  const out = { ...(p.extraEnv || {}) }
  if (p.baseUrl) out.base_url = p.baseUrl
  if (p.model) out.model = stripOneMMarker(p.model).trim()
  if (p.reasoningEffort) out.reasoning_effort = p.reasoningEffort
  Object.assign(out, topLevelCustomKv(p))
  return out
}
/** opencode：opencode.json(c) provider 段（additive：并入已有 provider 映射） */
function changesForOpencode(p) {
  const slugId = slug(p.name || 'custom')
  const meta = modelMetaOf(p)
  const model = stripOneMMarker(p.model).trim()
  const models = {}
  if (model) {
    const entry = {
      name: String(p.modelDisplayName || '').trim() || inferModelMeta(model).displayName || model,
    }
    if (p.reasoningEffort) {
      entry.reasoning = true
      entry.options = { reasoningEffort: p.reasoningEffort }
    }
    if (meta.contextWindow > 0 || meta.maxOutputTokens > 0) {
      entry.limit = {}
      if (meta.contextWindow > 0) entry.limit.context = meta.contextWindow
      if (meta.maxOutputTokens > 0) entry.limit.output = meta.maxOutputTokens
    }
    entry.modalities = { input: [...meta.inputModalities], output: ['text'] }
    models[model] = entry
  }
  const options = { baseURL: p.baseUrl || '' }
  if (p.plainSecret) options.apiKey = p.plainSecret
  Object.assign(options, parseKvValues(p.customKv))
  const changes = {
    provider: {
      [slugId]: {
        npm: '@ai-sdk/openai-compatible',
        options,
        models,
      }
    }
  }
  if (model) changes.model = slugId + '/' + model
  return changes
}
/** openclaw：models.providers.<id> 与 models.default，同时保留其它供应商 */
function changesForOpenclaw(p) {
  const slugId = slug(p.name || 'custom')
  const meta = modelMetaOf(p)
  const model = stripOneMMarker(p.model).trim()
  const entry = {
    name: p.name || slugId,
    baseUrl: p.baseUrl || '',
    api: 'openai-completions',
    model,
    default: true,
  }
  if (p.plainSecret) entry.apiKey = p.plainSecret
  if (p.reasoningEffort) entry.reasoningEffort = p.reasoningEffort
  if (model) {
    const modelEntry = {
      id: model,
      name: String(p.modelDisplayName || '').trim() || inferModelMeta(model).displayName || model,
      reasoning: Boolean(p.reasoningEffort),
      input: [...meta.inputModalities],
    }
    if (meta.contextWindow > 0) modelEntry.contextWindow = meta.contextWindow
    if (meta.maxOutputTokens > 0) modelEntry.maxTokens = meta.maxOutputTokens
    entry.models = [modelEntry]
  } else {
    entry.models = []
  }
  Object.assign(entry, parseKvValues(p.customKv))
  return { models: { default: model, providers: { [slugId]: entry } } }
}
/** hermes：config.yaml 顶层 model 段（default / provider / base_url）与顶层 KV */
function changesForHermes(p) {
  const out = {}
  const model = stripOneMMarker(p.model).trim()
  const section = {}
  if (model) section.default = model
  section.provider = slug(p.name || 'custom')
  if (p.baseUrl) section.base_url = p.baseUrl
  if (model || p.baseUrl) out.model = section
  if (p.reasoningEffort) out.reasoning_effort = p.reasoningEffort
  Object.assign(out, topLevelCustomKv(p))
  return out
}
/** pi：models.json 的 providers.<id>（models 列表），settings.json 由 applyProvider 二次写入 */
function changesForPi(p) {
  const slugId = slug(p.name || 'custom')
  const meta = modelMetaOf(p)
  const model = stripOneMMarker(p.model).trim()
  const entry = {
    name: p.name || slugId,
    baseUrl: p.baseUrl || '',
    api: 'openai-completions',
  }
  if (p.plainSecret) entry.apiKey = p.plainSecret
  Object.assign(entry, parseKvValues(p.customKv))
  entry.models = model ? [(() => {
    const modelEntry = {
      id: model,
      name: String(p.modelDisplayName || '').trim() || inferModelMeta(model).displayName || model,
      reasoning: Boolean(p.reasoningEffort),
      input: [...meta.inputModalities],
    }
    if (meta.contextWindow > 0) modelEntry.contextWindow = meta.contextWindow
    if (meta.maxOutputTokens > 0) modelEntry.maxTokens = meta.maxOutputTokens
    if (p.reasoningEffort) modelEntry.options = { reasoningEffort: p.reasoningEffort }
    return modelEntry
  })()] : []
  return { providers: { [slugId]: entry } }
}
/** minimax-code：config.yaml 顶层 base_url / model */
function changesForMinimax(p) {
  const out = { ...(p.extraEnv || {}) }
  if (p.baseUrl) out.base_url = p.baseUrl
  if (p.model) out.model = stripOneMMarker(p.model).trim()
  if (p.reasoningEffort) out.reasoning_effort = p.reasoningEffort
  Object.assign(out, topLevelCustomKv(p))
  return out
}
/** zcode：写旧版 v2/config.json 的 provider 映射（现代 provider_config.json 是规则数组，最小侵入不改数组） */
function changesForZcode(p) {
  const slugId = slug(p.name || 'custom')
  const model = stripOneMMarker(p.model).trim()
  const options = { baseURL: p.baseUrl || '' }
  if (p.plainSecret) options.apiKey = p.plainSecret
  Object.assign(options, parseKvValues(p.customKv))
  const entry = { name: p.name || slugId, enabled: true, options, models: {} }
  if (model) {
    entry.models[model] = { name: String(p.modelDisplayName || '').trim() || inferModelMeta(model).displayName || model }
  }
  if (p.reasoningEffort) entry.reasoningEffort = p.reasoningEffort
  return { $file: 'config.json', provider: { [slugId]: entry } }
}

function modelMetaOf(p) {
  return normalizeModelMeta(p?.modelMeta)
}
function topLevelCustomKv(p) {
  return customKvToObject(p?.customKv, { parseScalars: true })
}
function parseKvValues(kv) {
  return customKvToObject(kv, { parseScalars: true })
}
function slug(name) {
  return String(name).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'custom'
}

/** 标签归一：兼容旧单字符串 tag 与新数组 tags；返回去重数组（无标签时 fallback 到「未分组」由 UI 决定） */
function tagsOf(p) {
  const raw = Array.isArray(p?.tags) ? p.tags : (p?.tag ? [p.tag] : [])
  const out = []
  for (const t of raw) {
    const s = String(t || '').trim()
    if (s && !out.includes(s)) out.push(s)
  }
  return out
}

/** 各应用的 changes 构造器表；null = 该应用不支持供应商切换（如 claude-desktop） */
const CHANGES_BUILDERS = {
  'claude-code': changesForClaudeCode,
  'claude-desktop': changesForClaudeDesktop,
  codex: changesForCodex,
  'gemini-cli': changesForGemini,
  'grok-build': changesForGrok,
  opencode: changesForOpencode,
  openclaw: changesForOpenclaw,
  hermes: changesForHermes,
  pi: changesForPi,
  'minimax-code': changesForMinimax,
  zcode: changesForZcode
}

/** codex 密钥写入目标（auth.json OPENAI_API_KEY） */
function secretChangesFor(app, p) {
  if (app === 'codex') {
    return { $file: 'auth.json', OPENAI_API_KEY: p.plainSecret || '' }
  }
  return null
}

/* —— 供应商模型 ——
   {
     id, name, tag, baseUrl, model, modelDisplayName?,
     modelMeta?: { inputModalities, contextWindow, maxOutputTokens },
     modelFetch?: { modelsUrl, apiFormat, authMode, userAgent, headers, includeNonChat },
     customKv?: [{ key, value }],
     secretRef?,            // vault 引用
     plainSecret?,          // 仅切换瞬间从 vault 取回（内存态）
     needsCredential?,      // 从其他地址另存的独立记录，填写凭据后才能切换
     apps: ['claude-code', ...],
     extraEnv?,             // 旧高级字段：额外 env（JSON 应用）
     tomlExtra?,            // 高级：toml 片段（合并进 changes，仅 toml 应用）
     isDefault?,            // 默认供应商不可删
     universal?             // 通用供应商标记（多应用同步切换）
   }
*/

const STORE_KEY = 'ccswitch.providers.v1'
const ORDER_KEY = 'ccswitch.provider-order.v1'

let providersCache = null
let orderCache = null

async function loadProviders() {
  if (!providersCache) {
    providersCache = (await storageGet(STORE_KEY, [])) || []
  }
  if (!orderCache) {
    orderCache = (await storageGet(ORDER_KEY, [])) || []
  }
  return providersCache
}

async function persist() {
  await storageSet(STORE_KEY, providersCache || [])
  await storageSet(ORDER_KEY, orderCache || [])
}

/** 清空内存缓存（全量恢复等外部写入 storage 后调用，下次 load 重新读取） */
function resetCache() {
  providersCache = null
  orderCache = null
}

function newId() {
  return 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7)
}

function sorted() {
  const list = [...(providersCache || [])]
  const rank = new Map((orderCache || []).map((id, i) => [id, i]))
  list.sort((a, b) => (rank.get(a.id) ?? 1e9) - (rank.get(b.id) ?? 1e9) || a.name.localeCompare(b.name))
  return list
}

async function upsertProvider(p) {
  await loadProviders()
  if (!p.id) p.id = newId()
  const idx = providersCache.findIndex(x => x.id === p.id)
  if (idx >= 0) providersCache[idx] = p
  else providersCache.push(p)
  if (!orderCache.includes(p.id)) orderCache.push(p.id)
  await persist()
  return p
}

async function removeProvider(id) {
  await loadProviders()
  const hit = providersCache.find(x => x.id === id)
  if (!hit) return false
  if (hit.isDefault) throw new Error('默认供应商不可删除')
  // 使用中不可删：由 UI 层检查 current 判定后调用
  providersCache = providersCache.filter(x => x.id !== id)
  orderCache = orderCache.filter(x => x !== id)
  await persist()
  return true
}

async function reorder(fromId, toId) {
  await loadProviders()
  const from = orderCache.indexOf(fromId)
  const to = orderCache.indexOf(toId)
  if (from < 0 || to < 0) return
  orderCache.splice(from, 1)
  orderCache.splice(to, 0, fromId)
  await persist()
}

/* —— 活跃探测：从 agent.read 比对当前端点/模型 —— */
function parsedAt(snapshot, index) {
  const value = snapshot?.files?.[index]?.parsed
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null
}
function extractCurrent(app, snapshot) {
  /** 返回 { baseUrl?, model?, reasoningEffort? } 供卡片「当前使用」比对 */
  const files = snapshot?.files || []
  const mainParsed = parsedAt(snapshot, 0)
  const secondParsed = parsedAt(snapshot, 1)
  switch (app) {
    case 'claude-code': {
      if (!mainParsed) return null
      const env = mainParsed.env || {}
      return {
        baseUrl: env.ANTHROPIC_BASE_URL || null,
        model: env.ANTHROPIC_MODEL || null,
        reasoningEffort: env.CLAUDE_CODE_EFFORT_LEVEL || mainParsed.effortLevel || null,
      }
    }
    case 'codex': {
      if (!mainParsed) return null
      const selected = mainParsed.model_provider || 'openai'
      const table = mainParsed.model_providers?.[selected] || mainParsed.model_providers?.custom || {}
      return {
        baseUrl: table.base_url || mainParsed.openai_base_url || null,
        model: mainParsed.model || null,
        reasoningEffort: mainParsed.model_reasoning_effort || null,
      }
    }
    case 'gemini-cli': {
      if (!mainParsed) return null
      const env = mainParsed.env || {}
      return {
        baseUrl: env.GOOGLE_GEMINI_BASE_URL || null,
        model: env.GEMINI_MODEL || null,
        reasoningEffort: env.GEMINI_THINKING_LEVEL || null,
      }
    }
    case 'grok-build':
      if (!mainParsed) return null
      return {
        baseUrl: mainParsed.base_url || null,
        model: mainParsed.model || null,
        reasoningEffort: mainParsed.reasoning_effort || null,
      }
    case 'opencode': {
      if (!mainParsed) return null
      const providers = mainParsed.provider && typeof mainParsed.provider === 'object' ? mainParsed.provider : {}
      const rawModel = mainParsed.model
      let selectedId = ''
      let selectedModel = ''
      if (typeof rawModel === 'string' && rawModel.trim()) {
        const idx = rawModel.indexOf('/')
        selectedId = idx > 0 ? rawModel.slice(0, idx) : rawModel
        selectedModel = idx > 0 ? rawModel.slice(idx + 1) : ''
      } else if (rawModel && typeof rawModel === 'object') {
        selectedId = rawModel.providerID || ''
        selectedModel = rawModel.name || rawModel.modelID || ''
      }
      const id = selectedId && providers[selectedId] ? selectedId : Object.keys(providers)[0]
      if (!id) return { baseUrl: null, model: selectedModel || null, reasoningEffort: null }
      const entry = providers[id] || {}
      const model = selectedModel || Object.keys(entry.models || {})[0] || null
      return {
        baseUrl: entry.options?.baseURL || null,
        model,
        reasoningEffort: model ? entry.models?.[model]?.options?.reasoningEffort || null : null,
      }
    }
    case 'openclaw': {
      if (!mainParsed) return null
      const models = mainParsed.models && typeof mainParsed.models === 'object' ? mainParsed.models : {}
      const providers = models.providers && typeof models.providers === 'object' ? models.providers : {}
      const entries = Object.values(providers).filter(v => v && typeof v === 'object')
      const current = entries.find(v => v.default) || entries[0]
      if (!current) return { baseUrl: null, model: models.default || null, reasoningEffort: null }
      return {
        baseUrl: current.baseUrl || null,
        model: current.model || models.default || null,
        reasoningEffort: current.reasoningEffort || null,
      }
    }
    case 'hermes': {
      if (!mainParsed) return null
      const section = mainParsed.model && typeof mainParsed.model === 'object' ? mainParsed.model : {}
      return {
        baseUrl: section.base_url || mainParsed.base_url || null,
        model: section.default || mainParsed.model || null,
        reasoningEffort: mainParsed.reasoning_effort || mainParsed.reasoningEffort || null,
      }
    }
    case 'pi': {
      if (!mainParsed) return null
      const providers = mainParsed.providers && typeof mainParsed.providers === 'object' ? mainParsed.providers : {}
      const settings = secondParsed || {}
      const currentId = settings.defaultProvider || Object.keys(providers)[0]
      const entry = providers[currentId] || {}
      const firstModel = Array.isArray(entry.models) ? entry.models[0] : null
      return {
        baseUrl: entry.baseUrl || null,
        model: settings.defaultModel || firstModel?.id || null,
        reasoningEffort: firstModel?.options?.reasoningEffort || null,
      }
    }
    case 'minimax-code': {
      if (!mainParsed) return null
      return {
        baseUrl: mainParsed.base_url || mainParsed.baseUrl || null,
        model: mainParsed.model || null,
        reasoningEffort: mainParsed.reasoning_effort || mainParsed.reasoningEffort || null,
      }
    }
    case 'zcode': {
      // 新版 provider_config.json 的 providerRules；旧版 config.json 的 provider 映射
      if (mainParsed) {
        const rules = mainParsed.config?.providerConfigRules?.providerRules
        if (Array.isArray(rules) && rules.length) {
          const usable = rules.filter(rule => rule && typeof rule === 'object' && !String(rule.providerId || '').startsWith('account:'))
          const rule = usable.find(item => item.enabled !== false) || usable[0]
          if (rule) {
            const config = rule.config || {}
            const model = Array.isArray(config.personalModelIds) ? config.personalModelIds[0] || null : null
            return {
              baseUrl: config.api?.baseUrl || null,
              model,
              reasoningEffort: config.reasoningEffort || null,
            }
          }
        }
      }
      if (secondParsed) {
        const providers = secondParsed.provider && typeof secondParsed.provider === 'object' ? secondParsed.provider : {}
        const entries = Object.entries(providers).filter(([, value]) => value && typeof value === 'object')
        const selected = entries.find(([, value]) => value.enabled !== false) || entries[0]
        if (selected) {
          const [id, value] = selected
          return {
            baseUrl: value.options?.baseURL || value.options?.baseUrl || null,
            model: Object.keys(value.models || {})[0] || null,
            reasoningEffort: value.reasoningEffort || value.options?.reasoningEffort || null,
          }
        }
      }
      return null
    }
    default:
      return null
  }
}

/** toml/yaml 应用 agent.read 不回传 parsed：用正则从原文尽力提取（展示级，不参与写） */
function extractCurrentFromText(app, content) {
  if (!content) return null
  switch (app) {
    case 'codex': {
      const firstTable = /^[ \t]*\[/m.exec(content)
      const topText = firstTable ? content.slice(0, firstTable.index) : content
      const selected = pickText(topText, /^model_provider\s*=\s*(.+)$/m) || 'openai'
      const top = {
        model: pickText(topText, /^model\s*=\s*(.+)$/m),
        reasoningEffort: pickText(topText, /^model_reasoning_effort\s*=\s*(.+)$/m),
      }
      let baseUrl = null
      const tableRe = /^\[model_providers\.([A-Za-z0-9_"'-]+)\]\s*$/gm
      let match
      while ((match = tableRe.exec(content))) {
        const id = match[1].replace(/^["']|["']$/g, '')
        const rest = content.slice(match.index + match[0].length)
        const nextTable = /^[ \t]*\[/m.exec(rest)
        const body = nextTable ? rest.slice(0, nextTable.index) : rest
        if (id === selected) {
          baseUrl = pickText(body, /^\s*base_url\s*=\s*(.+)$/m)
          break
        }
      }
      if (!baseUrl && selected === 'openai') baseUrl = pickText(topText, /^openai_base_url\s*=\s*(.+)$/m)
      return { baseUrl, ...top }
    }
    case 'grok-build': {
      const firstTable = /^[ \t]*\[/m.exec(content)
      const topText = firstTable ? content.slice(0, firstTable.index) : content
      return {
        baseUrl: pickText(topText, /^base_url\s*=\s*(.+)$/m),
        model: pickText(topText, /^model\s*=\s*(.+)$/m),
        reasoningEffort: pickText(topText, /^reasoning_effort\s*=\s*(.+)$/m),
      }
    }
    case 'hermes': {
      const sectionMatch = /^model:[ \t]*\n((?:[ \t]+.*(?:\n|$))*)/m.exec(content)
      const section = sectionMatch ? sectionMatch[1] : content
      return {
        baseUrl: pickText(section, /^[ \t]+base_url\s*:\s*(.+)$/m),
        model: pickText(section, /^[ \t]+default\s*:\s*(.+)$/m),
        reasoningEffort: pickText(content, /^[ \t]*reasoning_effort\s*:\s*(.+)$/m),
      }
    }
    case 'minimax-code':
      return {
        baseUrl: pickText(content, /^[ \t]*(?:base_url|baseUrl)\s*:\s*(.+)$/m),
        model: pickText(content, /^[ \t]*model\s*:\s*(.+)$/m),
        reasoningEffort: pickText(content, /^[ \t]*(?:reasoning_effort|reasoningEffort)\s*:\s*(.+)$/m),
      }
    default:
      return null
  }
}
function pickText(text, re) {
  const m = re.exec(text)
  return m ? m[1].trim().replace(/^["']|["']$/g, '').replace(/\s+#.*$/, '').trim() : null
}

/* —— 切换 diff 预览 —— */
function metaSummary(meta) {
  const parts = []
  if (meta.contextWindow > 0) parts.push('上下文 ' + formatTokenCount(meta.contextWindow))
  if (meta.maxOutputTokens > 0) parts.push('输出 ' + formatTokenCount(meta.maxOutputTokens))
  if (meta.inputModalities && meta.inputModalities.length) {
    const labels = { text: '文本', image: '图像', audio: '音频', video: '视频', pdf: 'PDF' }
    parts.push('输入 ' + meta.inputModalities.map(item => labels[item] || item).join('/'))
  }
  return parts.join(' · ')
}
/** 构造 before/after 字段级 diff（端点 / 模型 / 显示名 / 思考强度 / 模型参数 / KV / 密钥） */
function buildDiff(app, provider, snapshot) {
  const builder = CHANGES_BUILDERS[app]
  const changes = builder ? builder(provider) : null
  if (!changes) return null
  const current =
    extractCurrent(app, snapshot) ||
    extractCurrentFromText(app, snapshot?.files?.[0]?.content) ||
    { baseUrl: null, model: null, reasoningEffort: null }
  const beforeEffort = current.reasoningEffort || ''
  const afterEffort = provider.reasoningEffort || ''
  const meta = modelMetaOf(provider)
  const afterModel = app === 'claude-code'
    ? effectiveClaudeModel(provider.model, meta)
    : stripOneMMarker(provider.model).trim()
  const metaText = metaSummary(meta)
  const kvKeys = normalizeCustomKv(provider.customKv).map(row => row.key)
  const rows = [
    {
      k: '端点',
      before: current.baseUrl || '（官方默认）',
      after: provider.baseUrl || '（官方默认）',
      changed: (current.baseUrl || '') !== (provider.baseUrl || '')
    },
    {
      k: '模型',
      before: current.model || '（默认）',
      after: afterModel || '（默认）',
      changed: (current.model || '') !== (afterModel || '')
    },
    {
      k: '思考强度',
      before: beforeEffort || '（默认）',
      after: afterEffort || '（保持）',
      changed: Boolean(afterEffort) && beforeEffort !== afterEffort
    },
    {
      k: '密钥',
      before: provider.secretRef ? '••••（保险库）' : '（不变）',
      after: provider.secretRef ? '••••（写入配置）' : '（不变）',
      changed: Boolean(provider.secretRef)
    }
  ]
  if (provider.modelDisplayName) {
    rows.splice(2, 0, { k: '显示名', before: '（应用默认）', after: provider.modelDisplayName, changed: true })
  }
  if (metaText) {
    rows.splice(3, 0, { k: '模型参数', before: '（未显式设置）', after: metaText, changed: true })
  }
  if (kvKeys.length) {
    rows.push({ k: '自定义 KV', before: '（未设置）', after: kvKeys.join('、'), changed: true })
  }
  return { app, changes, rows }
}

/** 执行切换：构造 changes → 插件后端写入（原生确认）→ 返回 backup 列表 */
async function applyProvider(app, provider) {
  if (provider.needsCredential) throw new Error('请先填写新地址的凭据')
  const builder = CHANGES_BUILDERS[app]
  if (!builder) throw new Error('该应用不支持供应商切换')
  const changes = builder(provider)
  if (!changes || Object.keys(changes).length === 0) throw new Error('供应商配置为空')
  // Saved refs resolve only in the backend after native confirmation.
  const secretRef = provider.secretRef ? String(provider.secretRef) : undefined
  if (app === 'claude-code' && !secretRef && provider.plainSecret) {
    changes.env = changes.env || {}
    changes.env.ANTHROPIC_AUTH_TOKEN = provider.plainSecret
  }
  if (app === 'gemini-cli' && !secretRef && provider.plainSecret) {
    changes.env = changes.env || {}
    changes.env.GOOGLE_API_KEY = provider.plainSecret
  }
  const results = []
  if (app === 'codex' && (secretRef || provider.plainSecret)) {
    // 先写 auth.json（插件后端按 $file 落对应白名单文件）
    results.push(await agentWrite({
      app,
      changes: { $file: 'auth.json', ...(secretRef ? {} : { OPENAI_API_KEY: provider.plainSecret }) },
      ...(secretRef ? { secretRef } : {})
    }))
  }
  // tomlExtra 合并（高级）
  if (provider.tomlExtra && typeof provider.tomlExtra === 'object') {
    Object.assign(changes, provider.tomlExtra)
  }
  const mainSecretRef = secretRef && ['claude-code', 'gemini-cli', 'opencode', 'openclaw', 'pi', 'zcode'].includes(app) ? { secretRef } : {}
  results.push(await agentWrite({ app, changes, ...mainSecretRef }))
  if (app === 'pi') {
    // models.json 定义供应商后，把默认供应商与默认模型写到同级 settings.json
    const model = stripOneMMarker(provider.model).trim()
    const settingsChanges = { $file: 'settings.json', defaultProvider: slug(provider.name || 'custom') }
    if (model) settingsChanges.defaultModel = model
    results.push(await agentWrite({ app, changes: settingsChanges }))
  }
  return results
}

/** 把应用配置文件里现有的供应商整理成卡片数据；live 标记让它不进入插件的供应商库 */
function liveToCards(app, live) {
  const list = Array.isArray(live?.providers) ? live.providers : []
  // 当前使用的排最前，其余保持配置文件里的顺序
  const ordered = [...list].sort((a, b) => Number(Boolean(b.current)) - Number(Boolean(a.current)))
  return ordered.map((item) => {
    // 应用级的当前模型只属于选中的那个供应商；Codex 里没被选中的供应商没有单独的模型设置
    const model = item.model || (item.current ? live?.model || '' : '')
    return {
      id: 'live:' + app + ':' + item.id,
      live: true,
      source: item.id,
      name: item.name || item.id || '现有配置',
      baseUrl: item.baseUrl || '',
      model,
      hasKey: Boolean(item.hasKey),
      current: Boolean(item.current),
      apps: [app],
      // 多供应商应用（Codex、OpenCode）里没被选中的那些，没有单独的模型设置
      modelUnknown: !model,
    }
  })
}

/* —— 导入导出（密钥默认脱敏）—— */
function exportPayload(includeSecretRefs) {
  const list = sorted().map(p => {
    const copy = { ...p }
    delete copy.plainSecret
    if (!includeSecretRefs) delete copy.secretRef
    return copy
  })
  return {
    format: 'enest.ccswitch.providers',
    version: 1,
    exportedAt: new Date().toISOString(),
    providers: list
  }
}

function cleanProviderFields(p) {
  const item = {
    id: p.id || newId(),
    name: p.name,
    tag: p.tag || '',
    tags: tagsOf(p),
    baseUrl: p.baseUrl || '',
    model: p.model || '',
    reasoningEffort: p.reasoningEffort || '',
    modelDisplayName: String(p.modelDisplayName || '').trim(),
    secretRef: p.secretRef || '',
    apps: Array.isArray(p.apps) ? p.apps : [],
    extraEnv: p.extraEnv || null,
    tomlExtra: p.tomlExtra || null,
    quotaEndpoint: p.quotaEndpoint || '',
    universal: Boolean(p.universal)
  }
  if (p.needsCredential === true) item.needsCredential = true
  const meta = normalizeModelMeta(p.modelMeta)
  item.modelMeta = meta
  const fetch = compactModelFetch(p.modelFetch)
  if (fetch) item.modelFetch = fetch
  const kv = normalizeCustomKv(p.customKv)
  if (kv.length) item.customKv = kv
  return item
}

async function importPayload(payload, { onConflict = 'skip' } = {}) {
  const list = Array.isArray(payload?.providers) ? payload.providers : []
  let added = 0
  let skipped = 0
  for (const p of list) {
    if (!p || !p.name) { skipped++; continue }
    await loadProviders()
    const dup = providersCache.find(x => x.name === p.name && (!p.baseUrl || x.baseUrl === p.baseUrl))
    if (dup && onConflict === 'skip') { skipped++; continue }
    const item = cleanProviderFields(p)
    providersCache.push(item)
    orderCache.push(item.id)
    added++
  }
  await persist()
  return { added, skipped }
}

export { APPS, APP_MAP, CHANGES_BUILDERS, REASONING_EFFORTS, tagsOf, loadProviders, sorted, upsertProvider, removeProvider, reorder, resetCache as resetProviderCache, extractCurrent, extractCurrentFromText, buildDiff, applyProvider, secretChangesFor, exportPayload, importPayload, liveToCards }
