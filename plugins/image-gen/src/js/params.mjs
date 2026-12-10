/**
 * params — 生成参数常量（尺寸 / 质量），Composer 与设置弹窗共用。
 */

/* 尺寸直接作为 size 字段交给上游（OpenAI 兼容协议接受任意 WxH）。
   除常见的方形与 3:2 / 2:3，补上 4:3 家族与横竖屏，覆盖海报、壁纸、封面等场景。 */
export const SIZE_OPTIONS = [
  { label: '自动', value: 'auto' },
  { label: '1:1 方形', value: '1024x1024' },
  { label: '3:2 横', value: '1536x1024' },
  { label: '2:3 竖', value: '1024x1536' },
  { label: '4:3 横', value: '1536x1152' },
  { label: '3:4 竖', value: '1152x1536' },
  { label: '16:9 宽屏', value: '1536x864' },
  { label: '9:16 竖屏', value: '864x1536' },
  { label: '2:1 全景', value: '1536x768' }
]

export const QUALITY_OPTIONS = [
  { label: '自动', value: 'auto' },
  { label: '低', value: 'low' },
  { label: '中', value: 'medium' },
  { label: '高', value: 'high' }
]

export function formatBytes(bytes) {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${bytes} B`
}

/** usage 对象 → 摘要文本（input_tokens 等常见字段） */
export function usageLabel(usage) {
  if (!usage || typeof usage !== 'object') return ''
  const parts = []
  if (Number.isFinite(usage.input_tokens)) parts.push(`in ${usage.input_tokens}`)
  if (Number.isFinite(usage.output_tokens)) parts.push(`out ${usage.output_tokens}`)
  if (Number.isFinite(usage.total_tokens)) parts.push(`总 ${usage.total_tokens}`)
  return parts.join(' · ')
}
