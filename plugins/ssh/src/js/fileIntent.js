/**
 * fileIntent.js — 从一行 shell 命令里识别「查看/编辑文件」意图（cat/less/vi…），供回车时优先打开文件面板
 */
export function fileIntent(line, cwd, shell) {
  if (!['bash','zsh'].includes(shell) || typeof line !== 'string' || line.length > 4096 || /[\x00-\x1f\x7f]/.test(line)) return null
  const match = /^ *(cat|less|more|vi|vim|nvim) +(?:-- +)?(.+?) *$/.exec(line)
  if (!match) return null
  let path = '', quote = '', escaped = false
  for (const char of match[2]) {
    if (escaped) { path += char; escaped = false; continue }
    if (char === quote) { quote = ''; continue }
    if (!quote && (char === "'" || char === '"')) { quote = char; continue }
    if (char === '\\' && !quote) { escaped = true; continue }
    if (quote !== "'" && /[$`!\\]/.test(char) || !quote && /[\s|;&<>(){}*?\[\]~#]/.test(char)) return null
    path += char
  }
  if (!path || quote || escaped || path.startsWith('-') || path.endsWith('/') || /^[\w+.-]+:\/\//.test(path)) return null
  if (!path.startsWith('/')) { if (typeof cwd !== 'string' || !cwd.startsWith('/') || /[\x00-\x1f\x7f]/.test(cwd)) return null; path = cwd.replace(/\/$/,'')+'/'+path }
  return { path, readOnly:['cat','less','more'].includes(match[1]) }
}
