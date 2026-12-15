import { netFetch, errMsg } from './api.js'
/**
 * com.github.eNest.ccswitch — 模型列表拉取与模型参数
 * 移植 cc-switch services/model_fetch.rs 的候选 URL / 认证方式 / 响应解析语义，
 * 并补充模型参数预设（上下文窗口、最大输出、输入模态、显示名、Claude 1M 标记）。
 */

const KNOWN_COMPAT_SUFFIXES = [
  '/api/claudecode',
  '/api/anthropic',
  '/apps/anthropic',
  '/api/coding',
  '/claudecode',
  '/anthropic',
  '/step_plan',
  '/coding',
  '/claude'
]
const NON_CHAT_TYPES = new Set(['image-generation', 'openai-video', 'embeddings', 'jina-rerank'])
const CHAT_TYPES = new Set(['openai', 'anthropic', 'gemini', 'openai-response', 'openai-response-chat', 'openai-chat', 'messages'])

export const API_FORMATS = [
  { value: 'auto', label: '自动（OpenAI 兼容）' },
  { value: 'openai', label: 'OpenAI 兼容' },
  { value: 'anthropic', label: 'Anthropic（x-api-key）' },
  { value: 'gemini', label: 'Google Gemini 原生' },
]
export const AUTH_MODES = [
  { value: 'auto', label: '自动（按 API 格式）' },
  { value: 'bearer', label: 'Authorization: Bearer' },
  { value: 'anthropic', label: 'x-api-key + anthropic-version' },
  { value: 'google', label: 'x-goog-api-key' },
  { value: 'none', label: '不发送认证头' },
]
export const INPUT_MODALITIES = [
  { value: 'text', label: '文本' },
  { value: 'image', label: '图像' },
  { value: 'audio', label: '音频' },
  { value: 'video', label: '视频' },
  { value: 'pdf', label: 'PDF' },
]
export const MODEL_CONTEXT_PRESETS = [
  { label: '128K', value: 131072 },
  { label: '200K', value: 200000 },
  { label: '256K', value: 262144 },
  { label: '512K', value: 524288 },
  { label: '983616', value: 983616 },
  { label: '1M', value: 1048576 },
]
export const MODEL_OUTPUT_PRESETS = [
  { label: '32K', value: 32768 },
  { label: '64K', value: 65536 },
  { label: '128K', value: 131072 },
  { label: '128000', value: 128000 },
  { label: '256K', value: 262144 },
  { label: '356K', value: 356000 },
  { label: '384K', value: 384000 },
  { label: '393216', value: 393216 },
]

/* —— token 数量输入：支持 1M / 256K / 原始数字 —— */
export function parseTokenCount(value) {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? Math.round(value) : null
  const text = String(value ?? '').trim().replace(/[,_\s]/g, '')
  if (!text) return 0
  const match = /^(\d+(?:\.\d+)?)([kKmM])?$/.exec(text)
  if (!match) return null
  const base = Number(match[1])
  const suffix = (match[2] || '').toLowerCase()
  const multiplier = suffix === 'm' ? 1048576 : suffix === 'k' ? 1024 : 1
  return Math.round(base * multiplier)
}

export function formatTokenCount(value) {
  const n = Number(value) || 0
  if (!n) return ''
  if (n % 1048576 === 0) return `${n / 1048576}M`
  if (n % 1024 === 0) return `${n / 1024}K`
  return String(n)
}

/** 输入框显示值：能无损还原时用短格式，否则保留原始数字（避免 983616 被写成 960K） */
export function tokenInputValue(value) {
  const n = Number(value) || 0
  if (!n) return ''
  const pretty = formatTokenCount(n)
  return parseTokenCount(pretty) === n ? pretty : String(n)
}

/* —— Claude Code 1M 上下文标记 —— */
export function hasOneMMarker(model) {
  return /\[1m\]\s*$/i.test(String(model || ''))
}
export function stripOneMMarker(model) {
  return String(model || '').replace(/\s*\[1m\]\s*$/i, '')
}
export function setOneMMarker(model, enabled) {
  const base = stripOneMMarker(model).trim()
  if (!base) return ''
  return enabled ? base + '[1m]' : base
}

/** 按 Claude Code 写法输出模型：配置了 ≥1M 上下文时自动附加 [1m]；显式写的 [1m] 原样保留 */
export function effectiveClaudeModel(model, modelMeta) {
  const raw = String(model || '').trim()
  if (!raw) return ''
  const context = Number(modelMeta?.contextWindow) || 0
  const base = stripOneMMarker(raw)
  if (context >= 1000000) return setOneMMarker(base, true)
  return raw
}

/* —— 模型参数归一 / 预设 —— */
const MODALITY_VALUES = new Set(INPUT_MODALITIES.map((item) => item.value))
const META_PRESETS = {
  'claude-sonnet-5-5': { displayName: 'Claude Sonnet 5.5', contextWindow: 1000000, inputModalities: ['text', 'image'] },
  'claude-opus-5-5': { displayName: 'Claude Opus 5.5', contextWindow: 1000000, inputModalities: ['text', 'image'] },
  'claude-haiku-5-5': { displayName: 'Claude Haiku 5.5', contextWindow: 1000000, inputModalities: ['text', 'image'] },
  'claude-sonnet-4-5': { displayName: 'Claude Sonnet 4.5', contextWindow: 200000, inputModalities: ['text', 'image'] },
  'claude-opus-4-5': { displayName: 'Claude Opus 4.5', contextWindow: 200000, inputModalities: ['text', 'image'] },
  'claude-sonnet-5': { displayName: 'Claude Sonnet 5', contextWindow: 1000000, inputModalities: ['text', 'image'] },
  'deepseek-flash': { displayName: 'DeepSeek Flash', contextWindow: 1048576, maxOutputTokens: 384000, inputModalities: ['text', 'image'] },
  'deepseek-v4.1-flash': { displayName: 'DeepSeek V4.1 Flash', contextWindow: 1048576, maxOutputTokens: 384000, inputModalities: ['text', 'image'] },
  'deepseek-v4.1-flash-1017': { displayName: 'DeepSeek V4.1 Flash 1017', contextWindow: 1000000, maxOutputTokens: 384000, inputModalities: ['text', 'image'] },
  'deepseek-v4-flash': { displayName: 'DeepSeek V4 Flash', contextWindow: 1000000, maxOutputTokens: 384000, inputModalities: ['text', 'image'] },
  'deepseek-chat': { displayName: 'DeepSeek Chat', contextWindow: 131072, inputModalities: ['text'] },
  'deepseek-reasoner': { displayName: 'DeepSeek Reasoner', contextWindow: 131072, inputModalities: ['text'] },
  'glm-5.3': { displayName: 'GLM-5.3', contextWindow: 1048576, maxOutputTokens: 128000, inputModalities: ['text'] },
  'glm-5.3-flash': { displayName: 'GLM-5.3-Flash', contextWindow: 1048576, maxOutputTokens: 128000, inputModalities: ['text', 'image'] },
  'glm-4.6': { displayName: 'GLM-4.6', contextWindow: 200000, inputModalities: ['text'] },
  'kimi-k3': { displayName: 'Kimi K3', contextWindow: 1048576, maxOutputTokens: 131072, inputModalities: ['text', 'image', 'video'] },
  'kimi-k3.1-pro': { displayName: 'Kimi K3.1 Pro', contextWindow: 1048576, maxOutputTokens: 131072, inputModalities: ['text', 'image'] },
  'kimi-k2.6': { displayName: 'Kimi K2.6', contextWindow: 262144, maxOutputTokens: 262144, inputModalities: ['text', 'image'] },
  'kimi-k2.7-code': { displayName: 'Kimi K2.7 Code', contextWindow: 262144, maxOutputTokens: 262144, inputModalities: ['text', 'image'] },
  'kimi-for-coding': { displayName: 'Kimi For Coding', contextWindow: 262144, inputModalities: ['text'] },
  'qwen3.8-max': { displayName: 'Qwen3.8 Max', contextWindow: 983616, maxOutputTokens: 131072, inputModalities: ['text', 'image', 'video'] },
  'qwen3.8-flash': { displayName: 'Qwen3.8 Flash', contextWindow: 983616, maxOutputTokens: 131072, inputModalities: ['text', 'image', 'video'] },
  'qwen3.7-plus': { displayName: 'Qwen3.7 Plus', contextWindow: 1000000, inputModalities: ['text', 'image', 'video'] },
  'qwen3-coder-plus': { displayName: 'Qwen3 Coder Plus', contextWindow: 131072, inputModalities: ['text'] },
  'gemini-3.8-flash': { displayName: 'Gemini 3.8 Flash', contextWindow: 1048576, maxOutputTokens: 65536, inputModalities: ['text', 'image'] },
  'gemini-3.6-flash': { displayName: 'Gemini 3.6 Flash', contextWindow: 1048576, maxOutputTokens: 65536, inputModalities: ['text', 'image', 'pdf', 'video', 'audio'] },
  'gemini-4-carbon': { displayName: 'Gemini 4 Carbon', contextWindow: 1048576, inputModalities: ['text', 'image'] },
  'gemini-4-hydrogen': { displayName: 'Gemini 4 Hydrogen', contextWindow: 1048576, inputModalities: ['text', 'image'] },
  'gemini-4-neon': { displayName: 'Gemini 4 Neon', contextWindow: 1048576, inputModalities: ['text', 'image'] },
  'minimax-m4': { displayName: 'MiniMax M4', contextWindow: 1000000, maxOutputTokens: 131072, inputModalities: ['text', 'image'] },
  'minimax-m3.1-flash': { displayName: 'MiniMax M3.1 Flash', contextWindow: 1000000, maxOutputTokens: 131072, inputModalities: ['text', 'image'] },
  'grok-4.7': { displayName: 'Grok 4.7', contextWindow: 256000, inputModalities: ['text', 'image'] },
  'grok-4': { displayName: 'Grok 4', contextWindow: 256000, inputModalities: ['text', 'image'] },
  'gpt-6.2-sol': { displayName: 'GPT-6.2 Sol', inputModalities: ['text', 'image'] },
  'gpt-6.1-sol': { displayName: 'GPT-6.1 Sol', inputModalities: ['text', 'image'] },
  'gpt-6-sol': { displayName: 'GPT-6 Sol', inputModalities: ['text', 'image'] },
  'gpt-5': { displayName: 'GPT-5', contextWindow: 400000, inputModalities: ['text', 'image'] },
  'gpt-4.1': { displayName: 'GPT-4.1', contextWindow: 1047576, inputModalities: ['text', 'image'] },
  'gpt-4o': { displayName: 'GPT-4o', contextWindow: 128000, inputModalities: ['text', 'image'] },
  'step-3.7-flash': { displayName: 'Step 3.7 Flash', inputModalities: ['text'] },
  'step-3.5-flash': { displayName: 'Step 3.5 Flash', inputModalities: ['text'] },
  hy3: { displayName: 'Hy3', contextWindow: 256000, inputModalities: ['text'] },
}

export function humanizeModelId(model) {
  const raw = stripOneMMarker(model).trim()
  const leaf = raw.split('/').pop() || raw
  if (!leaf) return ''
  return leaf.split(/[-_]+/).filter(Boolean).map((part) => {
    if (/^[a-z]/.test(part)) return part[0].toUpperCase() + part.slice(1)
    if (/^glm/i.test(part)) return 'GLM' + part.slice(3)
    return part
  }).join(' ')
}

export function inferModelMeta(model) {
  const raw = stripOneMMarker(model).trim()
  const key = raw.toLowerCase()
  const leaf = key.split('/').pop() || key
  const curated = META_PRESETS[key] || META_PRESETS[leaf]
  const hasMarker = hasOneMMarker(model)
  const meta = curated
    ? { displayName: curated.displayName, contextWindow: curated.contextWindow || 0, maxOutputTokens: curated.maxOutputTokens || 0, inputModalities: [...(curated.inputModalities || ['text'])] }
    : { displayName: humanizeModelId(raw), contextWindow: 0, maxOutputTokens: 0, inputModalities: ['text'] }
  if (!meta.contextWindow) {
    if (hasMarker) meta.contextWindow = 1048576
    else if (/^claude-/.test(leaf)) meta.contextWindow = 200000
    else if (/^gemini-/.test(leaf)) meta.contextWindow = 1048576
    else if (/^grok-4/.test(leaf)) meta.contextWindow = 256000
    else if (/^gpt-5/.test(leaf)) meta.contextWindow = 400000
    else if (/^gpt-4o|^gpt-4\.1/.test(leaf)) meta.contextWindow = 128000
    else if (/^kimi-k2/.test(leaf)) meta.contextWindow = 262144
    else if (/^qwen3-coder/.test(leaf)) meta.contextWindow = 131072
  }
  if (!curated && /vision|vl|gemini|claude|gpt-4|gpt-5|deepseek-flash|qwen3\.8/.test(leaf)) {
    meta.inputModalities = ['text', 'image']
  }
  return normalizeModelMeta(meta)
}

export function normalizeModelMeta(raw) {
  const source = raw && typeof raw === 'object' ? raw : {}
  const rawModalities = Array.isArray(source.inputModalities)
    ? source.inputModalities
    : Array.isArray(source.input_modalities)
      ? source.input_modalities
      : Array.isArray(source.modalities?.input)
        ? source.modalities.input
        : Array.isArray(source.modalities)
          ? source.modalities
          : null
  const modalities = []
  for (const item of rawModalities || ['text']) {
    const value = String(item || '').toLowerCase().trim()
    if (MODALITY_VALUES.has(value) && !modalities.includes(value)) modalities.push(value)
  }
  if (!modalities.length) modalities.push('text')
  const context = parseTokenCount(source.contextWindow ?? source.context_window ?? source.contextLength ?? source.context_length ?? source.context_limit ?? 0)
  const output = parseTokenCount(source.maxOutputTokens ?? source.max_output_tokens ?? source.maxTokens ?? source.max_tokens ?? source.max_completion_tokens ?? source.output_limit ?? 0)
  return {
    inputModalities: modalities,
    contextWindow: context && context > 0 ? context : 0,
    maxOutputTokens: output && output > 0 ? output : 0,
  }
}

export function metaFromFetchedEntry(entry, fallbackModel) {
  const inferred = inferModelMeta(entry?.id || fallbackModel || '')
  const meta = normalizeModelMeta({
    inputModalities: Array.isArray(entry?.inputModalities) && entry.inputModalities.length ? entry.inputModalities : inferred.inputModalities,
    contextWindow: entry?.contextWindow || inferred.contextWindow,
    maxOutputTokens: entry?.maxOutputTokens || inferred.maxOutputTokens,
  })
  return {
    displayName: String(entry?.displayName || inferred.displayName || ''),
    modelMeta: meta,
  }
}

/* —— 拉取参数配置归一 —— */
const FETCH_FORMATS = new Set(API_FORMATS.map((item) => item.value))
const FETCH_AUTHS = new Set(AUTH_MODES.map((item) => item.value))

function headersToText(raw) {
  if (!raw) return ''
  if (typeof raw === 'string') return raw
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    return Object.entries(raw).map(([key, value]) => `${key}: ${value}`).join('\n')
  }
  return ''
}

export function normalizeModelFetch(raw) {
  const source = raw && typeof raw === 'object' ? raw : {}
  const apiFormat = FETCH_FORMATS.has(source.apiFormat) ? source.apiFormat : 'auto'
  const authMode = FETCH_AUTHS.has(source.authMode) ? source.authMode : 'auto'
  return {
    modelsUrl: String(source.modelsUrl || '').trim(),
    apiFormat,
    authMode,
    userAgent: String(source.userAgent || '').trim(),
    headers: headersToText(source.headers ?? source.requestHeaders).trim(),
    includeNonChat: Boolean(source.includeNonChat),
  }
}

export function compactModelFetch(raw) {
  const cfg = normalizeModelFetch(raw)
  const hasValue = cfg.modelsUrl || cfg.apiFormat !== 'auto' || cfg.authMode !== 'auto' || cfg.userAgent || cfg.headers || cfg.includeNonChat
  return hasValue ? cfg : null
}

/** 解析自定义请求头：支持 JSON 对象或每行 `Key: Value` */
export function parseRequestHeaders(raw) {
  const text = String(raw || '').trim()
  if (!text) return {}
  if (text.startsWith('{')) {
    try {
      const parsed = JSON.parse(text)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return Object.fromEntries(Object.entries(parsed).map(([key, value]) => [String(key).trim(), String(value)]).filter(([key]) => key))
      }
    } catch { /* 回退按行解析 */ }
  }
  const headers = {}
  for (const line of text.split(/\r?\n/)) {
    const idx = line.indexOf(':')
    if (idx <= 0) continue
    const key = line.slice(0, idx).trim()
    const value = line.slice(idx + 1).trim()
    if (key) headers[key] = value
  }
  return headers
}

/* —— 自定义 KV —— */
export function normalizeCustomKv(raw) {
  if (!raw) return []
  const rows = []
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue
      const key = String(item.key ?? item.k ?? '').trim()
      if (!key) continue
      rows.push({ key, value: String(item.value ?? item.v ?? '') })
    }
  } else if (typeof raw === 'object') {
    for (const [key, value] of Object.entries(raw)) {
      const clean = String(key || '').trim()
      if (clean) rows.push({ key: clean, value: String(value ?? '') })
    }
  }
  return rows
}

function parseKvScalar(value) {
  const text = String(value ?? '').trim()
  if (/^(true|false)$/i.test(text)) return text.toLowerCase() === 'true'
  if (/^-?\d+(?:\.\d+)?$/.test(text)) return Number(text)
  return String(value ?? '')
}

export function customKvToObject(kv, { parseScalars = false } = {}) {
  const out = {}
  for (const row of normalizeCustomKv(kv)) {
    out[row.key] = parseScalars ? parseKvScalar(row.value) : row.value
  }
  return out
}

/* —— 模型列表 URL 候选 —— */
function endsWithVersionSegment(url) {
  const last = url.split('/').pop() || ''
  return /^v\d+$/.test(last)
}

function stripCompatSuffix(url) {
  for (const suffix of KNOWN_COMPAT_SUFFIXES) {
    if (url.endsWith(suffix)) return url.slice(0, -suffix.length)
  }
  return null
}

function withQuery(url, query) {
  if (!query) return url
  return url + (url.includes('?') ? '&' : '?') + query
}

/** baseURL + 拉取配置 → 模型列表候选 URL（顺序即尝试顺序，最多 4 条） */
export function buildModelsUrlCandidates(baseUrl, options = {}) {
  const trimmed = String(baseUrl || '').trim().replace(/\/+$/, '')
  const cfg = normalizeModelFetch(options)
  if (cfg.modelsUrl) {
    if (/^https?:\/\//i.test(cfg.modelsUrl)) return [cfg.modelsUrl]
    if (/^https?:\/\//i.test(trimmed)) return [trimmed + (cfg.modelsUrl.startsWith('/') ? cfg.modelsUrl : '/' + cfg.modelsUrl)]
    return []
  }
  if (!/^https?:\/\//i.test(trimmed)) return []
  const candidates = []
  if (cfg.apiFormat === 'gemini') {
    if (/\/v1beta\/openai\/v1$/.test(trimmed)) {
      const root = trimmed.replace(/\/v1beta\/openai\/v1$/, '')
      candidates.push(withQuery(root + '/v1beta/models', 'pageSize=1000'))
      candidates.push(withQuery(root + '/v1beta/openai/models', ''))
    } else if (/\/v1beta$/.test(trimmed)) {
      candidates.push(withQuery(trimmed + '/models', 'pageSize=1000'))
    } else {
      candidates.push(withQuery(trimmed + '/v1beta/models', 'pageSize=1000'))
    }
    candidates.push(trimmed + '/v1beta/openai/models')
    return [...new Set(candidates)].slice(0, 4)
  }
  if (endsWithVersionSegment(trimmed)) {
    candidates.push(trimmed + '/models')
  } else {
    candidates.push(trimmed + '/v1/models')
  }
  const stripped = stripCompatSuffix(trimmed)
  if (stripped && /^https?:\/\//i.test(stripped)) {
    const root = stripped.replace(/\/+$/, '')
    if (root) {
      candidates.push(root + '/v1/models')
      candidates.push(root + '/models')
      if (trimmed.endsWith('/apps/anthropic')) candidates.push(root + '/compatible-mode/v1/models')
    }
  }
  return [...new Set(candidates)].slice(0, 4)
}

function parseBody(body) {
  if (body && typeof body === 'object') return body
  const text = typeof body === 'string' ? body : ''
  if (!text.trim()) throw new Error('模型列表响应为空')
  try { return JSON.parse(text) } catch { throw new Error('模型列表不是有效 JSON') }
}

function positiveNumber(...values) {
  for (const value of values) {
    if (value === null || value === undefined || value === '') continue
    const parsed = parseTokenCount(value)
    if (parsed && parsed > 0) return parsed
  }
  return 0
}

function modalitiesOf(item) {
  const raw = [
    item.input_modalities,
    item.inputModalities,
    item.modalities?.input,
    item.architecture?.input_modalities,
    item.capabilities ? ['text', ...(item.capabilities.vision || item.capabilities.image ? ['image'] : []), ...(item.capabilities.audio ? ['audio'] : []), ...(item.capabilities.video ? ['video'] : [])] : null,
    item.vision === true ? ['text', 'image'] : null,
  ].find((value) => Array.isArray(value) && value.length)
  if (!raw) return []
  const out = []
  for (const value of raw) {
    const v = String(value || '').toLowerCase().trim()
    if (MODALITY_VALUES.has(v) && !out.includes(v)) out.push(v)
  }
  return out
}

function entryFromItem(item, format) {
  if (!item || typeof item !== 'object') return null
  let id = ''
  if (format === 'gemini') {
    const name = typeof item.name === 'string' ? item.name : ''
    id = name.startsWith('models/') ? name.slice('models/'.length) : (item.id || name || '')
  } else {
    id = [item.slug, item.id, item.model].find((v) => typeof v === 'string' && v.trim()) || ''
    if (!id && typeof item.name === 'string' && item.name.startsWith('models/')) id = item.name.slice('models/'.length)
  }
  id = String(id || '').trim()
  if (!id) return null
  const displayName = String(item.displayName ?? item.display_name ?? item.display ?? item.name ?? '').trim()
  return {
    id,
    displayName: displayName && !displayName.startsWith('models/') ? displayName : '',
    contextWindow: positiveNumber(
      item.context_window, item.contextWindow, item.context_length, item.contextLength,
      item.context_limit, item.contextLimit, item.max_context_tokens, item.max_input_tokens,
      item.inputTokenLimit, item.top_provider?.context_length, item.limit?.context,
    ),
    maxOutputTokens: positiveNumber(
      item.max_output_tokens, item.maxOutputTokens, item.max_completion_tokens, item.maxTokens,
      item.max_tokens, item.outputTokenLimit, item.outputLimit, item.top_provider?.max_completion_tokens,
      item.limit?.output,
    ),
    inputModalities: modalitiesOf(item),
    endpointTypes: Array.isArray(item.supported_endpoint_types) ? item.supported_endpoint_types : null,
    methods: Array.isArray(item.supportedGenerationMethods) ? item.supportedGenerationMethods : null,
  }
}

function isChatEntry(entry) {
  if (entry.endpointTypes && entry.endpointTypes.length) {
    const types = entry.endpointTypes.map((t) => String(t || '').toLowerCase())
    if (types.every((t) => NON_CHAT_TYPES.has(t))) return false
    if (!types.some((t) => CHAT_TYPES.has(t)) && types.every((t) => /image|video|embed|rerank|tts|speech|audio/.test(t))) return false
  }
  if (entry.methods && entry.methods.length) {
    const methods = entry.methods.map((m) => String(m))
    if (!methods.includes('generateContent') && methods.some((m) => /embed|imagen|predict/i.test(m))) return false
  }
  return true
}

/** 解析目录响应为带元数据的模型条目（去重合并，排序） */
export function parseModelsResponseDetailed(body, options = {}) {
  const payload = parseBody(body)
  const includeNonChat = Boolean(options.includeNonChat)
  const entries = new Map()
  const add = (item, format) => {
    const entry = entryFromItem(item, format)
    if (!entry) return
    if (!includeNonChat && !isChatEntry(entry)) return
    const prev = entries.get(entry.id)
    if (!prev) {
      entries.set(entry.id, entry)
      return
    }
    // 同一模型在多个分组重复出现时保留更完整的元数据
    entries.set(entry.id, {
      ...prev,
      displayName: prev.displayName || entry.displayName,
      contextWindow: prev.contextWindow || entry.contextWindow,
      maxOutputTokens: prev.maxOutputTokens || entry.maxOutputTokens,
      inputModalities: prev.inputModalities.length >= entry.inputModalities.length ? prev.inputModalities : entry.inputModalities,
    })
  }
  if (Array.isArray(payload?.data)) {
    for (const item of payload.data) add(item, 'openai')
  }
  if (Array.isArray(payload?.models)) {
    const gemini = options.apiFormat === 'gemini' || payload.models.some((item) => item && (item.supportedGenerationMethods || item.inputTokenLimit !== undefined))
    for (const item of payload.models) add(item, gemini ? 'gemini' : 'openai')
  }
  return [...entries.values()].sort((a, b) => a.id.localeCompare(b.id))
}

/** 兼容旧调用：解析为去重排序后的模型 id 列表 */
export function parseModelsResponse(body, options = {}) {
  return parseModelsResponseDetailed(body, options).map((entry) => entry.id)
}

function resolveAuthMode(cfg) {
  if (cfg.authMode !== 'auto') return cfg.authMode
  if (cfg.apiFormat === 'anthropic') return 'anthropic'
  if (cfg.apiFormat === 'gemini') return 'google'
  return 'bearer'
}

function buildHeaders(apiKey, cfg) {
  const headers = { 'User-Agent': cfg.userAgent || 'eNest-ccswitch' }
  const key = String(apiKey || '').trim()
  const mode = resolveAuthMode(cfg)
  if (key) {
    if (mode === 'bearer') headers.Authorization = 'Bearer ' + key
    else if (mode === 'anthropic') {
      headers['x-api-key'] = key
      headers['anthropic-version'] = '2023-06-01'
    } else if (mode === 'google') headers['x-goog-api-key'] = key
  }
  // 用户显式请求头最后合并，允许覆盖默认头
  Object.assign(headers, parseRequestHeaders(cfg.headers))
  return headers
}

/** 通过宿主 net.fetch（走用户代理配置）拉取模型列表与参数 */
export async function fetchModels(baseUrl, apiKey, options = {}) {
  const cfg = normalizeModelFetch(options)
  const candidates = buildModelsUrlCandidates(baseUrl, cfg)
  if (candidates.length === 0) throw new Error('Base URL 必须是 http(s):// 开头，或填写完整模型列表 URL')
  const headers = buildHeaders(apiKey, cfg)
  let lastError = ''
  for (const url of candidates) {
    let response
    try {
      response = await netFetch({ url, method: 'GET', headers, timeoutMs: 15000 })
    } catch (error) {
      return { models: [], entries: [], url, error: errMsg(error) }
    }
    const status = Number(response?.status || 0)
    if (status >= 200 && status < 300) {
      try {
        const entries = parseModelsResponseDetailed(response.body, { ...cfg, apiFormat: cfg.apiFormat === 'auto' && /gemini/i.test(url) ? 'gemini' : cfg.apiFormat })
        return { models: entries.map((entry) => entry.id), entries, url }
      } catch (error) {
        return { models: [], entries: [], url, error: errMsg(error) }
      }
    }
    const snippet = typeof response?.body === 'string' ? response.body.slice(0, 180) : ''
    lastError = `HTTP ${status}${snippet ? '：' + snippet.replace(/\s+/g, ' ').trim() : ''}`
    if (status !== 404 && status !== 405) break
  }
  return { models: [], entries: [], url: candidates[0], error: lastError || '模型列表拉取失败' }
}
