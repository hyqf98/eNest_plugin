/** 晾衣绳设置只在本插件内展示；常驻开关以宿主提交回执为准。 */
import { useEffect, useRef, useState } from 'react'
import { Input, Select, Switch } from '../ui/index.jsx'
import { cordColors, linePrefs } from '../js/clothesline-model.mjs'
import { createClotheslineController } from '../js/clothesline-controller.mjs'
import '../css/clothesline-settings.css'

export function useClothesline(api, settingsOpen) {
  const controller = useRef(null)
  const [state, update] = useState({ enabled: false, prefs: linePrefs(), available: false })
  const [problem, setProblem] = useState(''), [saving, setSaving] = useState(false)
  useEffect(() => {
    if (!api.auxiliary || !api.localFiles?.imageInbox || !api.launch?.registerHandlers) return
    const instance = createClotheslineController(api, value => update({ ...value, available: true })); controller.current = instance
    return () => { controller.current = null; void instance.dispose().catch(() => {}) }
  }, [api])
  useEffect(() => { if (settingsOpen) void controller.current?.loadSettings().catch(reason => setProblem(reason.message)) }, [settingsOpen])
  async function action(key, ...args) {
    if (!controller.current) throw new Error('请更新 eNest 宿主和剪贴板插件以使用桌面晾衣绳')
    setProblem(''); setSaving(true)
    try { return await controller.current[key](...args) }
    catch (reason) { setProblem(reason.message); throw reason } finally { setSaving(false) }
  }
  return { ...state, error: problem || state.error, pending: saving || state.busy, action }
}
const choices = entries => entries.map(([value, label]) => ({ value, label }))
function Row({ label, hint, children }) {
  return <div className="pk-set-row"><div className="pk-set-text"><span className="pk-set-label">{label}</span>{hint && <small>{hint}</small>}</div><div className="pk-set-control">{children}</div></div>
}
export function ClotheslineSettings({ line }) {
  const { prefs, enabled, pending } = line, act = (key, ...args) => { void line.action(key, ...args).catch(() => {}) }
  const pref = (key, value) => act('configure', { [key]: value })
  const toggle = (key, label, hint) => <Row label={label} hint={hint}><Switch aria-label={label} checked={prefs[key]} disabled={pending} onCheckedChange={value => pref(key, value)} /></Row>
  return <section className="line-preferences" aria-label="桌面晾衣绳">
    <Row label="桌面晾衣绳" hint={line.available ? '把文件挂在屏幕上沿，关闭剪贴板主窗口后仍保留。' : '需要同时更新 eNest 宿主与剪贴板插件。'}><Switch checked={enabled} aria-label="桌面晾衣绳" disabled={pending || !line.available} onCheckedChange={value => act('toggle', value)} /></Row>
    {enabled && <>
      <div className="line-folder-actions"><button type="button" className="pk-btn pk-btn-sm" disabled={pending} onClick={() => act('browse')}>查看全部挂件</button><button type="button" className="pk-btn pk-btn-sm" disabled={pending} onClick={() => act('reveal')}>在当前屏幕展开</button></div>
      <Row label="绳子颜色" hint={cordColors[prefs.color][0]}><div className="line-swatches">{Object.entries(cordColors).map(([key, [name, color]]) => <button key={key} type="button" title={name} aria-label={name} aria-pressed={prefs.color === key} disabled={pending} style={{ '--swatch': color }} onClick={() => pref('color', key)} />)}</div></Row>
      <Row label="风力"><Select ariaLabel="风力" value={prefs.wind} options={choices([['off', '无风'], ['gentle', '微风'], ['strong', '清风']])} onChange={value => pref('wind', value)} /></Row>
      {toggle('hover', '悬停放大')}{toggle('autoHide', '自动收起', '收起后，将指针或文件移到屏幕上沿中央的绳结。')}
      {prefs.autoHide && <Row label="离开后收起"><Select ariaLabel="离开后收起" value={String(prefs.delay)} options={choices([['500', '0.5 秒'], ['1200', '1.2 秒'], ['2500', '2.5 秒'], ['5000', '5 秒']])} onChange={value => pref('delay', Number(value))} /></Row>}
      <Row label="同时展示" hint="空间不足时少挂几件，其余仍保存在「查看全部挂件」里。"><Input type="number" min="1" max="16" aria-label="同时展示的挂件数" value={prefs.visible} onChange={event => { const value = Number(event.target.value); if (value >= 1 && value <= 16) pref('visible', value) }} /></Row>
      <h4>自动挂起</h4>{toggle('images', '新复制的图片')}{toggle('texts', '新复制的文本')}{toggle('links', '新复制的链接', '遵循剪贴板的暂停和排除应用设置，不补录历史。')}
      {toggle('folder', '截图目录中的新图片', line.folderName ? `已授权：${line.folderName}` : '仅收集原生选择器授权目录中新增的图片，不含子目录。')}
      {line.folderName && <div className="line-folder-actions"><button type="button" className="pk-btn pk-btn-sm" disabled={pending} onClick={() => act('choose')}>更换目录</button><button type="button" className="pk-btn pk-btn-sm" disabled={pending} onClick={() => act('revoke')}>撤销目录授权</button></div>}
    </>}
    {line.error && <p role="status" className="line-settings-error">{line.error}</p>}
  </section>
}
