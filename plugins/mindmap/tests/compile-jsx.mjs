/**
 * 测试辅助：把插件的 JSX 文件转译成 Node 能直接加载的 ESM。
 * 产物写到源文件旁边（同目录、带 .tmp-<tag>.mjs 后缀），这样组件里的相对引用
 * （./icons.jsx、../js/xxx.js、../ui/index.jsx）天然成立。测完由调用方清理。
 * esbuild 转译后导入路径用双引号，这里按双引号或单引号都认。
 */
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import { transform } from 'esbuild'

/**
 * 转译一批文件。files 是源相对路径的字符串数组，产物与源同目录。
 * redirects（可选）{ 原导入路径: 替换成的导入路径 }：把某个模块的引用指向替身，
 * 用于在顶层就有副作用、不适合在测试里原样加载的模块。
 */
export async function compileJsx(baseUrl, files, tag, redirects = {}) {
  const written = []
  const applyRedirects = code => {
    let out = code
    for (const [from, to] of Object.entries(redirects)) {
      // 单双引号都认；只替换完全相等的路径。
      out = out.split(`from "${from}"`).join(`from "${to}"`).split(`from '${from}'`).join(`from '${to}'`)
    }
    return out
  }
  for (const rel of files) {
    // 只处理 .jsx。其它后缀不需要转译，直接由 Node 加载源文件即可；
    // 更重要的是：非 .jsx 时下面算出的产物名会等于源名，那就等于用转译结果覆盖源文件、
    // 再在清理时把它删掉（2026-12-08 就这样删掉过 useMindmapActions.js）。所以直接拒绝。
    if (!rel.endsWith('.jsx')) throw new Error(`compileJsx 只处理 .jsx 文件，收到：${rel}（.js 文件不要放进编译清单）`)
    const source = readFileSync(new URL(rel, baseUrl), 'utf8')
    const { code } = await transform(source, { loader: 'jsx', jsx: 'automatic', format: 'esm' })
    const out = applyRedirects(code
      // 样式引用换成空操作：Node 不认 .css
      .replace(/^\s*import\s+["'][^"']*\.css["'];?\s*$/gm, '')
      // 同仓库的 .jsx 引用指向本次生成的临时产物
      .replace(/(from\s+|import\s*\(\s*)["']([^"']*?)\.jsx["']/g, (_, lead, path) => `${lead}"${path}.tmp-${tag}.mjs"`))
    const outName = rel.replace(/\.jsx$/, `.tmp-${tag}.mjs`)
    // 双保险：产物名必须和源名不同，否则宁可报错也绝不写入。
    if (outName === rel) throw new Error(`产物名与源文件相同，拒绝写入：${rel}`)
    writeFileSync(new URL(outName, baseUrl), out)
    written.push(outName)
  }
  // 测试自己写的替身文件也登记进来，退出时一并清理。
  const extra = globalThis[`__tmpExtra_${tag}`] || []
  const cleanup = () => { for (const name of [...written, ...extra]) { try { unlinkSync(new URL(name, baseUrl)) } catch { /* 已清理 */ } } }
  process.on('exit', cleanup)
  return {
    /** 加载某个产物。入参是源相对路径。 */
    load: rel => import(new URL(rel.replace(/\.jsx$/, `.tmp-${tag}.mjs`), baseUrl).href),
    cleanup,
  }
}
