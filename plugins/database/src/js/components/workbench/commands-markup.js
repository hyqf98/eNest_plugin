/** Pure HTML builders. Callers provide display data; storage, events and async work stay in controllers. */
import { escapeHtml as esc } from '@enest/plugin-kit/workbench'
import { SHORTCUT_SCOPE_LABEL, SHORTCUT_GROUPS } from '../../constants.js'

export function paletteMarkup() {
  return '<input class="wb-search" type="search" placeholder="搜索操作、分组或快捷键" aria-label="搜索操作" aria-controls="db-command-list" aria-autocomplete="list"><div class="wb-command-list" id="db-command-list" role="listbox"></div>'
}

export function commandOptionsMarkup(commands, active) {
  return commands.map((command, index) => `<button role="option" id="db-command-${index}" aria-selected="${index === active}" data-command="${command.id}" ${command.disabled ? 'disabled' : ''}>${esc(command.label)}<kbd>${esc(command.shortcutLabel)}</kbd></button>`).join('')
}

export function shortcutGroupsMarkup(commands) {
  return SHORTCUT_GROUPS.map(name => {
      const items = commands.filter(command => command.group === name)
      return items.length ? `<section class="wb-prefs-card db-shortcut-group"><header class="wb-prefs-cardhead"><h3>${name}</h3></header>${items.map(command => `<div class="wb-prefs-row db-shortcut-row" data-command-row="${command.id}"><label for="shortcut-${command.id}">${esc(command.label)}</label><div class="db-shortcut-control"><input id="shortcut-${command.id}" readonly aria-label="${esc(command.label)}快捷键，${SHORTCUT_SCOPE_LABEL[command.scope]}" data-key="${command.id}" value="${esc(command.shortcutLabel)}" placeholder="未分配"><button class="btn" type="button" data-reset-key="${command.id}" ${command.customBinding ? '' : 'disabled'} aria-label="恢复${esc(command.label)}默认快捷键">恢复</button></div></div>`).join('')}</section>` : ''
    }).join('') || '<div class="wb-prefs-card"><p class="db-settings-empty">没有匹配的快捷键。</p></div>'
}
