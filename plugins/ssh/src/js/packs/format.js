/**
 * packs/format.js — 命令包文件格式：标识常量、槽位类型、解析 / 校验 / 模板分段、目标匹配
 */
export const FORMAT = 'enest.ssh.command-pack'
export const BYTE_LIMIT = 6 * 1024 * 1024
export const SLOT_TYPES = ['text','pid','number','path']
export const OS = ['macos','linux','windows'], SHELLS = ['zsh','bash','cmd','powershell','pwsh']
const identifier = /^[a-zA-Z0-9][\w.-]{0,79}$/
const slotKey = /^[a-zA-Z_][a-zA-Z0-9_]{0,39}$/
export const byteSize = value => new TextEncoder().encode(JSON.stringify(value)).length
const fail = message => { throw Error(`命令包：${message}`) }
function object(value, keys, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !keys.includes(key))) fail(`${label} 格式或字段无效`)
  return value
}
function text(value, max, label, pattern) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\x00-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]/u.test(value) || pattern && !pattern.test(value)) fail(`${label} 无效`)
  return value
}
function list(value, max, map, label) {
  if (!Array.isArray(value) || value.length > max) fail(`${label} 必须是最多 ${max} 项的列表`)
  return value.map(map)
}
function unique(values, key, label) { if (new Set(values.map(key)).size !== values.length) fail(`${label} 重复`); return values }
export function templateParts(template, placeholders) {
  const slots = new Map(placeholders.map(slot => [slot.key, slot])), used = new Set(), parts = []
  let last = 0
  const literal = value => value.replace(/\{\{|\}\}/g, pair => pair[0])
  for (const match of template.matchAll(/(?<![$\{])\{([A-Za-z_]\w*)\}(?!\})/g)) {
    const key = match[1], slot = slots.get(key)
    if (!slot || used.has(key)) fail(`占位符 {${key}} 未定义或重复`)
    if (last !== match.index) parts.push(literal(template.slice(last, match.index)))
    parts.push(slot); used.add(key); last = match.index + match[0].length
  }
  if (used.size !== slots.size) fail('有占位符未出现在模板中')
  if (last < template.length) parts.push(literal(template.slice(last)))
  return parts
}
function grammar(value, depth = 0) {
  object(value, ['usage','flags','subcommands'], 'grammar')
  if (depth > 4) fail('子命令嵌套过深')
  const result = {}
  if (value.usage !== undefined) result.usage = text(value.usage, 160, 'usage')
  for (const field of ['flags','subcommands']) if (value[field] !== undefined) result[field] = list(value[field], 64, item => {
    object(item, field === 'flags' ? ['name','desc','value','values'] : ['name','desc','usage','flags','subcommands'], field)
    const { name, desc, ...rest } = item, record = { name: text(name, 100, '选项'), desc: text(desc, 300, '选项描述') }
    if (field === 'subcommands') Object.assign(record, grammar(rest, depth + 1))
    else { if (rest.value !== undefined) record.value = text(rest.value, 80, '参数名称'); if (rest.values !== undefined) record.values = list(rest.values, 64, option => text(option, 100, '候选值'), '候选值') }
    return record
  }, field)
  return result
}
export function parsePack(raw) {
  if (typeof raw === 'string') { if (raw.length > BYTE_LIMIT || new TextEncoder().encode(raw).length > BYTE_LIMIT) fail('文件超过 6 MiB'); raw = JSON.parse(raw) }
  object(raw, ['format','schemaVersion','id','version','name','target','commands'], '根对象')
  if (raw.format !== FORMAT || raw.schemaVersion !== 1) fail('不支持的格式或版本')
  const id = text(raw.id, 80, '包 ID', identifier), version = text(raw.version, 40, '版本', /^[\w][\w.+-]*$/)
  const target = {}, conditions = object(raw.target, ['os','distro','shell'], 'target')
  for (const [field, allowed] of [['os',OS],['shell',SHELLS],['distro',null]]) if (conditions[field] !== undefined) {
    target[field] = unique(list(conditions[field], 16, item => { text(item, 40, field, /^[a-z0-9_-]+$/); if (allowed && !allowed.includes(item)) fail(`未知 ${field}: ${item}`); return item }, field), item => item, field)
    if (!target[field].length) fail(`${field} 不可为空，匹配全部请省略该字段`)
  }
  const commands = unique(list(raw.commands, 10000, entry => {
    object(entry, ['id','name','template','description','aliases','placeholders','grammar'], '命令')
    const command = { id: text(entry.id, 80, '命令 ID', identifier), name: text(entry.name, 120, '名称'), template: text(entry.template, 2000, '单行模板'), description: {} }
    const desc = object(entry.description, ['zh','en'], 'description')
    for (const lang of Object.keys(desc)) command.description[lang] = text(desc[lang], 300, `${lang} 描述`)
    if (!Object.keys(desc).length) fail('至少填写一种语言的描述')
    command.aliases = list(entry.aliases === undefined ? [] : entry.aliases, 24, alias => text(alias, 120, '别名'), '别名')
    command.placeholders = unique(list(entry.placeholders === undefined ? [] : entry.placeholders, 24, slot => {
      object(slot, ['key','type','required'], '占位符')
      if (!SLOT_TYPES.includes(slot.type) || typeof slot.required !== 'boolean') fail('占位符类型或必填标记无效')
      return { key: text(slot.key, 40, '占位符名', slotKey), type: slot.type, required: slot.required }
    }, '占位符'), slot => slot.key, '占位符名')
    templateParts(command.template, command.placeholders)
    if (entry.grammar !== undefined) command.grammar = grammar(entry.grammar)
    return command
  }, 'commands'), entry => entry.id, '命令 ID')
  const pack = { format: FORMAT, schemaVersion: 1, id, version, name: text(raw.name === undefined ? id : raw.name, 120, '包名称'), target, commands }
  if (byteSize(pack) > BYTE_LIMIT) fail('解析后的命令包超过 6 MiB')
  return pack
}
export const matchesTarget = (pack, endpoint) => !!endpoint && Object.entries(pack.target).every(([key, allowed]) => allowed.includes(endpoint[key]))
export const emptyPack = (id, name, target = {}) => ({ format: FORMAT, schemaVersion: 1, id, name, version: '1.0.0', target, commands: [] })
export function slotError(slot, value) {
  if (!value.trim()) return slot.required ? `请填写 {${slot.key}}` : ''
  if (slot.type === 'pid' && !/^[1-9]\d*$/.test(value) || slot.type === 'number' && !/^-?\d+(?:\.\d+)?$/.test(value)) return `{${slot.key}} 需要${slot.type === 'pid' ? '正整数 PID' : '数字'}`
  return ''
}
