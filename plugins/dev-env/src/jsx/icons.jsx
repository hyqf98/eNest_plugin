/** 环境家族图标：16px currentColor 单色简笔（内联 SVG，不用外部资源）。 */

/** 界面小图标：统一 24 视图框、1.7 描边、圆头圆角，显示时缩到 14–16px。 */
export function Glyph({ name, size = 16, className }) {
  const paths = {
    close: <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />,
    plus: <path d="M12 5v14M5 12h14" strokeLinecap="round" />,
    search: <><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4 4" strokeLinecap="round" /></>,
    refresh: <><path d="M20 12a8 8 0 1 1-2.4-5.7" strokeLinecap="round" /><path d="M20 4v5h-5" strokeLinecap="round" strokeLinejoin="round" /></>,
    arrow: <path d="M5 12h14m-5-5 5 5-5 5" strokeLinecap="round" strokeLinejoin="round" />,
    more: <><circle cx="6" cy="12" r="1.2" fill="currentColor" stroke="none" /><circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none" /><circle cx="18" cy="12" r="1.2" fill="currentColor" stroke="none" /></>
  }
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor"
      strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
      {paths[name] ?? null}
    </svg>
  )
}

export function familyIcon(family) {
  switch (family) {
    case 'node': return <svg key="node" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true"><path d="M8 1.4 13.6 4.6v6.8L8 14.6 2.4 11.4V4.6Z" strokeLinejoin="round"/><path d="M8 5v6M5.4 8.7 8 10.2l2.6-1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>
    case 'python': return <svg key="python" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true"><path d="M8 1.5c-2 0-2.6.9-2.6 2v1.4h5.3v.9H4c-1.4 0-2.4.8-2.4 2.9s.9 3 2.4 3h1.3v-2c0-1.3 1-2.2 2.2-2.2h3.2c1.1 0 2-.9 2-2V3.5c0-1.1-.9-2-2.1-2Z" strokeLinejoin="round"/><circle cx="6.4" cy="3.6" r=".55" fill="currentColor" stroke="none"/></svg>
    case 'uv': return <svg key="uv" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true"><circle cx="8" cy="8" r="2.2"/><path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M12.6 3.4l-1.4 1.4M4.8 11.2 3.4 12.6" strokeLinecap="round"/></svg>
    case 'conda': return <svg key="conda" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true"><path d="M3 6.5C3 3.9 5.2 2 8 2s5 1.9 5 4.5-2.2 4.5-5 4.5c-.6 0-1.2-.1-1.7-.3L3.5 13l.4-2.6A4.2 4.2 0 0 1 3 6.5Z" strokeLinejoin="round"/><circle cx="6.3" cy="6.5" r=".55" fill="currentColor" stroke="none"/><circle cx="9.7" cy="6.5" r=".55" fill="currentColor" stroke="none"/></svg>
    case 'java': return <svg key="java" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true"><path d="M4 2.5h8v9a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z" strokeLinejoin="round"/><path d="M4 11h8M6.8 1.2c-.5.6.3 1 .1 1.7M9 1.2c-.5.6.3 1 .1 1.7" strokeLinecap="round"/></svg>
    case 'maven': return <svg key="maven" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true"><path d="M2 13.5 6.5 2.5h3L14 13.5h-2.4l-1.2-3.4H5.6l-1.2 3.4Z" strokeLinejoin="round"/><path d="M6.3 7.8h3.4" strokeLinecap="round"/></svg>
    case 'gradle': return <svg key="gradle" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true"><path d="M2.5 4.5a2 2 0 1 1 3.6 1.6L4 8.2a2.4 2.4 0 0 0 1.8 4c1 0 1.6-.5 2.4-1.4l2.7-3a1.9 1.9 0 1 1 2.8 2.5l-1.4 1.5" strokeLinecap="round" strokeLinejoin="round"/><circle cx="4.5" cy="4.5" r=".55" fill="currentColor" stroke="none"/></svg>
    case 'go': return <svg key="go" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true"><circle cx="6.5" cy="7" r="3.5"/><path d="M10 5.2c1.7-.4 3.5.7 3.5 2.6 0 2.2-1.6 3.6-3.9 3.6-1.2 0-2.3-.3-3.1-.9" strokeLinecap="round"/><path d="M5.6 6.3v.9M7.6 6.3v.9" strokeLinecap="round"/></svg>
    case 'rust': return <svg key="rust" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true"><circle cx="8" cy="8" r="5.6"/><circle cx="8" cy="8" r="1.8"/><path d="M8 2.4v1.7M8 11.9v1.7M2.4 8h1.7M11.9 8h1.7M4 4l1.2 1.2M10.8 10.8 12 12M12 4l-1.2 1.2M5.2 10.8 4 12" strokeLinecap="round"/></svg>
    case 'pm': case 'brew': case 'winget': case 'scoop': case 'choco': return <svg key="pm" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true"><path d="M2 4.5 8 2l6 2.5v7L8 14l-6-2.5Z" strokeLinejoin="round"/><path d="M2 4.5 8 7l6-2.5M8 7v7" strokeLinejoin="round"/></svg>
    default: return <svg key="env" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true"><path d="M2.5 4.5 8 2l5.5 2.5v7L8 14l-5.5-2.5Z" strokeLinejoin="round"/></svg>
  }
}
