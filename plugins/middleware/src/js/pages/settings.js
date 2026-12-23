/**
 * settings.js — 插件设置页：驱动管理 / 快捷键录制 / 补全规则编辑 / AI 供应商，按设置分类目录切换
 */
import { el, helpDisclosure } from '@mw/components.js'
import { COMMANDS, commands, displayShortcut, shortcutFor, shortcutFromEvent, isComposing, validateBindings } from '@mw/commands.js'
import { RULE_KINDS } from '@mw/completionRules.js'
import { createPaperChoices, createSettingsNotice } from '@enest/plugin-kit/paper-settings'
import { exportLegacyRedisConnection, renderDriverSettingsList } from '@enest/workbench-market'
import { mountProviderSettings } from '@enest/ai-assistant'
import { confirmDanger } from '@mw/components/dialogs.js'
import { readProductivity, validateProductivity } from '@mw/preferences.js'
import { THEME_OPTIONS, applyPaper, normalizePaper } from '@mw/paper-theme.js'

function prefsCard(label, children) {
  return el('section', { class: 'wb-prefs-card', 'aria-label': label }, children)
}

function prefsCardHead(label, actions) {
  return el('div', { class: 'wb-prefs-cardhead' }, [el('h2', {}, label), actions])
}

/** A retained workspace page: drafts never share state with the live completion engine. */
export default {
  id: 'settings',
  render(root, { store, api, drivers, nav }) {
    let draft = structuredClone(readProductivity(store.ui.productivity)), baseline = JSON.stringify(draft)
    let section = 'appearance', selectedRule = draft.completion.rules[0]?.id, saving = false, search = '', refreshingDrivers = false
    // AI 供应商区块的控制器（mountProviderSettings 返回），切分区或关页时 destroy
    let aiSettings = null
    const sections = new Map([['appearance', '界面主题'], ['shortcuts', '快捷键'], ['completion', '输入提示规则'], ['ai', 'AI 助手'], ['drivers', '驱动']])
    if (store.connections.some(item => item.kind === 'redis')) sections.set('legacy', '迁移旧 Redis 连接')
    const dirty = () => JSON.stringify(draft) !== baseline
    const title = el('h1', { class: 'wb-prefs-title', tabindex: '-1' })
    const status = el('p', { class: 'mw-settings-status', role: 'status', 'data-settings-status': '' })
    const save = el('button', { class: 'btn primary', 'data-save-settings': '', onclick: saveDraft }, '保存设置')
    const discard = el('button', { class: 'btn', 'data-discard-settings': '', onclick: () => {
      draft = JSON.parse(baseline)
      if (!draft.completion.rules.some(rule => rule.id === selectedRule)) selectedRule = draft.completion.rules[0]?.id
      title.focus({ preventScroll: true })
      renderSection()
      changed()
    } }, '放弃修改')
    const actions = el('div', { class: 'mw-settings-actions' }, [discard, save])
    const content = el('div', { class: 'wb-prefs-stack mw-settings-body' })
    const marketButton = el('button', {
      type: 'button', class: 'btn', 'aria-haspopup': 'dialog', 'data-open-driver-market': '', onclick: () => { void drivers.openMarket().catch(feedback) }
    }, '驱动市场')
    const driverDirectory = el('div', { class: 'mw-driver-list' })
    const driversCard = prefsCard('驱动设置', [prefsCardHead('驱动设置', marketButton), driverDirectory])
    const header = el('header', { class: 'mw-settings-header' }, [el('div', { class: 'wb-prefs-heading' }, [title, actions]), status])
    const scroll = el('div', { class: 'wb-prefs-content wb-prefs-canvas' }, [el('div', { class: 'mw-settings-stack' }, [header, content])])
    nav.replaceChildren(...Array.from(sections, ([id, name]) => el('button', { type: 'button', 'data-settings-section': id, onclick: () => selectSection(id) }, name)))
    root.classList.add('wb-prefs-page', 'mw-settings-page')
    root.append(scroll)
    function updateActions() {
      const hasDraft = dirty()
      actions.hidden = !hasDraft && !saving
      discard.disabled = save.disabled = !hasDraft || saving
    }
    function changed(message) {
      status.textContent = message || (saving ? '正在保存…' : '')
      status.dataset.state = 'idle'; updateActions()
    }
    function feedback(error) { status.textContent = error.message || String(error); status.dataset.state = 'error' }
    async function saveDraft() {
      if (saving) return
      let next
      try { next = validateProductivity(draft) } catch (error) { feedback(error); return }
      const submittedDraft = JSON.stringify(draft)
      const startedIn = section
      saving = true; changed('正在保存…')
      try {
        const saved = await store.saveProductivity(next)
        baseline = JSON.stringify(saved)
        if (JSON.stringify(draft) === submittedDraft && submittedDraft !== baseline) {
          const restoreFocus = content.contains(document.activeElement)
          draft = structuredClone(saved)
          renderSection()
          if (restoreFocus) title.focus({ preventScroll: true })
        }
        commands.configure(saved.shortcuts)
        document.dispatchEvent(new CustomEvent('mw-productivity-changed'))
        saving = false; changed(dirty() ? '已保存；还有未保存修改' : '已保存并应用')
        if (startedIn === section && (actions.contains(document.activeElement) || document.activeElement === document.body)) title.focus({ preventScroll: true })
      } catch (error) { saving = false; changed(); feedback(new Error(`保存失败：${error.message}。输入已保留，可重试。`)) }
    }
    this.beforeClose = () => { if (!dirty() && !saving) return true; void api.toast('设置还有未保存修改，请保存或放弃修改后再关闭标签', 'warn'); return false }
    const refreshDriverSection = () => {
      if (section !== 'drivers' || refreshingDrivers) return
      const restoreFocus = driverDirectory.contains(document.activeElement)
      renderDriverDirectory()
      if (restoreFocus) (driverDirectory.querySelector('[data-retry-drivers]') ?? marketButton).focus({ preventScroll: true })
    }
    document.addEventListener('mw-drivers-changed', refreshDriverSection)
    this.destroy = () => {
      document.removeEventListener('mw-drivers-changed', refreshDriverSection)
      aiSettings?.destroy()
      nav.replaceChildren()
    }

    function selectSection(next, focus = false) {
      if (!sections.has(next)) return
      if (section !== next) {
        section = next
        scroll.scrollTop = 0
        renderSection()
      }
      if (focus) { scroll.scrollTop = 0; title.focus({ preventScroll: true }) }
    }
    this.selectSection = selectSection

    function renderSection() {
      updateActions()
      title.textContent = sections.get(section)
      nav.querySelectorAll('button').forEach(button => button.setAttribute('aria-current', button.dataset.settingsSection === section ? 'page' : 'false'))
      content.replaceChildren()
      if (section === 'appearance') renderAppearance()
      else if (section === 'shortcuts') renderShortcuts()
      else if (section === 'drivers') renderDrivers()
      else if (section === 'legacy') renderLegacy()
      else if (section === 'ai') renderAi()
      else renderRules()
    }
    /** AI 供应商：列表与表单都由共享包渲染，这里只给容器和删除确认框（confirmDanger 的参数名和 requestDialog 一致）。
     *  供应商即时保存，不进这份设置的草稿，所以不影响上面的保存 / 放弃按钮。 */
    function renderAi() {
      aiSettings?.destroy()
      const sectionRoot = el('div', { class: 'wb-prefs-card mw-ai-settings' })
      content.append(sectionRoot)
      mountProviderSettings(sectionRoot, {
        requestDialog: args => confirmDanger(args),
        notify: message => void api.toast(message, 'success'),
      }).then(controller => {
        // 切走分区后上一次的挂载才返回：容器已不在页面里，直接关掉不再碰 DOM
        if (!sectionRoot.isConnected || section !== 'ai') { controller.destroy(); return }
        aiSettings = controller
      }).catch(error => feedback(error))
    }
    function renderDrivers() {
      content.append(driversCard)
      renderDriverDirectory()
    }
    function renderDriverDirectory() {
      const issue = drivers.issue()
      if (issue) {
        const retry = el('button', {
          type: 'button', disabled: refreshingDrivers, 'data-retry-drivers': '', onclick: async () => {
            if (refreshingDrivers) return
            refreshingDrivers = retry.disabled = true
            retry.textContent = '正在读取…'
            try { await drivers.refresh() }
            catch (error) { if (!drivers.issue()) feedback(error) }
            finally {
              refreshingDrivers = false
              if (section === 'drivers' && root.isConnected) {
                const restoreFocus = document.activeElement === document.body || document.activeElement === retry
                renderDriverDirectory()
                if (restoreFocus) (driverDirectory.querySelector('[data-retry-drivers]') ?? marketButton).focus({ preventScroll: true })
              }
            }
          }
        }, refreshingDrivers ? '正在读取…' : '重试读取')
        driverDirectory.replaceChildren(createSettingsNotice({ title: issue.title, detail: issue.hint, icon: issue.code === 'PERM' ? 'lock' : 'info', action: retry }))
        return
      }
      renderDriverSettingsList(driverDirectory, drivers.list(), (driver, viewId) => {
        void drivers.openSettings(driver, viewId).catch(feedback)
      })
    }
    function renderLegacy() {
      const entries = []
      for (const connection of store.connections.filter(item => item.kind === 'redis')) {
        entries.push(el('div', { class: 'wb-prefs-row mw-legacy-row' }, [el('span', {}, connection.name || '未命名连接'), el('button', {
          type: 'button', class: 'btn', onclick: async event => {
            const button = event.currentTarget
            button.disabled = true
            try { await exportLegacyRedisConnection(connection) }
            catch (error) { feedback(new Error(`导出失败：${error.message}`)) }
            finally { button.disabled = false }
          }
        }, '导出到数据库工作台')]))
      }
      content.append(prefsCard('可迁移连接', [...entries, helpDisclosure('导出范围', '只导出非敏感连接信息，不删除原连接。请在数据库工作台导入后重新填写凭据。')]))
    }
    function renderAppearance() {
      content.append(prefsCard('主题选择', createPaperChoices({ options: THEME_OPTIONS, value: normalizePaper(store.ui.paper), onChange: value => {
        const paper = normalizePaper(value)
        if (store.ui.paper !== paper) { store.patch(state => { state.ui.paper = paper }); applyPaper(paper) }
      } })))
    }
    function setBinding(id, value, input) {
      try { draft.shortcuts = validateBindings({ ...draft.shortcuts, [id]: value }); input.value = value ? displayShortcut(value) : ''; changed() }
      catch (error) { feedback(error) }
    }
    function renderShortcuts() {
      const filter = el('input', { type: 'search', value: search, placeholder: '搜索名称、作用域或快捷键', 'aria-label': '搜索快捷键', 'data-shortcut-search': '' })
      const list = el('div')
      const resetAll = el('button', { class: 'btn', 'data-reset-shortcuts': '', onclick: () => {
        draft.shortcuts = {}; renderList(); changed(); filter.focus()
      } }, '恢复全部默认')
      const syncResetAll = () => { resetAll.hidden = !Object.keys(draft.shortcuts).length }
      const renderList = () => {
        list.replaceChildren()
        syncResetAll()
        const query = search.toLowerCase()
        for (const command of COMMANDS.filter(item => `${item.label} ${item.group} ${displayShortcut(shortcutFor(item.id, draft.shortcuts))}`.toLowerCase().includes(query))) {
          const value = shortcutFor(command.id, draft.shortcuts)
          const input = el('input', { readonly: '', value: value ? displayShortcut(value) : '', placeholder: '未设置', 'aria-label': `${command.label}快捷键`, 'data-mw-shortcut': command.id })
          const description = el('small')
          const edit = next => { setBinding(command.id, next, input); syncRow(); syncResetAll() }
          const clear = el('button', { class: 'btn ghost sm', 'aria-label': `清除${command.label}快捷键`, 'data-clear-shortcut': command.id, onclick: () => {
            edit(''); if (clear.hidden) input.focus()
          } }, '清除')
          const reset = el('button', { class: 'btn ghost sm', 'aria-label': `恢复${command.label}的默认快捷键`, 'data-reset-shortcut': command.id, onclick: () => {
            edit(command.shortcut); if (reset.hidden) input.focus()
          } }, '恢复')
          function syncRow() {
            const overridden = Object.hasOwn(draft.shortcuts, command.id)
            clear.hidden = !shortcutFor(command.id, draft.shortcuts)
            reset.hidden = !overridden
            description.textContent = overridden ? `${command.group} · 默认 ${displayShortcut(command.shortcut)}` : command.group
          }
          syncRow()
          input.addEventListener('keydown', event => {
            if (isComposing(event) || ['Control', 'Meta', 'Alt', 'Shift'].includes(event.key)) return
            if (event.key === 'Tab' && !event.ctrlKey && !event.metaKey && !event.altKey) return
            event.preventDefault(); event.stopPropagation()
            if (event.key === 'Escape') { input.blur(); return }
            const value = ['Backspace', 'Delete'].includes(event.key) && !event.ctrlKey && !event.metaKey && !event.altKey ? '' : shortcutFromEvent(event)
            edit(value)
          })
          list.append(el('div', { class: 'wb-prefs-row mw-shortcut-row', 'data-shortcut-row': command.id }, [
            el('div', {}, [el('strong', {}, command.label), description]),
            el('div', { class: 'mw-shortcut-controls' }, [input, el('div', { class: 'mw-shortcut-actions' }, [clear, reset])])
          ]))
        }
        if (!list.childElementCount) list.append(el('p', { class: 'mw-settings-help' }, '没有匹配的快捷键'))
      }
      filter.addEventListener('input', () => { search = filter.value; renderList() })
      content.append(prefsCard('命令', [
        prefsCardHead('命令', el('div', { class: 'mw-settings-tools' }, [filter, resetAll])),
        helpDisclosure('录制方法', '聚焦输入框后按组合键，按 Esc 退出录制。快捷键只在对应任务或编辑器内生效，不影响输入法选词。'),
        list
      ]))
      renderList()
    }
    function renderRules() {
      const auto = el('input', { type: 'checkbox', 'data-completion-auto': '' }); auto.checked = draft.completion.autoSuggest
      const builtins = el('input', { type: 'checkbox', 'data-completion-builtins': '' }); builtins.checked = draft.completion.builtins
      auto.onchange = () => { draft.completion.autoSuggest = auto.checked; changed() }
      builtins.onchange = () => { draft.completion.builtins = builtins.checked; changed() }
      const type = el('select', { 'aria-label': '新增规则类型', 'data-new-rule-kind': '' }, Object.entries(RULE_KINDS).map(([value, label]) => el('option', { value }, label)))
      const list = el('div', { class: 'mw-rule-list', role: 'group', 'aria-label': '自定义提示规则' })
      const editor = el('div', { class: 'mw-rule-editor', role: 'region', 'aria-label': '规则编辑', hidden: true })
      const addRule = el('button', { type: 'button', class: 'btn', 'data-add-rule': '', onclick: () => {
        if (draft.completion.rules.length >= 200) return feedback(new Error('提示规则最多 200 条'))
        const rule = { id: store.uid('rule'), enabled: true, kind: type.value, label: `新${RULE_KINDS[type.value]}规则`, trigger: '', value: '', field: '', connectionId: '', protocol: '' }
        draft.completion.rules.push(rule); selectedRule = rule.id; renderList(); renderEditor(); changed()
        editor.querySelector('[data-rule-field="label"]')?.focus()
      } }, '新增规则')
      const behaviorRow = (label, control) => el('label', { class: 'wb-prefs-row mw-completion-option' }, [el('span', {}, label), control])
      content.append(
        prefsCard('提示行为', [prefsCardHead('提示行为'), behaviorRow('输入时自动提示', auto), behaviorRow('显示驱动与当前连接的候选', builtins)]),
        prefsCard('自定义规则', [prefsCardHead('自定义规则', el('div', { class: 'mw-settings-tools mw-rule-tools' }, [type, addRule])), el('div', { class: 'mw-rules-layout' }, [list, editor])])
      )
      function renderList() {
        list.replaceChildren()
        for (const rule of draft.completion.rules) {
          const connection = store.getConnection(rule.connectionId)
          list.append(el('button', { type: 'button', class: 'mw-rule-item', 'data-rule-id': rule.id, 'aria-pressed': String(rule.id === selectedRule), onclick: () => {
            if (selectedRule === rule.id) return
            selectedRule = rule.id
            list.querySelectorAll('[data-rule-id]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.ruleId === selectedRule)))
            renderEditor()
          } }, [
            el('strong', {}, rule.label || '未命名规则'), el('small', {}, [RULE_KINDS[rule.kind], rule.protocol || '全部协议', connection?.name || (rule.connectionId ? '已删除连接' : '全部连接'), rule.enabled ? '' : '已停用'].filter(Boolean).join(' · '))
          ]))
        }
        if (!draft.completion.rules.length) list.append(el('p', { class: 'mw-settings-help' }, '暂无自定义规则'))
      }
      function renderEditor() {
        editor.replaceChildren()
        const rule = draft.completion.rules.find(item => item.id === selectedRule)
        editor.hidden = !rule
        if (!rule) return
        const enabled = el('input', { type: 'checkbox', 'data-rule-enabled': '' }); enabled.checked = rule.enabled
        enabled.onchange = () => { rule.enabled = enabled.checked; renderList(); changed() }
        const deleteRule = el('button', { class: 'btn ghost sm', 'data-delete-rule': '', onclick: () => {
          draft.completion.rules = draft.completion.rules.filter(item => item.id !== rule.id)
          selectedRule = draft.completion.rules[0]?.id
          renderList(); renderEditor(); changed()
          const next = list.querySelector('[aria-pressed="true"]') ?? addRule
          next.focus()
        } }, '删除规则')
        editor.append(el('div', { class: 'mw-rule-editor-head' }, [el('label', {}, [enabled, '启用此规则']), deleteRule]))
        const form = el('div', { class: 'mw-rule-form' })
        const validation = el('p', { class: 'mw-rule-validation', role: 'status' })
        const preview = el('code', { class: 'mw-rule-preview', 'data-rule-preview': '' })
        const previewRow = el('div', { class: 'wb-prefs-row mw-rule-preview-row' }, [el('span', {}, '插入内容'), preview])
        const renderPreview = () => {
          previewRow.hidden = !rule.value.trim()
          preview.textContent = rule.value
        }
        const update = () => {
          changed(); renderList(); renderPreview()
          try { validateProductivity(draft); validation.textContent = ''; validation.dataset.state = '' }
          catch (error) { validation.textContent = error.message; validation.dataset.state = 'error' }
        }
        const fieldRow = (label, control) => {
          control.id = `mw-prefs-rule-${control.dataset.ruleField}`
          return el('div', { class: 'wb-prefs-row' }, [el('label', { for: control.id }, label), el('div', { class: 'wb-prefs-field' }, control)])
        }
        const field = (key, label, options = {}) => {
          const input = el(options.multiline ? 'textarea' : 'input', { ...(!options.multiline ? { type: 'text' } : { rows: '3' }), value: rule[key], placeholder: options.placeholder || '', 'data-rule-field': key, 'aria-label': label })
          if (options.multiline) input.value = rule[key]
          input.oninput = () => { rule[key] = input.value; update() }
          form.append(fieldRow(label, input))
        }
        field('label', '规则名称'); field('trigger', '触发词 / 别名（可选）', { placeholder: '例如 order、created' })
        const protocols = [...drivers.list()]
        if (rule.protocol && !drivers.find(rule.protocol)) protocols.push({ kind: rule.protocol, label: '已停用的驱动' })
        const protocol = el('select', { 'data-rule-field': 'protocol', 'aria-label': '适用协议' }, [el('option', { value: '' }, '全部协议'), ...protocols.map(driver => el('option', { value: driver.kind }, driver.label))]); protocol.value = rule.protocol
        const connections = store.connections.filter(connection => drivers.find(connection.kind))
        if (rule.connectionId && !connections.some(item => item.id === rule.connectionId)) connections.push({ id: rule.connectionId, name: '已删除连接（规则不会生效）' })
        const connection = el('select', { 'data-rule-field': 'connectionId', 'aria-label': '适用连接' }, [el('option', { value: '' }, '全部连接'), ...connections.map(item => el('option', { value: item.id }, item.name || item.id))]); connection.value = rule.connectionId
        protocol.onchange = () => { rule.protocol = protocol.value; update() }; connection.onchange = () => { rule.connectionId = connection.value; update() }
        form.append(fieldRow('适用协议', protocol), fieldRow('适用连接', connection))
        if (rule.kind === 'jsonValue') field('field', '匹配字段 / 路径', { placeholder: 'status 或 customer.status' })
        if (rule.kind === 'jsonKey') field('field', '对象路径（可选）', { placeholder: '留空匹配所有对象，例如 customer' })
        field('value', ({ topic: 'Topic / 队列名称或模板', header: 'Header 名称', jsonKey: 'JSON 字段名称', jsonValue: 'JSON 字段值' })[rule.kind], { multiline: rule.kind === 'jsonValue', placeholder: rule.kind === 'jsonValue' ? '"created"、true、200 或 JSON 对象' : rule.kind === 'topic' ? 'orders.${environment}' : '' })
        const help = {
          topic: '模板变量：${connection.id}、${connection.name}、${environment}、${protocol}、${input}，按普通文本替换。',
          header: '输入 Header 名称，无需引号。',
          jsonKey: '字段名称按 JSON 字符串转义，可用点号分隔对象路径。',
          jsonValue: '字符串需加双引号。字段路径区分大小写，候选只替换字段值。'
        }[rule.kind]
        editor.append(form, previewRow, validation, helpDisclosure('规则格式', [
          el('p', {}, help), el('p', {}, '候选只插入文本，不执行脚本、不发送消息。设置连接和协议后，须同时匹配才提示。')
        ]))
        renderPreview()
      }
      renderList(); renderEditor()
    }
    renderSection(); changed()
  }
}
