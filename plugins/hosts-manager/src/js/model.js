/**
 * model.js —— 环境数据的形状、校验与内容拼接。纯函数，不碰存储也不碰界面。
 */

export const STORAGE_KEY = 'hosts-manager.v1'
export const NAME_MAX = 40
export const CONTENT_LIMIT = 256 * 1024

/** 左栏两个固定项的 id；环境 id 带前缀 env-，不会和它们撞 */
export const SYSTEM_ID = 'system'
export const COMMON_ID = 'common'

/** 公共内容的第一行提示 */
export const COMMON_STARTER = '# 所有环境共用的条目写在这里\n'

/** 新建环境时预置的两行注释 */
export function starterContent(name) {
  return `# ${name}\n# 127.0.0.1  example.com\n`
}

export function normalizeName(value) {
  return String(value ?? '').trim().slice(0, NAME_MAX)
}

export function makeEnvironment(name, content = '') {
  return {
    id: `env-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    name: normalizeName(name),
    content,
  }
}

export const isReservedName = name => ['系统当前', '公共', '公共规则'].includes(name)

/** 校验名字：非空、不超长、不和其他环境重名。返回错误文案，合法时返回空字符串。 */
export function validateName(name, environments, exceptId = '') {
  const text = normalizeName(value(name))
  if (!text) return '名字不能为空'
  if (isReservedName(text)) return '此名称已用于系统项目，请换一个环境名称'
  if (/\r|\n/.test(text)) return '名字不能换行'
  if (String(name ?? '').trim().length > NAME_MAX) return `名字不能超过 ${NAME_MAX} 个字符`
  if (environments.some(item => item.id !== exceptId && item.name === text)) return '已经有同名环境'
  return ''
}

function value(name) {
  return typeof name === 'string' ? name : ''
}

/** 拼出要写进系统文件的完整内容：公共内容在上，环境内容在下，中间空一行。 */
export function composeContent(common, environment) {
  const head = String(common ?? '').replace(/\s+$/, '')
  const tail = String(environment ?? '').replace(/\s+$/, '')
  if (!head && !tail) return ''
  if (!head) return `${tail}\n`
  if (!tail) return `${head}\n`
  return `${head}\n\n${tail}\n`
}

export function makeEmptyState() {
  return { version: 1, environments: [], common: '', activeId: null, switchedTo: null, switched: false }
}

/** 把存进来的原始数据修成合法形状；修不了的丢弃，不让一条坏数据弄垮整个列表。 */
export function normalizeState(raw) {
  const source = raw && typeof raw === 'object' ? raw : {}
  const list = Array.isArray(source.environments) ? source.environments : []
  const seen = new Set()
  const environments = []
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const id = typeof item.id === 'string' && item.id ? item.id : makeEnvironment(item.name).id
    if (seen.has(id)) continue
    seen.add(id)
    environments.push({
      id,
      name: normalizeName(item.name) || '未命名环境',
      content: typeof item.content === 'string' ? item.content : '',
    })
  }
  const known = new Set(environments.map(item => item.id))
  return {
    version: 1,
    environments,
    common: typeof source.common === 'string' ? source.common : '',
    activeId: typeof source.activeId === 'string' && source.activeId ? source.activeId : null,
    switchedTo: typeof source.switchedTo === 'string' && known.has(source.switchedTo) ? source.switchedTo : null,
    switched: source.switched === true,
  }
}

/** 只统计包含内容的非注释行，编辑器和环境列表使用同一口径。 */
export function mappingCount(lines) {
  return lines.filter(line => line.trim() && !line.trimStart().startsWith('#')).length
}
