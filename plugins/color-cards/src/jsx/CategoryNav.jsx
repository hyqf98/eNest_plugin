/**
 * 左栏导航：固定分类 + 收藏入口。
 *
 * 分类清单来自 library.js 的 CATEGORIES，不在组件里另抄一份；数量由上层算好传进来，
 * 这样加载失败时能显示「0」而不是假装有数据。
 * 每个导航项的图标位同时放了圆点和分类短标识：宽窗显示圆点，折叠成图标条后显示短标识，
 * 仅靠一个 8px 圆点分不清五个分类。显隐由 CSS 按视口处理，组件只管结构与选中态。
 */
export function CategoryNav({ categories, counts, active, onSelect, onlinePages }) {
  const item = (id, mark, label, count, title, extraClass = '') => (
    <button
      type="button"
      className={`cc-nav-item${active === id ? ' is-active' : ''}${extraClass}`}
      aria-current={active === id ? 'true' : undefined}
      onClick={() => onSelect(id)}
      title={title}
    >
      <span className="cc-nav-mark" aria-hidden="true">
        <i className="cc-nav-dot" />
        <b className="cc-nav-glyph">{mark}</b>
      </span>
      <span className="cc-nav-label">{label}</span>
      <span className="cc-nav-count">{count}</span>
    </button>
  )

  return (
    <nav className="cc-nav" aria-label="配色卡分类">
      <div className="cc-nav-head">
        <span className="cc-nav-title">配色卡</span>
      </div>
      <ul className="cc-nav-list" role="list">
        <li>{item('all', '全', '全部', counts.all ?? 0, '全部内置分类')}</li>
        {categories.filter(entry => !entry.remote).map(entry => (
          <li key={entry.id}>
            {item(entry.id, entry.mark, entry.label, counts[entry.id] ?? 0, `${entry.label} · ${entry.hint}`)}
          </li>
        ))}
        <li className="cc-nav-gap" aria-hidden="true" />
        <li>{item('favorites', '藏', '收藏', counts.favorites ?? 0, '收藏的配色卡', ' cc-nav-item-favorites')}</li>
        {categories.filter(entry => entry.remote).map(entry => (
          <li key={entry.id}>
            {item(
              entry.id,
              entry.mark,
              entry.label,
              onlinePages ? `${onlinePages} 页` : '联网',
              `${entry.label} · ${entry.hint}`,
              ' cc-nav-item-online'
            )}
          </li>
        ))}
      </ul>
    </nav>
  )
}
