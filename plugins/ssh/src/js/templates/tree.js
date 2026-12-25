/** 连接树：用户分组与两行主机信息，连接状态由对应会话提供。 */
import { envClass, escapeHtml, profileTitle } from '../services/display.js'
import { normalizeHexColor } from '../services/color.js'
import { icon } from '../icons.js'

const environmentNames = { prod: '生产', staging: '预发', dev: '开发', test: '测试', custom: '自定义' }

export function groupHeadingHtml(id, name, depth, selected, color, childCount, isOpen) {
  const tint = normalizeHexColor(color)
  return `<div class="group-block" data-group="${escapeHtml(id)}">
    <div class="group-row${selected ? ' selected' : ''}" data-act="select-group" data-id="${escapeHtml(id)}"
         role="button" tabindex="0" aria-expanded="${isOpen}" style="--depth:${depth}">
      <span class="twisty" aria-hidden="true">${icon('chevronRight', { size: 14 })}</span>
      ${tint ? `<span class="group-dot" style="background:${tint}"></span>` : ''}
      <span class="group-folder" aria-hidden="true">${icon('files', { size: 15 })}</span>
      <span class="g-name">${escapeHtml(name)}</span><span class="g-count">${childCount}</span>
    </div>`
}

export function profileCardMarkup(profile, depth, session, selected) {
  const name = profileTitle(profile)
  const address = (profile.username ? profile.username + '@' : '') + (profile.host || '')
  const port = profile.port && Number(profile.port) !== 22 ? ':' + profile.port : ''
  const tint = normalizeHexColor(profile.color)
  const online = session?.status === 'connected'
  const badges = []
  if (profile.env) badges.push(`<span class="${envClass(profile.env)}">${escapeHtml(environmentNames[profile.env] || profile.env)}</span>`)
  if (profile.jump?.host) badges.push('<span class="badge">跳板</span>')
  return `<div class="profile-row">
    <div class="profile-card${selected ? ' selected' : ''}" data-profile="${escapeHtml(profile.id)}" tabindex="0" role="button"
      aria-label="${escapeHtml(name)}，按 Enter 连接" aria-pressed="${selected}" aria-description="${online ? '在线' : '未连接'}"
      title="${escapeHtml(address + ':' + (profile.port || 22))}" style="--depth:${depth}${tint ? ';--profile-color:' + tint : ''}">
      <span class="profile-icon" aria-hidden="true">${icon('connections', { size: 16 })}<i class="profile-online"${online ? '' : ' hidden'}></i></span>
      <div class="profile-copy">
        <div class="row1"><span class="name">${escapeHtml(name)}</span>${badges.join('')}</div>
        <div class="host">${escapeHtml(address + port)}</div>
      </div>
    </div>
    <button type="button" class="profile-more" data-profile-more="${escapeHtml(profile.id)}" aria-label="${escapeHtml(name)} 的更多操作" aria-haspopup="menu" aria-expanded="false">${icon('more', { size: 15 })}</button>
  </div>`
}
