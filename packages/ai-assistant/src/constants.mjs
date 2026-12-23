/**
 * constants.mjs — AI 助手通用层自己的常量。目前只有思考程度档位；宿主与业务插件的常量不在这里。
 */

/** AI 助手思考程度档位（undefined = 网关默认） */
export const REASONING_EFFORTS = [
  { id: undefined, name: '默认', hint: '由模型决定' },
  { id: 'low', name: '低', hint: '更快，适合简单查询' },
  { id: 'medium', name: '中', hint: '平衡速度与质量' },
  { id: 'high', name: '高', hint: '更慢，适合复杂分析' }
]
