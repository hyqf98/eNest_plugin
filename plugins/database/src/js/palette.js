/**
 * palette.js — 连接 / 对象的配色：色卡、默认随机色、按驱动兜底。
 * 连接自带 color 时用它；没有就按驱动色；驱动也没有就按名字哈希到色卡里固定一个。
 * 纯数据函数，无 DOM。
 */

/** 色卡：12 个预设，以蓝、青、靛为主，掺两个绿和一个琥珀当点缀。
    整体是白 + 浅蓝的玻璃底，色块上压白图标，所以每个色都压到「扣掉高光仍 ≥3:1」的深度，不放亮蓝和紫。 */
export const CONNECTION_PALETTE = [
  { id: 'azure', name: '天蓝', hex: '#1d6fd1' },
  { id: 'teal', name: '青', hex: '#0b7a8a' },
  { id: 'indigo', name: '靛蓝', hex: '#3b5bdb' },
  { id: 'deep-teal', name: '深青', hex: '#2b6f8f' },
  { id: 'slate', name: '蓝灰', hex: '#5b6b7c' },
  { id: 'pine', name: '松绿', hex: '#0f766e' },
  { id: 'cobalt', name: '钴蓝', hex: '#2563eb' },
  { id: 'steel', name: '钢蓝', hex: '#1e5fa8' },
  { id: 'petrol', name: '墨青', hex: '#155e75' },
  { id: 'ocean', name: '海蓝', hex: '#0369a1' },
  { id: 'moss', name: '苔绿', hex: '#15803d' },
  { id: 'amber', name: '琥珀', hex: '#b45309' },
]

/** 驱动色：同系，蓝紫全部换掉 */
const DRIVER_COLOR = { mysql: '#1e5fa8', postgres: '#0b7a8a', sqlite: '#155e75', mongodb: '#0f766e', redis: '#b45309', influxdb: '#0369a1', tdengine: '#2563eb' }

/** 对象类型固定色：表 / 视图 / 过程… 各一色，树里一眼能分辨，同样是蓝绿系 */
export const OBJECT_COLOR = { table: '#1e5fa8', view: '#0b7a8a', materialized_view: '#155e75', procedure: '#3b5bdb', function: '#2b6f8f', trigger: '#b45309', event: '#2563eb', database: '#0369a1', schema: '#0f766e', group: '#5b6b7c', key: '#b45309', column: '#0b7a8a', collection: '#0f766e', measurement: '#2563eb', supertable: '#2563eb' }

/** 随机挑一个（新建表单默认值用） */
export function randomColor() {
  return CONNECTION_PALETTE[Math.floor(Math.random() * CONNECTION_PALETTE.length)].hex
}

function hashColor(name) {
  let h = 0
  for (const ch of String(name || '')) h = (h * 31 + ch.codePointAt(0)) >>> 0
  return CONNECTION_PALETTE[h % CONNECTION_PALETTE.length].hex
}

/** 一个连接该用什么颜色 */
export function connectionColor(connection) {
  if (connection?.color && /^#[0-9a-f]{6}$/i.test(connection.color)) return connection.color
  if (DRIVER_COLOR[connection?.driver]) return DRIVER_COLOR[connection.driver]
  return hashColor(connection?.id || connection?.name)
}

/** 一个对象该用什么颜色 */
export function objectColor(type, name) {
  return OBJECT_COLOR[String(type || '').toLowerCase()] || hashColor(name)
}

/** 色卡选择器的 HTML：12 个圆点，选中的有勾 */
export function paletteMarkup(selected, { name = 'color' } = {}) {
  return `<div class="db-palette" role="radiogroup" aria-label="连接颜色">${CONNECTION_PALETTE.map((c) => `<button type="button" class="db-palette-swatch${selected === c.hex ? ' is-selected' : ''}" role="radio" aria-checked="${selected === c.hex}" aria-label="${c.name}" title="${c.name}" data-color="${c.hex}" style="--swatch:${c.hex}"><span>${selected === c.hex ? '✓' : ''}</span></button>`).join('')}<input type="hidden" data-k="${name}" value="${selected || ''}"></div>`
}
