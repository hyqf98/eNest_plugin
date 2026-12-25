// 翻译切块 + 保存逻辑的验证。切块不联网；翻译联网部分只在 PROBE_NETWORK=1 时跑。
import { lstat, mkdir, readFile, writeFile, utimes } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const mod = await import(pathToFileURL(process.env.PROBE_MOD).href)
const out = []
const check = (name, ok, detail = '') => { out.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`) }

/* ---- 切块：一份典型的 SKILL.md ---- */
const md = `---
name: demo
description: 测试
---

# Title

First paragraph.

- item one
- item two

## Section

| a | b |
|---|---|
| 1 | 2 |

\`\`\`js
console.log(1)
\`\`\`

> quote line

Last para.
`
const blocks = mod.splitBlocks(md)
const kinds = blocks.map(b => b.kind)
check('信息头单独一块且不翻', kinds[0] === 'frontmatter' && blocks[0].translatable === false, kinds.join(','))
check('代码块单独一块且不翻', kinds.includes('code') && blocks.find(b => b.kind === 'code').translatable === false && blocks.find(b => b.kind === 'code').text.includes('console.log'))
check('标题、段落、列表、表格、引用各自成块', ['heading', 'paragraph', 'list', 'table', 'quote'].every(k => kinds.includes(k)), kinds.join(','))
check('列表两项在一个块里', blocks.find(b => b.kind === 'list').text.split('\n').length === 2)
check('表格含分隔行', blocks.find(b => b.kind === 'table').text.includes('|---|'))
// 拼回去应等于原文（去掉切块时吞掉的空行）
const rejoined = blocks.map(b => b.text).join('\n\n') + '\n'
check('切块没有丢内容', rejoed(md) === rejoed(rejoined), `${md.length} vs ${rejoined.length}`)
function rejoed(s) { return s.split('\n').filter(l => l.trim()).join('\n') }

/* ---- 空的、只有信息头的、没有信息头的 ---- */
check('空文本切出 0 块', mod.splitBlocks('').length === 0)
check('只有信息头', mod.splitBlocks('---\nname: x\n---\n').length === 1)
check('无信息头直接正文', mod.splitBlocks('# Hi\n\ntext')[0].kind === 'heading')

/* ---- 保存：STALE 检测、路径越界、临时文件改名 ---- */
const home = process.env.PROBE_HOME
if (home) { await (async () => {
  const skill = join(home, '.agents', 'skills', 'demo-skill')
  await mkdir(join(skill, 'references'), { recursive: true })
  await writeFile(join(skill, 'SKILL.md'), 'v1\n')
  const opened = await mod.readForEdit(skill, 'SKILL.md')
  // 正常保存：带回打开时的内容指纹
  const r1 = await mod.writeSkillFile(skill, 'SKILL.md', 'v2\n', opened.hash)
  check('保存成功并返回新指纹', r1.hash && (await readFile(join(skill, 'SKILL.md'), 'utf8')) === 'v2\n')
  // 打开后被外面改了：用旧 mtime 保存必须 STALE
  await writeFile(join(skill, 'SKILL.md'), 'outside\n')
  let stale = false
  try { await mod.writeSkillFile(skill, 'SKILL.md', 'mine\n', r1.hash) } catch (e) { stale = e.code === 'STALE' }
  check('被外面改过后保存被拒（STALE）', stale && (await readFile(join(skill, 'SKILL.md'), 'utf8')) === 'outside\n')
  // 用正确的 mtime 就能保存
  const reopened = await mod.readForEdit(skill, 'SKILL.md')
  await mod.writeSkillFile(skill, 'SKILL.md', 'mine2\n', reopened.hash)
  check('刷新 mtime 后能保存', (await readFile(join(skill, 'SKILL.md'), 'utf8')) === 'mine2\n')
  // 新建文件（不传 mtime）
  await mod.writeSkillFile(skill, 'references/new.md', '# new\n', undefined)
  check('新建子目录里的文件', (await readFile(join(skill, 'references', 'new.md'), 'utf8')) === '# new\n')
  // 越界
  let blocked = false
  try { await mod.writeSkillFile(skill, '../escape.md', 'x', undefined) } catch { blocked = true }
  check('越界路径被拒绝', blocked)
  // 二进制不可编辑
  let bin = false
  try { await mod.writeSkillFile(skill, 'x.pyc', 'x', undefined) } catch (e) { bin = /二进制/.test(e.message) }
  check('二进制扩展名不可写', bin)
  // 临时文件没留下
  const { readdir } = await import('node:fs/promises')
  const leftovers = (await readdir(skill)).filter(x => x.includes('.save-'))
  check('没有残留临时文件', leftovers.length === 0)
})() }

/* ---- 真实翻译（可选，联网） ----
 * 2026-12-23 本机实测：谷歌免费接口 302 跳验证码页；MyMemory 每日额度极小，用完后把警告当译文返回，
 * 偶尔还返回别的语言。所以这里验证的不是「翻出中文」，而是「免费接口返回垃圾时全部被拦下：
 * 块标失败、译文等于原文、不出现非中文垃圾、列表不被压成一行」。 */
if (process.env.PROBE_NETWORK === '1') {
  try {
    const src = '# Hello\n\nThis is a test paragraph.\n\n- one\n- two'
    const r = await mod.translateMarkdown(src, { engine: 'free', targetLang: 'zh-CN' })
    const texts = r.translated.map(b => b.text)
    const garbage = /MYMEMORY WARNING|[\u0900-\u097F]|<html/i.test(texts.join(''))
    const translatable = r.translated.filter(b => b.translatable).length
    // 能翻的翻、不能翻的标失败。要保证的是：没有垃圾上屏，标失败的块译文等于原文，多行块没被压行
    const failedKeepOriginal = r.failed.every(i => texts[i] === src.split('\n\n')[i === 0 ? 0 : i === 1 ? 1 : 2])
    const listBlock = r.translated[2]
    const listOk = listBlock.text === '- one\n- two' || r.failed.includes(2)
    const ok = !garbage && listOk && failedKeepOriginal && r.failed.length <= translatable && texts.some(t => /[\u4e00-\u9fff]/.test(t)) === (r.failed.length < translatable)
    check('免费接口不可信时：无垃圾上屏，失败块译文等于原文，多行块不被压行', ok, `失败 ${r.failed.length}/${translatable}；${texts.join(' / ').slice(0, 70)}`)
  } catch (e) { check('免费接口翻译', false, e.message) }
}

console.log(out.join('\n'))
console.log(out.some(l => l.startsWith('FAIL')) ? '\nRESULT: FAIL' : '\nRESULT: ALL PASS')
process.exit(out.some(l => l.startsWith('FAIL')) ? 1 : 0)
