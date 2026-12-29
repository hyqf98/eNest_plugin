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

/** 与探测结果中的 family 和包管理器 id 对应。图形使用本地路径，独立于主题强调色。 */
const marks = {
  node: <>
    <path fill="#589c36" d="M16 1 29 8.5v15L16 31 3 23.5v-15Z" />
    <path fill="#81c543" d="M16 1 29 8.5 16 31 3 8.5Z" />
    <path fill="#39964b" d="M3 8.5 16 1 29 8.5Z" />
    <path fill="#69b442" d="M3 8.5 29 23.5 16 31Z" />
  </>,
  python: <>
    <path fill="#3776ab" d="M16 1C10 1 9 2.8 9 5v3h7v1H6c-4 0-5 3.8-5 7.3S2.4 23 5.8 23H8v-3c0-2.7 2-4.6 5-4.6h6.4c2 0 3.6-1.8 3.6-3.8V5c0-3-3-4-7-4Z" />
    <path fill="#ffca34" d="M16 31c6 0 7-1.8 7-4v-3h-7v-1h10c4 0 5-3.8 5-7.3S29.6 9 26.2 9H24v3c0 2.7-2 4.6-5 4.6h-6.4C10.6 16.6 9 18.4 9 20.4V27c0 3 3 4 7 4Z" />
    <circle cx="12.4" cy="4.8" r="1.4" fill="white" />
    <circle cx="19.6" cy="27.2" r="1.4" fill="white" />
  </>,
  uv: <>
    <path fill="#dc3f94" d="M1 9h4v8q0 3 2.6 3t2.6-3V9h4v8q0 7-6.6 7T1 17Z" />
    <path fill="#9557e8" d="M15 9h4.6l3.6 10L27 9h4.5l-6.1 14.5h-4.5Z" />
    <path fill="#ef68ab" d="m21 1 1 3 3 1-3 1-1 3-1-3-3-1 3-1Z" />
  </>,
  conda: <g fill="none" strokeWidth="5.5">
    <path stroke="#43b049" d="M16 4.4A11.6 11.6 0 1 0 27.6 16" />
    <path stroke="#248742" d="M17.4 4.5q2 .1 3.4 1M22 6.3q1.7.9 3 2.8M25.8 10.3q1.3 2 1.7 4.3" />
  </g>,
  java: <>
    <path fill="#ed622c" d="M18 0c6 6-11 8-4 16-11-8 6-11 4-16Zm5 6c-9 5 1 7-7 11 4-4-8-6 7-11Z" />
    <path fill="#3382b7" d="M9 15c-6 3 6 3 13 1-4 5-25 2-13-1Zm1 5c-4 2 5 2 10 1l2 1c-7 3-21 .4-12-2Zm1 4c-3 1 4 2 8 .4l2 1.6c-6 2-17 0-10-2Zm12-9c8-3 7 5-1 7 5-3 7-7 1-7Z" />
    <path fill="#3382b7" d="M7 25c-12 5 18 4 20 1-1 5-36 5-20-1Zm1 5q17 1 22-4-3 7-22 4Z" />
  </>,
  maven: <>
    <path fill="#ea7130" d="M5 31 15 9Q20 0 27 1q0 7-5 12l-4 1 3-5-7 8Z" />
    <path fill="#d52c57" d="m7 25 5-13 2 3 10-11-5 10 4-1-3 5-5 1 3 1-3 3-5 1Z" />
    <path fill="#82409a" d="m4 31 7-12-1 5 6-3-4 5-5 1-2 4Z" />
    <path fill="none" stroke="#fff" strokeWidth=".85" d="M7 26q8-15 17-22" />
  </>,
  gradle: <>
    <path fill="#108d94" d="M1 21c0-7 5-11 10-11 4 0 6 3 10 3 4 0 7-2 6-5-.8-2-3-1-4 .3l-2-2C25 1 32 4 31 11c-.7 6-7 7-7 15h-5c0-4-5-4-5 0H9c0-4-5-4-5 0H2Z" />
    <path fill="#075660" d="M2 18q7-10 15-2-6 1-8 7-3-3-7 0Z" />
    <path fill="white" d="M17 15q2 1 5 .8-3 4-5-.8Z" />
  </>,
  go: <g fill="#00a5cb">
    <path d="M18 14a4 4 0 0 0-4-2c-5 0-8 8-2 8a5 5 0 0 0 4-2h-4l1-3h7c-.5 6-4 9-9 9C1 24 5 8 15 8q5 0 6 4Z" />
    <path fillRule="evenodd" d="M25 8c10 0 6 16-3 16S16 8 25 8Zm-.4 4c-4 0-6 8-2 8s6-8 2-8Z" />
    <path d="M1 12h8v1.5H1zm-1 3h7v1.5H0zm2 3h5v1.5H2Z" />
  </g>,
  rust: <g fill="#d46437">
    <circle cx="16" cy="16" r="12" fill="none" stroke="#d46437" strokeWidth="3" />
    {Array.from({ length: 16 }, (_, i) => <path key={i} transform={`rotate(${i * 22.5} 16 16)`} d="M14 3.5 16 .4l2 3.1Z" />)}
    <path fillRule="evenodd" d="M8 9h10c5 0 6 6 2 7 3 1 1 4 4 4v3h-3c-4 0-1-6-5-6h-2v3h2v3H8v-3h2v-8H8Zm6 3v2.6h3c2 0 2-2.6 0-2.6Z" />
  </g>,
  brew: <>
    <path d="M22 12h4q4 0 3 5l-1 4q-1 3-7 3" fill="none" stroke="#a56b2c" strokeWidth="3" />
    <path fill="#f6a517" stroke="#b66d21" strokeWidth="1.5" d="M4 8h19l-1 19q0 2-2 2H8q-2 0-2-2Z" />
    <path d="m9 14 .6 11M15 12v13M20 12l-.5 13" stroke="#ffe284" strokeWidth="2" strokeLinecap="round" />
    <path fill="#fff6d9" stroke="#b77b35" strokeWidth="1.4" d="M4 11C0 9 2 4 6 5q3-6 8-2 5-3 7 1c7 0 5 8 1 7h-6v3a2.4 2.4 0 0 1-4.8 0v-3Z" />
  </>,
  winget: <>
    <path fill="#1788e9" d="M2 5 14 3.4V15H2ZM2 17h12v11.6L2 27Z" />
    <path fill="#00afe8" d="M16 3.2 30 1v14H16Zm0 13.8h14v14l-14-2.2Z" />
  </>,
  scoop: <>
    <path fill="#368cdb" d="M3 10h26l-4 18q-9 4-18 0Z" />
    <ellipse cx="16" cy="10" rx="13" ry="4" fill="#66c5ed" />
    <path d="M5 14q9-24 22 0" fill="none" stroke="#64738a" strokeWidth="2.4" strokeLinecap="round" />
    <path d="m9 16 2 10" stroke="#92e8ff" strokeWidth="2.5" strokeLinecap="round" />
  </>,
  choco: <g transform="rotate(22 16 16)">
    <path fill="#764629" d="M6 3h20v25H6Z" />
    <path fill="#ae6f42" d="M8 5h7v6H8Zm9 0h7v6h-7ZM8 13h7v6H8Zm9 0h7v6h-7Z" />
    <path fill="#52a8de" d="m5 14 22 4v12H5Z" />
    <path fill="#e7f5ff" d="m5 14 22 4-22 3Z" />
  </g>,
  fallback: <>
    <path fill="#9084ea" d="M16 1 30 9 16 17 2 9Z" />
    <path fill="#6450b8" d="m2 11 13 8v12L2 23Z" />
    <path fill="#4a90e2" d="M30 11 17 19v12l13-8Z" />
  </>
}

export function FamilyIcon({ family }) {
  return <svg className="family-icon" data-family={family} viewBox="0 0 32 32" aria-hidden="true">
    {Object.hasOwn(marks, family) ? marks[family] : marks.fallback}
  </svg>
}
