/**
 * 密码本专用图标。语义（锁、钥匙、盾牌、标签、眼睛）在共享图标表里没有，
 * 这里按共享表同一规格补：24×24 视图框、1.7 描边、圆头圆角、currentColor。
 * 通用图标（搜索、关闭、加号、复制、垃圾桶、编辑、设置）走共享表，不在这里重复画。
 */
import { pkIcon } from '@enest/plugin-kit/icons'
import { createElement } from 'react'

const PATHS = {
  lock: '<rect x="5" y="10.5" width="14" height="9.5" rx="2.5"/><path d="M8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3"/><circle cx="12" cy="15" r="1.2" fill="currentColor" stroke="none"/>',
  unlock: '<rect x="5" y="10.5" width="14" height="9.5" rx="2.5"/><path d="M8.5 10.5V7.5a3.5 3.5 0 0 1 6.6-1.6"/><circle cx="12" cy="15" r="1.2" fill="currentColor" stroke="none"/>',
  key: '<circle cx="8" cy="15.5" r="4.2"/><path d="m11 12.5 7.5-7.5M15 4.5l2 2M18 7.5l2 2"/>',
  shield: '<path d="M12 2.8 19.5 5.6v6.2c0 4.5-3.1 7.6-7.5 8.9-4.4-1.3-7.5-4.4-7.5-8.9V5.6Z"/><path d="m8.8 11.8 2.2 2.2 4.2-4.2"/>',
  tag: '<path d="M3.5 11.2V4.5a1 1 0 0 1 1-1h6.7l9 9a1.4 1.4 0 0 1 0 2L15.5 19.2a1.4 1.4 0 0 1-2 0Z"/><circle cx="7.8" cy="7.8" r="1.2" fill="currentColor" stroke="none"/>',
  globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 2.4 3.8 5.2 3.8 8.5s-1.3 6.1-3.8 8.5c-2.5-2.4-3.8-5.2-3.8-8.5s1.3-6.1 3.8-8.5Z"/>',
  eyeOff: '<path d="M4 4 20 20"/><path d="M9.9 5.2A9.8 9.8 0 0 1 12 5c5.5 0 9.5 7 9.5 7a17.6 17.6 0 0 1-3.2 3.9M6.1 6.5A17 17 0 0 0 2.5 12S6.5 19 12 19c1.6 0 3-.5 4.3-1.3"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>'
}

/** 本地图标：返回 SVG 字符串，用 dangerouslySetInnerHTML 渲染。 */
function local(name, size) {
  const body = PATHS[name]
  if (!body) return ''
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`
}

/** 统一出口：密码本专用图标优先，其余回落到共享表。 */
function icon(name, size = 16) {
  const html = PATHS[name] ? local(name, size) : pkIcon(name, size)
  return createElement('span', {
    className: 'pb-icon',
    'aria-hidden': 'true',
    dangerouslySetInnerHTML: { __html: html }
  })
}

/** 图标出口：名字对齐共享表，调用处不用关心是本地图标还是共享图标。 */
export const Icon = new Proxy({}, {
  get: (_target, name) => (size = 16) => icon(String(name), size)
})
