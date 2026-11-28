import { el } from '@mw/components.js'
import { COMMANDS, commands, displayShortcut, shortcutFor, shortcutFromEvent, isComposing, validateBindings } from '@mw/commands.js'
import { RULE_KINDS } from '@mw/completionRules.js'
import { descriptorOf, kindList } from '@mw/kinds.js'
import { hasDriverSettings, showDriverSettings } from '@mw/extensions.js'
import { exportLegacyRedisConnection } from '@enest/workbench-market'
import { readProductivity, validateProductivity } from '@mw/preferences.js'
import { PAPER_OPTIONS, applyPaper, normalizePaper } from '@mw/paper-theme.js'

/** A retained workspace page: drafts never share state with the live completion engine. */
export default {
  id: 'settings',
  render(root, { store, api, applyDriverSettings }) {
    let draft = structuredClone(readProductivity(store.ui.productivity)), baseline = JSON.stringify(draft)
    let section = 'appearance', selectedRule = draft.completion.rules[0]?.id, saving = false, search = ''
    const dirty = () => JSON.stringify(draft) !== baseline
    const status = el('span', { class: 'mw-settings-status', role: 'status', 'data-settings-status': '' })
    const save = el('button', { class: 'btn primary', 'data-save-settings': '', onclick: saveDraft }, '保存设置')
    const discard = el('button', { class: 'btn', 'data-discard-settings': '', onclick: () => { draft = JSON.parse(baseline); renderSection(); changed() } }, '放弃修改')
    const content = el('div', { class: 'mw-settings-content' })
    const nav = el('nav', { class: 'mw-settings-nav', 'aria-label': '设置分类' }, [
      ...[['appearance', '界面主题'], ['shortcuts', '快捷键'], ['completion', '输入提示规则'], ['drivers', '驱动设置'], ...(store.connections.some(item => item.kind === 'redis') ? [['legacy', '旧连接迁移']] : [])].map(([id, name]) => el('button', { 'data-settings-section': id, onclick: () => { section = id; renderSection() } }, name))
    ])
    root.classList.add('mw-settings-page')
    root.append(el('header', { class: 'mw-settings-header' }, [el('div', {}, [el('h1', {}, '中间件设置'), el('p', {}, '快捷键与提示规则仅作用于此插件。')]), status, discard, save]), el('div', { class: 'mw-settings-layout' }, [nav, content]))
    function changed(message) {
      status.textContent = message || (dirty() ? '有未保存修改' : '已保存')
      status.dataset.state = 'idle'; discard.disabled = !dirty() || saving; save.disabled = saving || !dirty()
    }
    function feedback(error) { status.textContent = error.message || String(error); status.dataset.state = 'error' }
    async function saveDraft() {
      if (saving) return
      let next
      try { next = validateProductivity(draft) } catch (error) { feedback(error); return }
      const submittedDraft = JSON.stringify(draft)
      saving = true; changed('正在保存…')
      try {
        const saved = await store.saveProductivity(next)
        baseline = JSON.stringify(saved)
        if (JSON.stringify(draft) === submittedDraft) { draft = structuredClone(saved); renderSection() }
        commands.configure(saved.shortcuts)
        document.dispatchEvent(new CustomEvent('mw-productivity-changed'))
        saving = false; changed(dirty() ? '已保存；还有未保存修改' : '已保存并应用')
      } catch (error) { saving = false; changed(); feedback(new Error(`保存失败：${error.message}。输入已保留，可重试。`)) }
    }
    this.beforeClose = () => { if (!dirty() && !saving) return true; void api.toast('设置还有未保存修改，请保存或放弃修改后再关闭标签', 'warn'); return false }
    const refreshDriverSection = () => { if (section === 'drivers') renderSection() }
    document.addEventListener('mw-drivers-changed', refreshDriverSection)
    this.destroy = () => document.removeEventListener('mw-drivers-changed', refreshDriverSection)

    function renderSection() {
      nav.querySelectorAll('button').forEach(button => button.setAttribute('aria-current', button.dataset.settingsSection === section ? 'page' : 'false'))
      content.replaceChildren()
      if (section === 'appearance') renderAppearance()
      else if (section === 'shortcuts') renderShortcuts()
      else if (section === 'drivers') renderDrivers()
      else if (section === 'legacy') renderLegacy()
      else renderRules()
    }
    function renderDrivers() {
      const drivers = kindList().filter(hasDriverSettings)
      content.append(el('h2', {}, '驱动设置'), el('p', { class: 'mw-settings-help' }, '已启用驱动的设置无需连接即可打开。变更在重新建立连接后生效。'))
      for (const driver of drivers) content.append(el('div', { class: 'mw-settings-toolbar' }, [el('span', {}, driver.label), el('button', {
        class: 'btn', onclick: () => { void showDriverSettings(driver, () => applyDriverSettings(driver.kind)).catch(error => feedback(error)) }
      }, `设置 ${driver.label}`)]))
      if (!drivers.length) content.append(el('p', { class: 'mw-settings-help' }, '暂无可配置的驱动。'))
    }
    function renderLegacy() {
      content.append(el('h2', {}, '迁移旧 Redis 连接'), el('p', { class: 'mw-settings-help' }, 'Redis 现由数据库工作台管理。导出仅含非敏感连接信息；请在数据库工作台导入并重新填写凭据。原记录不会删除。'))
      for (const connection of store.connections.filter(item => item.kind === 'redis')) {
        content.append(el('div', { class: 'mw-settings-toolbar' }, [el('span', {}, connection.name || '未命名连接'), el('button', {
          class: 'btn', onclick: async event => {
            const button = event.currentTarget
            button.disabled = true
            try { await exportLegacyRedisConnection(connection) }
            catch (error) { feedback(new Error(`导出失败：${error.message}`)) }
            finally { button.disabled = false }
          }
        }, '导出到数据库工作台')]))
      }
    }
    function renderAppearance() {
      // 纸面主题即时生效并落盘，不进入快捷键/规则的 draft-保存流程。
      const paper = normalizePaper(store.ui.paper)
      const group = el('div', { class: 'mw-theme-options', role: 'group', 'aria-label': '纸面界面主题' })
      for (const option of PAPER_OPTIONS) {
        const swatch = el('span', { class: 'mw-theme-swatch', 'aria-hidden': 'true' }, option.swatch.map((c) => el('i', { style: `background:${c}` })))
        const copy = el('span', { class: 'mw-theme-copy' }, [el('strong', {}, option.label), el('small', {}, option.desc)])
        const button = el('button', { type: 'button', class: 'mw-theme-option', 'data-paper-option': option.id, 'aria-pressed': String(paper === option.id) }, [swatch, copy])
        button.onclick = () => {
          const next = normalizePaper(option.id)
          if (store.ui.paper !== next) { store.patch((s) => { s.ui.paper = next }); applyPaper(next) }
          group.querySelectorAll('[data-paper-option]').forEach((item) => item.setAttribute('aria-pressed', String(item === button)))
        }
        group.append(button)
      }
      content.append(el('h2', {}, '界面主题'), el('p', { class: 'mw-settings-help' }, '纸感手绘主题：墨色描边与纸面色板，仅作用于中间件插件；数据表格与消息体保持等宽字体。「跟随明暗」在浅色环境用白纸、深色环境用墨纸。选择立即生效并保存在本插件设置中。'), group)
    }
    function setBinding(id, value, input) {
      try { draft.shortcuts = validateBindings({ ...draft.shortcuts, [id]: value }); input.value = value ? displayShortcut(value) : ''; changed() }
      catch (error) { feedback(error) }
    }
    function renderShortcuts() {
      const filter = el('input', { type: 'search', value: search, placeholder: '搜索名称、作用域或快捷键', 'aria-label': '搜索快捷键', 'data-shortcut-search': '' })
      const list = el('div', { class: 'mw-shortcut-list' })
      const renderList = () => {
        list.replaceChildren()
        const query = search.toLowerCase()
        for (const command of COMMANDS.filter(item => `${item.label} ${item.group} ${displayShortcut(shortcutFor(item.id, draft.shortcuts))}`.toLowerCase().includes(query))) {
          const value = shortcutFor(command.id, draft.shortcuts)
          const input = el('input', { readonly: '', value: value ? displayShortcut(value) : '', placeholder: '未设置', 'aria-label': `${command.label}快捷键`, 'data-mw-shortcut': command.id })
          input.addEventListener('keydown', event => {
            if (isComposing(event) || ['Control', 'Meta', 'Alt', 'Shift'].includes(event.key)) return
            if (event.key === 'Tab' && !event.ctrlKey && !event.metaKey && !event.altKey) return
            event.preventDefault(); event.stopPropagation()
            if (event.key === 'Escape') { input.blur(); return }
            const value = ['Backspace', 'Delete'].includes(event.key) && !event.ctrlKey && !event.metaKey && !event.altKey ? '' : shortcutFromEvent(event)
            setBinding(command.id, value, input)
          })
          list.append(el('div', { class: 'mw-shortcut-row', 'data-shortcut-row': command.id }, [
            el('div', {}, [el('strong', {}, command.label), el('small', {}, `${command.group} · 默认 ${displayShortcut(command.shortcut)}`)]), input,
            el('button', { class: 'btn ghost sm', 'aria-label': `清除${command.label}快捷键`, 'data-clear-shortcut': command.id, onclick: () => setBinding(command.id, '', input) }, '清除'),
            el('button', { class: 'btn ghost sm', 'aria-label': `恢复${command.label}快捷键`, 'data-reset-shortcut': command.id, onclick: () => setBinding(command.id, command.shortcut, input) }, '恢复')
          ]))
        }
        if (!list.childElementCount) list.append(el('p', { class: 'mw-settings-help' }, '没有匹配的快捷键'))
      }
      filter.addEventListener('input', () => { search = filter.value; renderList() })
      content.append(el('h2', {}, '快捷键'), el('p', { class: 'mw-settings-help' }, '点击输入框并按组合键。只在对应任务或编辑器内生效；输入法选词、文本编辑和提示列表的 Enter / Tab / Escape 保留原行为。'),
        el('div', { class: 'mw-settings-toolbar' }, [filter, el('button', { class: 'btn', 'data-reset-shortcuts': '', onclick: () => { draft.shortcuts = {}; renderList(); changed() } }, '恢复全部默认')]), list)
      renderList()
    }
    function renderRules() {
      const auto = el('input', { type: 'checkbox', 'data-completion-auto': '' }); auto.checked = draft.completion.autoSuggest
      const builtins = el('input', { type: 'checkbox', 'data-completion-builtins': '' }); builtins.checked = draft.completion.builtins
      auto.onchange = () => { draft.completion.autoSuggest = auto.checked; changed() }
      builtins.onchange = () => { draft.completion.builtins = builtins.checked; changed() }
      const type = el('select', { 'aria-label': '新增规则类型', 'data-new-rule-kind': '' }, Object.entries(RULE_KINDS).map(([value, label]) => el('option', { value }, label)))
      const list = el('div', { class: 'mw-rule-list', 'aria-label': '自定义提示规则' }), editor = el('div', { class: 'mw-rule-editor' })
      content.append(el('h2', {}, '输入提示规则'), el('p', { class: 'mw-settings-help' }, '规则只提供可选文本，不发送消息或执行脚本。保存后立即应用到已打开的任务。'),
        el('div', { class: 'mw-completion-options' }, [el('label', {}, [auto, ' 输入时自动提示']), el('label', {}, [builtins, ' 显示驱动与当前连接的候选'])]),
        el('div', { class: 'mw-settings-toolbar' }, [type, el('button', { class: 'btn', 'data-add-rule': '', onclick: () => {
          if (draft.completion.rules.length >= 200) return feedback(new Error('提示规则最多 200 条'))
          const rule = { id: store.uid('rule'), enabled: true, kind: type.value, label: `新${RULE_KINDS[type.value]}规则`, trigger: '', value: '', field: '', connectionId: '', protocol: '' }
          draft.completion.rules.push(rule); selectedRule = rule.id; renderList(); renderEditor(); changed()
        } }, '＋ 新增规则')]), el('div', { class: 'mw-rules-layout' }, [list, editor]))
      function renderList() {
        list.replaceChildren()
        for (const rule of draft.completion.rules) {
          const connection = store.getConnection(rule.connectionId)
          list.append(el('button', { class: 'mw-rule-item', 'data-rule-id': rule.id, 'aria-pressed': String(rule.id === selectedRule), onclick: () => { selectedRule = rule.id; renderList(); renderEditor() } }, [
            el('strong', {}, rule.label || '未命名规则'), el('small', {}, [RULE_KINDS[rule.kind], rule.protocol || '全部协议', connection?.name || (rule.connectionId ? '已删除连接' : '全部连接'), rule.enabled ? '' : '已停用'].filter(Boolean).join(' · '))
          ]))
        }
        if (!draft.completion.rules.length) list.append(el('p', { class: 'mw-settings-help' }, '尚无自定义规则。可添加 Topic 别名、环境模板或常用 JSON 字段和值。'))
      }
      function renderEditor() {
        editor.replaceChildren()
        const rule = draft.completion.rules.find(item => item.id === selectedRule)
        if (!rule) { editor.append(el('p', { class: 'mw-settings-help' }, '选择规则以编辑内容和适用范围。')); return }
        const enabled = el('input', { type: 'checkbox', 'data-rule-enabled': '' }); enabled.checked = rule.enabled
        enabled.onchange = () => { rule.enabled = enabled.checked; renderList(); changed() }
        editor.append(el('div', { class: 'mw-rule-editor-head' }, [el('label', {}, [enabled, ' 启用此规则']), el('button', { class: 'btn ghost sm', 'data-delete-rule': '', onclick: () => { draft.completion.rules = draft.completion.rules.filter(item => item.id !== rule.id); selectedRule = draft.completion.rules[0]?.id; renderList(); renderEditor(); changed() } }, '删除规则')]))
        const form = el('div', { class: 'mw-rule-form' })
        const validation = el('p', { class: 'mw-rule-validation', role: 'status' })
        const preview = el('code', { class: 'mw-rule-preview', 'data-rule-preview': '' })
        const update = () => {
          changed(); renderList(); preview.textContent = rule.value || '填写内容后显示插入预览'
          try { validateProductivity(draft); validation.textContent = '规则有效，保存后生效'; validation.dataset.state = 'valid' }
          catch (error) { validation.textContent = error.message; validation.dataset.state = 'error' }
        }
        const field = (key, label, options = {}) => {
          const input = el(options.multiline ? 'textarea' : 'input', { ...(!options.multiline ? { type: 'text' } : { rows: '3' }), value: rule[key], placeholder: options.placeholder || '', 'data-rule-field': key, 'aria-label': label })
          if (options.multiline) input.value = rule[key]
          input.oninput = () => { rule[key] = input.value; update() }
          form.append(el('label', { class: options.wide ? 'wide' : '' }, [el('span', {}, label), input]))
        }
        field('label', '规则名称'); field('trigger', '触发词 / 别名（可选）', { placeholder: '例如 order、created' })
        const drivers = [...kindList()]
        if (rule.protocol && !descriptorOf(rule.protocol)) drivers.push({ kind: rule.protocol, label: '已停用的驱动' })
        const protocol = el('select', { 'data-rule-field': 'protocol', 'aria-label': '适用协议' }, [el('option', { value: '' }, '全部协议'), ...drivers.map(driver => el('option', { value: driver.kind }, driver.label))]); protocol.value = rule.protocol
        const connections = store.connections.filter(connection => descriptorOf(connection.kind))
        if (rule.connectionId && !connections.some(item => item.id === rule.connectionId)) connections.push({ id: rule.connectionId, name: '已删除连接（规则不会生效）' })
        const connection = el('select', { 'data-rule-field': 'connectionId', 'aria-label': '适用连接' }, [el('option', { value: '' }, '全部连接'), ...connections.map(item => el('option', { value: item.id }, item.name || item.id))]); connection.value = rule.connectionId
        protocol.onchange = () => { rule.protocol = protocol.value; update() }; connection.onchange = () => { rule.connectionId = connection.value; update() }
        form.append(el('label', {}, [el('span', {}, '适用协议'), protocol]), el('label', {}, [el('span', {}, '适用连接'), connection]))
        if (rule.kind === 'jsonValue') field('field', '匹配字段 / 路径', { wide: true, placeholder: 'status 或 customer.status' })
        if (rule.kind === 'jsonKey') field('field', '对象路径（可选）', { wide: true, placeholder: '留空匹配所有对象，例如 customer' })
        field('value', ({ topic: 'Topic / 队列名称或模板', header: 'Header 名称', jsonKey: 'JSON 字段名称', jsonValue: 'JSON 字段值' })[rule.kind], { wide: true, multiline: rule.kind === 'jsonValue', placeholder: rule.kind === 'jsonValue' ? '"created"、true、200 或 JSON 对象' : rule.kind === 'topic' ? 'orders.${environment}' : '' })
        const help = rule.kind === 'topic' ? '模板变量：${connection.id}、${connection.name}、${environment}、${protocol}、${input}。均按普通文本替换。' : rule.kind === 'jsonValue' ? '字符串需加双引号。字段路径按 JSON 大小写精确匹配，候选不会覆盖字段以外的内容。' : '字段名称会按 JSON 字符串转义。连接与协议范围同时满足时才提供候选。'
        editor.append(form, el('p', { class: 'mw-settings-help' }, help), el('small', {}, '插入内容'), preview, validation)
        preview.textContent = rule.value || '填写内容后显示插入预览'
      }
      renderList(); renderEditor()
    }
    renderSection(); changed()
  }
}
