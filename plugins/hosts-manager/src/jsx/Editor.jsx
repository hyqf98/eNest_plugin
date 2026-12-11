/**
 * Editor —— 右栏：顶栏（名字、生效标记）和等宽文本框。
 * 文本框是非受控的：切换查看项时靠 key 重挂载，内容始终和当前查看项对应。
 */
import { COMMON_ID, SYSTEM_ID } from '../js/model.js'
import { isLive } from '../js/fab.js'

/** 顶栏显示的名字；系统当前额外带文件路径 */
export function titleOf(selected, environments, systemPath) {
  if (selected === SYSTEM_ID) return { name: '系统当前', path: systemPath || '' }
  if (selected === COMMON_ID) return { name: '公共', path: '' }
  return { name: environments.find(item => item.id === selected)?.name ?? '', path: '' }
}

export function Editor({ selected, environments, switchedTo, initialText, dirty, systemPath, onChange }) {
  const title = titleOf(selected, environments, systemPath)
  const live = isLive(selected, switchedTo)
  return (
    <section className="hm-editor" aria-label="编辑区">
      <header className="hm-head">
        <h1 className="hm-title">{title.name}</h1>
        {title.path && <span className="hm-path">{title.path}</span>}
        {live && (
          <span className="hm-live-tag" title="这个环境的内容已写入系统">
            <span className="hm-live-dot" aria-hidden="true" />生效中
          </span>
        )}
        {dirty && <span className="hm-dirty" aria-live="polite">未保存</span>}
      </header>
      <textarea
        key={selected}
        className="hm-text"
        spellCheck={false}
        defaultValue={initialText}
        aria-label={`${title.name}的 hosts 内容`}
        placeholder={selected === COMMON_ID ? '# 所有环境共用的条目写在这里' : ''}
        onChange={event => onChange(event.target.value)}
      />
    </section>
  )
}
