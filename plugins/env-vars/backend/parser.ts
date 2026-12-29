/**
 * zsh 启动文件解析与受管块（eNest managed block）读写。
 *
 * 解析规则：
 * - `export NAME=...` 与裸 `NAME=...`（exported:false）
 * - 值支持双引号 / 单引号 / 无引号；`$'...'` 忽略；行尾续行 `\` 简单跳过
 * - `$(...)`、反引号、`${...}` 保留原样并标记 hasReference
 * - 受管块 `# >>> eNest env-vars managed >>>` … `# <<< eNest env-vars managed <<<` 内的行标 managed
 */

export const MANAGED_BEGIN = '# >>> eNest env-vars managed >>>'
export const MANAGED_END = '# <<< eNest env-vars managed <<<'

const RE_EXPORT = /^\s*export\s+([A-Za-z_][A-Za-z0-9_]*)=(.*)$/
const RE_ASSIGN = /^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$/
const RE_REFERENCE = /\$\(|`|\$\{/

export interface ParsedEntry {
  name: string
  value: string
  line: number
  exported: boolean
  managed: boolean
  hasReference: boolean
}

/** 去掉值的引号并保留引用标记。 */
function unwrapValue(raw: string): { value: string; hasReference: boolean } {
  let text = raw.trim()
  // 行尾注释粗略剔除：仅当注释前有空白且不在引号内（保守处理，避免误删 # 路径）
  if (text.startsWith('"')) {
    const end = text.indexOf('"', 1)
    if (end > 0) text = text.slice(1, end)
  } else if (text.startsWith("'")) {
    const end = text.indexOf("'", 1)
    if (end > 0) text = text.slice(1, end)
  } else {
    const comment = text.match(/\s+#/)
    if (comment?.index !== undefined) text = text.slice(0, comment.index).trimEnd()
  }
  const hasReference = RE_REFERENCE.test(text)
  return { value: text, hasReference }
}

export function parseShellFile(content: string): ParsedEntry[] {
  const lines = content.split('\n')
  const entries: ParsedEntry[] = []
  let managed = false
  let continued = false
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (line.trim() === MANAGED_BEGIN) { managed = true; continue }
    if (line.trim() === MANAGED_END) { managed = false; continue }
    if (continued) { // 上一行以 \ 续行：本行并入上一条，不单独成条
      continued = /\\\s*$/.test(line)
      continue
    }
    const exportMatch = RE_EXPORT.exec(line)
    const assignMatch = exportMatch ? null : RE_ASSIGN.exec(line)
    const match = exportMatch ?? assignMatch
    if (!match) continue
    if (managed && match[2].startsWith("'")) {
      const parsed = managedValue(lines, i, match[2])
      if (parsed) {
        entries.push({ name: match[1], value: parsed.value, line: i + 1, exported: Boolean(exportMatch), managed, hasReference: RE_REFERENCE.test(parsed.value) })
        i = parsed.end
        continue
      }
    }
    if (/\\\s*$/.test(line)) { continued = true; continue } // 跳过续行语句
    if (line.trimStart().startsWith("$'")) continue // $'...' ANSI-C 形式忽略
    const { value, hasReference } = unwrapValue(match[2])
    entries.push({ name: match[1], value, line: i + 1, exported: Boolean(exportMatch), managed, hasReference })
  }
  return entries
}

/** 单引号 shell 转义：值内单引号写成 '\''。 */
export function shellSingleQuote(value: string): string {
  return `'${String(value ?? '').replace(/'/g, `'\\''`)}'`
}

/** 只解释插件自己的单引号转义。跨行值中的换行及引号不能被识别成新的变量或块边界。 */
function managedValue(lines: string[], start: number, first: string): { value: string; end: number } | null {
  const parts: string[] = []
  for (let index = start; index < lines.length; index++) {
    const row = index === start ? first.slice(1) : lines[index]
    const decoded = row.split("'\\''")
    const last = decoded[decoded.length - 1]
    const end = last.indexOf("'")
    if (end !== -1) {
      decoded[decoded.length - 1] = last.slice(0, end)
      parts.push(decoded.join("'"))
      return { value: parts.join('\n'), end: index }
    }
    parts.push(decoded.join("'"))
  }
  return null
}

/** 只改选中变量所在的行，保留手写注释、其余变量、换行样式和管理块之前之后的原文。 */
export function updateManaged(content: string, name: string, value?: string): string | null {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || value?.includes('\0')) throw new Error('变量名或变量值无效')
  const lines = content.split('\n')
  const ending = content.includes('\r\n') ? '\r' : ''
  const assignment = value === undefined ? null : 'export ' + name + '=' + shellSingleQuote(value) + ending
  let start = -1
  let end = -1
  let matched = false
  const body: string[] = []
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]
    if (line.trim() === MANAGED_BEGIN) {
      if (start !== -1) throw new Error('发现多个 eNest 管理块，请先检查配置文件')
      start = index
      continue
    }
    if (line.trim() === MANAGED_END) {
      if (start < 0 || end >= 0) throw new Error('eNest 管理块标记异常，请先检查配置文件')
      end = index
      continue
    }
    if (start < 0 || end >= 0) continue
    const match = RE_EXPORT.exec(line) ?? RE_ASSIGN.exec(line)
    let last = index
    if (match?.[2].startsWith("'")) {
      const parsed = managedValue(lines, index, match[2])
      if (!parsed) throw new Error('管理块中存在未闭合的引号，请先检查配置文件')
      last = parsed.end
    }
    if (match?.[1] === name) {
      if (!matched && assignment !== null) body.push(assignment)
      matched = true
    } else {
      for (let row = index; row <= last; row++) body.push(lines[row])
    }
    index = last
  }
  if (start >= 0 && end < 0) throw new Error('eNest 管理块缺少结束标记，请先检查配置文件')
  if (!matched && assignment === null) return null
  if (!matched && assignment !== null) body.push(assignment)
  if (start === -1) {
    const separator = !content || content.endsWith('\n') ? '' : ending + '\n'
    return content + separator + [MANAGED_BEGIN + ending, ...body, MANAGED_END + ending, ''].join('\n')
  }
  const block = body.length ? [lines[start], ...body, lines[end]] : []
  return [...lines.slice(0, start), ...block, ...lines.slice(end + 1)].join('\n')
}
