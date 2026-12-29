/** 分类图标用小型色样区分色典，窄窗以分类短标识定位。 */
export function CategoryNav({ categories, counts, active, onSelect, onlinePages, children }) {
  const item = (id, mark, label, count, title, extraClass = '') => (
    <button
      type="button"
      className={`cc-nav-item${active === id ? ' is-active' : ''}${extraClass}`}
      aria-current={active === id ? 'true' : undefined}
      onClick={() => onSelect(id)}
      aria-label={label}
      data-category={id}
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
      <h1 className="cc-book-title"><span aria-hidden="true" />配色卡</h1>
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
      {children}
    </nav>
  )
}
