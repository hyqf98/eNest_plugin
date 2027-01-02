/**
 * workbench/settings.js — 设置页（左导航 + 内容区）：界面主题 / 终端与历史 / 命令高亮 / 命令提示 /
 * 命令库 / 快捷键 / 资源监控 / 可信服务器 / AI 助手
 *
 * 页面节点挂在 .main 下，由 index 的 changeView 负责隐藏；本模块只管渲染与表单提交。
 */
import { escapeHtml as esc } from '@enest/plugin-kit/workbench'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { createWorkbenchPaperChoices } from '@enest/plugin-kit/paper-settings'
import { mountProviderSettings } from '@enest/ai-assistant'
import { icon } from '../icons.js'
import { renderHighlightSettings } from '../highlightSettings.js'
import { renderCompletionSettings } from '../completionSettings.js'
import { renderPackLibrary } from '../packs/page.js'
import { displaySshShortcut, isReservedSshShortcut } from '../shortcutPolicy.js'
import { table } from './dock.js'

const SECTIONS = [['appearance','界面主题'],['terminal','终端与历史'],['highlight','命令高亮'],['completion','命令提示'],['library','命令库'],['shortcuts','快捷键'],['monitor','资源监控'],['trust','可信服务器'],['ai','AI 助手']]
const INTERVAL_OPTIONS = [2000,5000,10000,30000]

/**
 * @param {object} ctx { bridge, store, host, mac, prefs, registry, main, navigation, toast, safe, request, error,
 *   refreshSyntax, applyMonitorInterval, filePane, PREFERENCES, view, settingsOpen, paintRight }
 */
export function createSettings(ctx) {
  const { bridge, store, host, mac, prefs, registry, main, navigation, toast, safe, request, error, refreshSyntax, applyMonitorInterval, PREFERENCES } = ctx
  let settingsReturnFocus = null
  // AI 供应商区块的控制器（mountProviderSettings 返回）；换分区或关页时 destroy，避免它关掉还开着的表单时再碰页面
  let aiSettings = null
  const releaseAiSettings = () => { aiSettings?.destroy(); aiSettings = null }

  async function settings(section = 'terminal') {
    navigation.dismissOverlays(); ctx.filePane.hide()
    if (!ctx.settingsOpen || !document.activeElement?.closest('.wb-settings-page')) settingsReturnFocus = document.activeElement
    ctx.settingsOpen = true; ctx.paintRight()
    let existing = document.querySelector('.wb-settings-page'); if (existing) { existing.hidden = false; navigation.setView('settings'); existing.querySelector(`[data-section="${section}"]`)?.click(); existing.querySelector('[data-back]').focus(); return }
    const page = document.createElement('section'); page.className = 'wb-settings-page'; page.setAttribute('aria-label', 'SSH 设置'); main.append(page); navigation.setView('settings')
    page.innerHTML = `<header><button data-back class="wb-icon-action" title="返回工作区" aria-label="返回工作区">${icon('back', { size: 15 })}</button><strong>设置</strong></header><div class="wb-settings-layout"><nav>${SECTIONS.map(([id,label]) => `<button data-section="${id}">${label}</button>`).join('')}</nav><div class="wb-settings-content"></div></div>`
    const content = page.querySelector('.wb-settings-content')
    let sectionVersion = 0
    const close = () => { releaseAiSettings(); page.hidden = true;ctx.settingsOpen=false;ctx.paintRight(); navigation.setView(ctx.view); if (settingsReturnFocus?.isConnected && settingsReturnFocus.checkVisibility()) settingsReturnFocus.focus({preventScroll:true}); else bridge.termFocus() }
    page.querySelector('[data-back]').onclick = close
    page.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close() } })
    async function show(next) {
      // 页面和容器会复用。切换分区后忽略上一次尚未返回的列表、错误和组件。
      const version = ++sectionVersion
      const isCurrent = () => version === sectionVersion && page.isConnected && !page.hidden
      releaseAiSettings()
      navigation.setView(next === 'library' ? 'library' : 'settings')
      for (const button of page.querySelectorAll('[data-section]')) {
        const active = button.dataset.section === next
        button.classList.toggle('active', active)
        button.setAttribute('aria-current', active ? 'page' : 'false')
      }
      page.querySelector('[data-section].active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      content.scrollTop = 0
      if (next === 'appearance') {
        content.innerHTML = `<h2>界面主题</h2><label class="wb-follow-theme"><input type="checkbox" name="followShellTheme" ${bridge.followShellTheme ? 'checked' : ''}>跟随 eNest 主题配色</label>`
        content.querySelector('h2').after(createWorkbenchPaperChoices(store.state.ui.paper, paper => {
          store.setUi({ paper }, true)
        }))
        const followBox = content.querySelector('input[name="followShellTheme"]')
        if (followBox) followBox.onchange = () => { void bridge.setFollowShellThemePref?.(followBox.checked) }
      }
      if (next === 'highlight') renderHighlightSettings(content,{store,apply:refreshSyntax})
      if (next === 'completion') renderCompletionSettings(content, { store, toast, openLibrary:() => show('library') })
      if (next === 'library') renderPackLibrary(content,{ library:bridge.library,host,confirm:bridge.confirmDialog,menu:bridge.showContextMenu,copy:bridge.api.copyText })
      if (next === 'terminal') {
        content.innerHTML = `<h2>终端与历史</h2><form class="wb-settings-form"><label>终端字号<input name="fontSize" type="number" min="10" max="28" value="${store.state.ui.fontSize || 13}"></label><label><input type="checkbox" name="selectCopy" ${store.state.ui.selectCopy ? 'checked' : ''}>选中后复制</label><label><input type="checkbox" name="recordHistory" ${store.state.ui.recordHistory ? 'checked' : ''}>记录识别到的命令历史</label><label><input type="checkbox" name="maskHistory" ${store.state.ui.maskHistory ? 'checked' : ''}>历史中的常见密钥字段脱敏</label><label><input type="checkbox" name="openFileCommands" ${store.state.ui.openFileCommands?'checked':''}>在侧栏打开单文件 cat / vim 等命令</label><button class="btn primary" type="submit">保存</button></form><details class="ssh-inline-help"><summary>历史采集与侧栏文件范围</summary><p>历史仅采集识别到的 Bash / Zsh 命令提示符，跳过密码输入和全屏程序。</p><p>侧栏打开仅接管空闲 Bash / Zsh 中的单个字面路径；管道、选项和多文件命令仍在终端执行。也可按 <kbd>${mac?'⌘':'Ctrl'}+Shift+O</kbd> 单次打开。</p></details>`
        const form = content.querySelector('form')
        if (bridge.canOpenLocal()) {
          const option = document.createElement('label')
          const input = document.createElement('input')
          input.type = 'checkbox'
          input.name = 'openLocalOnStart'
          input.checked = store.state.ui.openLocalOnStart === true
          option.append(input, '空工作区启动时打开本机终端')
          form.prepend(option)
        }
        form.onsubmit = event => {
          event.preventDefault()
          store.setUi({
            fontSize: Math.min(28, Math.max(10, Number(form.fontSize.value))),
            selectCopy: form.selectCopy.checked,
            recordHistory: form.recordHistory.checked,
            maskHistory: form.maskHistory.checked,
            openFileCommands: form.openFileCommands.checked,
            ...(form.openLocalOnStart ? { openLocalOnStart: form.openLocalOnStart.checked } : {})
          }, true)
          for (const session of bridge.sessions.values()) session.term?.setFontSize(store.state.ui.fontSize)
          toast('设置已保存')
        }
      }
      if (next === 'shortcuts') {
        content.innerHTML = `<h2>快捷键</h2><details class="ssh-inline-help"><summary>修改方法与常用按键</summary><p>聚焦输入框后按组合键；按 <kbd>Backspace</kbd> 清除。此平台使用 ${mac ? 'Command / Option' : 'Ctrl / Alt'}，系统及终端保留键不可覆盖。</p><p>文件编辑：<kbd>Ctrl / ⌘ + S</kbd> 保存，写入前校验文件版本。</p><p>远端 shell：<kbd>Ctrl+C</kbd> 中断 · <kbd>Ctrl+D</kbd> EOF / 退出 · <kbd>Ctrl+Z</kbd> 挂起 · <kbd>Ctrl+L</kbd> 清屏<br><kbd>Ctrl+A / E</kbd> 行首 / 行尾 · <kbd>Ctrl+U / K</kbd> 删至行首 / 行尾 · <kbd>Ctrl+W</kbd> 删前词 · <kbd>Ctrl+R</kbd> 搜索历史。实际行为由远端 shell 决定。</p></details><div class="wb-shortcut-list">${registry.list().map(command => `<label><span>${esc(command.label)}</span><input readonly data-binding="${command.id}" value="${esc(displaySshShortcut(registry.shortcut(command.id), mac))}" placeholder="未设置"></label>`).join('')}</div><button data-reset>恢复默认快捷键</button>`
        content.querySelectorAll('[data-binding]').forEach(input => input.onkeydown = event => {
          event.preventDefault(); event.stopPropagation(); if (event.isComposing || ['Meta','Control','Shift','Alt'].includes(event.key)) return
          const value = event.key === 'Backspace' && !event.metaKey && !event.ctrlKey ? '' : [event.metaKey || event.ctrlKey ? 'Mod' : '', event.altKey ? 'Alt' : '', event.shiftKey ? 'Shift' : '', event.code === 'Space' ? 'Space' : event.key.length === 1 ? event.key.toUpperCase() : event.key].filter(Boolean).join('+')
          if (isReservedSshShortcut(value, mac, input.dataset.binding)) { error(new Error(`此组合用于系统、远端终端或提示列表，请使用 ${mac ? 'Command' : 'Ctrl+Shift'} 组合键`)); return }
          try { registry.setBinding(input.dataset.binding, value); input.value = displaySshShortcut(value, mac); prefs.shortcuts = { ...registry.bindings }; void host.storage.set(PREFERENCES, prefs).catch(error) } catch (e) { error(e) }
        })
        content.querySelector('[data-reset]').onclick = () => { registry.bindings = {}; prefs.shortcuts = {}; void host.storage.set(PREFERENCES, prefs); void show('shortcuts') }
      }
      if (next === 'monitor') {
        content.innerHTML = `<h2>资源采集</h2><form class="wb-settings-form"><label>刷新间隔<select name="interval">${INTERVAL_OPTIONS.map(n => `<option value="${n}" ${Number(prefs.monitorInterval) === n ? 'selected' : ''}>${n / 1000} 秒</option>`).join('')}</select></label><button class="btn primary">保存</button></form><details class="ssh-inline-help"><summary>采集范围</summary><p>首页通过已连接的 SSH 会话读取主机资源，离开首页时停止首页采集。编辑连接时可以按主机关闭首页采集。终端右栏单独显示当前会话的资源。</p></details>`
        content.querySelector('form').onsubmit = event => { event.preventDefault(); applyMonitorInterval(Number(event.target.interval.value)); void host.storage.set(PREFERENCES, prefs); toast('刷新间隔已更新') }
      }
      if (next === 'trust') {
        content.innerHTML = '<h2>可信服务器</h2><details class="ssh-inline-help"><summary>指纹校验说明</summary><p>首次信任时记录服务器指纹，后续指纹变化会阻止连接。</p></details>'
        try {
          const hosts = await request('trust.list')
          if (!isCurrent()) return
          const list = hosts.length
            ? table(['主机', '指纹', '首次连接', '操作'], hosts.map((host, i) => `<tr>
                <td>${esc(host.host)}:${host.port}</td>
                <td><code>${esc(host.fingerprint)}</code></td>
                <td>${new Date(host.firstSeen).toLocaleString()}</td>
                <td><button data-forget="${i}" class="wb-icon-action" title="移除已保存指纹" aria-label="移除">${icon('trash', { size: 14 })}</button></td>
              </tr>`))
            : '<div class="pk-empty-state" role="status"><strong class="pk-empty-title">尚无信任记录</strong></div>'
          content.insertAdjacentHTML('beforeend', list)
          for (const button of content.querySelectorAll('[data-forget]')) {
            button.onclick = safe(async () => {
              const item = hosts[Number(button.dataset.forget)]
              const name = `${item.host}:${item.port}`
              const confirmed = await bridge.confirmDialog(`移除 ${name} 的已保存指纹？请先通过其他渠道核实服务器身份。下次连接将重新建立信任。`, { title: '移除服务器信任', danger: true })
              if (!confirmed || !isCurrent()) return
              await request('trust.remove', { name, confirmed: true })
              if (isCurrent()) await show('trust')
            })
          }
        } catch (e) {
          if (isCurrent()) content.insertAdjacentHTML('beforeend', `<p class="wb-inline-error">${esc(pluginErrorMessage(e, '无法读取可信服务器列表，请稍后重试。'))}</p>`)
        }
      }
      if (next === 'ai') {
        // 供应商列表与表单由共享包渲染；即时保存，不走别的分区那种「保存」按钮。
        // 其他分区是直接改 content 的内容，这里要先清空，否则会和上一个分区叠在一起
        content.innerHTML = ''
        // 不套 .wb-settings-form：那套规则会给容器加卡片外观并把 label 改成两列网格，和区块自带的样式打架。
        // 标题与卡片样式包里自带，这里只给一个普通容器
        const sectionRoot = document.createElement('div'); sectionRoot.className = 'ssh-ai-settings'; content.append(sectionRoot)
        mountProviderSettings(sectionRoot, {
          // 本插件的确认框是 confirmDialog(message, { title, okText, danger })，这里翻成共享包要的形状
          requestDialog: ({ title, message, confirmLabel }) => bridge.confirmDialog(message, { title, okText: confirmLabel, danger: true }),
          notify: message => toast(message),
        }).then(controller => {
          // 用户在挂载完成前已经换到别的分区：容器还在但内容被改写，直接关掉不再碰页面
          if (!sectionRoot.isConnected || !isCurrent()) { controller.destroy(); return }
          aiSettings = controller
        }).catch(e => {
          if (isCurrent()) content.insertAdjacentHTML('beforeend', `<p class="wb-inline-error">${esc(pluginErrorMessage(e, '助手设置加载失败，请重新打开设置。'))}</p>`)
        })
      }
    }
    page.querySelectorAll('[data-section]').forEach(button => button.onclick = () => void show(button.dataset.section))
    page.querySelector('[data-back]').focus()
    await show(section)
  }

  return { settings }
}
