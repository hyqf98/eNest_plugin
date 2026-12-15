/**
 * merge.ts — 配置最小侵入合并纯函数（JSON / TOML / YAML），单测直接覆盖
 */
// —— 最小侵入合并（纯函数，单测覆盖）——

/** 去掉 JSONC 里的双斜杠/块注释和尾逗号（opencode.jsonc 等配置用）；字符串内部不动 */
function stripJsonComments(text: string): string {
  let out = ''
  let inString = false
  let quote = ''
  let mode: 'code' | 'line' | 'block' = 'code'
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    const next = text[i + 1]
    if (mode === 'line') { if (ch === '\n') { mode = 'code'; out += ch } ; continue }
    if (mode === 'block') { if (ch === '*' && next === '/') { mode = 'code'; i++ } ; continue }
    if (inString) {
      out += ch
      if (ch === '\\') { out += next ?? ''; i++ }
      else if (ch === quote) inString = false
      continue
    }
    if (ch === '"' || ch === "'") { inString = true; quote = ch; out += ch; continue }
    if (ch === '/' && next === '/') { mode = 'line'; i++; continue }
    if (ch === '/' && next === '*') { mode = 'block'; i++; continue }
    out += ch
  }
  // 注释已剥离后再扫一遍，只删代码区的尾逗号，避免误伤字符串里的 ",}"
  let clean = ''
  inString = false
  quote = ''
  for (let i = 0; i < out.length; i++) {
    const ch = out[i]
    if (inString) {
      clean += ch
      if (ch === '\\') { clean += out[i + 1] ?? ''; i++ }
      else if (ch === quote) inString = false
      continue
    }
    if (ch === '"' || ch === "'") { inString = true; quote = ch; clean += ch; continue }
    if (ch === ',') {
      let j = i + 1
      while (j < out.length && /\s/.test(out[j])) j++
      if (out[j] === '}' || out[j] === ']') continue
    }
    clean += ch
  }
  return clean
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

/** 深合并对象：未触及的嵌套键保留（如 env 里的其他变量、provider 里的其他供应商）；数组与标量整体替换。 */
function mergeJsonObject(target: Record<string, unknown>, changes: Record<string, unknown>): void {
  for (const [key, value] of Object.entries(changes)) {
    if (isPlainObject(value) && isPlainObject(target[key])) {
      const next = { ...(target[key] as Record<string, unknown>) }
      mergeJsonObject(next, value)
      target[key] = next
    } else {
      target[key] = value
    }
  }
}

/**
 * JSON 最小侵入合并：解析 → 合并 changes 中的顶层键 → 保留对象键序。
 * 对象递归合并，避免写入 env/provider 时覆盖用户原有的同名配置；数组与标量整体替换。
 * 兼容 JSONC（opencode.jsonc 等）；重写后输出标准 JSON。解析失败抛错（不写坏文件）。
 */
export function mergeJsonConfig(source: string, changes: Record<string, unknown>): string {
  let parsed: Record<string, unknown>
  if (source.trim()) {
    try {
      parsed = JSON.parse(source) as Record<string, unknown>
    } catch {
      parsed = JSON.parse(stripJsonComments(source)) as Record<string, unknown>
    }
  } else {
    parsed = {}
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('config root is not a JSON object')
  }
  mergeJsonObject(parsed, changes)
  return JSON.stringify(parsed, null, 2) + '\n'
}

/** TOML 值序列化（string / number / boolean / 数组 / 内联表） */
export function tomlValue(value: unknown): string {
  if (typeof value === 'string') return JSON.stringify(value)
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) return '[' + value.map(v => tomlValue(v)).join(', ') + ']'
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
    if (entries.length === 0) return '{}'
    const body = entries.map(([k, v]) => `${/^[A-Za-z0-9_-]+$/.test(k) ? k : JSON.stringify(k)} = ${tomlValue(v)}`).join(', ')
    return '{ ' + body + ' }'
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
      const childNames = nested.filter(name => name.startsWith(key + '.'))
      const childKeys = new Set(childNames.map(name => name.slice(key.length + 1).split('.')[0]))
      for (const name of nested) {
        let body: unknown = value
        if (name !== key) {
          for (const seg of name.slice(key.length + 1).split('.')) {
            body = (body as Record<string, unknown>)?.[seg]
          }
        } else if (childNames.length) {
          // 同时有 [key] 与 [key.child] 时，父表只接收标量/未落为子表的键，避免与子表重复定义
          body = Object.fromEntries(
            Object.entries(value).filter(([sub]) => !childKeys.has(sub))
          )
          if (Object.keys(body as Record<string, unknown>).length === 0) continue
        }
        if (body === null || typeof body !== 'object' || Array.isArray(body)) continue
        tableTargets.set(name, { header: name, body: body as Record<string, unknown> })
      }
      // changes 里新增、原文件没有的子表（如新增 [mcp_servers.<id>]）也要落盘
      if (!tableSpan.has(key)) {
        for (const [sub, body] of Object.entries(value)) {
          const childName = `${key}.${sub}`
          if (tableTargets.has(childName) || tableSpan.has(childName)) continue
          if (body === null || typeof body !== 'object' || Array.isArray(body)) continue
          if (!/^[A-Za-z0-9_-]+$/.test(sub)) continue
          tableTargets.set(childName, { header: childName, body: body as Record<string, unknown> })
        }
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
  /** 被更新表：目标键覆盖，原表里没被点名的键与注释/空行保留（跨应用配置最小侵入） */
  const renderTable = (name: string, body: Record<string, unknown>): string => {
    const span = tableSpan.get(name)
    const out: string[] = [`[${name}]`]
    if (!span) {
      for (const [k, v] of Object.entries(body)) out.push(`${k} = ${tomlValue(v)}`)
      return out.join('\n')
    }
    const seen = new Set<string>()
    for (let j = span.header + 1; j <= span.end; j++) {
      const raw = lines[j] ?? ''
      const trimmed = raw.trim()
      if (trimmed && !trimmed.startsWith('#') && /^\[\[?[^\]]+\]?\]/.test(trimmed)) break
      const pair = /^([A-Za-z0-9_"'.-]+)\s*=\s*(.*)$/.exec(trimmed)
      if (!pair || trimmed.startsWith('#')) { out.push(raw); continue }
      const key = pair[1].replace(/^["']|["']$/g, '')
      if (Object.prototype.hasOwnProperty.call(body, key)) {
        if (!seen.has(key)) { out.push(`${key} = ${tomlValue(body[key])}`); seen.add(key) }
      } else {
        out.push(raw)
      }
    }
    for (const [k, v] of Object.entries(body)) if (!seen.has(k)) out.push(`${k} = ${tomlValue(v)}`)
    return out.join('\n')
  }
  const keepLine = (i: number, line: string): string | null => {
    const trimmed = line.trim()
    // 顶层表体外的顶层标量行
    const ownerTable = lineToTable(i)
    const headerMatch = /^\[\[?([^\]#]+)\]?\]/.exec(trimmed)
    if (headerMatch) {
      const name = headerMatch[1].trim().replace(/^["']|["']$/g, '')
      // 被替换的表：输出新表头 + 合并后的表体；原表体行在后续按行处理时丢弃
      const target = tableTargets.get(name)
      if (target && !emittedTables.has(name)) {
        emittedTables.add(name)
        return renderTable(name, target.body)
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
    if (ownerTable !== null && tableTargets.has(ownerTable) && emittedTables.has(ownerTable)) {
      // 已在表头处整体输出（含保留的未触及键与注释），原行跳过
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

/** YAML 标量：普通短字符串保持可读原样，含特殊语义的值用 JSON 双引号形式（仍是合法 YAML） */
function yamlScalar(value: unknown): string {
  if (typeof value !== 'string') return JSON.stringify(value) ?? 'null'
  if (!value) return '""'
  if (/^[\s]|[\s]$/.test(value)) return JSON.stringify(value)
  if (/^(?:true|false|null|yes|no|on|off|~)$/i.test(value)) return JSON.stringify(value)
  if (/^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i.test(value)) return JSON.stringify(value)
  if (/^[&*!|>'"%@`{}[\],#?:-]/.test(value)) return JSON.stringify(value)
  if (/:\s|\s#|[\r\n\t]/.test(value)) return JSON.stringify(value)
  return value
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
      // 跳过被替换键的整个嵌套块（缩进 > skippingIndent 或同缩进列表项）；块内空行/缩进注释属于旧块
      if (trimmed === '') continue
      const skipLineIndent = line.search(/\S/)
      if (trimmed.startsWith('#')) {
        if (skipLineIndent > skippingIndent) continue
        skippingIndent = -1
      } else if (skipLineIndent > skippingIndent || skipLineIndent === skippingIndent && /^-\s/.test(trimmed)) {
        continue
      } else {
        skippingIndent = -1
      }
    }
    const m = /^([A-Za-z0-9_.-]+):(?:\s*(.*))?$/.exec(trimmed)
    const indent = line.search(/\S/)
    if (m && indent === 0 && keys.includes(m[1])) {
      const key = m[1]
      const value = changes[key]
      if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
        output.push(`${key}:`)
        for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
          output.push(`  ${k}: ${yamlScalar(v)}`)
        }
      } else {
        output.push(`${key}: ${yamlScalar(value)}`)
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
        output.push(`  ${k}: ${yamlScalar(v)}`)
      }
    } else {
      output.push(`${key}: ${yamlScalar(value)}`)
    }
  }
  return output.join('\n')
}
