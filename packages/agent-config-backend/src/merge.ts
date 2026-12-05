/**
 * merge.ts — 配置最小侵入合并纯函数（JSON / TOML / YAML），单测直接覆盖
 */
// —— 最小侵入合并（纯函数，单测覆盖）——

/**
 * JSON 最小侵入合并：解析 → 只替换/插入 changes 中的顶层键 → 保留对象键序
 * 与注释不可行（JSON 无注释），未触及键原样保留（键顺序按原文件）。
 * 解析失败抛错（不写坏文件）。
 */
export function mergeJsonConfig(source: string, changes: Record<string, unknown>): string {
  const parsed = source.trim() ? JSON.parse(source) as Record<string, unknown> : {}
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('config root is not a JSON object')
  }
  for (const [key, value] of Object.entries(changes)) {
    parsed[key] = value
  }
  return JSON.stringify(parsed, null, 2) + '\n'
}

/** TOML 值序列化（string / number / boolean / 数组 / 内联表递归） */
export function tomlValue(value: unknown, indent = 0): string {
  if (typeof value === 'string') return JSON.stringify(value)
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) return '[' + value.map(v => tomlValue(v)).join(', ') + ']'
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
    if (entries.length === 0) return '{}'
    const pad = ' '.repeat(indent + 2)
    const body = entries.map(([k, v]) => `${pad}${k} = ${tomlValue(v, indent + 2)}`).join('\n')
    return '{\n' + body + '\n' + ' '.repeat(indent) + '}'
  }
  throw new Error(`unsupported TOML value: ${String(value)}`)
}

/**
 * TOML 顶层键替换：只重写被 changes 命中的「顶层 key = ...」行或
 * 「[table]」整表；其余行（含注释、空行、嵌套表内容）原样保留。
 * - changes 的 value 为纯对象 → 替换整个 [table] 段（表体全部重写，保留段内独立注释行）
 * - value 为标量/数组 → 替换顶层 `key = value` 行（不存在则插到首个表头前或文件尾）
 * 状态全部局部，函数可重入（单测覆盖）。
 */
export function mergeTomlConfig(source: string, changes: Record<string, unknown>): string {
  const lines = source.split('\n')
  // 第一遍：定位每个顶层表的 [name] 头与表体范围，以及顶层标量 key 行
  const tableSpan = new Map<string, { header: number; end: number }>()
  const topLevelLine = new Map<string, number>()
  let currentName: string | null = null
  let currentHeader = -1
  const closeTable = (endExclusive: number): void => {
    if (currentName !== null && currentHeader >= 0) {
      tableSpan.set(currentName, { header: currentHeader, end: endExclusive })
    }
  }
  lines.forEach((line, i) => {
    const trimmed = line.trim()
    const headerMatch = /^\[\[?([^\]#]+)\]?\]/.exec(trimmed)
    if (headerMatch) {
      closeTable(i - 1)
      currentName = headerMatch[1].trim().replace(/^["']|["']$/g, '')
      currentHeader = i
    } else if (currentName === null && /^[A-Za-z0-9_-]+\s*=/.test(trimmed)) {
      const key = trimmed.split('=')[0].trim().replace(/^["']|["']$/g, '')
      if (!topLevelLine.has(key)) topLevelLine.set(key, i)
    }
  })
  closeTable(lines.length)
  const lineToTable = (i: number): string | null => {
    for (const [name, span] of tableSpan) {
      if (i > span.header && i <= span.end) return name
    }
    return null
  }

  const tableKeys = new Set(
    Object.keys(changes).filter(k => changes[k] !== null && typeof changes[k] === 'object' && !Array.isArray(changes[k]))
  )
  const scalarKeys = new Set(Object.keys(changes).filter(k => !tableKeys.has(k)))
  /**
   * changes 的表键 → 文件内表名的映射：
   * - 完全同名（changes.model_providers 替换 [model_providers]）
   * - 点路径前缀（changes.model_providers = { custom: {...} } 替换 [model_providers.custom]，
   *   对齐 cc-switch codex 编辑器语义：嵌套一层即对应 `[<key>.<subkey>]` 子表）
   */
  const tableTargets = new Map<string, { header: string; body: Record<string, unknown> }>()
  for (const key of tableKeys) {
    const value = changes[key] as Record<string, unknown>
    const nested = [...tableSpan.keys()].filter(name => name === key || name.startsWith(key + '.'))
    if (nested.length > 0) {
      // 文件内有 [key] 或 [key.*]：逐个子表用其「文件内表名对应的子对象」替换
      for (const name of nested) {
        let body: unknown = value
        if (name !== key) {
          for (const seg of name.slice(key.length + 1).split('.')) {
            body = (body as Record<string, unknown>)?.[seg]
          }
        }
        if (body === null || typeof body !== 'object' || Array.isArray(body)) continue
        tableTargets.set(name, { header: name, body: body as Record<string, unknown> })
      }
    } else {
      // 文件内没有该表：若 changes 值是「单层嵌套对象」且值均为对象 → 拆成 [key.sub] 子表；否则整表 [key]
      const entries = Object.entries(value)
      const allObjects = entries.length > 0 && entries.every(([, v]) => v !== null && typeof v === 'object' && !Array.isArray(v))
      if (allObjects && entries.every(([k]) => /^[A-Za-z0-9_-]+$/.test(k))) {
        for (const [sub, body] of entries) tableTargets.set(`${key}.${sub}`, { header: `${key}.${sub}`, body: body as Record<string, unknown> })
      } else {
        tableTargets.set(key, { header: key, body: value })
      }
    }
  }
  const emittedTables = new Set<string>()
  const emittedScalars = new Set<string>()
  const keepLine = (i: number, line: string): string | null => {
    const trimmed = line.trim()
    // 顶层表体外的顶层标量行
    const ownerTable = lineToTable(i)
    const headerMatch = /^\[\[?([^\]#]+)\]?\]/.exec(trimmed)
    if (headerMatch) {
      const name = headerMatch[1].trim().replace(/^["']|["']$/g, '')
      // 被替换的表：输出新表头 + 新表体；原表体行在后续按行处理时丢弃
      const target = tableTargets.get(name)
      if (target && !emittedTables.has(name)) {
        emittedTables.add(name)
        const out: string[] = [`[${name}]`]
        for (const [k, v] of Object.entries(target.body)) out.push(`${k} = ${tomlValue(v)}`)
        return out.join('\n')
      }
      return line
    }
    if (ownerTable === null && /^[A-Za-z0-9_-]+\s*=/.test(trimmed)) {
      const key = trimmed.split('=')[0].trim().replace(/^["']|["']$/g, '')
      if (scalarKeys.has(key)) {
        if (!emittedScalars.has(key)) {
          emittedScalars.add(key)
          return `${key} = ${tomlValue(changes[key])}`
        }
        return null // 重复定义行丢弃
      }
      return line
    }
    if (ownerTable !== null && tableTargets.has(ownerTable) && trimmed !== '' && !trimmed.startsWith('#')) {
      // 被替换表的原始表体（非注释/非空行）丢弃
      return null
    }
    return line
  }

  const output: string[] = []
  lines.forEach((line, i) => {
    const replacement = keepLine(i, line)
    if (replacement === null) return
    // 多行替换（新表体）按换行拆回
    for (const part of replacement.split('\n')) output.push(part)
  })
  // 原文件没有的顶层标量：插到首个表头前（TOML 顶层键必须在任何表头之前），无表头则尾加
  const firstHeader = [...tableSpan.values()].map(s => s.header).sort((a, b) => a - b)[0]
  for (const key of scalarKeys) {
    if (emittedScalars.has(key) || topLevelLine.has(key)) continue
    const rendered = `${key} = ${tomlValue(changes[key])}`
    if (firstHeader !== undefined) output.splice(firstHeader, 0, rendered)
    else output.push(rendered)
    emittedScalars.add(key)
  }
  // 原文件没有的表：尾加
  for (const [name, target] of tableTargets) {
    if (emittedTables.has(name)) continue
    if (output.length && output[output.length - 1].trim() !== '') output.push('')
    output.push(`[${name}]`)
    for (const [k, v] of Object.entries(target.body)) output.push(`${k} = ${tomlValue(v)}`)
    emittedTables.add(name)
  }
  return output.join('\n')
}

/**
 * YAML 顶层键替换（保守行式合并，用于 hermes config.yaml）：
 * 只替换顶层的 `key:` / `key: value` 行；嵌套内容非目标键时原样保留。
 * 目标键为对象且原为块映射时，缩进 2 空格重写子键；原键不存在则尾加。
 */
export function mergeYamlConfig(source: string, changes: Record<string, unknown>): string {
  const lines = source.split('\n')
  const keys = Object.keys(changes)
  const emitted = new Set<string>()
  const output: string[] = []
  let skippingIndent = -1
  for (const line of lines) {
    const trimmed = line.trim()
    if (skippingIndent >= 0) {
      // 跳过被替换键的整个嵌套块（缩进 > skippingIndent 或同缩进列表项）
      if (trimmed !== '' && line.length - line.search(/\S|$/) > 0) {
        const indent = line.search(/\S/)
        if (indent > skippingIndent || indent === skippingIndent && /^-\s/.test(trimmed)) continue
      }
      skippingIndent = -1
    }
    const m = /^([A-Za-z0-9_.-]+):(?:\s*(.*))?$/.exec(trimmed)
    const indent = line.search(/\S/)
    if (m && indent === 0 && keys.includes(m[1])) {
      const key = m[1]
      const value = changes[key]
      if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
        output.push(`${key}:`)
        for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
          output.push(`  ${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`)
        }
      } else {
        output.push(`${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`)
      }
      emitted.add(key)
      // 后续该键的嵌套行（若有）在下一轮被 skippingIndent 过滤
      skippingIndent = 0
      continue
    }
    output.push(line)
  }
  for (const key of keys) {
    if (emitted.has(key)) continue
    const value = changes[key]
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      output.push(`${key}:`)
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        output.push(`  ${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`)
      }
    } else {
      output.push(`${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`)
    }
  }
  return output.join('\n')
}
