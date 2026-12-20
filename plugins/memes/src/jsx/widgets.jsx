import { createElement, useState } from 'react'
import { pkIcon } from '@enest/plugin-kit/icons'

/** 表情包本地图标：共享表没有的（实心心形），按同规格补在本地。
 *  24×24 视图框、1.7 描边、圆头圆角、currentColor。 */
const LOCAL_ICONS = {
  heartFill: '<path d="M12 20.2 4.9 13a4.4 4.4 0 0 1 6.2-6.2l.9.9.9-.9a4.4 4.4 0 0 1 6.2 6.2L12 20.2Z" fill="currentColor"/>',
}

/** 图标：返回可直接放进 React children 的 span 元素。
 *  优先走共享表，共享表没有的走本地补充。 */
function icon(name, size = 16) {
  const shared = pkIcon(name, size)
  if (shared) return createElement('span', { className: 'mm-glyph', dangerouslySetInnerHTML: { __html: shared } })
  const content = LOCAL_ICONS[name]
  if (!content) return null
  return createElement('span', {
    className: 'mm-glyph',
    dangerouslySetInnerHTML: {
      __html: `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${content}</svg>`,
    },
  })
}

export { icon }

/** 骨架屏行：masonry 占位 + 底部转圈提示条（长等待必须有转圈，用户硬性偏好）。
    占位块要和真实卡片一样分列，否则加载完会看到整块重排。 */
export function SkeletonMasonry({ count = 18 }) {
  const heights = [180, 220, 160, 240, 200, 140, 260, 190, 170, 230, 150, 210]
  // 列数按常见窗口宽给 5 列，真实卡片进 DOM 后由 useMasonry 按容器宽度接管。
  const COLUMNS = 5
  const buckets = Array.from({ length: COLUMNS }, () => [])
  for (let i = 0; i < count; i += 1) buckets[i % COLUMNS].push(i)
  return createElement('div', { className: 'mm-skel-wrap' },
    createElement('div', { className: 'mm-columns mm-skel', style: { gap: '12px' } },
      buckets.map((column, columnIndex) => createElement('div', {
        key: `skel-col-${columnIndex}`, className: 'mm-column', style: { gap: '12px' },
      },
        column.map(i => createElement('div', {
          key: i,
          className: 'mm-skel-card',
          style: { aspectRatio: `1 / ${(heights[i % heights.length] / 168).toFixed(2)}` },
        })),
      )),
    ),
    createElement('div', { className: 'mm-loading-row' },
      createElement('span', { className: 'mm-spinner' }),
      createElement('span', null, '正在加载表情包…'),
    ),
  )
}

/** 加载更多转圈条 */
export function LoadingMore() {
  return createElement('div', { className: 'mm-loading-row is-more' },
    createElement('span', { className: 'mm-spinner' }),
    createElement('span', null, '加载更多…'),
  )
}

/** 错误态：说明 + 重试 */
export function ErrorState({ message, onRetry }) {
  return createElement('div', { className: 'pk-empty-state', role: 'alert' },
    createElement('strong', { className: 'pk-empty-title' }, '加载失败'),
    message && createElement('p', { className: 'pk-empty-hint' }, message),
    onRetry && createElement('button', { type: 'button', className: 'mm-retry', onClick: onRetry }, '重试'),
  )
}

/** 空态 */
export function EmptyState({ text, hint }) {
  return createElement('div', { className: 'pk-empty-state glass-empty-card' },
    createElement('strong', { className: 'pk-empty-title' }, text || '没有找到表情包'),
    hint && createElement('p', { className: 'pk-empty-hint' }, hint),
  )
}

/**
 * 筛选 chips 行：按源元数据渲染；超出两行自动折叠，「展开 N 项 / 收起」切换。
 * 折叠态用 max-height 限制高度并淡出末行，选中的项始终可见（展开时高亮）。
 */
export function FilterChips({ group, value, onChange }) {
  const [expanded, setExpanded] = useState(false)
  const options = group.options ?? []
  const active = value ?? ''
  const overflow = options.length > 8
  return createElement('div', { className: 'mm-filter-row' },
    createElement('span', { className: 'mm-filter-name' }, group.name),
    createElement('div', { className: `mm-chips${overflow && !expanded ? ' is-clamped' : ''}` },
      createElement('button', {
        type: 'button',
        className: `mm-chip${active === '' ? ' is-active' : ''}`,
        onClick: () => onChange(''),
      }, '全部'),
      options.map(option => createElement('button', {
        key: option.value,
        type: 'button',
        className: `mm-chip${active === option.value ? ' is-active' : ''}`,
        onClick: () => onChange(active === option.value ? '' : option.value),
      }, option.name)),
    ),
    overflow && createElement('button', {
      type: 'button',
      className: 'mm-chips-toggle',
      onClick: () => setExpanded(prev => !prev),
    }, expanded ? '收起' : `展开 ${options.length}`),
  )
}
