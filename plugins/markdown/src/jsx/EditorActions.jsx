import { useRef } from 'react'
import { modLabel } from '@enest/plugin-kit/workbench'
import { pkIcon } from '@enest/plugin-kit/icons'
import { Portal, Sub, SubContent, SubTrigger } from '@radix-ui/react-dropdown-menu'
import { formatGroups } from '../cm/formatOps.js'
import { toggleLive } from '../cm/live.js'
import {
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuCheckboxItem, DropdownMenuSeparator,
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

function ActionIcon({ name }) {
  return <span className="md-action-icon" aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon(name) }} />
}

function ActionGroup({ icon, label, children }) {
  return (
    <Sub>
      <SubTrigger className="pk-menu-item">
        <ActionIcon name={icon} />{label}<ActionIcon name="chevronRight" />
      </SubTrigger>
      <Portal>
        <SubContent className="pk-menu pk-menu-radix md-action-menu" data-input-context="overlay" sideOffset={4} collisionPadding={8}>
          {children}
        </SubContent>
      </Portal>
    </Sub>
  )
}

export function EditorActions({ viewRef, newDoc, openWithPicker, doSave, saveAs, exportRef, liveMode, typewriter, toggleTypewriter, focusMode, toggleFocus, sidebarOpen, toggleSidebar, themeList, activeTheme, onTheme, openSettings }) {
  // 菜单收起时保留新打开的侧栏焦点，正文操作则恢复编辑选区。
  const focusTarget = useRef(null)
  const edit = action => () => { focusTarget.current = 'editor'; action() }
  const changeSidebar = () => {
    focusTarget.current = sidebarOpen ? 'editor' : 'sidebar'
    toggleSidebar()
  }
  const source = () => {
    if (!viewRef.current) return
    toggleLive(viewRef.current)
    viewRef.current.focus()
  }
  return (
    <>
      <button type="button" className="pk-btn pk-btn-sm pk-btn-ghost" aria-label="源码模式" aria-pressed={!liveMode}
        title={`${liveMode ? '切换到源码' : '返回所见即所得'}（${MOD}/）`} onClick={source}
      >源码</button>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger className="pk-btn pk-btn-sm pk-btn-ghost md-more-btn" aria-label="更多操作">更多</DropdownMenuTrigger>
        <DropdownMenuContent className="md-more-menu md-action-menu" aria-label="更多操作" side="top" onCloseAutoFocus={event => {
          if (!focusTarget.current) return
          event.preventDefault()
          if (focusTarget.current === 'editor') viewRef.current?.focus()
          focusTarget.current = null
        }}>
          <DropdownMenuItem onSelect={edit(newDoc)}><ActionIcon name="plus" />新建<kbd>{MOD}N</kbd></DropdownMenuItem>
          <DropdownMenuItem onSelect={openWithPicker}><ActionIcon name="folderOpen" />打开…<kbd>{MOD}O</kbd></DropdownMenuItem>
          <DropdownMenuItem onSelect={doSave}><ActionIcon name="save" />保存<kbd>{MOD}S</kbd></DropdownMenuItem>
          <DropdownMenuItem onSelect={saveAs}><ActionIcon name="copy" />另存为…<kbd>{MOD === '⌘' ? '⌘⇧S' : 'Ctrl+Shift+S'}</kbd></DropdownMenuItem>
          <ActionGroup icon="download" label="导出">
            <DropdownMenuItem onSelect={() => exportRef.current?.html()}>HTML 单文件</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => exportRef.current?.pdf()}>PDF（系统打印）</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => exportRef.current?.png()}>PNG 长图</DropdownMenuItem>
          </ActionGroup>
          <DropdownMenuSeparator />
          <ActionGroup icon="eye" label="视图">
            <DropdownMenuCheckboxItem checked={sidebarOpen} onSelect={changeSidebar}>侧栏<kbd>{MOD}\</kbd></DropdownMenuCheckboxItem>
            <DropdownMenuCheckboxItem checked={!liveMode} onSelect={edit(source)}>源码模式<kbd>{MOD}/</kbd></DropdownMenuCheckboxItem>
            <DropdownMenuCheckboxItem checked={typewriter} onSelect={edit(toggleTypewriter)}>打字机模式<kbd>F8</kbd></DropdownMenuCheckboxItem>
            <DropdownMenuCheckboxItem checked={focusMode} onSelect={edit(toggleFocus)}>专注模式<kbd>F9</kbd></DropdownMenuCheckboxItem>
          </ActionGroup>
          <ActionGroup icon="palette" label="主题">
            {themeList.map(theme => (
              <DropdownMenuCheckboxItem key={theme.id} checked={theme.id === activeTheme} onSelect={() => onTheme(theme.id)}>
                {theme.source === 'builtin' ? (theme.id.endsWith('-dark') ? '深色主题' : '浅色主题') : theme.name}
              </DropdownMenuCheckboxItem>
            ))}
          </ActionGroup>
          <DropdownMenuItem onSelect={openSettings}><ActionIcon name="settings" />设置…</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )
}
