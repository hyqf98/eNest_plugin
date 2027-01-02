import { createElement, useState } from 'react'
import { Button, Dialog, DialogClose, DialogContent, DialogOverlay, DialogTitle, DialogTrigger } from '../ui/index.jsx'
import { pkIcon } from '@enest/plugin-kit/icons'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'

/** 表情包本地图标：共享表没有的（实心心形），按同规格补在本地。
 *  24×24 视图框、1.7 描边、圆头圆角、currentColor。 */
const LOCAL_ICONS = {
  heartFill: '<path d="M12 20.2 4.9 13a4.4 4.4 0 0 1 6.2-6.2l.9.9.9-.9a4.4 4.4 0 0 1 6.2 6.2L12 20.2Z" fill="currentColor"/>',
}

/** 图标：返回可直接放进 React children 的 span 元素。
 *  优先走共享表，共享表没有的走本地补充。 */
function icon(name, size = 16) {
  const shared = pkIcon(name, size)
  if (shared) return createElement('span', { className: 'mm-glyph', dangerouslySetInnerHTML: { __html: shared } })
  const content = LOCAL_ICONS[name]
  if (!content) return null
  return createElement('span', {
    className: 'mm-glyph',
    dangerouslySetInnerHTML: {
      __html: `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${content}</svg>`,
    },
  })
}

export { icon }

/** 错误态：说明 + 重试 */
export function ErrorState({ message, onRetry }) {
  return createElement('div', { className: 'pk-empty-state', role: 'alert' },
    createElement('strong', { className: 'pk-empty-title' }, '加载失败'),
    message && createElement('p', { className: 'pk-empty-hint' }, pluginErrorMessage(message, '无法读取表情包，请稍后重试。')),
    onRetry && createElement('button', { type: 'button', className: 'pk-btn pk-btn-primary', onClick: onRetry }, '重试'),
  )
}

/** 空态 */
export function EmptyState({ text, hint }) {
  return createElement('div', { className: 'pk-empty-state' },
    createElement('strong', { className: 'pk-empty-title' }, text || '没有找到表情包'),
    hint && createElement('p', { className: 'pk-empty-hint' }, hint),
  )
}

/** 分类可能超过百项，用可滚动面板承载。确认后一次提交所有条件。 */
export function FilterDialog({ groups, values, onChange }) {
  const [draft, setDraft] = useState(values)
  const active = groups.flatMap(group => group.options.filter(option => option.value === values[group.key]).map(option => option.name))
  return (
    <Dialog onOpenChange={open => { if (open) setDraft(values) }}>
      <DialogTrigger asChild>
        <Button className="mm-filter-trigger" variant="ghost" aria-label={'筛选 ' + active.join('、')} title={active.join('、') || '筛选'}>
          筛选{active.length > 0 ? ' ' + active.length : ''}
        </Button>
      </DialogTrigger>
      <DialogOverlay />
      <DialogContent className="mm-filters" aria-describedby={undefined}>
        <DialogTitle>筛选表情包 · 已选 {groups.filter(group => draft[group.key]).length} 项</DialogTitle>
        <div className="mm-filter-options">
          {groups.map(group => (
            <section key={group.key}>
              <h3>{group.name}</h3>
              <div className="mm-chips">
                {[{ value: '', name: '全部' }, ...group.options].map(option => {
                  const selected = (draft[group.key] ?? '') === option.value
                  return (
                    <button type="button" key={option.value} aria-pressed={selected} className={selected ? 'mm-chip is-active' : 'mm-chip'}
                      onClick={() => setDraft(prev => ({ ...prev, [group.key]: selected ? '' : option.value }))}>
                      {option.name}
                    </button>
                  )
                })}
              </div>
            </section>
          ))}
        </div>
        <div className="mm-filter-foot">
          <DialogClose asChild><Button variant="ghost" onClick={() => onChange({})}>清除并应用</Button></DialogClose>
          <DialogClose asChild><Button>取消</Button></DialogClose>
          <DialogClose asChild><Button variant="primary" onClick={() => onChange(draft)}>应用</Button></DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  )
}
