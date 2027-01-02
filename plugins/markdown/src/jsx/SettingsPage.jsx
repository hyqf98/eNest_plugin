/**
 * markdown v2 —— 设置页（code=settings）：图床四提供方、自定义 JS 脚本编辑器、
 * 主题管理（导入/上传 CSS 主题）、本地图片目录、代码配色与动效、数据位置展示。
 * Token 走 vault：输入非空 → vault.set 存 ref；留空保留现有；「清除」回收并清 ref。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { call } from '../js/rpc.js'
import { chooseImageDirectory, describeImageDir } from '../js/imageDir.js'
import { importUserThemeFromPicker, saveUserTheme, deleteUserTheme } from '../js/preferences.js'
import { TOKEN_VAULT_KEY } from '../js/migration.js'
import { modLabel } from '@enest/plugin-kit/workbench'
import { pkIcon } from '@enest/plugin-kit/icons'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { Button, Input, Select, Switch } from '../ui/index.jsx'
import '../css/settings.css'

const MOD = modLabel()

function api() { return (window).enest || (window).zapi }
function reportSaveFailure(error) { alert(pluginErrorMessage(error, '设置保存失败，请重试。')) }

const SECTIONS = [
  { id: 'uploaders', label: '图床', icon: 'image' },
  { id: 'themes', label: '主题', icon: 'palette' },
  { id: 'appearance', label: '外观与动效', icon: 'tools' },
  { id: 'editor', label: '编辑器行为', icon: 'edit' },
  { id: 'shortcuts', label: '快捷键', icon: 'list' },
  { id: 'data', label: '数据', icon: 'folder' },
]

function SettingsIcon({ name }) {
  return <span className="md-set-icon" aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon(name) }} />
}

const UPLOADERS = [
  { id: 'local', label: '本地目录' },
  { id: 'piclist', label: 'PicList（本机）' },
  { id: 'github', label: 'GitHub 仓库' },
  { id: 'script', label: '自定义脚本' },
]

const CODE_THEMES = [
  { value: 'default', label: '默认（跟随编辑器主题）' },
  { value: 'github', label: 'GitHub' },
  { value: 'monokai', label: 'Monokai' },
  { value: 'dracula', label: 'Dracula' },
  { value: 'solarized', label: 'Solarized Light' },
  { value: 'nord', label: 'Nord' },
]

const MOTION_PRESETS = [
  { value: 'both', label: '全开（流光 + 呼吸）' },
  { value: 'flow', label: '只做流光（箭头/边框）' },
  { value: 'breathe', label: '只做呼吸灯（高亮/表头）' },
  { value: 'subtle', label: '轻微（仅极淡呼吸）' },
]

const MERMAID_LOOKS = [
  { value: 'handDrawn', label: '手绘（Excalidraw 风）' },
  { value: 'rounded', label: '圆润' },
  { value: 'classic', label: '经典' },
]

const IMAGE_ACTIONS = [
  { value: 'ask', label: '每次询问' },
  { value: 'upload', label: '上传到当前图床' },
  { value: 'local', label: '存本地 assets 目录' },
  { value: 'base64', label: '转 base64 内联' },
]


const SAMPLE_SCRIPTS = {
  '兰空图床': `// 兰空图床 v2：Token + /api/v1/upload
module.exports = async (ctx) => {
  const form = new FormData()
  form.append('file', new Blob([ctx.bytes], { type: ctx.mime }), ctx.fileName)
  const res = await fetch('https://你的兰空域名/api/v1/upload', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + ctx.config.token, Accept: 'application/json' },
    body: form,
  })
  const data = await res.json()
  ctx.log('lsky: ' + JSON.stringify(data).slice(0, 120))
  return data.data.links.url
}
`,
  'SM.MS': `// SM.MS 图床
module.exports = async (ctx) => {
  const form = new FormData()
  form.append('smfile', new Blob([ctx.bytes], { type: ctx.mime }), ctx.fileName)
  const res = await fetch('https://smms.app/api/v2/upload', {
    method: 'POST',
    headers: { Authorization: 'Basic ' + Buffer.from(ctx.config.token).toString('base64') },
    body: form,
  })
  const data = await res.json()
  return data.data.url
}
`,
  'Chevereto': `// Chevereto 通用（图床 key + /api/1/upload）
module.exports = async (ctx) => {
  const b64 = Buffer.from(ctx.bytes).toString('base64')
  const res = await fetch('https://你的chevereto域名/api/1/upload', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key: ctx.config.token, action: 'upload', format: 'base64', source: b64 }),
  })
  const data = await res.json()
  return data.image.url
}
`,
}

const SHORTCUT_GROUPS = [
  {
    title: '格式',
    items: [
      ['加粗', [MOD, 'B']],
      ['斜体', [MOD, 'I']],
      ['行内代码', [MOD, 'E']],
      ['插入链接', [MOD, 'K']],
      ['插入图片', ['⇧', MOD, 'K']],
      ['一级标题', [MOD, '1']],
      ['二级标题', [MOD, '2']],
      ['三级标题', [MOD, '3']],
      ['无序列表', [MOD, '⇧', '8']],
      ['有序列表', [MOD, '⇧', '9']],
      ['任务清单', [MOD, '⇧', '7']],
      ['引用', [MOD, '⇧', 'U']],
      ['代码块', [MOD, '⇧', 'L']],
      ['插入表格', [MOD, '⇧', 'G']],
    ],
  },
  {
    title: '文件',
    items: [
      ['新建', [MOD, 'N']],
      ['打开', [MOD, 'O']],
      ['保存', [MOD, 'S']],
      ['另存为', [MOD, '⇧', 'S']],
    ],
  },
  {
    title: '搜索与替换',
    items: [
      ['查找', [MOD, 'F']],
      ['替换', '打开查找面板后显示'],
      ['查找下一个', ['F3']],
      ['查找上一个', ['⇧', 'F3']],
      ['选中下一个匹配（多光标）', [MOD, 'D']],
      ['关闭查找', ['Esc']],
    ],
  },
  {
    title: '视图与编辑',
    items: [
      ['打字机模式', ['F8']],
      ['专注模式', ['F9']],
      ['切换侧栏', [MOD, '\\']],
      ['撤销 / 重做', [`${MOD}Z / ⇧${MOD}Z`]],
      ['表格右键', '增删行列 / 重置列宽'],
      ['表格悬停', '拖动列边界调列宽'],
      ['粘贴图片', [MOD, 'V']],
    ],
  },
]

export function SettingsPage({ onBack, backLabel, themeList, activeTheme, onThemeChange, onThemesChanged, imageDir, settings = {}, onSettingChange }) {
  const [section, setSection] = useState('uploaders')
  const [cfg, setCfg] = useState(null)
  const [configFailed, setConfigFailed] = useState(false)
  const [configAttempt, setConfigAttempt] = useState(0)
  const [switching, setSwitching] = useState(false)
  const [switchFailed, setSwitchFailed] = useState(false)
  const configSave = useRef(Promise.resolve())
  const [script, setScript] = useState('')
  const [tokenInput, setTokenInput] = useState('')
  const [tokenConfigured, setTokenConfigured] = useState(false)
  const [tokenMsg, setTokenMsg] = useState(null)
  const [testing, setTesting] = useState('')
  const [testResult, setTestResult] = useState(null)
  const [newThemeName, setNewThemeName] = useState('')
  const [newThemeCss, setNewThemeCss] = useState('')
  const [paths, setPaths] = useState(null)
  const [themeBusy, setThemeBusy] = useState(false)
  const [themeMsg, setThemeMsg] = useState(null)
  const [localImageDir, setLocalImageDir] = useState(settings.localImageDir ?? '')
  const [choosingDir, setChoosingDir] = useState(false)
  const [directoryError, setDirectoryError] = useState('')

  useEffect(() => { setLocalImageDir(settings.localImageDir ?? '') }, [settings.localImageDir])

  async function chooseDirectory() {
    if (choosingDir) return
    setChoosingDir(true)
    setDirectoryError('')
    try {
      const path = await chooseImageDirectory(localImageDir, api(), imageDir?.path)
      setLocalImageDir(path)
      onSettingChange?.('localImageDir', path)
    } catch (error) {
      if (!String(error.message).includes('operation cancelled')) setDirectoryError(pluginErrorMessage(error, '请选择可写的图片目录。'))
    } finally {
      setChoosingDir(false)
    }
  }

  useEffect(() => {
    let active = true
    const load = async () => {
      try {
        const result = await call('uploader.config')
        if (!active) return
        const uploaders = result?.uploaders
        if (!uploaders || typeof uploaders !== 'object' || Array.isArray(uploaders)) {
          setConfigFailed(true)
          return
        }
        setCfg(uploaders)
        setScript(uploaders.script?.code ?? '')
        setTokenConfigured(Boolean(uploaders.github?.tokenConfigured))
      } catch {
        if (active) setConfigFailed(true)
      }
    }
    void load()
    return () => { active = false }
  }, [configAttempt])

  useEffect(() => {
    void call('info.paths').then(result => setPaths(result || {})).catch(() => setPaths({}))
  }, [])

  const save = useCallback((patch) => {
    const task = configSave.current.then(async () => {
      const result = await call('uploader.saveConfig', patch)
      if (result?.ok !== true) throw new Error('宿主未确认保存')
    })
    configSave.current = task.catch(() => {})
    return task
  }, [])

  const changeField = (provider, key, value) => setCfg(current => ({
    ...current,
    [provider]: { ...current[provider], [key]: value },
  }))

  /** token 保存：非空输入 → vault.set 得 ref → ref 存 config（明文不落 KV） */
  const saveToken = useCallback(async () => {
    const value = tokenInput.trim()
    if (!value) return // 留空 = 保持现有
    setTokenMsg(null)
    try {
      const res = await api()?.vault?.set?.(TOKEN_VAULT_KEY, value)
      const ref = res?.secretRef || ''
      if (!ref) throw new Error('密钥库未返回引用')
      await save({ github: { tokenRef: ref } })
      setTokenConfigured(true)
      setTokenInput(current => current === tokenInput ? '' : current)
      setTokenMsg({ ok: true, message: '令牌已存入密钥库' })
    } catch (e) {
      setTokenMsg({ ok: false, message: pluginErrorMessage(e, '个人访问令牌保存失败，请重试。') })
    }
  }, [tokenInput, save])

  /** token 清除：vault.remove + 清 config 里的 ref */
  const clearToken = useCallback(async () => {
    if (!confirm('清除已保存的个人访问令牌？')) return
    setTokenMsg(null)
    try {
      try { await api()?.vault?.remove?.(TOKEN_VAULT_KEY) } catch { /* 已不存在 */ }
      await save({ github: { tokenRef: '' } })
      setTokenConfigured(false)
      setTokenInput('')
      setTokenMsg({ ok: true, message: '已清除' })
    } catch (e) {
      setTokenMsg({ ok: false, message: pluginErrorMessage(e, '个人访问令牌清除失败，请重试。') })
    }
  }, [save])

  const setActive = async (active) => {
    if (!cfg || switching || cfg.active === active) return
    setSwitching(true)
    setSwitchFailed(false)
    try {
      await save({ active })
      setCfg(current => ({ ...current, active }))
    } catch {
      setSwitchFailed(true)
    } finally {
      setSwitching(false)
    }
  }

  const test = async (which) => {
    setTesting(which)
    setTestResult(null)
    try {
      if (which === 'script') await save({ script: { code: script } })
      else await configSave.current
      const r = await call('uploader.test', which)
      setTestResult({ which, ok: true, message: `连通，测试图地址：${String(r.url).slice(0, 72)}` })
    } catch (e) {
      setTestResult({ which, ok: false, message: pluginErrorMessage(e, '图片上传失败，请检查上传设置后重试。') })
    } finally {
      setTesting('')
    }
  }

  /* ---------------- 主题：粘贴导入 ---------------- */
  const importTheme = async () => {
    const name = newThemeName.trim()
    if (!name || !newThemeCss.trim()) return
    setThemeBusy(true)
    setThemeMsg(null)
    try {
      const saved = await saveUserTheme(name, newThemeCss)
      setNewThemeName('')
      setNewThemeCss('')
      setThemeMsg({ ok: true, message: `已保存并应用「${saved.name}」` })
      await onThemesChanged?.()
      onThemeChange(saved.id)
    } catch (e) {
      setThemeMsg({ ok: false, message: pluginErrorMessage(e, '主题导入失败，请检查样式内容后重试。') })
    } finally {
      setThemeBusy(false)
    }
  }

  /* ---------------- 主题：选择本地 .css 文件 ---------------- */
  const importThemeFile = async () => {
    setThemeBusy(true)
    setThemeMsg(null)
    try {
      const saved = await importUserThemeFromPicker()
      if (!saved) { setThemeBusy(false); return }
      setThemeMsg({ ok: true, message: `已导入「${saved.name}」` })
      await onThemesChanged?.()
      onThemeChange(saved.id)
    } catch (e) {
      setThemeMsg({ ok: false, message: pluginErrorMessage(e, '主题导入失败，请检查样式文件后重试。') })
    } finally {
      setThemeBusy(false)
    }
  }

  const deleteTheme = async (theme) => {
    if (!confirm(`删除主题「${theme.name}」？`)) return
    setThemeBusy(true)
    try {
      await deleteUserTheme(theme.id)
      await onThemesChanged?.()
      if (theme.id === activeTheme) onThemeChange(null)
      setThemeMsg({ ok: true, message: '已删除' })
    } catch (e) {
      setThemeMsg({ ok: false, message: pluginErrorMessage(e, '主题删除失败，请重试。') })
    } finally {
      setThemeBusy(false)
    }
  }

  const settingSelect = (key, label, options, fallback, hint) => (
    <label className="md-set-field">
      <span><span className="md-set-label">{label}</span>{hint && <span className="md-set-hint">{hint}</span>}</span>
      <Select ariaLabel={label} className="md-set-select" options={options} value={settings[key] || fallback}
        onChange={value => onSettingChange?.(key, value)} />
    </label>
  )

  const settingSwitch = (key, label, hint) => (
    <label className="md-set-field md-set-inline">
      <span>
        <span className="md-set-label">{label}</span>
        {hint && <span className="md-set-hint">{hint}</span>}
      </span>
      <Switch aria-label={label} checked={settings[key] === true} onCheckedChange={checked => onSettingChange?.(key, checked)} />
    </label>
  )

  const settingNumber = (key, label, hint, { min = 0, max = 4000, step = 10 } = {}) => (
    <label className="md-set-field md-set-inline">
      <span><span className="md-set-label">{label}</span>{hint && <span className="md-set-hint">{hint}</span>}</span>
      <Input className="md-set-num" type="number" min={min} max={max} step={step}
        value={Number(settings[key] ?? 0)}
        onChange={(e) => onSettingChange?.(key, Number(e.target.value))} />
    </label>
  )

  const githubField = (key, label, placeholder, fallback = '', hint) => (
    <label className="md-set-field">
      <span><span className="md-set-label">{label}</span>{hint && <span className="md-set-hint">{hint}</span>}</span>
      <Input value={cfg.github?.[key] ?? fallback} placeholder={placeholder}
        onChange={event => changeField('github', key, event.target.value)}
        onBlur={event => void save({ github: { [key]: event.target.value } }).catch(reportSaveFailure)} />
    </label>
  )

  const uploaderNotice = !cfg
    ? (configFailed ? '无法读取图床配置，本地图片目录仍可设置。' : '正在读取图床配置…')
    : switching ? '正在切换图床…' : switchFailed ? '切换失败，已保留当前图床。请重试。' : ''

  return (
    <main className="md-app md-settings md-scope">
      <header className="md-settings-head">
        <h2>Markdown 设置</h2>
        <Button variant="ghost" onClick={onBack}><SettingsIcon name="back" />{backLabel || '返回编辑器'}</Button>
      </header>
      <nav className="md-settings-nav" aria-label="设置分类">
        {SECTIONS.map(item => (
          <button type="button" key={item.id} aria-current={section === item.id ? 'page' : undefined}
            className={section === item.id ? 'is-active' : ''} onClick={() => setSection(item.id)}>
            <SettingsIcon name={item.icon} />{item.label}
          </button>
        ))}
      </nav>

      {section === 'uploaders' && (
        <div className="md-settings-body">
          <section className="md-set-section">
            <h3 id="md-uploader-title">当前图床</h3>
            <div className="md-uploader-choice" role="radiogroup" aria-labelledby="md-uploader-title">
              {UPLOADERS.map((provider) => (
                <label key={provider.id} className={`md-uploader-option ${cfg?.active === provider.id ? 'is-active' : ''}`}>
                  <input type="radio" name="uploader" checked={cfg?.active === provider.id}
                    disabled={!cfg || switching} onChange={() => void setActive(provider.id)} />
                  <span>{provider.label}</span>
                </label>
              ))}
            </div>
            {uploaderNotice && <p className={`md-set-hint${configFailed || switchFailed ? ' md-test-fail' : ''}`} role="status">{(switching || (!cfg && !configFailed)) && <span className="enest-runner" aria-hidden="true" />}{uploaderNotice}</p>}
            {!cfg && configFailed && (
              <Button onClick={() => {
                setConfigFailed(false)
                setConfigAttempt(attempt => attempt + 1)
              }}><SettingsIcon name="refresh" />重试</Button>
            )}
          </section>

          {cfg?.active === 'piclist' && (
            <section className="md-set-section">
              <h3>PicList</h3>
              <label className="md-set-field">
                <span className="md-set-label">服务地址</span>
                <Input value={cfg.piclist?.server ?? ''} placeholder="http://127.0.0.1:36677"
                  onChange={(e) => changeField('piclist', 'server', e.target.value)}
                  onBlur={(e) => void save({ piclist: { server: e.target.value } }).catch(reportSaveFailure)} />
              </label>
              <p className="md-set-hint">请打开 PicList 并启用本机接口。默认端口为 36677。</p>
              <div className="md-set-actions">
                <Button disabled={switching || Boolean(testing)} onClick={() => void test('piclist')}>{testing === 'piclist' ? <><span className="enest-runner" aria-hidden="true" />测试中…</> : '测试连通'}</Button>
                {testResult?.which === 'piclist' && <span role="status" className={testResult.ok ? 'md-test-ok' : 'md-test-fail'}>{testResult.message}</span>}
              </div>
            </section>
          )}

          {cfg?.active === 'github' && (
            <section className="md-set-section">
              <h3>GitHub 仓库图床</h3>
              {githubField('repo', '仓库（owner/repo）', 'username/images')}
              {githubField('branch', '分支', 'main', 'main')}
              <div className="md-set-field">
                <label htmlFor="md-github-token">
                  <span className="md-set-label">个人访问令牌</span>
                  <span className="md-set-hint">需有 contents:write 权限。令牌只存入 eNest 密钥库。</span>
                </label>
                <div className="md-set-row">
                  <Input id="md-github-token" type="password" value={tokenInput} placeholder={tokenConfigured ? '已保存，留空保留' : 'ghp_… 或 github_pat_…'}
                    onChange={(e) => setTokenInput(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') void saveToken() }} />
                  <Button disabled={!tokenInput.trim()} onClick={() => void saveToken()}>保存</Button>
                  {tokenConfigured && <Button variant="ghost" onClick={() => void clearToken()}>清除</Button>}
                </div>
              </div>
              {tokenMsg && <p role="status" className={tokenMsg.ok ? 'md-test-ok' : 'md-test-fail'}>{tokenMsg.message}</p>}
              {githubField('pathTemplate', '路径模板', 'images/{date}/{name}', 'images/{date}/{name}', '可用 {date} 与 {name}')}
              {githubField('cdn', '加速域名（可选）', 'https://cdn.jsdelivr.net/gh/user/repo@main')}
              <div className="md-set-actions">
                <Button disabled={switching || Boolean(testing)} onClick={() => void test('github')}>{testing === 'github' ? <><span className="enest-runner" aria-hidden="true" />测试中…</> : '测试上传'}</Button>
                {testResult?.which === 'github' && <span role="status" className={testResult.ok ? 'md-test-ok' : 'md-test-fail'}>{testResult.message}</span>}
              </div>
            </section>
          )}

          {cfg?.active === 'script' && (
            <section className="md-set-section">
              <h3>自定义上传脚本</h3>
              <p className="md-set-hint">脚本能读取 GitHub 令牌并联网。只运行可信脚本，不要把令牌写进代码。</p>
              <details className="md-set-help">
                <summary>脚本格式与运行限制</summary>
                <p className="md-set-hint"><code>module.exports = async (ctx) =&gt; …</code> 返回图片地址或 <code>{'{ url, markdown }'}</code>。<code>ctx.config.token</code> 读取已保存的 GitHub 令牌。</p>
                <p className="md-set-hint">可用 fetch、FormData、Blob、Buffer、crypto、URL，不提供 require、process、fs。上传限时 15 秒。</p>
              </details>
              <div className="md-script-templates">
                {Object.keys(SAMPLE_SCRIPTS).map(name => (
                  <Button key={name} size="sm" onClick={() => setScript(SAMPLE_SCRIPTS[name])}>{name} 模板</Button>
                ))}
              </div>
              <textarea
                className="pk-input md-script-editor"
                aria-label="自定义上传脚本"
                value={script}
                onChange={(e) => setScript(e.target.value)}
                spellCheck={false}
                rows={14}
                placeholder="// module.exports = async (ctx) => url"
              />
              <div className="md-set-actions">
                <Button variant="primary" onClick={() => void save({ script: { code: script } }).then(() => alert('脚本已保存')).catch(reportSaveFailure)}><SettingsIcon name="save" />保存脚本</Button>
                <Button disabled={switching || Boolean(testing)} onClick={() => void test('script')}>{testing === 'script' ? <><span className="enest-runner" aria-hidden="true" />测试中…</> : '测试脚本'}</Button>
                {testResult?.which === 'script' && <span role="status" className={testResult.ok ? 'md-test-ok' : 'md-test-fail'}>{testResult.message}</span>}
              </div>
            </section>
          )}
          <section className="md-set-section">
            <h3><label htmlFor="md-image-dir">本地图片目录</label></h3>
            <div className="md-set-row">
              <Input id="md-image-dir" value={localImageDir} placeholder={paths?.imageDir || '输入路径定位目录，例如 ~/图片'} disabled={choosingDir}
                onChange={event => { setLocalImageDir(event.target.value); setDirectoryError('') }}
                onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) void chooseDirectory() }} />
              <Button disabled={choosingDir} onClick={chooseDirectory}><SettingsIcon name="folder" />选择目录</Button>
              <Button disabled={choosingDir || (!localImageDir && !settings.localImageDir)} onClick={() => {
                setLocalImageDir(''); setDirectoryError(''); onSettingChange?.('localImageDir', '')
              }}>使用默认</Button>
            </div>
            {directoryError && <p className="md-set-hint md-test-fail" role="alert">{directoryError}</p>}
            <p className={`md-set-hint${imageDir?.error ? ' md-test-fail' : ''}`} role="status">
              当前生效：<code>{describeImageDir(imageDir) || '解析中…'}</code>
            </p>
            <p className="md-set-hint">点击「选择目录」确认图片保存位置。相对路径从插件数据目录算起。</p>
          </section>
        </div>
      )}

      {section === 'themes' && (
        <div className="md-settings-body">
          <section className="md-set-section">
            <h3>可用主题</h3>
            <div className="md-theme-list">
              {themeList.map(theme => (
                <div key={theme.id} className={`md-theme-item ${theme.id === activeTheme ? 'is-active' : ''}`}>
                  <button type="button" className="md-theme-name" aria-pressed={theme.id === activeTheme} onClick={() => onThemeChange(theme.id)}>
                    <span>{theme.name}</span>
                    {theme.id === activeTheme && <SettingsIcon name="check" />}
                  </button>
                  {theme.source === 'user' && <button type="button" className="pk-iconbtn" data-tone="danger" disabled={themeBusy}
                    onClick={() => void deleteTheme(theme)} aria-label={`删除主题「${theme.name}」`} title={`删除主题「${theme.name}」`}
                    dangerouslySetInnerHTML={{ __html: pkIcon('trash') }} />}
                </div>
              ))}
            </div>
            <p className="md-set-hint">点击主题即可应用。删除导入的主题时，也会移除插件保存的副本。</p>
          </section>
          <section className="md-set-section">
            <h3>代码块配色</h3>
            {settingSelect('codeTheme', '配色主题', CODE_THEMES, 'default', '只影响代码块的语法高亮，不改变文档主题。')}
          </section>
          <section className="md-set-section">
            <div className="md-set-row">
              <h3>导入 CSS 主题</h3>
              <Button disabled={themeBusy} onClick={() => void importThemeFile()}><SettingsIcon name="folderOpen" />选择本地 .css 文件…</Button>
            </div>
            <p className="md-set-hint">支持 Typora 主题。可选择文件，或填写主题名并粘贴样式。导入会移除 @import 和远程图片地址。</p>
            <label className="md-set-field">
              <span className="md-set-label">主题名</span>
              <Input value={newThemeName} placeholder="github" onChange={event => setNewThemeName(event.target.value)} />
            </label>
            <textarea
              className="pk-input md-script-editor"
              aria-label="主题样式"
              value={newThemeCss}
              onChange={(e) => setNewThemeCss(e.target.value)}
              spellCheck={false}
              rows={12}
              placeholder="/* 粘贴 CSS 主题 */"
            />
            <div className="md-set-actions">
              <Button variant="primary" onClick={() => void importTheme()} disabled={themeBusy || !newThemeName.trim() || !newThemeCss.trim()}>
                {themeBusy ? <><span className="enest-runner" aria-hidden="true" />处理中…</> : '导入并应用'}
              </Button>
              {themeMsg && <span role="status" className={themeMsg.ok ? 'md-test-ok' : 'md-test-fail'}>{themeMsg.message}</span>}
            </div>
          </section>
        </div>
      )}

      {section === 'appearance' && (
        <div className="md-settings-body">
          <section className="md-set-section">
            <h3>动效</h3>
            {settingSwitch('motionEnabled', '开启动效', '系统开启「减少动态效果」或 eNest 动画设为低时，文档动效自动关闭。')}
            {settingSelect('motionPreset', '动效预设', MOTION_PRESETS, 'both')}
            {settingSwitch('motionMermaid', 'Mermaid 箭头流光', '虚线沿箭头方向流动。')}
            {settingSwitch('motionTable', '表格动效', '表头缓慢明暗交替，悬停时高亮整行。')}
            {settingSwitch('motionHighlight', '高亮文字呼吸灯', '作用于 ==高亮== 和 <mark> 标记的文字。')}
            {settingSwitch('motionCode', '代码块边框流光')}
          </section>

          <section className="md-set-section">
            <h3>图片与 HTML 尺寸</h3>
            <p className="md-set-hint">按住 {MOD === '⌘' ? 'Option' : 'Alt'} 单击图片可单独设置尺寸。也可以用 <code>![](url){'{'}width=300 height=180{'}'}</code> 或 <code>&lt;img width&gt;</code> 指定尺寸。</p>
            <p className="md-set-hint">填 0 表示不限制尺寸。</p>
            {settingNumber('imageMaxWidth', '图片最大宽度（%）', null, { max: 100, step: 5 })}
            {settingNumber('imageMaxHeight', '图片最大高度（像素）')}
            {settingNumber('htmlBlockMaxWidth', 'HTML 块最大宽度（%）', null, { max: 100, step: 5 })}
            {settingNumber('htmlBlockMaxHeight', 'HTML 块最大高度（像素）', '超出高度时可滚动查看。')}
          </section>
        </div>
      )}

      {section === 'editor' && (
        <div className="md-settings-body">
          <section className="md-set-section">
            <h3>编辑</h3>
            {settingSwitch('typewriterMode', '打字机模式', '让当前输入行保持在编辑区中间。')}
            {settingSwitch('focusMode', '专注模式', '淡化当前段落以外的内容。')}
            {settingSwitch('renderHtml', '显示内嵌 HTML', '过滤不安全的内容后显示。')}
            {settingSwitch('autoSave', '自动保存', '停笔半秒后写入可编辑文件。关闭时只保留草稿。')}
            {settingSelect('mermaidLook', 'Mermaid 图形风格', MERMAID_LOOKS, 'handDrawn')}
            {settingSelect('imageDefaultAction', '粘贴图片默认动作', IMAGE_ACTIONS, 'ask')}
          </section>
        </div>
      )}

      {section === 'shortcuts' && (
        <div className="md-settings-body">
          <section className="md-set-section">
            <h3>快捷键</h3>
            <p className="md-set-hint">在正文中按快捷键或右键选择格式。清单和引用可按回车续写，在空项再按一次回车退出。</p>
            <table className="md-kbd-table" aria-label="快捷键与编辑操作">
              {SHORTCUT_GROUPS.map(group => (
                <tbody key={group.title}>
                  <tr><th colSpan={2} scope="rowgroup" className="md-kbd-group">{group.title}</th></tr>
                  {group.items.map(([label, keys]) => (
                    <tr key={label}>
                      <td>{label}</td>
                      <td className="md-kbd-keys">{Array.isArray(keys) ? keys.map(key => <kbd key={key}>{key}</kbd>) : keys}</td>
                    </tr>
                  ))}
                </tbody>
              ))}
            </table>
          </section>
        </div>
      )}

      {section === 'data' && (
        <div className="md-settings-body">
          <section className="md-set-section">
            <h3>数据位置</h3>
            {paths?.dataRoot ? (
              <dl className="md-paths">
                <dt>插件数据目录</dt><dd><code>{paths.dataRoot}</code></dd>
                <dt>本地图片目录</dt><dd><code>{imageDir?.path || paths.assetsDir}</code></dd>
              </dl>
            ) : <p role="status" className={paths ? 'md-test-fail' : 'md-set-hint'}>{paths ? '无法读取数据目录，请重新打开设置。' : <><span className="enest-runner" aria-hidden="true" />正在读取数据目录…</>}</p>}
            <p className="md-set-hint">图片缓存在插件数据目录的 cache 文件夹，默认图片目录是 assets 文件夹。</p>
            <p className="md-set-hint">eNest 单独保存此插件的设置、最近文件、速记和导入的主题。个人访问令牌由 eNest 密钥库加密保存。</p>
          </section>
          <section className="md-set-section">
            <h3>相关设置</h3>
            <div className="md-set-actions">
              <Button onClick={() => setSection('uploaders')}>本地图片目录</Button>
              <Button onClick={() => setSection('themes')}>代码块配色</Button>
              <Button onClick={() => setSection('appearance')}>动效与尺寸</Button>
              <Button onClick={() => setSection('editor')}>编辑器行为</Button>
            </div>
          </section>
        </div>
      )}
    </main>
  )
}
