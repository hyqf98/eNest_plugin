/**
 * operation — 按当前渠道协议与模型，判断本次是「生图」还是「编辑/参考」。
 *
 * 规则（按 OpenAI 兼容协议的实际能力）：
 *   - /images/edits（apiKind='images'）：官方 gpt-image-1 / 中转站上的兼容实现都支持；
 *     dall-e-2 支持编辑但只接受方形 PNG，dall-e-3 不支持编辑。
 *   - /chat/completions 与 /responses：图片随消息一起发，模型自己决定怎么用，
 *     因此参考图始终可用（没有独立的「编辑端点」概念）。
 *   - 没有参考图时一律是生图。
 *
 * 判断只影响 UI 提示与前置校验；真正的请求分支仍由 agent.mjs 按「有无附件」决定，
 * 两者用同一个函数，避免界面说「编辑」而实际请求走了生图。
 */

const api = () => window.enest || window.zapi

/** 归一化模型名：去前缀与版本后缀噪音，便于按家族匹配。 */
function modelFamily(model) {
  return String(model ?? '').trim().toLowerCase()
}

/**
 * 该渠道是否支持拿参考图编辑。
 * 返回 { canEdit, reason }；reason 只在不可编辑时给出，用于界面上说明原因。
 */
export function editCapability(provider) {
  if (!provider) return { canEdit: false, reason: '还没有选择渠道' }
  const kind = provider.apiKind
  const model = modelFamily(provider.model)

  if (kind === 'chat' || kind === 'responses') {
    // 图片随消息发送，模型自行判断用途；不存在「不支持编辑」的情况。
    return { canEdit: true, reason: '' }
  }

  if (kind === 'images') {
    // dall-e-3 只有生成端点，不能带参考图。
    if (/dall-e-3/.test(model)) {
      return { canEdit: false, reason: 'dall-e-3 不支持带参考图编辑，请换 gpt-image-1 或其它支持编辑的模型' }
    }
    return { canEdit: true, reason: '' }
  }

  return { canEdit: false, reason: '当前协议不支持参考图' }
}

/**
 * 解析本次操作。
 * @returns {{ mode: 'generate'|'edit', canEdit: boolean, reason: string }}
 *   mode 为 edit 表示会带参考图调用编辑端点；canEdit=false 且 mode=edit 时，
 *   调用方应阻止发送并展示 reason。
 */
export function resolveOperation(provider, attachments) {
  const hasAttachments = Array.isArray(attachments) && attachments.length > 0
  const capability = editCapability(provider)
  if (!hasAttachments) return { mode: 'generate', ...capability }
  return { mode: 'edit', ...capability }
}

/** 界面上显示的一句话说明。 */
export function operationLabel(operation, provider) {
  if (operation.mode === 'generate') return '生图'
  if (!operation.canEdit) return '参考图不可用'
  return '参考图编辑'
}
