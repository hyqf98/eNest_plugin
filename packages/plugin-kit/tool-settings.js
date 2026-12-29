/** 插件内设置框架；从调用者取得 React 和已有的无障碍控件，不装配全局设置。 */
import { pkIcon } from './icons.js'

const readingPreferences = { loading: true, message: '正在读取设置…' }

export function createToolSettings(React, UI) {
  const { createElement: element, useEffect, useRef, useState } = React
  const { Button, Dialog, DialogClose, DialogContent, DialogDescription, DialogOverlay, DialogTitle, Input, Select, Switch } = UI

  function SettingsFrame({ open, onClose, title, description, children, status, closeLabel = null }) {
    const trigger = useRef(null)
    return element(Dialog, { open, onOpenChange: next => { if (!next) onClose() } },
      element(DialogOverlay, { className: 'pk-dialog-overlay pk-tool-settings-overlay' }),
      element(DialogContent, {
        className: 'pk-tool-settings', 'data-input-context': 'overlay',
        ...(description ? {} : { 'aria-describedby': undefined }),
        onOpenAutoFocus: () => { trigger.current = document.activeElement },
        onCloseAutoFocus: event => {
          if (!trigger.current?.isConnected || trigger.current === document.body) return
          event.preventDefault()
          trigger.current.focus({ preventScroll: true })
        },
      },
      element('div', { className: 'pk-tool-settings-head' },
        element('div', null, element(DialogTitle, null, title), description && element(DialogDescription, null, description)),
        element(DialogClose, { asChild: true },
          closeLabel
            // 调用方显式给了文字（如「取消」）时仍用文字按钮，向后兼容。
            ? element(Button, { variant: 'ghost', size: 'sm' }, closeLabel)
            : element('button', {
              type: 'button', className: 'pk-iconbtn pk-iconbtn--sm',
              'aria-label': '关闭', title: '关闭',
              dangerouslySetInnerHTML: { __html: pkIcon('close', 14) },
            })),
      ),
      element('div', { className: 'pk-tool-settings-body' }, status?.loading
        ? element('div', { className: 'pk-loading-state', role: 'status' }, status.message)
        : element('div', { className: 'pk-set' }, children)),
      status && !status.loading ? element('p', { className: 'pk-tool-settings-status', role: status.error ? 'alert' : 'status' }, status.message) : null),
    )
  }

  function SettingsGroup({ title, children }) {
    return element('section', { className: 'pk-set-group', 'aria-label': title },
      element('h3', { className: 'pk-set-group-title' }, title), children)
  }

  function SettingsRow({ label, note, htmlFor, children }) {
    return element('div', { className: 'pk-set-row' },
      element('div', { className: 'pk-set-text' },
        element(htmlFor ? 'label' : 'span', { className: 'pk-set-label', htmlFor }, label),
        note ? element('span', { className: 'pk-set-note' }, note) : null),
      element('div', { className: 'pk-set-control' }, children),
    )
  }

  function SettingsSelect({ label, note, value, choices, onChange, disabled }) {
    return element(SettingsRow, { label, note }, element(Select, {
      ariaLabel: label, value: String(value), disabled, onChange,
      options: choices.map(([value, label]) => ({ value: String(value), label })),
    }))
  }

  function SettingsSwitch({ label, note, checked, onChange, disabled }) {
    return element(SettingsRow, { label, note }, element(Switch, { 'aria-label': label, checked, onCheckedChange: onChange, disabled }))
  }

  function SettingsNumber({ label, note, min, max, step = 1, value, onChange, disabled }) {
    const [draft, setDraft] = useState(null)
    return element(SettingsRow, { label, note }, element(Input, {
      'aria-label': label, type: 'number', min, max, step, disabled, value: draft ?? value,
      onChange: event => setDraft(event.target.value),
      onBlur: event => {
        const next = event.target.valueAsNumber
        setDraft(null)
        if (draft !== null && event.target.validity.valid && Number.isFinite(next) && next !== value) onChange(next)
      },
      onKeyDown: event => {
        if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
        event.preventDefault()
        event.currentTarget.blur()
      },
    }))
  }

  function usePreferences(key, defaults, normalize = value => value) {
    const [value, setValue] = useState(defaults)
    const [ready, setReady] = useState(false)
    const [status, setStatus] = useState(readingPreferences)
    const current = useRef(defaults)
    const binding = useRef(null)
    const config = useRef({ defaults, normalize })
    config.current = { defaults, normalize }

    useEffect(() => {
      const storage = (window.enest || window.zapi)?.storage
      const owner = { storage, pending: Promise.resolve(), ready: false }
      binding.current = owner
      setReady(false)
      setStatus(readingPreferences)
      Promise.resolve().then(async () => {
        if (!storage?.get || !storage?.commit) throw new Error('当前宿主不支持私有设置持久化')
        const stored = await storage.get(key)
        if (binding.current !== owner) return
        const { defaults: fallback, normalize: sanitize } = config.current
        current.current = sanitize({ ...fallback, ...(stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {}) })
        owner.ready = true
        setValue(current.current)
        setReady(true)
        setStatus(null)
      }).catch(() => {
        if (binding.current === owner) setStatus({ error: true, message: '无法读取私有设置，当前使用默认值。' })
      })
      return () => { if (binding.current === owner) binding.current = null }
    }, [key])

    function setPreference(field, nextValue) {
      const owner = binding.current
      if (!owner?.ready || !Object.hasOwn(config.current.defaults, field)) return Promise.resolve(false)
      owner.pending = owner.pending.then(async () => {
        if (binding.current !== owner) return false
        const next = config.current.normalize({ ...current.current, [field]: nextValue })
        if (Object.is(next[field], current.current[field])) return true
        await owner.storage.commit([{ op: 'set', key, value: next }])
        if (binding.current !== owner) return false
        current.current = next
        setValue(next)
        setStatus(null)
        return true
      }).catch(() => {
        if (binding.current === owner) setStatus({ error: true, message: '保存设置失败，未应用这次更改。' })
        return false
      })
      return owner.pending
    }

    return { value, ready, status, setPreference }
  }

  return { SettingsFrame, SettingsGroup, SettingsRow, SettingsSelect, SettingsSwitch, SettingsNumber, usePreferences }
}
