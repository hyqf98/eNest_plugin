// 画布数据模型：一块画布 = 一块屏幕区域 + 若干内置组件。
// 只保存几何与组件内容，不保存窗口句柄、绝对路径或截图。
export const STORAGE_KEY = 'canvas.boards'
export const MAX_BOARDS = 12
export const MAX_CARDS = 20
export const BOARD_MIN = { width: 240, height: 160 }
export const CARD_MIN = { width: 140, height: 96 }
export const kinds = ['clock', 'note', 'tasks', 'timer', 'calculator', 'monitor']
// 组件在管理页预览卡里的标识：名称、短标签、色调，只用于展示，不参与持久化。
export const kindInfo = {
  clock: { label: '时钟', tag: '时钟', tint: 'clock' },
  note: { label: '便签', tag: '便签', tint: 'note' },
  tasks: { label: '待办', tag: '待办', tint: 'tasks' },
  timer: { label: '番茄钟', tag: '计时', tint: 'timer' },
  calculator: { label: '计算器', tag: '算式', tint: 'calculator' },
  monitor: { label: '进程概览', tag: '进程', tint: 'monitor' },
}
const integer = (value, low, high, fallback = low) => Number.isFinite(value) ? Math.max(low, Math.min(high, Math.round(value))) : fallback
const identifier = value => typeof value === 'string' && /^[a-zA-Z0-9-]{1,80}$/.test(value)

export function bounds(value = {}, screen = false) {
  const minimum = screen ? BOARD_MIN : CARD_MIN
  return { x: integer(value.x, screen ? -100000 : 0, 100000, 0), y: integer(value.y, screen ? -100000 : 0, 100000, 0), width: integer(value.width, minimum.width, 16000, 360), height: integer(value.height, minimum.height, 16000, 220) }
}

export function content(kind, value = {}) {
  if (kind === 'note') return { text: String(value.text ?? '').slice(0, 4000) }
  if (kind === 'tasks') return { rows: Array.isArray(value.rows) ? value.rows.slice(0, 32).filter(row => row && identifier(row.id)).map(row => ({ id: row.id, text: String(row.text ?? '').slice(0, 200), done: row.done === true })) : [] }
  if (kind === 'calculator') return { expression: String(value.expression ?? '').slice(0, 160) }
  if (kind === 'timer') return { end: integer(value.end, 0, Number.MAX_SAFE_INTEGER), left: integer(value.left, 0, 25 * 60000, 25 * 60000) }
  return {}
}

export const newCard = (kind, rect) => ({ id: crypto.randomUUID(), kind, rect: bounds(rect), data: content(kind) })
export const newBoard = (displayId, rect, title) => ({ id: crypto.randomUUID(), title, displayId, rect: bounds(rect, true), cards: [] })

// 预览卡用的画布范围：至少覆盖所有组件，空画布按画布自身尺寸。
export function boardExtent(board) {
  const width = Math.max(board.rect.width, ...board.cards.map(card => card.rect.x + card.rect.width), 1)
  const height = Math.max(board.rect.height, ...board.cards.map(card => card.rect.y + card.rect.height), 1)
  return { width, height }
}

function validContent(kind, data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false
  if (kind === 'note') return typeof data.text === 'string' && data.text.length <= 4000
  if (kind === 'calculator') return typeof data.expression === 'string' && data.expression.length <= 160
  if (kind === 'tasks') return Array.isArray(data.rows) && data.rows.length <= 32 && data.rows.every(row => row && identifier(row.id) && typeof row.text === 'string' && row.text.length <= 200 && typeof row.done === 'boolean') && new Set(data.rows.map(row => row.id)).size === data.rows.length
  if (kind === 'timer') return Number.isSafeInteger(data.end) && data.end >= 0 && Number.isSafeInteger(data.left) && data.left >= 0 && data.left <= 25 * 60000
  return Object.keys(data).length === 0
}

export function restore(raw) {
  if (raw == null) return { version: 1, boards: [] }
  if (raw.version !== 1 || !Array.isArray(raw.boards) || raw.boards.length > MAX_BOARDS) throw new Error('画布数据格式无法识别，已停止写入以保护原数据。')
  const ids = new Set()
  for (const board of raw.boards) {
    if (!board || !identifier(board.id) || ids.has(board.id) || !Number.isSafeInteger(board.displayId) || typeof board.title !== 'string' || board.title.length > 100 || !rectValid(board.rect) || !Array.isArray(board.cards) || board.cards.length > MAX_CARDS) throw new Error('画布数据不完整，已停止写入。')
    ids.add(board.id)
    for (const card of board.cards) {
      if (!card || !identifier(card.id) || ids.has(card.id) || !kinds.includes(card.kind) || !rectValid(card.rect) || !validContent(card.kind, card.data)) throw new Error('组件数据不完整，已停止写入。')
      ids.add(card.id)
    }
  }
  return raw
}

const rectValid = rect => rect && ['x', 'y', 'width', 'height'].every(field => Number.isFinite(rect[field])) && rect.width > 0 && rect.height > 0
