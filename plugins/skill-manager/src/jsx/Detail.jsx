/**
 * Detail —— 详情页。左边原文右边译文，逐块等高、同步滚动；底部是文件抽屉。
 * 两种入口：从发现页进来（entry，未安装，可能还没下载）和从已安装页进来（skill，本地有文件）。
 * 翻译结果按块和原文一一对应，两栏用同一个渲染器，格式才能一致。
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { pkIcon } from '@enest/plugin-kit/icons'
import { backend } from '../js/backend.js'
import { fileKind, fmtSize, renderMarkdown } from '../js/markdown.js'
import { logError } from '@enest/plugin-kit/log'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { Segmented } from '../ui/index.jsx'

const SOURCE = 'skill-manager'
const icon = name => <span aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon(name) }} />
const SOURCE_LABEL = { modelscope: '魔搭', skillhub: 'SkillHub', skillssh: 'skills.sh', clawhub: 'ClawHub' }
const KIND_ICON = { markdown: 'file', code: 'code', image: 'image', text: 'file', binary: 'lock' }
const OPENABLE = new Set(['markdown', 'code', 'text', 'image'])

/** 递归展开的文件树节点渲染。 */
export function TreeNode({ node, depth, onPick, filesOpen, toggle }) {
  const pad = { paddingLeft: `calc(var(--sp-4) + ${depth * 16}px)` }
  if (node.kind === 'dir') {
    const open = filesOpen.has(node.path)
    return (
      <>
        <button type="button" className="sm-ft-row" style={pad} aria-expanded={open} onClick={() => toggle(node.path)}>
          <span className={`sm-chev${open ? ' sm-chev-open' : ''}`}>{icon('chevronRight')}</span>{icon(open ? 'folderOpen' : 'folder')}<span className="sm-ft-name">{node.name}/</span><span className="sm-ft-meta">{node.children?.length ?? 0} 项</span>
        </button>
        {open && node.children?.map(c => <TreeNode key={c.path} node={c} depth={depth + 1} onPick={onPick} filesOpen={filesOpen} toggle={toggle} />)}
      </>
    )
  }
  const kind = fileKind(node.name)
  const openable = OPENABLE.has(kind)
  return (
    <button type="button" className="sm-ft-row" style={pad} disabled={!openable} onClick={() => onPick(node.path)} title={openable ? '' : '这个文件不能预览'}>
      <span className="sm-chev" />{icon(KIND_ICON[kind])}<span className="sm-ft-name">{node.name}</span><span className="sm-ft-meta">{fmtSize(node.size ?? 0)}{openable ? '' : ` · 不可预览`}</span>
    </button>
  )
}

export function Detail({ entry, skill, data, onBack, onEdit, onInstall, onSettings, onChanged, running, favorite, toggleFav, notify }) {
  const [doc, setDoc] = useState(null)            // { text } 原文
  const [blocks, setBlocks] = useState(null)      // 翻译结果 [{ kind, original, translated, failed }]
  const [translating, setTranslating] = useState(false)
  const [single, setSingle] = useState(false)     // 只看原文
  const [compact, setCompact] = useState(() => window.innerWidth < 640)
  const [reading, setReading] = useState('original')
  const [readFailed, setReadFailed] = useState(false)
  const [tree, setTree] = useState(null)
  const [filesOpen, setFilesOpen] = useState(() => new Set(['references', 'scripts']))
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [updating, setUpdating] = useState(false)
  const [revision, setRevision] = useState(0)
  const leftRef = useRef(null)
  const rightRef = useRef(null)
  const lock = useRef(null)

  const installed = !!skill
  const canCompare = installed && data?.settings?.translate && (translating || blocks)
  const showOriginal = !compact || !canCompare || reading === 'original'
  const showTranslation = canCompare && (compact ? reading === 'translated' : !single)
  const dir = skill?.path ?? null
  const name = skill?.name ?? entry?.name ?? ''
  const desc = skill?.meta?.description ?? entry?.descriptionZh ?? entry?.description ?? ''

  // 读 SKILL.md。已安装的从本地读；未安装的只显示来源和说明，正文要先安装才有
  useEffect(() => {
    let alive = true
    setDoc(null); setBlocks(null); setTree(null); setReadFailed(false)
    if (!installed) return
    void (async () => {
      try {
        const r = await backend.skillRead(dir, 'SKILL.md')
        if (alive) setDoc({ text: r.text })
        backend.skillTree(dir).then(t => { if (alive) setTree(t) }).catch(() => {})
      } catch (e) {
        if (alive) setReadFailed(true)
        logError(SOURCE, `读取 SKILL.md 失败：${e?.message ?? e}`)
      }
    })()
    return () => { alive = false }
  }, [dir, installed, revision])

  // 翻译：设置里开着才翻
  useEffect(() => {
    if (!doc || !data?.settings?.translate || !installed) { setTranslating(false); setBlocks(null); return }
    let alive = true
    setTranslating(true)
    void backend.translate(dir).then(r => { if (alive) setBlocks(r.blocks) }).catch(e => {
      logError(SOURCE, `翻译失败：${e?.message ?? e}`)
      notify(pluginErrorMessage(e, '技能文档翻译失败，请稍后重试。'))
    }).finally(() => { if (alive) setTranslating(false) })
    return () => { alive = false }
  }, [doc, data?.settings?.translate, installed])

  // 逐块等高 + 同步滚动。译文陆续到达时重算；窗口尺寸变了也重算。
  // 高度要量带小数的真实值：offsetHeight 会取整，79.19 取成 79，另一边按 79 设就矮 0.19，后面每一块都跟着错开。
  const equalize = () => {
    const L = leftRef.current, R = rightRef.current
    if (!L || !R) return
    const lb = [...L.querySelectorAll('[data-b]')], rb = [...R.querySelectorAll('[data-b]')]
    const height = el => el.getBoundingClientRect().height
    lb.forEach((a, i) => {
      const b = rb[i]; if (!b) return
      a.style.minHeight = ''; b.style.minHeight = ''
      const ha = height(a), hb = height(b), h = Math.ceil(Math.max(ha, hb))
      // 取整后的最小高度盖住两边，两边实际高度相同，虚线按取整前相差超过 1 像素才算短
      a.style.minHeight = `${h}px`; b.style.minHeight = `${h}px`
      // 失败块自己有黄条和说明框，不再画「这边短」的线，免得两条虚线挤在一起
      a.classList.toggle('sm-shorter', hb - ha > 1 && !a.classList.contains('sm-block-failed'))
      b.classList.toggle('sm-shorter', ha - hb > 1 && !b.classList.contains('sm-block-failed'))
    })
  }
  useLayoutEffect(() => {
    const resize = () => {
      setCompact(window.innerWidth < 640)
      if (leftRef.current && !rightRef.current) {
        for (const block of leftRef.current.querySelectorAll('[data-b]')) {
          block.style.minHeight = ''
          block.classList.remove('sm-shorter')
        }
      } else equalize()
    }
    resize()
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [blocks, doc, showOriginal, showTranslation])

  const sync = from => {
    if (lock.current && lock.current !== from) return
    const to = from === leftRef.current ? rightRef.current : leftRef.current
    if (!to) return
    lock.current = from
    to.style.scrollBehavior = 'auto'
    to.scrollTop = from.scrollTop
    requestAnimationFrame(() => { to.style.scrollBehavior = ''; lock.current = null })
  }

  const rendered = useMemo(() => {
    if (!doc) return null
    // 有翻译结果就按块渲染，两边一一对应；没有就整篇渲染
    if (blocks) return blocks.map((b, i) => (
      <div data-b={i} key={i} className={`${b.failed ? 'sm-block-failed' : ''}`}>
        <div className="sm-doc" dangerouslySetInnerHTML={{ __html: renderMarkdown(b.original) }} />
        {b.failed && <button type="button" className="sm-retry" onClick={() => void backend.translate(dir).then(r => setBlocks(r.blocks)).catch(() => {})}>{icon('warn')}翻译失败，点此重试</button>}
      </div>
    ))
    return <div className="sm-doc" dangerouslySetInnerHTML={{ __html: renderMarkdown(doc.text) }} />
  }, [doc, blocks])

  const renderedRight = useMemo(() => {
    if (!doc || !blocks) return null
    return blocks.map((b, i) => (
      <div data-b={i} key={i} className={b.failed ? 'sm-block-failed' : ''}>
        {b.failed
          ? <div className="pk-empty-state is-compact"><span>这一段没有译出来</span></div>
          : <div className="sm-doc" dangerouslySetInnerHTML={{ __html: renderMarkdown(b.translated) }} />}
      </div>
    ))
  }, [doc, blocks])

  const toggleDir = p => setFilesOpen(prev => { const n = new Set(prev); n.has(p) ? n.delete(p) : n.add(p); return n })

  const author = entry?.clawhub?.ownerHandle || entry?.repo?.owner || entry?.author
  const canUpdate = !skill?.isLink && skill?.origin?.repo && skill?.origin?.source !== 'skillssh' && dir === data?.settings?.mainPath + '/' + skill?.dir
  const update = async () => {
    setUpdating(true)
    try {
      const result = await backend.update({ dir })
      if (!result?.ok) return
      setRevision(previous => previous + 1)
      void onChanged()
      notify('已更新，原文件已备份')
    } catch (error) { notify(pluginErrorMessage(error, '技能更新失败，请稍后重试。')) }
    finally { setUpdating(false) }
  }

  return (
    <div className="sm-detail">
      <header className="sm-detail-head">
        <button type="button" className="sm-btn" onClick={onBack} disabled={updating}>返回</button>
        <div className="sm-detail-title">
          <span className="sm-detail-name" title={name}>{name}</span>
          {skill && <span className="sm-detail-sub">已安装 · {data?.tools?.find(t => t.id === skill.toolId)?.name}{skill.meta?.version && ' · v' + skill.meta.version}</span>}
        </div>
        <div className="sm-detail-tools">
          {canCompare && compact && <Segmented value={reading} onChange={setReading} ariaLabel="阅读内容"
            options={[{ value: 'original', label: '原文' }, { value: 'translated', label: '译文' }]} />}
          {canCompare && !compact && <button type="button" className="sm-btn" onClick={() => setSingle(s => !s)}>{single ? '显示对照' : '只看原文'}</button>}
          <button type="button" className="sm-btn" aria-pressed={favorite} onClick={toggleFav}>{favorite ? '取消收藏' : '收藏'}</button>
          {installed && <button type="button" className="sm-btn" onClick={onSettings}>设置</button>}
          {canUpdate && <button type="button" className="sm-btn" disabled={updating} onClick={update}>{updating ? '更新中' : '更新'}</button>}
          {installed
            ? <button type="button" className="sm-btn sm-btn-primary" disabled={updating} onClick={() => onEdit('SKILL.md')}>编辑</button>
            : <button type="button" className="sm-btn sm-btn-primary" onClick={() => onInstall(entry)}>{running ? '本次安装' : '选择安装位置'}</button>}
        </div>
      </header>

      <div className={`sm-split${showOriginal && showTranslation ? '' : ' sm-split-single'}`}>
        {showOriginal && <section className="sm-col">
          {installed && <div className="sm-pane-label">原文</div>}
          <div className="sm-pane" ref={leftRef} onScroll={() => sync(leftRef.current)}>
            {!installed ? (
              <article className="sm-summary">
                <h1>{name}</h1>
                <p>{SOURCE_LABEL[entry?.source] ?? entry.source} · {author ? '作者 ' + author : '来源未提供作者'}{entry?.downloads ? ' · ' + entry.downloads + ' 次安装' : ''}{entry?.category && ' · ' + entry.category}</p>
                <div>{desc}</div>
                <p>安装后可阅读完整文件、编辑内容和对照译文。</p>
              </article>
            ) : readFailed ? <div className="pk-empty-state" role="alert"><span>无法读取技能文件，请检查目录权限后重新打开。</span></div>
              : !doc ? <div className="pk-loading-state" role="status">正在读取…</div> : rendered}
          </div>
        </section>}
        {showTranslation && (
          <section className="sm-col sm-col-trans">
            <div className="sm-pane-label">{translating && renderedRight ? <span className="pk-loading-state is-compact" role="status">正在翻译…</span> : '译文'}</div>
            <div className="sm-pane" ref={rightRef} onScroll={() => sync(rightRef.current)}>
              {renderedRight ?? <div className="pk-loading-state" role="status">正在翻译…</div>}
            </div>
          </section>
        )}
      </div>

      {installed && (
        <div className="sm-files">
          <button type="button" className="sm-files-toggle" aria-expanded={drawerOpen} onClick={() => setDrawerOpen(o => !o)}>
            {icon('folderOpen')}<span>文件</span><span className="sm-n">{tree?.count ?? '…'} 个</span><span className={`sm-chev${drawerOpen ? ' sm-chev-open' : ''}`}>{icon('chevronUp')}</span>
          </button>
          <span className="sm-mono">SKILL.md</span>
          {drawerOpen && !updating && (
            <div className="sm-files-tree">
              {tree?.tree?.map(n => <TreeNode key={n.path} node={n} depth={0} filesOpen={filesOpen} toggle={toggleDir} onPick={p => onEdit(p)} />)}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
