// 下载模块的验证：解析地址、解压、挑子目录、危险路径拦截。
// 联网部分（真的下 zip）只有在 PROBE_NETWORK=1 时才跑，默认只测纯函数。
import { pathToFileURL } from 'node:url'

const mod = await import(pathToFileURL(process.env.PROBE_MOD).href)
const out = []
const check = (name, ok, detail = '') => { out.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`) }

/* ---- 解析地址 ---- */
const cases = [
  ['https://github.com/anthropics/skills', { owner: 'anthropics', repo: 'skills', ref: undefined, subpath: [] }],
  ['https://github.com/diego/awesome-omni-skill/tree/main/skills/development/frontend', { owner: 'diego', repo: 'awesome-omni-skill', ref: 'main', subpath: ['skills', 'development', 'frontend'] }],
  ['https://github.com/owner/repo.git', { owner: 'owner', repo: 'repo', ref: undefined, subpath: [] }],
  ['https://github.com/owner/repo/archive/refs/heads/main.zip', { owner: 'owner', repo: 'repo', ref: 'main', subpath: [] }],
  ['https://github.com/owner/repo/archive/refs/tags/v1.0.0.zip', { owner: 'owner', repo: 'repo', ref: 'v1.0.0', subpath: [] }],
  ['https://github.com/owner/repo/archive/v2.0.0.zip', { owner: 'owner', repo: 'repo', ref: 'v2.0.0', subpath: [] }],
  ['https://github.com/owner/repo/blob/main/SKILL.md', { owner: 'owner', repo: 'repo', ref: 'main', subpath: ['SKILL.md'] }],
]
for (const [url, want] of cases) {
  const got = mod.parseGithubUrl(url)
  const ok = got && got.owner === want.owner && got.repo === want.repo && (got.ref ?? undefined) === want.ref && JSON.stringify(got.subpath) === JSON.stringify(want.subpath)
  check(`解析 ${url.slice(19, 60)}`, ok, ok ? '' : JSON.stringify(got))
}
// URL 会自动把 ../ 解析掉，/etc/passwd 变成一个语法上合法的 etc/passwd 仓库地址。
// 解析层不拦它是对的：安全靠后面每个字段单独校验（index.ts 的 parseRepoInput），不靠地址长什么样。
for (const bad of ['https://gitlab.com/a/b', 'https://github.com/onlyone', 'https://github.com/o/r/releases/download/v1/x.zip', 'not a url']) {
  check(`拒绝 ${bad.slice(0, 45)}`, mod.parseGithubUrl(bad) === null)
}
// 危险的 owner/repo 名不能过
check('拒绝带路径穿越的 owner', mod.parseGithubUrl('https://github.com/..%2F..%2Fetc/repo') === null)

/* ---- 解压：用一个自己造的 zip ---- */
const { zipSync } = await import('fflate')
const enc = s => new TextEncoder().encode(s)
const zip = zipSync({
  'repo-main/SKILL.md': enc('---\nname: x\n---\n'),
  'repo-main/skills/a/SKILL.md': enc('---\nname: a\n---\n'),
  'repo-main/skills/a/scripts/run.sh': enc('#!/bin/sh\n'),
  'repo-main/skills/b/SKILL.md': enc('---\nname: b\n---\n'),
  'repo-main/README.md': enc('# readme\n'),
  'repo-main/': new Uint8Array(0),
})
const files = mod.unpackRepoZip(zip)
const paths = files.map(f => f.path).sort()
check('去掉顶层目录', !paths.some(p => p.startsWith('repo-main/')), paths.join(' '))
check('目录条目被忽略', !paths.includes('') && !paths.some(p => p.endsWith('/')))
check('文件数正确', files.length === 5, String(files.length))

const sub = mod.pickSubtree(files, ['skills', 'a'])
check('挑出子目录 skills/a', sub.length === 2 && sub.some(f => f.path === 'SKILL.md') && sub.some(f => f.path === 'scripts/run.sh'), sub.map(f => f.path).join(' '))
check('一级目录列表', JSON.stringify(mod.topLevelDirs(files)) === JSON.stringify(['skills']), JSON.stringify(mod.topLevelDirs(files)))

/* ---- zip 里带危险路径的条目被丢掉 ---- */
const evil = zipSync({
  'repo-main/SKILL.md': enc('ok'),
  'repo-main/../../escape.md': enc('evil'),
  'repo-main//abs.md': enc('evil'),
  'repo-main/a\\b.md': enc('evil'),
  'repo-main/ok/file.md': enc('ok'),
})
const safe = mod.unpackRepoZip(evil)
check('危险条目被丢弃', safe.length === 2 && safe.every(f => !mod.isUnsafePath(f.path)), safe.map(f => f.path).join(' '))

/* ---- 结构不对的 zip ---- */
let threw = false
try { mod.unpackRepoZip(zipSync({ 'a/x': enc('1'), 'b/y': enc('2') })) } catch (e) { threw = /结构/.test(e.message) }
check('多个顶层目录时拒绝', threw)
threw = false
try { mod.unpackRepoZip(new Uint8Array([1, 2, 3, 4, 5])) } catch (e) { threw = /zip/.test(e.message) }
check('非 zip 内容拒绝', threw)

/* ---- 真的下载一次（可选） ---- */
if (process.env.PROBE_NETWORK === '1') {
  try {
    const t0 = Date.now()
    const real = await mod.fetchRepo({ owner: 'anthropics', repo: 'skills', subpath: [] }, true)
    const skillDirs = mod.topLevelDirs(real.filter(f => f.path.startsWith('skills/')).map(f => ({ path: f.path.slice(7) })))
    check('真实下载 anthropics/skills', real.length > 10, `${real.length} 个文件，${Date.now() - t0}ms，一级技能目录：${skillDirs.slice(0, 6).join(', ')}…`)
    const one = mod.pickSubtree(real, ['skills', skillDirs[0]])
    check('挑出一个技能且含 SKILL.md', one.some(f => f.path === 'SKILL.md'), `${skillDirs[0]}: ${one.length} 个文件`)
  } catch (e) { check('真实下载', false, e.message) }
}

console.log(out.join('\n'))
console.log(out.some(l => l.startsWith('FAIL')) ? '\nRESULT: FAIL' : '\nRESULT: ALL PASS')
process.exit(out.some(l => l.startsWith('FAIL')) ? 1 : 0)
