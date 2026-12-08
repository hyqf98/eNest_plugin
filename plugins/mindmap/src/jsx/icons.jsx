/**
 * icons —— 思维导图的线性图标（24 网格，1.6 描边，currentColor）。
 * 工具栏、右键菜单与标记位都用这里的 SVG，不用文字字形或表情符号：
 * 字形随字体度量漂移，深浅色下也不统一。只用描边，不混填充。
 */

import { MARK_GLYPHS, glyphStrokeFor } from '../js/glyphs.js'

const STROKE = 1.6

function Svg({ size = 16, strokeWidth = STROKE, className, children, ...rest }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      // 不传 className 时不输出空的 class 属性。
      {...(className ? { className } : {})}
      {...rest}
    >{children}</svg>
  )
}

const glyph = children => props => <Svg {...props}>{children}</Svg>

/* —— 结构 —— */
/* 子主题：从左侧节点分出一条向右下的支线 */
export const ChildIcon = glyph(<><circle cx="5" cy="12" r="2.2" /><path d="M7.2 12h3.3" /><path d="M10.5 12c3 0 2-5 5-5h3" /><circle cx="20.5" cy="7" r="2.2" /></>)
/* 同级主题：两个节点上下并排，都连向左侧 */
export const SiblingIcon = glyph(<><path d="M3 12h5" /><path d="M8 12V6.5h6" /><path d="M8 12v5.5h6" /><rect x="14" y="3.5" width="7" height="6" rx="2" /><rect x="14" y="14.5" width="7" height="6" rx="2" /></>)
export const TrashIcon = glyph(<><path d="M4 7h16" /><path d="M9.5 7V4.5h5V7" /><path d="M6.5 7l.8 12.5h9.4L17.5 7" /><path d="M10 11v5" /><path d="M14 11v5" /></>)
export const CollapseIcon = glyph(<><path d="M4 6h16" /><path d="M4 18h16" /><path d="m9 10 3 3 3-3" /></>)
export const ExpandIcon = glyph(<><path d="M4 6h16" /><path d="M4 18h16" /><path d="m9 13 3-3 3 3" /></>)

/* —— 视图 —— */
/* 横向导图：根在中间，两侧各一条支线 */
export const MindmapIcon = glyph(<><circle cx="12" cy="12" r="2.6" /><path d="M9.4 12H6" /><circle cx="4" cy="12" r="1.8" /><path d="M14.6 12H18" /><circle cx="20" cy="12" r="1.8" /><path d="M14.8 10.6c1.6-2 2.4-4 2.4-6" /><circle cx="17.6" cy="3.6" r="1.8" /></>)
/* 向下展开：根在顶上，向下分出两条 */
export const OutlineIcon = glyph(<><rect x="8.5" y="3" width="7" height="4.5" rx="1.6" /><path d="M12 7.5v3" /><path d="M12 10.5H6.5v2.5" /><path d="M12 10.5h5.5v2.5" /><rect x="3" y="13" width="7" height="4.5" rx="1.6" /><rect x="14" y="13" width="7" height="4.5" rx="1.6" /></>)
export const PanelLeftIcon = glyph(<><rect x="3" y="4.5" width="18" height="15" rx="2.5" /><path d="M9.5 4.5v15" /></>)
export const PanelRightIcon = glyph(<><rect x="3" y="4.5" width="18" height="15" rx="2.5" /><path d="M14.5 4.5v15" /></>)
export const SearchIcon = glyph(<><circle cx="10.5" cy="10.5" r="6" /><path d="m15.2 15.2 4.3 4.3" /></>)
export const PlusIcon = glyph(<><path d="M12 5v14" /><path d="M5 12h14" /></>)
export const MinusIcon = glyph(<path d="M5 12h14" />)
/* 适配内容：四角向外的箭头 */
export const FitIcon = glyph(<><path d="M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9" /><path d="M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9" /><path d="M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15" /><path d="M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15" /><rect x="9" y="9" width="6" height="6" rx="1" /></>)

/* —— 历史 —— */
export const UndoIcon = glyph(<><path d="M8 6 4 10l4 4" /><path d="M4 10h9.5a5 5 0 0 1 0 10H10" /></>)
export const RedoIcon = glyph(<><path d="m16 6 4 4-4 4" /><path d="M20 10h-9.5a5 5 0 0 0 0 10H14" /></>)

/* —— 导出与导入 —— */
export const ExportIcon = glyph(<><path d="M12 14.5V3.5" /><path d="m7.5 8 4.5-4.5L16.5 8" /><path d="M4 13.5v5A2 2 0 0 0 6 20.5h12a2 2 0 0 0 2-2v-5" /></>)
export const ImportIcon = glyph(<><path d="M12 3.5v11" /><path d="M7.5 10 12 14.5 16.5 10" /><path d="M4 13.5v5A2 2 0 0 0 6 20.5h12a2 2 0 0 0 2-2v-5" /></>)
export const DownloadIcon = glyph(<><path d="M12 3.5v11" /><path d="m7.5 10 4.5 4.5L16.5 10" /><path d="M4.5 19.5h15" /></>)
export const CopyIcon = glyph(<><rect x="8.5" y="8.5" width="12" height="12" rx="2" /><path d="M15.5 8.5v-3a2 2 0 0 0-2-2h-8a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h3" /></>)
export const CutIcon = glyph(<><circle cx="6.5" cy="6.5" r="2.5" /><circle cx="6.5" cy="17.5" r="2.5" /><path d="m8.5 8.2 11 9.3" /><path d="m8.5 15.8 11-9.3" /></>)
export const PasteIcon = glyph(<><path d="M9 5H6.5A1.5 1.5 0 0 0 5 6.5v13A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5v-13A1.5 1.5 0 0 0 17.5 5H15" /><rect x="9" y="3" width="6" height="4" rx="1.2" /></>)
export const SettingsIcon = glyph(<><path d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51-1Z" /></>)
export const ChevronUpIcon = glyph(<path d="m6 15 6-6 6 6" />)
export const ChevronDownIcon = glyph(<path d="m6 9 6 6 6-6" />)
export const MoreIcon = glyph(<><circle cx="5.5" cy="12" r="1.4" /><circle cx="12" cy="12" r="1.4" /><circle cx="18.5" cy="12" r="1.4" /></>)
export const CloseIcon = glyph(<><path d="M6 6l12 12" /><path d="M18 6 6 18" /></>)
export const CheckIcon = glyph(<path d="m5 12.5 4.5 4.5L19 7.5" />)

/* —— 标记位（画在节点右侧，表示这里还有内容） ——
   路径来自 glyphs.js：导出图片也用同一份，界面上和导出的图标才一致。 */
function fromGlyph(name) {
  // 线宽默认按 glyphStrokeFor：图标很小时（节点右侧的标记只有 11px）不按比例变细，
  // 否则只剩一圈淡影。调用方显式传了 strokeWidth 就以它为准。
  const Component = ({ size = 16, strokeWidth, className, ...rest }) => (
    <Svg size={size} strokeWidth={strokeWidth ?? glyphStrokeFor(size)} {...(className ? { className } : {})} {...rest}>
      {MARK_GLYPHS[name].map((item, index) => item.d
        ? <path key={index} d={item.d} />
        : <circle key={index} cx={item.cx} cy={item.cy} r={item.r} />)}
    </Svg>
  )
  return Component
}
export const PriorityIcon = fromGlyph('priority')
export const TagIcon = fromGlyph('tags')
export const LinkIcon = fromGlyph('link')
export const NoteIcon = fromGlyph('note')
/* 折叠标记：实心小圆，展开后变成空心环 */
export const FoldDot = ({ size = 10, open = false }) => (
  <svg viewBox="0 0 10 10" width={size} height={size} aria-hidden="true" focusable="false" className="mm-fold-dot">
    {open
      ? <circle cx="5" cy="5" r="3.6" fill="none" stroke="currentColor" strokeWidth="1.4" />
      : <circle cx="5" cy="5" r="4.2" fill="currentColor" />}
  </svg>
)
