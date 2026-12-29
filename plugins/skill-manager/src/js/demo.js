/**
 * demo.js —— 演示数据。后端不可用时（截图环境、浏览器直接打开）用它，界面不会空白。
 * 数据和可交互原型里的假数据保持一致。
 */

const tools = [
  { id: 'agents', name: '通用目录', path: '~/.agents/skills', present: true, custom: false },
  { id: 'claude', name: 'Claude Code', path: '~/.claude/skills', present: true, custom: false },
  { id: 'codex', name: 'Codex', path: '~/.codex/skills', present: true, custom: false },
  { id: 'gemini', name: 'Gemini CLI', path: '~/.gemini/skills', present: false, custom: false },
  { id: 'cursor', name: 'Cursor', path: '~/.cursor/skills', present: false, custom: false },
  { id: 'opencode', name: 'OpenCode', path: '~/.config/opencode/skills', present: false, custom: false },
  { id: 'trae', name: 'Trae', path: '~/.trae-cn/skills', present: true, custom: false },
  { id: 'qoder', name: 'Qoder', path: '~/.qoder-cn/skills', present: true, custom: false },
  { id: 'codebuddy', name: 'CodeBuddy', path: '~/.codebuddy/skills', present: false, custom: false },
  { id: 'lingma', name: '灵码', path: '~/.lingma/skills', present: false, custom: false },
  { id: 'kimi', name: 'Kimi Code', path: '~/.kimi/skills', present: false, custom: false },
  { id: 'antigravity', name: 'Antigravity', path: '~/.gemini/config/skills', present: false, custom: false, copyOnly: true },
]

const settings = {
  unify: true, mainPath: '/Users/demo/.agents/skills', customTools: [], lastTools: null,
  translate: true, targetLang: 'zh-CN', translateEngine: 'free', llmEndpoint: '', llmSecretRef: '',
  sources: { modelscope: true, skillhub: true, skillssh: true, clawhub: false }, githubMirror: true, customRepos: [], autoUpdate: true,
}

const meta = (name, description) => ({ name, description, extra: {} })
const skills = [
  { dir: 'product-skills', name: 'product-skills', toolId: 'agents', path: '/Users/demo/.agents/skills/product-skills', isLink: false, linkTarget: null, linkBroken: false, meta: meta('product-skills', '产品设计、竞品调研、功能构思、技术选型与界面设计。'), invalid: false, fileCount: 14, totalBytes: 48210 },
  { dir: 'hosts-manager', name: 'hosts-manager', toolId: 'trae', path: '/Users/demo/.trae-cn/skills/hosts-manager', isLink: true, linkTarget: '../../.agents/skills/hosts-manager', linkBroken: false, meta: meta('hosts-manager', '创建多套环境，一键切换系统 hosts 文件。'), invalid: false, fileCount: 6, totalBytes: 12040 },
  { dir: 'foo.trae', name: 'foo', toolId: 'trae', path: '/Users/demo/.trae-cn/skills/foo.trae', isLink: false, linkTarget: null, linkBroken: false, meta: meta('foo', '同一个技能在 Trae 里单独装过一份。'), invalid: false, fileCount: 2, totalBytes: 3100 },
  { dir: 'foo', name: 'foo', toolId: 'agents', path: '/Users/demo/.agents/skills/foo', isLink: false, linkTarget: null, linkBroken: false, meta: meta('foo', '同一个技能在 Trae 里单独装过一份。'), invalid: false, fileCount: 2, totalBytes: 3100 },
  { dir: 'grilling', name: 'grilling', toolId: 'claude', path: '/Users/demo/.claude/skills/grilling', isLink: true, linkTarget: '/Users/demo/.agents/skills/grilling', linkBroken: false, meta: meta('grilling', '逐项访谈理清目标、决策依赖、风险与验收条件。'), invalid: false, fileCount: 3, totalBytes: 8920 },
  { dir: 'broken-link', name: 'broken-link', toolId: 'codex', path: '/Users/demo/.codex/skills/broken-link', isLink: true, linkTarget: '/Users/demo/.agents/skills/removed', linkBroken: true, meta: null, invalid: true, fileCount: 0, totalBytes: 0 },
]

const tree = [
  { name: 'SKILL.md', path: 'SKILL.md', kind: 'file', size: 8132 },
  { name: 'references', path: 'references', kind: 'dir', children: [
    { name: '01-flow.md', path: 'references/01-flow.md', kind: 'file', size: 6240 },
    { name: '04-sheet.md', path: 'references/04-sheet.md', kind: 'file', size: 3108 },
  ] },
  { name: 'scripts', path: 'scripts', kind: 'dir', children: [
    { name: 'setup.sh', path: 'scripts/setup.sh', kind: 'file', size: 980 },
    { name: 'run.py', path: 'scripts/run.py', kind: 'file', size: 3120 },
    { name: 'helper.pyc', path: 'scripts/helper.pyc', kind: 'file', size: 2048 },
  ] },
  { name: 'LICENSE', path: 'LICENSE', kind: 'file', size: 1060 },
]

/** 演示用的内容指纹：真实后端算 sha256，这里只要能区分「改没改」就行。 */
const fakeHash = text => `demo-${text.length}-${[...text].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7)}`

// 一份英文技能的正文，和真实用法一致：原文英文、译文中文
export const DEMO_DOC = `---
name: product-skills
description: Product design, competitor research, feature planning, technology selection and UI design.
---

# product-skills

Design from scratch through layered interviews: feature research and choice, overall layout, then each area in detail.

## When to use

1. Designing a new feature from scratch
2. Reviewing an existing interface
3. Comparing competing products

## Reference files

- \`references/01-flow.md\`: interview flow
- \`references/04-sheet.md\`: feature checklist
`

// 译文按后端 splitBlocks 的切法逐块给出：原文、译文、类型都写在这里。块数必须和正文一致，
// 由 tests/demo-blocks-probe.mjs 拿后端的 splitBlocks 对照。全部成功：失败后的重试入口由交互检查单独验
const DEMO_BLOCKS = [
  { kind: 'frontmatter', original: '---\nname: product-skills\ndescription: Product design, competitor research, feature planning, technology selection and UI design.\n---', translated: '---\nname: product-skills\ndescription: 产品设计、竞品调研、功能构思、技术选型与界面设计。\n---' },
  { kind: 'heading', original: '# product-skills', translated: '# 产品设计技能' },
  { kind: 'paragraph', original: 'Design from scratch through layered interviews: feature research and choice, overall layout, then each area in detail.', translated: '从零设计走分层递归访谈：功能调研与逐项选择 → 总体布局与功能落点 → 逐功能区细节。' },
  { kind: 'heading', original: '## When to use', translated: '## 什么时候用' },
  { kind: 'list', original: '1. Designing a new feature from scratch\n2. Reviewing an existing interface\n3. Comparing competing products', translated: '1. 从零设计一个新功能\n2. 评审已有界面\n3. 做竞品对比' },
  { kind: 'heading', original: '## Reference files', translated: '## 参考文件' },
  { kind: 'list', original: '- `references/01-flow.md`: interview flow\n- `references/04-sheet.md`: feature checklist', translated: '- `references/01-flow.md`：访谈流程\n- `references/04-sheet.md`：功能清单' },
]

const demoText = path => {
  if (path === 'LICENSE') return 'MIT License\n\nCopyright (c) 2026\n\nPermission is hereby granted, free of charge, to any person obtaining a copy of this software.\n'
  if (path === 'scripts/setup.sh') return '#!/bin/sh\nset -e\nnpm install\nnpm run build\n'
  if (path === 'scripts/run.py') return 'import sys\n\n\ndef main() -> int:\n    print("hello")\n    return 0\n\n\nif __name__ == "__main__":\n    sys.exit(main())\n'
  return DEMO_DOC
}

const drafts = new Map()
const readDraft = (dir, path) => drafts.get(dir + '/' + path) ?? demoText(path)

export const demo = {
  'settings.get': () => settings,
  'settings.patch': patch => Object.assign(settings, patch),
  'installed.scan': () => ({ home: '/Users/demo', settings, tools, skills, errors: [] }),
  'skill.tree': () => ({ tree, count: 7 }),
  // 读取和保存：真实后端收 { dir, path, ... } 对象、返回带 path，这里照同样的形状给
  'skill.read': ({ dir, path = '' } = {}) => ({ path, text: readDraft(dir, path), size: readDraft(dir, path).length, truncated: false }),
  'skill.readForEdit': ({ dir, path = '' } = {}) => {
    const binary = path.endsWith('.pyc')
    const text = binary ? '' : readDraft(dir, path)
    const kind = binary ? 'binary' : /\.(sh|py)$/.test(path) ? 'code' : 'markdown'
    return { path, text, size: text.length, mtime: Date.now(), hash: fakeHash(text), kind, editable: !binary, truncated: false }
  },
  // 演示里改了只记在内存里，不落盘
  'skill.save': ({ dir, path, text, hash }) => {
    const latest = demo['skill.readForEdit']({ dir, path })
    if (latest.hash !== hash) return { ok: false, stale: true, latest }
    drafts.set(dir + '/' + path, text)
    return { ok: true, path, hash: fakeHash(text), size: text.length }
  },
  // 翻译：原文按块切开、左右一一对应。形状和后端 translate() 的返回一致
  // window.__demoTranslateFail 填块序号数组，这些块就当翻译失败返回，用来检查失败后的重试入口。不填全部成功
  'skill.translate': ({ dir }) => {
    if (drafts.has(dir + '/SKILL.md')) return { failed: 0, blocks: null }
    const fail = new Set(globalThis.__demoTranslateFail ?? [])
    const blocks = DEMO_BLOCKS.map((b, i) => ({ kind: b.kind, translatable: b.kind !== 'frontmatter', original: b.original, translated: fail.has(i) ? '' : b.translated, failed: fail.has(i) }))
    return { failed: fail.size, blocks }
  },
  // 搜索：没关键词给热门。product-skills 和演示的已安装列表同名，用来验卡片上的已安装角标
  'discover.search': ({ query = '', limit = 20 } = {}) => {
    const all = [
      { id: 'm1', source: 'modelscope', name: 'product-skills', kind: 'github', description: 'Product design, research and UI.', descriptionZh: '产品设计、竞品调研、功能构思、技术选型与界面设计。', category: '设计', downloads: 12840, repo: { owner: 'demo', repo: 'product-skills', subpath: 'skills/product-skills', branch: 'main' } },
      { id: 's1', source: 'skillssh', name: 'grilling', kind: 'github', description: 'Interview me until the requirements are clear.', descriptionZh: '逐项访谈理清目标、决策依赖、风险与验收条件。', downloads: 5210, repo: { owner: 'demo', repo: 'grilling', subpath: '', branch: 'main' } },
      { id: 'h1', source: 'skillhub', name: 'hosts-manager', kind: 'github', description: 'Switch hosts files per environment.', descriptionZh: '创建多套环境，一键切换系统 hosts 文件。', downloads: 930, repo: { owner: 'demo', repo: 'hosts-manager', subpath: '', branch: 'main' } },
      { id: 'c1', source: 'clawhub', name: 'pdf-report', kind: 'clawhub', description: 'Build PDF reports from markdown.', descriptionZh: '把 Markdown 排成 PDF 报告。', downloads: 3100, clawhub: { slug: 'pdf-report', ownerHandle: 'demo' } },
    ]
    const q = String(query).trim().toLowerCase()
    // 和真实后端一致：按下载量降序，没下载数的排后面；limit 是每个源的上限，这里数据少不生效
    const list = (q ? all.filter(e => (e.name + e.description + e.descriptionZh).toLowerCase().includes(q)) : all).sort((a, b) => (b.downloads ?? -1) - (a.downloads ?? -1))
    return { entries: list, errors: [] }
  },
  // 从链接安装：演示地址不合法时和真实后端一样报错，合法就列两条技能
  'discover.listRepo': url => {
    // 真实后端收字符串，长度上限 2048
    if (typeof url !== 'string') throw new Error('地址不合法')
    if (!/^https?:\/\/(www\.)?github\.com\/[^/]+\/[^/]+/.test(String(url))) throw new Error('只支持 GitHub 仓库地址')
    return {
      repo: { owner: 'demo', repo: 'repo', ref: 'main', subpath: [] },
      skills: [
        { name: 'pdf-report', subpath: ['skills', 'pdf-report'], description: '把 Markdown 排成 PDF 报告。' },
        { name: '', subpath: [], description: '' },
      ],
    }
  },
}
