/**
 * NodeEditor —— 正在编辑的节点上盖着的输入框
 * 由画布放在世界坐标层里、贴着节点的位置（见 MindMapCanvas 的 mm-editor-anchor），
 * 所以它跟着视口一起缩放平移。字体、行高、内边距与节点文字保持一致，
 * 输入时看不出「换了地方」。回车确认、Esc 取消、失焦确认。
 * 长文字会折行，输入框随之长高；宽度由量宽时的最大文字宽度决定，不无限撑开。
 */
import { useEffect, useLayoutEffect, useRef } from 'react'

function resizeEditor(input) {
  input.style.height = 'auto'
  input.style.height = `${input.scrollHeight}px`
}

/**
 * @param node      场景节点（带 fontSize、lineHeight、padX、padY、lines），只有尺寸信息被用到
 * @param value     编辑前的文字
 * @param selectAll 打开时全选文字。新建主题时用：那串「新建主题」是占位，用户的意图几乎总是
 *                  直接起个名字，全选后一打字就替换掉。编辑已有主题时不全选，光标放到末尾——
 *                  那是用户自己的内容，不能一敲就没。
 * @param onSubmit(text)  确认；文字为空时由上层决定怎么处理
 * @param onCancel()
 */
export function NodeEditor({ node, value, onSubmit, onCancel, selectAll = false }) {
  const ref = useRef(null)
  const fontSize = node.fontSize || 13
  const lineHeight = node.lineHeight || fontSize * 1.35
  const padX = node.padX ?? 6
  const padY = node.padY ?? 4
  const depth = node.depth ?? 2

  // 打开就聚焦，并按用途设置选区：全选是 (0, 末尾)，光标在末尾是 (末尾, 末尾)。
  // 定位失败不影响编辑（有的环境没有 setSelectionRange）。
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.focus({ preventScroll: true })
    try { el.setSelectionRange(selectAll ? 0 : value.length, value.length) } catch { /* 定位不了光标就不管 */ }
  }, [value, selectAll])

  // 高度跟随内容：先量 scrollHeight 再设。
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    resizeEditor(el)
  }, [value])

  return (
    <textarea
      ref={ref}
      className="mm-editor-input"
      defaultValue={value}
      rows={1}
      spellCheck={false}
      aria-label="编辑主题文字"
      onInput={event => resizeEditor(event.currentTarget)}
      style={{
        fontSize: `${fontSize}px`,
        lineHeight: `${lineHeight}px`,
        padding: `${padY}px ${padX}px`,
        fontWeight: depth === 0 ? 650 : depth === 1 ? 600 : 450,
      }}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing) return
        // 回车确认；Shift+回车换行。
        if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); onSubmit?.(event.currentTarget.value) }
        else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onCancel?.() }
        // 其余按键（Tab、空格、方向键）留给输入框，不让画布的快捷键抢走。
        event.stopPropagation()
      }}
      onBlur={event => { onSubmit?.(event.currentTarget.value) }}
      onPointerDown={event => event.stopPropagation()}
    />
  )
}
