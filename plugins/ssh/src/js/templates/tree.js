/**
 * tree.js — render-tree 的纯 HTML 模板，不访问 DOM 或应用状态
 */
import { envClass, escapeHtml, profileTitle } from '../services/display.js'

export function groupHeadingHtml(id, name, depth, selected, color, childCount, isOpen) {
  return (
    '<div class="group-block" data-group="' +
    escapeHtml(id) +
    '"><div class="group-row ' +
    (selected ? 'selected' : '') +
    '" data-act="select-group" data-id="' +
    escapeHtml(id) +
    '" style="padding-left:' +
    (6 + depth * 10) +
    'px"><span class="twisty" data-act="toggle-group" data-id="' +
    escapeHtml(id) +
    '">' +
    (childCount ? (isOpen ? '▾' : '▸') : '·') +
    '</span><span class="group-dot" style="' +
    (color ? 'background:' + escapeHtml(color) : '') +
    '"></span><span class="g-name">' +
    escapeHtml(name) +
    '</span>' +
    (childCount ? '<span class="g-count">' + childCount + '</span>' : '') +
    '</div>'
  )
}

export function profileCardMarkup(p, depth, s, selected) {
  const colorDot = p.color
    ? '<span class="group-dot" style="background:' + escapeHtml(p.color) + '"></span>'
    : ''
  return (
    '<div class="profile-card ' +
    (selected ? 'selected' : '') +
    '" data-profile="' +
    escapeHtml(p.id) +
    '" tabindex="0" role="button" aria-label="' + escapeHtml(profileTitle(p) + '，按 Enter 连接') + '" title="' + escapeHtml((p.username || '') + '@' + p.host + ':' + (p.port || 22)) + '" style="margin-left:' +
    (6 + depth * 6) +
    'px"><div class="row1">' +
    colorDot +
    '<span class="name">' +
    escapeHtml(profileTitle(p)) +
    '</span>' +
    (s && s.status === 'connected' ? '<span class="badge ok">在线</span>' : '') +
    '</div><div class="host">' +
    escapeHtml((p.username || '') + '@' + (p.host || '') + (p.port && p.port !== 22 ? ':' + p.port : '')) +
    '</div><div class="meta">' +
    (p.env ? '<span class="' + envClass(p.env) + '">' + escapeHtml(p.env) + '</span>' : '') +
    (p.jump?.host ? '<span class="badge">跳板</span>' : '') +
    '</div></div>'
  )
}
