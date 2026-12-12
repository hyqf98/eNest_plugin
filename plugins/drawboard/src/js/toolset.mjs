/** 画板、右键菜单和桌面浮球使用同一套工具名、快捷键与描边图标。 */
export const TOOLS = [
  ['select', '选择', 'V'], ['pen', '钢笔', 'P'], ['highlighter', '荧光笔', 'H'], ['eraser', '橡皮', 'E'],
  ['rect', '矩形', 'R'], ['ellipse', '椭圆', 'O'], ['line', '直线', 'L'], ['arrow', '箭头', 'A'],
  ['text', '文字', 'T'], ['image', '贴图', 'I'],
]

export const TOOL_ICONS = {
  select: 'M5 3l14 8-6 1.6L10.4 19 5 3z',
  pen: 'M4 20l1-4L15.5 5.5a2.1 2.1 0 013 3L8 19l-4 1zM13.5 7.5l3 3',
  highlighter: 'M7 14l6-6 4 4-6 6H7v-4zm10-8l3 3M4 21h12',
  eraser: 'M8 20h11M5.5 16.5l7-7 5 5-4.5 4.5H7z',
  rect: 'M4 6h16v12H4z',
  ellipse: 'M12 6c4.4 0 8 2.7 8 6s-3.6 6-8 6-8-2.7-8-6 3.6-6 8-6z',
  line: 'M4 20L20 4',
  arrow: 'M4 20L20 4M20 4h-7M20 4v7',
  text: 'M5 5h14M12 5v14M9 19h6',
  image: 'M4 5h16v14H4zM4 15l4-4 4 4 3-3 5 5M15 9h.1',
  drafts: 'M3.5 4h17v16h-17zM9 4v16M6 8h.5M6 12h.5',
  undo: 'M9 5L4 10l5 5M4 10h9a6 6 0 0 1 6 6v2',
  redo: 'M15 5l5 5-5 5M20 10h-9a6 6 0 0 0-6 6v2',
  duplicate: 'M9 9h11v11H9zM5 15H4V4h11v1',
  delete: 'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7',
}
