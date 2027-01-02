/**
 * SettingsPanel —— 右侧滑出的设置弹层。四组：翻译、数据源、技能路径、更新。
 * 「统一管理」是总开关，默认开；路径可改。「授权目录」走壳的 grantDirectory，让用户在原生选择框里确认。
 */
import { useEffect, useState } from 'react'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { Checkbox, Switch, Select } from '../ui/index.jsx'
import { grantState } from '../js/watcher.js'

const api = () => window.enest || window.zapi

const Row = ({ label, note, children }) => (
  <div className="sm-set-row">
    <div className="sm-set-text"><span className="sm-set-label">{label}</span>{note && <span className="sm-set-note">{note}</span>}</div>
    <div className="sm-set-ctrl">{children}</div>
  </div>
)

export function SettingsPanel({ open, onClose, settings, tools, onChange, onGrantChange }) {
  const [grant, setGrant] = useState(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open || busy) return
    let active = true
    void grantState().then(state => {
      if (active) setGrant(state)
    }).catch(error => {
      if (active) setGrant({ error: error.message })
    })
    return () => { active = false }
  }, [open, busy])
  if (!open || !settings) return null
  // 兼容旧版只提供部分偏好项的扫描响应。主目录须来自后端。
  const sources = { modelscope: true, skillhub: true, skillssh: true, clawhub: false, ...settings.sources }
  const lastTools = Array.isArray(settings.lastTools) ? settings.lastTools : null

  const set = (patch) => void onChange(patch)
  const home = settings.mainPath?.startsWith('/Users/') ? settings.mainPath.replace(/^\/Users\/[^/]+/, '~') : settings.mainPath

  const authorize = async () => {
    setBusy(true)
    try {
      const state = await api().localFiles.grantDirectory({ path: settings.mainPath, purpose: '集中存放所有 AI 工具的技能，并监听文件变化' })
      setGrant(state)
      onGrantChange(state)
    } catch (e) {
      if (!/cancelled/i.test(e?.message ?? '')) setGrant({ error: e?.message ?? String(e) })
    } finally { setBusy(false) }
  }
  const revoke = async () => {
    setBusy(true)
    try {
      await api().localFiles.revokeDirectory()
      const state = { path: null, writable: false, active: false }
      setGrant(state)
      onGrantChange(state)
    }
    catch (e) { if (!/cancelled/i.test(e?.message ?? '')) setGrant({ error: e?.message ?? String(e) }) }
    finally { setBusy(false) }
  }

  const ToolRow = ({ t, checked, onToggle }) => (
    <label className={`sm-tool-row${t.present ? '' : ' sm-tool-off'}`}>
      <Checkbox checked={checked} onCheckedChange={onToggle} aria-label={t.name} />
      <span className="sm-set-label">{t.name}</span>
      <span className="sm-mono sm-tool-path">{t.path}</span>
      {t.copyOnly ? <span className="sm-tag">只能拷贝</span> : null}
      {!t.present ? <span className="sm-tag">未安装</span> : null}
    </label>
  )

  return (
    <>
      <div className={`sm-scrim${open ? ' sm-scrim-open' : ''}`} onClick={onClose} aria-hidden="true" />
      <aside className={`sm-panel${open ? ' sm-panel-open' : ''}`} role="dialog" aria-modal="true" aria-label="设置" aria-hidden={!open}>
        <header className="sm-panel-head">
          <h1>设置</h1><span className="sm-hint">修改即时生效</span>
          <button type="button" className="sm-btn" onClick={onClose}>关闭</button>
        </header>
        <div className="sm-panel-body">
          <section className="sm-set-group">
            <h2>翻译</h2>
            <div className={`sm-set-card${settings.translate !== false ? '' : ' sm-set-disabled'}`}>
              <Row label="启用翻译" note="打开技能时原文译文左右对照"><Switch checked={settings.translate !== false ?? true} onCheckedChange={v => set({ translate: v })} aria-label="启用翻译" /></Row>
              <Row label="译文语言"><Select value={settings.targetLang ?? 'zh-CN'} onChange={v => set({ targetLang: v })} ariaLabel="译文语言" options={[{ label: '中文', value: 'zh-CN' }, { label: '英语', value: 'en' }, { label: '日语', value: 'ja' }]} /></Row>
              <Row label="翻译服务" note={settings.translateEngine === 'free' ? '免费接口不需要密钥，但可能被限流；不可用时请切换国内大模型' : '需要填写 OpenAI 兼容的接口地址和密钥'}>
                <Select value={settings.translateEngine ?? 'free'} onChange={v => set({ translateEngine: v })} ariaLabel="翻译服务" options={[{ label: '免费（谷歌 / MyMemory）', value: 'free' }, { label: '国内大模型', value: 'llm' }]} />
              </Row>
              {settings.translateEngine === 'llm' && (
                <>
                  <Row label="接口地址"><input className="sm-input" value={settings.llmEndpoint ?? ''} onChange={e => set({ llmEndpoint: e.target.value })} placeholder="https://api.example.com/v1" aria-label="接口地址" /></Row>
                  <Row label="密钥引用" note="填宿主密钥库里的引用名，不填明文"><input className="sm-input" value={settings.llmSecretRef ?? ''} onChange={e => set({ llmSecretRef: e.target.value })} placeholder="secret://sk-xxx" aria-label="密钥引用" /></Row>
                </>
              )}
            </div>
          </section>

          <section className="sm-set-group">
            <h2>数据源</h2>
            <div className="sm-set-card">
              {[['modelscope', '魔搭技能中心', '国内 · 约 9 万'], ['skillhub', '腾讯 SkillHub', '国内 · 约 9.8 万'], ['skillssh', 'skills.sh', '国际'], ['clawhub', 'ClawHub', '国际']].map(([id, name, note]) => (
                <label key={id} className="sm-tool-row"><Checkbox checked={sources[id] !== false} onCheckedChange={v => set({ sources: { ...sources, [id]: v } })} aria-label={name} /><span className="sm-set-label">{name}</span><span className="sm-mono sm-tool-path">{note}</span></label>
              ))}
              <Row label="GitHub 加速镜像" note="GitHub 拉不动时走镜像"><Switch checked={settings.githubMirror ?? true} onCheckedChange={v => set({ githubMirror: v })} aria-label="GitHub 加速镜像" /></Row>
            </div>
          </section>

          <section className="sm-set-group">
            <h2>技能路径</h2>
            <div className="sm-set-card">
              <Row label="统一管理" note={settings.unify !== false ? '所有技能集中到一个文件夹，各工具目录里建软链指过去' : '已关闭：技能直接下载到各工具目录，各一份拷贝'}><Switch checked={settings.unify !== false ?? true} onCheckedChange={v => set({ unify: v })} aria-label="统一管理" /></Row>
              {settings.unify !== false && (
                <Row label="主副本位置" note="统一存放技能的文件夹">
                  <span className="sm-mono sm-path">{home}</span>
                  <button type="button" className="sm-btn" aria-label="授权这个目录" title="授权这个目录（让插件能自动发现文件变化）" onClick={() => void authorize()} disabled={busy || !settings.mainPath}>{grant?.active ? '重新授权' : '授权目录'}</button>
                </Row>
              )}
              {grant?.error && <div className="sm-error" role="alert">{pluginErrorMessage(grant.error, '目录授权失败，请检查目录权限后重试。')}</div>}
              {grant?.active && <Row label="目录已授权" note="插件会自动发现技能文件的变化"><button type="button" className="sm-btn" onClick={() => void revoke()} disabled={busy}>撤销</button></Row>}
            </div>
            <div className="sm-set-card sm-set-card-gap">
              <div className="sm-sub-head"><span>{settings.unify !== false ? '安装时默认装到这些工具' : '工具目录'}</span><span>安装时可以再改</span></div>
              {tools.map(t => <ToolRow key={t.id} t={t} checked={lastTools === null ? t.present : lastTools.includes(t.id)} onToggle={() => {
                const base = lastTools === null ? tools.filter(x => x.present).map(x => x.id) : lastTools
                set({ lastTools: base.includes(t.id) ? base.filter(x => x !== t.id) : [...base, t.id] })
              }} />)}
            </div>
          </section>

          <section className="sm-set-group">
            <h2>更新</h2>
            <div className="sm-set-card">
              <Row label="自动检查更新" note="打开插件时查一次，之后每 6 小时"><Switch checked={settings.autoUpdate ?? true} onCheckedChange={v => set({ autoUpdate: v })} aria-label="自动检查更新" /></Row>
            </div>
          </section>
        </div>
      </aside>
    </>
  )
}
