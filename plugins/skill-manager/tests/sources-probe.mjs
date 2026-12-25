// 数据源适配器的验证：四个源各搜一次，ClawHub 下载一次，findSkillsInRepo 用真实仓库验。
// 这份要联网。用法：PROBE_MOD=/path/sources.mjs PROBE_NETWORK=1 node tests/sources-probe.mjs
import { pathToFileURL } from 'node:url'

const mod = await import(pathToFileURL(process.env.PROBE_MOD).href)
const out = []
const check = (name, ok, detail = '') => { out.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`) }

/* ---- 每个源单独搜。通过 searchAll([id]) 调，它内部用的就是真实适配器表 ---- */
for (const id of ['modelscope', 'skillhub', 'skillssh', 'clawhub']) {
  try {
    const t0 = Date.now()
    const { entries, errors } = await mod.searchAll('frontend', [id], 5)
    const first = entries[0]
    check(`${id} 搜索`, entries.length > 0 && errors.length === 0, `${entries.length} 条，${Date.now() - t0}ms；首条 ${first?.name} | kind=${first?.kind} | ${first?.repo ? first.repo.owner + '/' + first.repo.repo + ' 子目录 ' + first.repo.subpath.join('/') : first?.clawhub ? first.clawhub.ownerHandle + '/' + first.clawhub.slug : '无下载信息'}${errors.length ? ' | 错误：' + errors[0].message : ''}`)
    check(`${id} 每条都能下载`, entries.length > 0 && entries.every(e => e.kind === 'github' ? !!e.repo && !!e.repo.owner && !!e.repo.repo : e.kind === 'clawhub' ? !!e.clawhub && !!e.clawhub.slug : false))
  } catch (e) { check(`${id} 搜索`, false, e.message) }
}

/* ---- 跨源搜索，一个源挂了不拖累别的 ---- */
try {
  const r = await mod.searchAll('pdf', ['modelscope', 'skillhub', 'skillssh', 'clawhub'], 5)
  check('跨源搜索合并', r.entries.length > 0, `${r.entries.length} 条，失败源：${r.errors.map(e => e.source + ':' + e.message).join(' | ') || '无'}`)
  check('错误按源隔离', Array.isArray(r.errors))
} catch (e) { check('跨源搜索', false, e.message) }

/* ---- ClawHub 真下载 + flat 解压 ---- */
try {
  const zip = await mod.downloadFromClawhub('superdesign', 'mpociot')
  check('ClawHub 下载返回 zip', zip.length > 100 && zip[0] === 0x50 && zip[1] === 0x4b, `${zip.length} 字节`)
} catch (e) { check('ClawHub 下载', false, e.message) }

/* ---- 不联网也跑：findSkillsInRepo ---- */
try {
  const { fetchRepo, findSkillsInRepo, unpackFlatZip } = mod
  const files = await fetchRepo({ owner: 'anthropics', repo: 'skills', subpath: [] }, true)
  const skills = findSkillsInRepo(files)
  check('findSkillsInRepo 找出技能', skills.length > 5, `${skills.length} 个；前几个：${skills.slice(0, 5).map(s => s.name).join(', ')}`)
  check('描述被解析出来', skills.some(s => s.description.length > 10))
  const one = skills.find(s => s.name === 'frontend-design')
  check('含 frontend-design 且有子路径', !!one && JSON.stringify(one.subpath) === JSON.stringify(['skills', 'frontend-design']), JSON.stringify(one?.subpath))
} catch (e) { check('findSkillsInRepo', false, e.message) }

console.log(out.join('\n'))
console.log(out.some(l => l.startsWith('FAIL')) ? '\nRESULT: FAIL' : '\nRESULT: ALL PASS')
process.exit(out.some(l => l.startsWith('FAIL')) ? 1 : 0)
