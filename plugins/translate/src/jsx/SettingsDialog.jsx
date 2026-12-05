/** 插件内设置弹窗：storage 自存（kit.setPref 即时生效），不再注册壳设置页。 */
import * as React from 'react'
import * as UI from '../ui/index.jsx'
import { createToolSettings } from '@enest/plugin-kit/tool-settings'
import '@enest/plugin-kit/tool-settings.css'

const { Select, Slider, Switch } = UI
const { SettingsFrame, SettingsGroup } = createToolSettings(React, UI)

export function SettingsDialog({ open, onClose, settings, onChange }) {
  const set = (key, value) => onChange(key, value)
  return (
    <SettingsFrame open={open} onClose={onClose} title="翻译设置">
        <SettingsGroup title="翻译行为">
          <div className="pk-set-row">
            <div className="pk-set-text">
              <span className="pk-set-label">默认源语言</span>
            </div>
            <div className="pk-set-control">
              <Select
                ariaLabel="默认源语言"
                value={settings.srcLang ?? 'auto'}
                options={[
                  { label: '自动检测', value: 'auto' },
                  { label: '中文', value: 'zh-CN' },
                  { label: '英语', value: 'en' },
                  { label: '日语', value: 'ja' },
                  { label: '韩语', value: 'ko' },
                  { label: '法语', value: 'fr' },
                  { label: '德语', value: 'de' },
                  { label: '西班牙语', value: 'es' },
                  { label: '俄语', value: 'ru' },
                ]}
                onChange={(v) => set('srcLang', v)}
              />
            </div>
          </div>
          <div className="pk-set-row">
            <div className="pk-set-text">
              <span className="pk-set-label">默认目标语言</span>
            </div>
            <div className="pk-set-control">
              <Select
                ariaLabel="默认目标语言"
                value={settings.tgtLang ?? 'zh-CN'}
                options={[
                  { label: '中文', value: 'zh-CN' },
                  { label: '英语', value: 'en' },
                  { label: '日语', value: 'ja' },
                  { label: '韩语', value: 'ko' },
                  { label: '法语', value: 'fr' },
                  { label: '德语', value: 'de' },
                  { label: '西班牙语', value: 'es' },
                  { label: '俄语', value: 'ru' },
                ]}
                onChange={(v) => set('tgtLang', v)}
              />
            </div>
          </div>
          <div className="pk-set-row">
            <div className="pk-set-text">
              <span className="pk-set-label">默认引擎</span>
            </div>
            <div className="pk-set-control">
              <Select
                ariaLabel="默认引擎"
                value={settings.engine ?? 'auto'}
                options={[{ label: '自动', value: 'auto' }, { label: 'Google', value: 'google' }, { label: 'MyMemory', value: 'mymemory' }]}
                onChange={(v) => set('engine', v)}
              />
            </div>
          </div>
          <div className="pk-set-row">
            <div className="pk-set-text">
              <span className="pk-set-label">仅手动翻译</span>
              <span className="pk-set-note">开启后，编辑源文字不会自动发起翻译请求。</span>
            </div>
            <div className="pk-set-control">
              <Switch
                checked={!!settings.autoTranslate}
                onCheckedChange={(v) => set('autoTranslate', v)}
                aria-label="仅手动翻译"
              />
            </div>
          </div>
        </SettingsGroup>
        <SettingsGroup title="显示">
          <div className="pk-set-row">
            <div className="pk-set-text">
              <span className="pk-set-label">桌面译文字号</span>
            </div>
            <div className="pk-set-control">
              <div className="pk-set-slider">
                <Slider
                  value={[Number(settings.resultFontSize) || 18]}
                  min={14}
                  max={24}
                  step={1}
                  onValueChange={([v]) => set('resultFontSize', v)}
                  aria-label="桌面译文字号"
                />
                <span className="pk-set-value">{Number(settings.resultFontSize) || 18}</span>
              </div>
            </div>
          </div>
        </SettingsGroup>
    </SettingsFrame>
  )
}
