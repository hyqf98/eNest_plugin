/**
 * SettingsDialog — 画布设置，独立于当前流程草稿。
 * 分组：图像 API / 大模型 Chat / 默认参数 / 外观 / 存储。
 * 密钥只写 vault（secretRef），编辑时留空 = 保持不变。
 */
import { useEffect, useState } from 'react'
import * as React from 'react'
import * as UI from '../ui/index.jsx'
import { createToolSettings } from '@enest/plugin-kit/tool-settings'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import '@enest/plugin-kit/tool-settings.css'
import { normalizeBaseUrl, upsertProvider, removeProvider, PROVIDER_KIND } from '../js/providers.mjs'
import { openaiImagesProtocol, openaiChatProtocol } from '../js/providers.mjs'
import { PAPERS } from '../js/theme.mjs'
import { storageUsage } from '../js/assets.mjs'
import { listAssets, deleteAsset } from '../js/assets.mjs'

const { Button, Input, Segmented, Select, Slider } = UI
const { SettingsFrame, SettingsGroup, SettingsRow } = createToolSettings(React, UI)

const SECTIONS = [
  { id: 'images', label: '图像 API' },
  { id: 'chat', label: '大模型' },
  { id: 'defaults', label: '默认参数' },
  { id: 'appearance', label: '外观' },
  { id: 'storage', label: '存储' }
]

function formatBytes(bytes) {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${bytes} B`
}

const KIND_META = {
  [PROVIDER_KIND.IMAGES]: {
    defaultModel: 'gpt-image-1',
    desc: 'OpenAI Images 协议（文生图 / 图生图）。地址填到根或 /v1 均可，软件自动拼接 /images/generations 与 /images/edits；one-api / new-api 等中转站同样适用。密钥仅存宿主保险库，页面不留明文。',
    test: provider => openaiImagesProtocol.test(provider)
  },
  [PROVIDER_KIND.CHAT]: {
    defaultModel: 'gpt-4o-mini',
    desc: 'OpenAI Chat Completions 协议，供「LLM 提示词优化」节点调用大模型。地址填到根或 /v1 均可，软件自动拼接 /chat/completions；兼容任意 OpenAI 风格中转站与自建网关。',
    test: provider => openaiChatProtocol.test(provider)
  }
}

/** 按 kind 复用的供应商 CRUD（images / chat 共用逻辑，只差路径与默认模型） */
function ProviderSection({ kind, providers, onChange }) {
  const meta = KIND_META[kind]
  const list = providers.filter(p => (p.kind ?? PROVIDER_KIND.IMAGES) === kind)
  const [draft, setDraft] = useState({ id: '', name: '', baseUrl: '', model: meta.defaultModel })
  const [apiKey, setApiKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [testing, setTesting] = useState('')
  const [testResult, setTestResult] = useState(null)
  const [error, setError] = useState('')

  const reset = () => { setDraft({ id: '', name: '', baseUrl: '', model: meta.defaultModel }); setApiKey('') }

  async function addOrUpdate() {
    setError('')
    if (!draft.name.trim() || !draft.baseUrl.trim()) { setError('名称与地址必填'); return }
    setBusy(true)
    try {
      const id = draft.id || `p${Date.now().toString(36)}`
      const makingDefault = !list.length || !list.some(p => p.isDefault)
      await upsertProvider({ id, name: draft.name.trim(), baseUrl: draft.baseUrl, model: draft.model.trim() || meta.defaultModel, kind, isDefault: draft.isDefault || makingDefault }, apiKey)
      onChange()
      reset()
    } catch (err) {
      setError(pluginErrorMessage(err, '供应商设置保存失败，请检查名称和地址后重试。'))
    } finally { setBusy(false) }
  }

  async function test(provider) {
    setTesting(provider.id); setTestResult(null)
    try {
      await meta.test(provider)
      setTestResult({ id: provider.id, ok: true, message: '连接成功' })
    } catch (err) {
      setTestResult({ id: provider.id, ok: false, message: pluginErrorMessage(err, '连接失败，请检查供应商地址和密钥后重试。') })
    } finally { setTesting('') }
  }

  return <div className="ac-set-section">
    <p className="ac-set-desc">{meta.desc}</p>
    <div className="ac-provider-list">
      {list.length === 0 && <div className="pk-empty-state is-compact"><span>暂无供应商</span></div>}
      {list.map(p => (
        <div key={p.id} className="ac-provider-row">
          <div className="ac-provider-main">
            <div className="ac-provider-title">
              <strong>{p.name}</strong>
              {p.isDefault && <span className="ac-tag">默认</span>}
              {testResult?.id === p.id && <span className={`ac-tag ${testResult.ok ? 'ac-tag-ok' : 'ac-tag-err'}`}>{testResult.message.slice(0, 60)}</span>}
            </div>
            <div className="ac-provider-sub" title={p.baseUrl}>{p.baseUrl} · {p.model}{p.secretRef ? ' · 密钥已保管' : ' · 未配密钥'}</div>
          </div>
          <div className="ac-provider-actions">
            <Button size="sm" variant="ghost" disabled={testing === p.id} onClick={() => test(p)}>{testing === p.id ? <><span className="enest-runner" aria-hidden="true" />测试中…</> : '测试'}</Button>
            {!p.isDefault && <Button size="sm" variant="ghost" onClick={async () => { await upsertProvider({ ...p, isDefault: true }); onChange() }}>设为默认</Button>}
            <Button size="sm" variant="ghost" onClick={() => setDraft({ id: p.id, name: p.name, baseUrl: p.baseUrl, model: p.model, isDefault: p.isDefault })}>编辑</Button>
            <Button size="sm" variant="danger" onClick={async () => { await removeProvider(p.id); onChange() }}>删除</Button>
          </div>
        </div>
      ))}
    </div>
    <div className="ac-provider-form">
      <div className="ac-provider-form-title">{draft.id ? '编辑供应商' : '添加供应商'}</div>
      <div className="ac-form-grid">
        <label>名称<Input value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} placeholder={kind === PROVIDER_KIND.CHAT ? '如 OpenAI Chat / 某中转站' : '如 OpenAI 官方 / 某中转站'} /></label>
        <label>模型<Input value={draft.model} onChange={e => setDraft({ ...draft, model: e.target.value })} placeholder={meta.defaultModel} /></label>
        <label className="ac-form-wide">接口地址（baseUrl）<Input value={draft.baseUrl} onChange={e => setDraft({ ...draft, baseUrl: e.target.value })} placeholder="https://api.openai.com/v1" /></label>
        <label className="ac-form-wide">API Key{draft.id ? '（留空 = 保持不变）' : ''}<Input type="password" value={apiKey} onChange={e => setApiKey(e.target.value)} placeholder="sk-…" autoComplete="off" /></label>
      </div>
      {error && <div className="ac-error" role="alert">{error}</div>}
      <div className="ac-form-actions">
        {draft.id && <Button size="sm" variant="ghost" onClick={reset}>取消编辑</Button>}
        <Button size="sm" variant="primary" disabled={busy} onClick={addOrUpdate}>{draft.id ? '保存修改' : '添加'}</Button>
      </div>
    </div>
  </div>
}

function DefaultsSection({ prefs, onChange }) {
  return <div className="ac-set-section">
    <SettingsGroup title="图像输出">
      <SettingsRow label="默认尺寸">
        <Select ariaLabel="默认尺寸" value={prefs.defaultSize} onChange={v => onChange({ ...prefs, defaultSize: v })} options={[
          { label: '自动', value: 'auto' }, { label: '1024 × 1024', value: '1024x1024' },
          { label: '1536 × 1024', value: '1536x1024' }, { label: '1024 × 1536', value: '1024x1536' }
        ]} />
      </SettingsRow>
      <SettingsRow label="默认质量">
        <Select ariaLabel="默认质量" value={prefs.defaultQuality} onChange={v => onChange({ ...prefs, defaultQuality: v })} options={[
          { label: '自动', value: 'auto' }, { label: '低', value: 'low' }, { label: '中', value: 'medium' }, { label: '高', value: 'high' }
        ]} />
      </SettingsRow>
    </SettingsGroup>
  </div>
}

function AppearanceSection({ prefs, onChange }) {
  return <div className="ac-set-section">
    <SettingsGroup title="纸面与描边">
      <SettingsRow label="纸面" note="跟随 eNest 按其浅色／深色外观自动切换。">
        <Select value={prefs.paper} onChange={v => onChange({ ...prefs, paper: v })}
          options={PAPERS.map(p => ({ label: p.label, value: p.id }))} ariaLabel="纸面主题" />
      </SettingsRow>
      <SettingsRow label="抖动幅度">
        <span className="ac-slider-row"><Slider value={[prefs.roughness]} min={0} max={2} step={0.1}
          aria-label="抖动幅度" onValueChange={([v]) => onChange({ ...prefs, roughness: v })} /><em>{prefs.roughness.toFixed(1)}</em></span>
      </SettingsRow>
      <SettingsRow label="点阵网格">
        <Segmented value={prefs.grid} onChange={v => onChange({ ...prefs, grid: v })}
          options={[{ label: '点阵', value: 'dots' }, { label: '空白', value: 'none' }]} ariaLabel="点阵网格" />
      </SettingsRow>
    </SettingsGroup>
  </div>
}

function StorageSection({ onChanged }) {
  const [usage, setUsage] = useState(null)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  async function refresh() {
    setFailed(false)
    try {
      setUsage(await storageUsage())
    } catch {
      setUsage(null)
      setFailed(true)
    }
  }
  useEffect(() => { void refresh() }, [])
  async function clearAll() {
    setBusy(true)
    try {
      for (const asset of await listAssets()) await deleteAsset(asset.assetId)
      await refresh(); onChanged?.()
    } finally { setBusy(false); setConfirming(false) }
  }
  if (failed) {
    return <div className="ac-storage-row">
      <span role="alert">无法统计图片素材，请重试。</span>
      <Button size="sm" variant="ghost" onClick={refresh}>重试</Button>
    </div>
  }
  if (!usage) return <div className="pk-loading-state is-compact" role="status">正在统计图片素材…</div>
  if (usage.count === 0) {
    return <div className="pk-empty-state is-compact" role="status">
      <strong className="pk-empty-title">暂无图片素材</strong>
      <span>已用 {formatBytes(usage.bytes)} / 1 GB</span>
    </div>
  }
  return <div className="ac-set-section">
    <div className="ac-storage-row">
      <span>{usage.count} 张 · {formatBytes(usage.bytes)} / 1 GB</span>
      {confirming
        ? <span className="ac-storage-confirm">
            <Button size="sm" variant="danger" disabled={busy} onClick={clearAll}>确认清空</Button>
            <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>取消</Button>
          </span>
        : <Button size="sm" variant="ghost" onClick={() => setConfirming(true)}>清空全部</Button>}
    </div>
  </div>
}

export function SettingsDialog({ open, onOpenChange, providers, onProvidersChanged, prefs, onPrefsChanged }) {
  const [section, setSection] = useState('images')
  return (
    <SettingsFrame open={open} onClose={() => onOpenChange(false)} title="AI 画布设置">
          <nav className="ac-dialog-nav" aria-label="设置分组">
            {SECTIONS.map(s => (
              <button key={s.id} type="button" className={`ac-dialog-nav-btn ${section === s.id ? 'ac-dialog-nav-active' : ''}`}
                aria-pressed={section === s.id} onClick={() => setSection(s.id)}>
                {s.label}
              </button>
            ))}
          </nav>
          <div className="ac-dialog-main">
            {section === 'images' && <ProviderSection kind={PROVIDER_KIND.IMAGES} providers={providers} onChange={onProvidersChanged} />}
            {section === 'chat' && <ProviderSection kind={PROVIDER_KIND.CHAT} providers={providers} onChange={onProvidersChanged} />}
            {section === 'defaults' && <DefaultsSection prefs={prefs} onChange={onPrefsChanged} />}
            {section === 'appearance' && <AppearanceSection prefs={prefs} onChange={onPrefsChanged} />}
            {section === 'storage' && <StorageSection onChanged={onProvidersChanged} />}
          </div>
    </SettingsFrame>
  )
}
