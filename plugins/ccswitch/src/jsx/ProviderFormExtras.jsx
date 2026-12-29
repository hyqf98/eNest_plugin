/**
 * 供应商编辑抽屉的进阶配置：模型拉取基础参数、模型参数（模态/窗口/输出/显示名）、
 * 思考强度与自定义 KV。受控组件，状态由 App.jsx 的 pf 统一持有，保存时统一落库。
 */
import { pkIcon } from '@enest/plugin-kit/icons'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '../ui/index.jsx'
import {
  API_FORMATS, AUTH_MODES, INPUT_MODALITIES,
  MODEL_CONTEXT_PRESETS, MODEL_OUTPUT_PRESETS,
  parseTokenCount, formatTokenCount, tokenInputValue,
  normalizeModelMeta, inferModelMeta, normalizeModelFetch, normalizeCustomKv,
  effectiveClaudeModel,
} from '../js/models.js'
import { REASONING_EFFORTS } from '../js/providers.js'

const KV_SUGGESTIONS = {
  'claude-code': [
    'CLAUDE_CODE_EFFORT_LEVEL',
    'CLAUDE_CODE_MAX_CONTEXT_TOKENS',
    'CLAUDE_CODE_AUTO_COMPACT_WINDOW',
    'CLAUDE_CODE_MAX_OUTPUT_TOKENS',
    'CLAUDE_CODE_SUBAGENT_MODEL',
    'ANTHROPIC_DEFAULT_SONNET_MODEL',
    'ANTHROPIC_DEFAULT_OPUS_MODEL',
    'ANTHROPIC_DEFAULT_SONNET_MODEL_NAME',
  ],
  'gemini-cli': ['GEMINI_THINKING_LEVEL', 'GEMINI_CLI_CUSTOM_HEADERS'],
  codex: ['model_reasoning_effort', 'model_context_window', 'model_max_output_tokens', 'model_verbosity'],
  'grok-build': ['reasoning_effort', 'model_context_window'],
  opencode: ['timeout', 'setCacheKey'],
  openclaw: ['api', 'reasoningEffort'],
  pi: ['headers', 'compat'],
  hermes: ['reasoning_effort', 'api_mode'],
  'minimax-code': ['reasoning_effort'],
  zcode: ['reasoningEffort'],
}

function patchFetch(setPf, patch) {
  setPf((f) => ({ ...f, modelFetch: { ...f.modelFetch, ...patch } }))
}

// 模型名允许手输，候选列表通过共享菜单挂到抽屉外，按窗口剩余空间向上或向下展开。
export function ProviderModelPicker({ value, entries, onChange, onSelect, open, onOpenChange }) {
  return (
    <div className="model-combo">
      <input id="pf-model" type="text" className="mono" aria-label="模型" autoComplete="off"
        placeholder="如 deepseek-chat / gpt-5，也可从列表选择"
        value={value} onChange={event => onChange(event.target.value)}
        onKeyDown={event => {
          if (event.key !== 'ArrowDown' || event.nativeEvent.isComposing || !entries.length) return
          event.preventDefault()
          onOpenChange(true)
        }} />
      <DropdownMenu modal={false} open={open} onOpenChange={onOpenChange}>
        <DropdownMenuTrigger asChild>
          <button type="button" className="model-combo-toggle" aria-label="选择模型"
            title={entries.length ? '从 ' + entries.length + ' 个模型中选择' : '先拉取模型列表'} disabled={!entries.length}
            dangerouslySetInnerHTML={{ __html: pkIcon(open ? 'chevronUp' : 'chevronDown', 14) }} />
        </DropdownMenuTrigger>
        <DropdownMenuContent aria-label="选择模型" className="model-combo-list" sideOffset={10}>
          {entries.map(entry => {
            const details = [
              entry.displayName && entry.displayName !== entry.id ? entry.displayName : '',
              entry.contextWindow ? '上下文 ' + formatTokenCount(entry.contextWindow) : '',
            ].filter(Boolean).join(' · ')
            return (
              <DropdownMenuItem key={entry.id} textValue={entry.id} onSelect={() => onSelect(entry)}
                className={'model-combo-option' + (entry.id === value ? ' selected' : '')}>
                <span className="model-combo-id mono">{entry.id}</span>
                {details && <span className="model-combo-meta">{details}</span>}
              </DropdownMenuItem>
            )
          })}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

function MetaChips({ meta, onChange }) {
  return (
    <div className="meta-chips">
      {INPUT_MODALITIES.map((item) => (
        <button
          key={item.value}
          type="button"
          className={'chip' + (meta.inputModalities.includes(item.value) ? ' on' : '')}
          aria-pressed={meta.inputModalities.includes(item.value)}
          onClick={() => {
            const next = meta.inputModalities.includes(item.value)
              ? meta.inputModalities.filter((value) => value !== item.value)
              : [...meta.inputModalities, item.value]
            onChange({ ...meta, inputModalities: next.length ? next : ['text'] })
          }}
        >{item.label}</button>
      ))}
    </div>
  )
}

function TokenField({ id, label, input, presets, placeholder, onInput, onPick }) {
  const parsed = parseTokenCount(input)
  return (
    <div className="field model-param-field">
      <span>{label}</span>
      <div className="token-row">
        <input
          id={id}
          type="text"
          className="mono"
          inputMode="text"
          placeholder={placeholder}
          value={input}
          onChange={(event) => onInput(event.target.value)}
        />
        <span className="token-preview mono">
          {parsed === null ? '格式无效' : parsed > 0 ? formatTokenCount(parsed) + ' tokens' : '自动'}
        </span>
      </div>
      <div className="token-presets">
        {presets.map((preset) => (
          <button
            key={preset.label}
            type="button"
            className={'chip' + (parsed === preset.value ? ' on' : '')}
            onClick={() => onPick(preset.value)}
          >{preset.label}</button>
        ))}
      </div>
      <div className="field-hint">支持 1M / 256K 这类短写，或直接填原始数字。</div>
    </div>
  )
}

function CustomKvEditor({ pf, setPf }) {
  const rows = normalizeCustomKv(pf.customKv)
  const apps = [...(pf.appsSel || [])]
  const suggestions = [...new Set(apps.flatMap((app) => KV_SUGGESTIONS[app] || []))]
  const updateRows = (next) => setPf((f) => ({ ...f, customKv: next }))
  const setRow = (index, patch) => {
    const next = rows.map((row, i) => (i === index ? { ...row, ...patch } : row))
    updateRows(next)
  }
  const addRow = (key = '') => {
    if (key && rows.some((row) => row.key === key)) return
    updateRows([...rows, { key, value: '' }])
  }
  return (
    <div className="field kv-editor" id="pf-custom-kv">
      <span>思考 / 自定义 KV（高级）</span>
      <div className="field-hint">
        Claude Code 写入 env；Codex / Grok / Hermes / MiniMax 写入顶层；OpenCode / Pi / ZCode 写入供应商 options，
        OpenClaw 写入供应商条目。同名键会覆盖上面的自动生成值。
      </div>
      {suggestions.length > 0 && (
        <div className="kv-suggestions">
          <span className="field-hint">常用键：</span>
          {suggestions.map((key) => (
            <button
              key={key}
              type="button"
              className="chip"
              onClick={() => addRow(key)}
            >{key}</button>
          ))}
        </div>
      )}
      {rows.length > 0 && (
        <div className="kv-rows">
          {rows.map((row, index) => (
            <div className="kv-row" key={index}>
              <input
                type="text"
                className="mono"
                placeholder="键名"
                aria-label={'自定义 KV 键名 ' + (index + 1)}
                value={row.key}
                onChange={(event) => setRow(index, { key: event.target.value })}
              />
              <input
                type="text"
                className="mono"
                placeholder="值"
                aria-label={'自定义 KV 值 ' + (index + 1)}
                value={row.value}
                onChange={(event) => setRow(index, { value: event.target.value })}
              />
              <button
                type="button"
                className="pk-btn pk-btn-sm pk-btn-ghost"
                aria-label={'删除自定义 KV ' + (index + 1)}
                onClick={() => updateRows(rows.filter((_, i) => i !== index))}
              ><span aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon('close', 14) }} /></button>
            </div>
          ))}
        </div>
      )}
      <button type="button" className="pk-btn pk-btn-sm kv-add" onClick={() => addRow()}>
        + 添加键值对
      </button>
    </div>
  )
}

export function ProviderFetchFields({ pf, setPf, onModelsUrlChange }) {
  const fetch = normalizeModelFetch(pf.modelFetch)
  const fetchCustomized = Boolean(fetch.modelsUrl || fetch.apiFormat !== 'auto' || fetch.authMode !== 'auto' || fetch.userAgent || fetch.headers || fetch.includeNonChat)
  return (
    <section className="fetch-basics" id="pf-model-fetch-config" aria-label="模型拉取基础参数">
      <div className="fetch-basics-head">
        <span className="section-label">模型拉取</span>
        {fetchCustomized && <span className="field-hint">已自定义</span>}
      </div>
      <div className="field-grid">
        <label className="field">
          <span>API 格式</span>
          <select value={fetch.apiFormat || 'auto'} onChange={(event) => patchFetch(setPf, { apiFormat: event.target.value })}>
            {API_FORMATS.map((opt) => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
          </select>
        </label>
        <label className="field">
          <span>认证方式</span>
          <select value={fetch.authMode || 'auto'} onChange={(event) => patchFetch(setPf, { authMode: event.target.value })}>
            {AUTH_MODES.map((opt) => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
          </select>
        </label>
      </div>
      <label className="field">
        <span>User-Agent</span>
        <input
          type="text"
          className="mono"
          placeholder="默认 eNest-ccswitch"
          value={fetch.userAgent || ''}
          onInput={(event) => patchFetch(setPf, { userAgent: event.target.value })}
        />
      </label>
      <label className="field">
        <span>自定义请求头</span>
        <textarea
          className="mono"
          rows={2}
          placeholder={'每行一个 Key: Value，或 JSON 对象\nX-Customer-Header: value'}
          value={fetch.headers || ''}
          onInput={(event) => patchFetch(setPf, { headers: event.target.value })}
        />
      </label>
      <label className="field">
        <span>完整模型列表 URL（可选）</span>
        <input
          type="text"
          className="mono"
          placeholder="留空则按 Base URL 自动推导；如 https://api.deepseek.com/models"
          value={fetch.modelsUrl || ''}
          onInput={event => onModelsUrlChange(event.target.value)}
        />
        <div className="field-hint">填写后跳过推导直接请求；相对路径会拼在 Base URL 后。</div>
      </label>
      <label className="field checkbox-row">
        <input
          type="checkbox"
          checked={Boolean(fetch.includeNonChat)}
          onChange={(event) => patchFetch(setPf, { includeNonChat: event.target.checked })}
        />
        <span>包含非聊天模型（嵌入、图像生成、视频、重排等）</span>
      </label>
    </section>
  )
}

export function ProviderFormExtras({ pf, setPf }) {
  const meta = normalizeModelMeta(pf.modelMeta)
  const model = String(pf.model || '').trim()
  const hasClaude = (pf.appsSel || new Set()).has('claude-code')
  const claudeEffective = effectiveClaudeModel(model, meta)

  const setMeta = (next) => setPf((f) => ({ ...f, modelMeta: normalizeModelMeta(next) }))
  const setContextText = (text) => {
    const parsed = parseTokenCount(text)
    setPf((f) => ({
      ...f,
      contextText: text,
      modelMeta: parsed === null ? normalizeModelMeta(f.modelMeta) : normalizeModelMeta({ ...normalizeModelMeta(f.modelMeta), contextWindow: parsed }),
    }))
  }
  const setOutputText = (text) => {
    const parsed = parseTokenCount(text)
    setPf((f) => ({
      ...f,
      outputText: text,
      modelMeta: parsed === null ? normalizeModelMeta(f.modelMeta) : normalizeModelMeta({ ...normalizeModelMeta(f.modelMeta), maxOutputTokens: parsed }),
    }))
  }
  const pickContext = (value) => setPf((f) => ({
    ...f,
    contextText: tokenInputValue(value),
    modelMeta: normalizeModelMeta({ ...normalizeModelMeta(f.modelMeta), contextWindow: value }),
  }))
  const pickOutput = (value) => setPf((f) => ({
    ...f,
    outputText: tokenInputValue(value),
    modelMeta: normalizeModelMeta({ ...normalizeModelMeta(f.modelMeta), maxOutputTokens: value }),
  }))
  const applyModelPreset = () => {
    if (!model) return
    const inferred = inferModelMeta(model)
    setPf((f) => ({
      ...f,
      modelDisplayName: f.modelDisplayName && f.modelDisplayName !== inferModelMeta(f.model).displayName ? f.modelDisplayName : inferred.displayName,
      modelMeta: inferred,
      contextText: tokenInputValue(inferred.contextWindow),
      outputText: tokenInputValue(inferred.maxOutputTokens),
    }))
  }

  return (
    <>
      {model ? (
        <section className="model-params" id="pf-model-params" aria-label="模型参数">
          <div className="model-params-head">
            <span className="section-label">模型参数</span>
            <button type="button" className="pk-btn pk-btn-sm" onClick={applyModelPreset}>套用内置预设</button>
          </div>
          <label className="field">
            <span>模型显示名</span>
            <input
              type="text"
              placeholder={inferModelMeta(model).displayName || model}
              value={pf.modelDisplayName || ''}
              onInput={(event) => setPf((f) => ({ ...f, modelDisplayName: event.target.value }))}
            />
            <div className="field-hint">Claude Code 写入各档位 *_MODEL_NAME；其它应用写入模型名称字段。</div>
          </label>
          <div className="field">
            <span>输入能力</span>
            <MetaChips meta={meta} onChange={setMeta} />
          </div>
          <TokenField
            id="pf-context-window"
            label="上下文窗口"
            input={pf.contextText ?? tokenInputValue(meta.contextWindow)}
            presets={MODEL_CONTEXT_PRESETS}
            placeholder="如 1M / 256K / 983616"
            onInput={setContextText}
            onPick={pickContext}
          />
          <TokenField
            id="pf-max-output"
            label="最大输出"
            input={pf.outputText ?? tokenInputValue(meta.maxOutputTokens)}
            presets={MODEL_OUTPUT_PRESETS}
            placeholder="如 128K / 356K / 384000"
            onInput={setOutputText}
            onPick={pickOutput}
          />
          {hasClaude && claudeEffective && (
            <div className="field-hint claude-model-preview" id="pf-claude-effective">
              Claude Code 写入模型：<span className="mono">{claudeEffective}</span>
              {meta.contextWindow >= 1000000 ? '（根据 1M 上下文自动附加 [1m] 标记）' : ''}
            </div>
          )}
        </section>
      ) : (
        <div className="field-hint model-params-empty">填写或拉取模型后，在这里动态配置模态、上下文窗口、最大输出和显示名。</div>
      )}

      <label className="field"><span>思考强度</span>
        <select id="pf-reasoning" value={pf.reasoningEffort}
          onChange={(e) => setPf((f) => ({ ...f, reasoningEffort: e.target.value }))}>
          {REASONING_EFFORTS.map((opt) => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
        </select>
        <div className="field-hint">按应用写入对应字段；Claude Code 写入 CLAUDE_CODE_EFFORT_LEVEL（支持 low / medium / high / max），需要更细档位时用下面的 KV 覆盖。</div>
      </label>

      <CustomKvEditor pf={pf} setPf={setPf} />
    </>
  )
}
