import { useRef } from 'react'
import { modLabel } from '@enest/plugin-kit/workbench'
import { pkIcon } from '@enest/plugin-kit/icons'
import { formatGroups } from '../cm/formatOps.js'
import { toggleLive } from '../cm/live.js'
import {
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuCheckboxItem, DropdownMenuLabel, DropdownMenuSeparator,
} from '../ui/index.jsx'

const MOD = modLabel() === '⌘' ? '⌘' : 'Ctrl+'

export function openFormatMenu(event, view) {
  if (view.compositionStarted || view.state.readOnly) return
  event.preventDefault()
  const position = view.posAtCoords({ x: event.clientX, y: event.clientY })
  const { from, to } = view.state.selection.main
  if (position != null && (position < from || position > to)) view.dispatch({ selection: { anchor: position }, userEvent: 'select.pointer' })
  const { doc, selection } = view.state
  const items = formatGroups.flatMap((commands, index) => [
    ...(index ? ['sep'] : []),
    ...commands.filter(command => !command.shortcutOnly).map(({ key, label, run }) => ({
      key, label, hint: key.toUpperCase().replace('MOD-', MOD).replace('SHIFT-', MOD === '⌘' ? '⇧' : 'Shift+'),
      onSelect: () => {
        if (!view.dom.isConnected || view.state.doc !== doc || view.state.readOnly) return
        if (!selection.eq(view.state.selection)) view.dispatch({ selection })
        run(view)
      },
    })),
  ])
  window.PluginKit.openMenu({ clientX: event.clientX, clientY: event.clientY }, items, null, { ariaLabel: '正文格式' })
}

export function EditorActions({ viewRef, newDoc, openWithPicker, doSave, saveAs, exportRef, liveMode, typewriter, toggleTypewriter, focusMode, toggleFocus, toggleSidebar, themeList, activeTheme, onTheme, openSettings }) {
  const restoreEditor = useRef(false)
  const edit = action => () => { restoreEditor.current = true; action() }
  const source = () => { if (viewRef.current) toggleLive(viewRef.current) }
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger className="md-more-btn" aria-label="更多操作" title="更多操作"
        dangerouslySetInnerHTML={{ __html: pkIcon('more') }} />
      <DropdownMenuContent className="md-more-menu" aria-label="更多操作" side="top" onCloseAutoFocus={event => {
        if (!restoreEditor.current) return
        restoreEditor.current = false
        event.preventDefault()
        viewRef.current?.focus()
      }}>
        <DropdownMenuLabel>文件</DropdownMenuLabel>
        <DropdownMenuItem onSelect={edit(newDoc)}>新建<kbd>{MOD}N</kbd></DropdownMenuItem>
        <DropdownMenuItem onSelect={openWithPicker}>打开…</DropdownMenuItem>
        <DropdownMenuItem onSelect={doSave}>保存<kbd>{MOD}S</kbd></DropdownMenuItem>
        <DropdownMenuItem onSelect={saveAs}>另存为…</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>导出</DropdownMenuLabel>
        <DropdownMenuItem onSelect={() => exportRef.current?.html()}>HTML 单文件</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => exportRef.current?.pdf()}>PDF（系统打印）</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => exportRef.current?.png()}>PNG 长图</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>视图</DropdownMenuLabel>
        <DropdownMenuCheckboxItem checked={!liveMode} onSelect={edit(source)}>源码模式<kbd>{MOD}/</kbd></DropdownMenuCheckboxItem>
        <DropdownMenuCheckboxItem checked={typewriter} onSelect={edit(toggleTypewriter)}>打字机模式<kbd>F8</kbd></DropdownMenuCheckboxItem>
        <DropdownMenuCheckboxItem checked={focusMode} onSelect={edit(toggleFocus)}>专注模式<kbd>F9</kbd></DropdownMenuCheckboxItem>
        <DropdownMenuItem onSelect={edit(toggleSidebar)}>侧栏<kbd>{MOD}\</kbd></DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>主题</DropdownMenuLabel>
        {themeList.map(theme => (
          <DropdownMenuCheckboxItem key={theme.id} checked={theme.id === activeTheme} onSelect={() => onTheme(theme.id)}>{theme.name}</DropdownMenuCheckboxItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={openSettings}>设置…</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
