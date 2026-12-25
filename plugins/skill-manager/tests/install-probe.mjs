// 安装模块的隔离验证：在 /tmp 下伪造一个 HOME，直接调 backend 的函数，不经过 Electron。
// 用法：node tests/install-probe.mjs（由 esbuild 先把 backend 编成 .mjs）
import { lstat, mkdir, readdir, readFile, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const home = process.env.PROBE_HOME
if (!home) throw new Error('PROBE_HOME not set')
const mod = await import(pathToFileURL(process.env.PROBE_MOD).href)

const out = []
const check = (name, ok, detail = '') => { out.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`) }
const exists = async p => { try { await lstat(p); return true } catch { return false } }
const isLink = async p => { try { return (await lstat(p)).isSymbolicLink() } catch { return false } }

const main = join(home, '.agents', 'skills')
const claude = join(home, '.claude', 'skills')
const trae = join(home, '.trae-cn', 'skills')
await mkdir(main, { recursive: true }); await mkdir(claude, { recursive: true }); await mkdir(trae, { recursive: true })

const files = [{ path: 'SKILL.md', bytes: new TextEncoder().encode('---\nname: probe-skill\ndescription: 测试技能\n---\n# 内容\n') }, { path: 'references/a.md', bytes: new TextEncoder().encode('# a\n') }]
const claudeTool = mod.BUILTIN_TOOLS.find(t => t.id === 'claude')
const traeTool = mod.BUILTIN_TOOLS.find(t => t.id === 'trae')

// 1. 正常安装：写主副本，建软链
const dir1 = await mod.writeSkillFiles(main, 'probe-skill', files)
check('写主副本', await exists(join(dir1, 'SKILL.md')) && await exists(join(dir1, 'references/a.md')))
const l1 = await mod.linkSkill(claudeTool, dir1, false)
check('建软链', l1.ok && await isLink(join(claude, 'probe-skill')), JSON.stringify(l1))
check('软链指向主副本', (await readFile(join(claude, 'probe-skill', 'SKILL.md'), 'utf8')).includes('probe-skill'))

// 2. 同名不覆盖：再写一次同名，必须失败，原来的内容不变
let refused = false
try { await mod.writeSkillFiles(main, 'probe-skill', files) } catch (e) { refused = /已经存在/.test(e.message) }
check('同名写入被拒绝', refused)
check('原内容未被改动', (await readFile(join(dir1, 'SKILL.md'), 'utf8')).includes('probe-skill'))

// 3. freeDirName 给后来者换名字
const picked = await mod.freeDirName(main, 'probe-skill', 'trae')
check('同名换名', picked.renamed && picked.dir === 'probe-skill.trae', picked.dir)

// 4. 工具目录里已有同名真实目录时，linkSkill 必须拒绝，force 也不删
await mkdir(join(trae, 'probe-skill'), { recursive: true })
await writeFile(join(trae, 'probe-skill', 'MINE.txt'), 'user data')
const l4 = await mod.linkSkill(traeTool, dir1, true)
check('真实目录不被软链替换（force）', !l4.ok && /真实目录/.test(l4.error ?? ''), l4.error)
check('用户文件还在', (await readFile(join(trae, 'probe-skill', 'MINE.txt'), 'utf8')) === 'user data')

// 5. unlinkSkill 只删软链，不删真实目录
check('真实目录 unlink 返回 false', !(await mod.unlinkSkill(traeTool, dir1)))
check('真实目录内容仍在', await exists(join(trae, 'probe-skill', 'MINE.txt')))
check('软链 unlink 返回 true', await mod.unlinkSkill(claudeTool, dir1))
check('软链已删除，主副本还在', !(await exists(join(claude, 'probe-skill'))) && await exists(join(dir1, 'SKILL.md')))

// 6. 备份
const backup = await mod.backupSkill(dir1)
check('备份生成', !!backup && await exists(join(backup, 'SKILL.md')) && await exists(join(backup, 'references', 'a.md')), backup ?? 'null')

// 7. assertKnownSkillDir 拒绝目录外的路径
let outside = false
try { await mod.assertKnownSkillDir('/etc/passwd', main, []) } catch { outside = true }
check('目录外路径被拒绝', outside)
let inside = true
try { await mod.assertKnownSkillDir(dir1, main, []) } catch { inside = false }
check('主副本内的路径通过', inside)

// 8. 危险路径：下载里的 ../ 和绝对路径不能写出去
const bad = ['../escape.md', '/abs.md', 'a/../../b.md', 'a\\b.md']
let allRejected = true
for (const p of bad) { try { mod.assertRelativePath(p); allRejected = false } catch { /* ok */ } }
check('危险相对路径全部被拒绝', allRejected)

console.log(out.join('\n'))
console.log(out.some(l => l.startsWith('FAIL')) ? '\nRESULT: FAIL' : '\nRESULT: ALL PASS')
process.exit(out.some(l => l.startsWith('FAIL')) ? 1 : 0)
