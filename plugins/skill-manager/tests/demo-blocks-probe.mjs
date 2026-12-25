// 演示数据的翻译块要和后端 splitBlocks 的切法一致，否则详情页左栏按块渲染时会丢内容。
// 用法：先用 esbuild 把 backend/translate.ts 和 src/js/demo.js 各打成一个 esm 文件，
// 再 PROBE_SPLIT=<切块模块> PROBE_DEMO=<演示数据模块> node tests/demo-blocks-probe.mjs
const load = file => import(pathToFileURL(file).href)
const mod = await load(process.env.PROBE_SPLIT)
const demoMod = await load(process.env.PROBE_DEMO)
import { pathToFileURL } from 'node:url'
const out = []
const check = (name, ok, detail = '') => { out.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`) }

// 正文读 demo.js 导出的 DEMO_DOC，块取 translate 的返回（页面拿到的就是这个形状）
const { splitBlocks } = mod
const demoDoc = demoMod.DEMO_DOC
const blocks = demoMod.demo['skill.translate']({ dir: '/x' }).blocks
const real = splitBlocks(demoDoc)

check('块数一致', real.length === blocks.length, `后端 ${real.length} 块，演示 ${blocks.length} 块`)
real.forEach((r, i) => {
  const b = blocks[i]
  if (!b) return
  check(`第 ${i} 块类型`, r.kind === b.kind, `后端 ${r.kind}，演示 ${b.kind}`)
  check(`第 ${i} 块原文一字不差`, r.text === b.original, r.text === b.original ? '' : `后端 ${JSON.stringify(r.text.slice(0, 40))} 演示 ${JSON.stringify(b.original.slice(0, 40))}`)
  check(`第 ${i} 块译文不为空`, typeof b.translated === 'string' && b.translated.trim().length > 0)
})
// 正文最后一行是列表，没有收尾的空行；页脚行数按正文真实的行数显示
check('演示正文有内容且以元信息块开头', /^---\nname: /.test(demoDoc), `行数 ${demoDoc.replace(/\n$/, '').split('\n').length}`)

console.log(out.join('\n'))
const failed = out.filter(l => l.startsWith('FAIL'))
console.log(failed.length ? `\n${failed.length} 项没过` : '\n全部通过')
process.exit(failed.length ? 1 : 0)
