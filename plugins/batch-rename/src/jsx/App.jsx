/** 批量重命名：先选择文件或追加规则，再核对改名前后名称。文件操作只提交宿主授权的句柄。 */
import { useCallback, useEffect, useRef, useState } from 'react'
import * as React from 'react'
import * as UI from '../ui/index.jsx'
import { createToolSettings } from '@enest/plugin-kit/tool-settings'
import '@enest/plugin-kit/tool-settings.css'
import { pkIcon } from '@enest/plugin-kit/icons'
import { startActivity } from '@enest/plugin-kit/activity'
import { logWarn, errorText } from '@enest/plugin-kit/log'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { applyRules, hasBlocked } from '../js/core.mjs'

const api = window.enest || window.zapi
const { SettingsFrame, SettingsGroup, SettingsSwitch, usePreferences } = createToolSettings(React, UI)
const DEFAULT_VIEW = { wrapNames: false }

/** 释放离开队列的授权。成功改名的句柄先留给撤销，宿主每批最多释放 100 个。 */
async function releaseHandles(ids) {
  if (!api?.localFiles?.release) return
  for (let index = 0; index < ids.length; index += 100) {
    try { await api.localFiles.release(ids.slice(index, index + 100)) }
    catch { return } // 关闭实例时宿主统一回收。
  }
}

const fmtBytes = (n) => {
  if (n < 1024) return `${n} B`
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`
  return `${(n / 1024 ** 3).toFixed(2)} GB`
}
// 公共前缀 / 后缀长度：diff 高亮用（只在两侧同展布时稳定）
const commonPrefix = (a, b) => {
  let i = 0
  const n = Math.min(a.length, b.length)
  while (i < n && a[i] === b[i]) i++
  return i
}
const commonSuffix = (a, b) => {
  let i = 0
  const n = Math.min(a.length, b.length) - commonPrefix(a, b)
  while (i < n && a[a.length - 1 - i] === b[b.length - 1 - i]) i++
  return i
}

const RULE_LABEL = {
  replace: '查找替换', number: '连续编号', date: '添加日期', case: '大小写',
  insert: '插入', remove: '删除', ext: '扩展名',
}
// 模板只追加一条可编辑的规则。卡片示例和用户的预览共用同一套规则引擎。
const TEMPLATES = [
  { label: '连续编号', options: { type: 'number' } },
  { label: '添加日期', options: { type: 'date', source: 'now', position: 'prefix' } },
  { label: '空格转下划线', options: { type: 'replace', find: ' ', replaceWith: '_' } },
  { label: '转为小写', options: { type: 'case', mode: 'lower' } },
]
const sampleName = 'My File.pdf'

function ruleSummary(rule) {
  switch (rule.type) {
    case 'replace': return rule.find ? `“${rule.find}” → “${rule.replaceWith || ''}”` : '填写查找内容'
    case 'number': return `从 ${rule.start} 开始 · ${rule.width} 位`
    case 'date': return rule.pattern || 'YYYYMMDD'
    case 'case': return { upper: '大写', lower: '小写', title: '首字母大写' }[rule.mode]
    case 'insert': return rule.text || '填写内容'
    case 'remove': return `删除 ${rule.length} 个字符`
    case 'ext': return rule.ext || '去掉扩展名'
    default: return ''
  }
}

function ruleTemplate(type) {
  switch (type) {
    case 'replace': return { type, enabled: true, find: '', replaceWith: '', caseSensitive: false, regex: false }
    case 'number': return { type, enabled: true, start: 1, step: 1, width: 2, position: 'prefix', separator: '_', keepBase: true }
    case 'date': return { type, enabled: true, source: 'mtime', pattern: 'YYYYMMDD', position: 'suffix', separator: '_' }
    case 'case': return { type, enabled: true, mode: 'upper' }
    case 'insert': return { type, enabled: true, text: '', position: 'head', at: 0 }
    case 'remove': return { type, enabled: true, position: 'start', start: 0, length: 1 }
    case 'ext': return { type, enabled: true, ext: '' }
    default: return null
  }
}

/* —— 预览名 diff 高亮（等价原 renderName：公共前后缀淡化、变化段着色） —— */
function PvName({ name, diff = false, against = '' }) {
  if (!diff || name === against) return <span className="pv-name" title={name}>{name}</span>
  const pre = commonPrefix(against, name)
  const suf = commonSuffix(against, name)
  const midTo = name.length - suf
  return (
    <span className="pv-name pv-new" title={name}>
      {pre > 0 ? <span className="pv-same">{name.slice(0, pre)}</span> : null}
      <span className="pv-diff">{name.slice(pre, midTo)}</span>
      {suf > 0 ? <span className="pv-same">{name.slice(midTo)}</span> : null}
    </span>
  )
}

/** 文件较多时，输入参数只更新编辑器。预览真正换代时再重绘这份列表。 */
const PreviewRows = React.memo(function PreviewRows({ rows, files, locked, onRemove }) {
  return <div id="preview-table" className="preview-table" role="list">
    {rows.map((row, index) => <div key={row.id} className={`pv-row${row.error ? ' blocked' : ''}`} role="listitem" tabIndex={row.error ? -1 : undefined}>
      <PvName name={row.oldName} />
      <span className="pv-arrow" aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon(row.changed ? 'forward' : 'minus', 14) }} />
      <PvName name={row.newName} diff={row.changed && !row.error} against={row.oldName} />
      <span className="preview-size">{fmtBytes(files[index].size)}</span>
      <span className="pv-note">{row.error || (row.changed ? '将改名' : '不变')}</span>
      <UI.Button size="sm" variant="ghost" disabled={locked} onClick={() => onRemove(index)}
        aria-label={`移除 ${row.oldName}`} title="从队列中移除">移除</UI.Button>
    </div>)}
  </div>
})

export function App() {
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [rulesOpen, setRulesOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const [picking, setPicking] = useState(false)
  const pickingRef = useRef(false)
  const previewPrefs = usePreferences('rename.preview.v1', DEFAULT_VIEW, (value) => ({ wrapNames: value.wrapNames === true }))
  const kitRef = useRef(null)
  const appRef = useRef(null)
  const ruleListRef = useRef(null)
  const dialogRef = useRef(null)

  /* 文件、规则与当前预览 */
  const [files, setFiles] = useState([]) // { handleId, name, size, dir }
  const [rules, setRules] = useState([]) // 规则链（core.mjs 结构 + UI 状态）
  const [rows, setRows] = useState([]) // 预览行
  const [status, setStatus] = useState('')
  const [ruleError, setRuleError] = useState('')
  const [expandedRule, setExpandedRule] = useState(null)
  const [runDisabled, setRunDisabled] = useState(true)
  const [previewMeta, setPreviewMeta] = useState('')
  const [undoHidden, setUndoHidden] = useState(true)
  const [confirmSummary, setConfirmSummary] = useState('')
  const [confirmList, setConfirmList] = useState([])

  /* 选择器、拖入与延迟预览共用同一份最新状态。 */
  const rulesRef = useRef(rules)
  rulesRef.current = rules
  const filesRef = useRef(files)
  filesRef.current = files
  const rowsRef = useRef([])
  const dragIdxRef = useRef(-1)
  const previewTimerRef = useRef(0)
  const previewPendingRef = useRef(false)

  // 一次只允许一个选择或拖入请求。用显示路径去重，提交改名时仍只传宿主签发的句柄。
  const addFiles = useCallback(async (dropped) => {
    if (busyRef.current || pickingRef.current) return
    const inputs = dropped ? Array.from(dropped) : null
    if (inputs && !inputs.length) return
    pickingRef.current = true
    setPicking(true)
    try {
      const handles = inputs ? await api.localFiles.fromDrop(inputs)
        : await api.localFiles.pick({ kind: 'file', access: 'read', multiple: true })
      if (!handles?.length) return
      const next = [...filesRef.current]
      const seen = new Set(next.map(file => file.identity))
      const unused = []
      for (const [index, handle] of handles.entries()) {
        const identity = handle.displayPath || handle.id
        if (handle.kind !== 'file' || seen.has(identity)) {
          unused.push(handle.id)
          continue
        }
        seen.add(identity)
        const input = inputs?.[index]
        const mtime = input?.name === handle.name && input.size === handle.size ? input.lastModified : undefined
        const directory = handle.displayPath?.slice(0, -handle.name.length) || '/batch'
        next.push({ identity, handleId: handle.id, name: handle.name, size: handle.size, dir: directory, mtime })
      }
      if (unused.length) {
        const retained = new Set(next.map(file => file.handleId))
        void releaseHandles(unused.filter(id => !retained.has(id)))
      }
      const added = next.length - filesRef.current.length
      setStatusText(added ? `已加入 ${added} 个文件` : '没有可加入的新文件')
      if (!added) return
      filesRef.current = next
      setFiles(next)
      renderPreview(next, rulesRef.current)
    } catch (error) {
      kitRef.current?.toast(error?.message || '添加文件失败', 'error')
    } finally {
      pickingRef.current = false
      setPicking(false)
    }
  }, [])

  const setStatusText = (text) => setStatus(text || '')

  /* 连续输入规则参数时，等待 120 毫秒再重算整批文件。 */
  const renderPreview = useCallback((currentFiles, currentRules) => {
    clearTimeout(previewTimerRef.current)
    previewPendingRef.current = false
    setRuleError('')
    let computed = []
    try {
      computed = applyRules(
        currentFiles.map((f) => ({ id: f.handleId, name: f.name, mtime: f.mtime, dir: f.dir })),
        currentRules.filter((rule) => rule.enabled !== false),
      )
    } catch (err) {
      setRuleError(pluginErrorMessage(err, '重命名规则有误，请检查替换内容。'))
      computed = currentFiles.map((f) => ({ id: f.handleId, oldName: f.name, newName: f.name, changed: false, error: null }))
    }
    rowsRef.current = computed
    setRows(computed)
    if (!currentFiles.length) {
      setPreviewMeta('')
      setRunDisabled(true)
      return
    }
    const blocked = hasBlocked(computed)
    const changed = computed.filter((r) => r.newName !== r.oldName && !r.error).length
    const conflictCount = computed.filter((r) => r.error?.startsWith('冲突')).length
    const invalidCount = computed.filter((r) => r.error && !r.error.startsWith('冲突')).length
    const parts = [`${changed} 个将改名`]
    if (conflictCount) parts.push(`${conflictCount} 个冲突`)
    if (invalidCount) parts.push(`${invalidCount} 个非法名`)
    if (changed > 1000) parts.push('每次最多改名 1000 个文件')
    if (blocked) parts.push('已禁止执行')
    setPreviewMeta(parts.join(' · '))
    setRunDisabled(blocked || changed === 0 || changed > 1000)
  }, [])

  const schedulePreview = useCallback(() => {
    clearTimeout(previewTimerRef.current)
    previewPendingRef.current = true
    setRunDisabled(true)
    previewTimerRef.current = setTimeout(() => renderPreview(filesRef.current, rulesRef.current), 120)
  }, [renderPreview])

  const lastRunRef = useRef(null)
  const activityRef = useRef(null)
  useEffect(() => () => activityRef.current?.end(), [])

  // 批量操作仅上报数量与完成状态。宿主返回每个文件的结果后再结束活动。
  async function renameFiles(items, title) {
    const task = startActivity(title)
    activityRef.current = task
    task.update(null, items.length)
    try {
      const result = await api.fs.renameBatch({ items, confirmed: true })
      task.end(result.failed ? 'error' : 'success')
      return result
    } catch (error) {
      task.end('error')
      throw error
    } finally {
      if (activityRef.current === task) activityRef.current = null
    }
  }

  /* —— 规则参数更新（受控输入直改 rules 数组） —— */
  const updateRule = useCallback(
    (idx, key, value) => {
      if (busyRef.current) return
      const next = rulesRef.current.map((rule, index) => index === idx ? { ...rule, [key]: value } : rule)
      rulesRef.current = next
      setRules(next)
      schedulePreview()
    },
    [schedulePreview],
  )

  /* —— 执行（确认摘要 → renameBatch）—— */
  const run = useCallback(async () => {
    if (busyRef.current || pickingRef.current || previewPendingRef.current || hasBlocked(rowsRef.current)) return
    const items = rowsRef.current
      .filter((r) => r.newName !== r.oldName && !r.error)
      .map((r) => ({ handleId: r.id, newName: r.newName }))
    if (!items.length || items.length > 1000) return
    const dlg = dialogRef.current
    const total = filesRef.current.length
    const skipped = total - items.length
    setConfirmSummary(
      `队列 ${total} 个，将改名 ${items.length} 个` +
        (skipped > 0 ? `，${skipped} 个保持不变` : '') +
        '（仅同目录，不移动）',
    )
    setConfirmList(rowsRef.current.filter(row => row.changed).map(row => row.oldName + ' → ' + row.newName))
    busyRef.current = true
    try {
      // 原生 dialog 会记住上次确认值，按 Esc 退出本轮必须按取消处理。
      dlg.returnValue = 'cancel'
      const choice = await new Promise((resolve) => {
        dlg.addEventListener('close', () => resolve(dlg.returnValue), { once: true })
        dlg.showModal()
      })
      if (choice !== 'ok') return
      setBusy(true)
      setRunDisabled(true)
      const result = await renameFiles(items, '批量重命名')
      // 撤销映射：成功项记录 to → from（句柄在宿主侧已跟随新名）
      const mapping = result.results
        .filter((r) => r.ok)
        .map((r) => ({ handleId: r.handleId, from: r.oldName, to: r.newName }))
      if (mapping.length) {
        const oldMapping = lastRunRef.current
        lastRunRef.current = mapping
        if (oldMapping) void releaseHandles(oldMapping.map(item => item.handleId))
        setUndoHidden(false)
      }
      if (result.failed > 0) {
        kitRef.current?.toast(`完成：成功 ${result.succeeded}，失败 ${result.failed}`, 'warn')
        const failedRows = result.results.filter((r) => !r.ok)
        const reasons = failedRows.map(row => `${row.newName}（${pluginErrorMessage(row.error, '请检查文件名和写入权限。')}）`)
        setStatusText(`失败明细：${reasons.join('；')}`)
      } else {
        kitRef.current?.toast(`已改名 ${result.succeeded} 个文件`, 'success')
        setStatusText('')
      }
      if (mapping.length) await kitRef.current?.save('undoMap', mapping).catch((e) => logWarn('undo', `撤销映射保存失败，重启后无法撤销本次改名：${errorText(e)}`))
      // 成功项移出队列
      const okIds = new Set(result.results.filter((r) => r.ok).map((r) => r.handleId))
      const next = filesRef.current.filter((f) => !okIds.has(f.handleId))
      filesRef.current = next
      setFiles(next)
      renderPreview(next, rulesRef.current)
    } catch (err) {
      kitRef.current?.toast(err?.message || '执行失败', 'error')
      setRunDisabled(false)
    } finally {
      busyRef.current = false
      setBusy(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [renderPreview])

  /* —— 撤销 —— */
  const undo = useCallback(async () => {
    const mapping = lastRunRef.current
    if (!mapping?.length || busyRef.current || pickingRef.current) return
    busyRef.current = true
    setBusy(true)
    const items = mapping.map((m) => ({ handleId: m.handleId, newName: m.from }))
    try {
      const result = await renameFiles(items, '撤销重命名')
      const undone = result.results.filter((r) => r.ok).length
      kitRef.current?.toast(
        undone === items.length ? `已撤销 ${undone} 个` : `撤销 ${undone}/${items.length}（其余文件已变化）`,
        undone === items.length ? 'success' : 'warn',
      )
      const completed = new Set(result.results.filter(item => item.ok).map(item => item.handleId))
      const remaining = mapping.filter(item => !completed.has(item.handleId))
      lastRunRef.current = remaining.length ? remaining : null
      void releaseHandles([...completed])
      setUndoHidden(!remaining.length)
      await kitRef.current?.save('undoMap', remaining).catch((e) => logWarn('undo', `撤销映射清除失败，可能残留旧映射：${errorText(e)}`))
    } catch (err) {
      kitRef.current?.toast(err?.message || '撤销失败（文件可能已被移动）', 'error')
    } finally {
      busyRef.current = false
      setBusy(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /* —— 规则链 UI（每条规则渲染对应参数控件，等价原 renderRules 的 switch） —— */
  const renderRuleControls = (rule, idx) => {
    const t = (value, key, placeholder) => (
      <input type="text" className="rn-field" value={value ?? ''} placeholder={placeholder}
        onChange={(e) => updateRule(idx, key, e.target.value)} />
    )
    const num = (value, key, min, max) => (
      <input type="number" className="rn-field rn-field--num" value={value} min={min !== undefined ? String(min) : undefined} max={max !== undefined ? String(max) : undefined}
        onChange={(e) => updateRule(idx, key, Number(e.target.value))} />
    )
    const check = (value, key, textContent) => (
      <label className="rn-check">
        <input type="checkbox" checked={value === true} onChange={(e) => updateRule(idx, key, e.target.checked)} />
        {textContent}
      </label>
    )
    const select = (value, key, options) => (
      <select className="rn-field" value={value} onChange={(e) => updateRule(idx, key, e.target.value)}>
        {options.map(([v, label]) => (
          <option key={v} value={v}>{label}</option>
        ))}
      </select>
    )
    const field = (labelText, inputEl) => <label className="rn-param"><span className="rn-param-label">{labelText}</span>{inputEl}</label>
    switch (rule.type) {
      case 'replace':
        return (
          <>
            {field('查找', t(rule.find, 'find', '要替换的内容'))}
            {field('替换为', t(rule.replaceWith, 'replaceWith', '留空即删除'))}
            {check(rule.caseSensitive, 'caseSensitive', '区分大小写')}
            {check(rule.regex, 'regex', '正则')}
          </>
        )
      case 'number':
        return (
          <>
            {field('起始', num(rule.start, 'start', 0))}
            {field('步进', num(rule.step, 'step', 1))}
            {field('位数', num(rule.width, 'width', 1, 10))}
            {field('位置', select(rule.position, 'position', [['prefix', '前缀'], ['suffix', '后缀']]))}
            {field('分隔', t(rule.separator, 'separator', '_'))}
            {check(rule.keepBase !== false, 'keepBase', '保留原名')}
          </>
        )
      case 'date':
        return (
          <>
            {select(rule.source, 'source', [['mtime', '修改时间（缺失时用当前时间）'], ['now', '当前时间']])}
            {field('格式', t(rule.pattern, 'pattern', 'YYYYMMDD'))}
            {field('位置', select(rule.position, 'position', [['prefix', '前缀'], ['suffix', '后缀']]))}
            {field('分隔', t(rule.separator, 'separator', '_'))}
          </>
        )
      case 'case':
        return select(rule.mode, 'mode', [['upper', '全大写'], ['lower', '全小写'], ['title', '首字母大写']])
      case 'insert':
        return (
          <>
            {field('内容', t(rule.text, 'text', '要插入的片段'))}
            {select(rule.position, 'position', [['head', '开头'], ['tail', '结尾'], ['index', '指定位置']])}
            {rule.position === 'index' ? field('第 n 字符前', num(rule.at, 'at', 0)) : null}
          </>
        )
      case 'remove':
        return (
          <>
            {select(rule.position, 'position', [['start', '从开头数'], ['end', '从结尾数']])}
            {field('起始于', num(rule.start, 'start', 0))}
            {field('删除位数', num(rule.length, 'length', 1))}
          </>
        )
      case 'ext':
        return field('新扩展名', t(rule.ext, 'ext', '如 jpg（留空删除）'))
      default:
        return null
    }
  }

  // 所有增删、移动都同步重算预览。只有连续输入参数时才延迟计算。
  const commitRules = (next, expanded) => {
    if (busyRef.current) return
    rulesRef.current = next
    setRules(next)
    setExpandedRule(expanded)
    renderPreview(filesRef.current, next)
  }

  const appendRule = (options) => {
    const base = ruleTemplate(options.type)
    if (!base) return
    const next = [...rulesRef.current, { ...base, ...options }]
    commitRules(next, next.length - 1)
  }

  useEffect(() => {
    if (expandedRule === null) return
    ruleListRef.current?.children[expandedRule]?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [expandedRule, rules.length])

  const deleteRule = index => {
    const expanded = expandedRule === index ? null : expandedRule > index ? expandedRule - 1 : expandedRule
    commitRules(rules.filter((_, position) => position !== index), expanded)
  }

  const moveRule = (from, to) => {
    if (from < 0 || to < 0 || from >= rules.length || to >= rules.length || from === to) return
    const expanded = rules[expandedRule]
    const next = [...rules]
    next.splice(to, 0, ...next.splice(from, 1))
    commitRules(next, expanded ? next.indexOf(expanded) : null)
  }

  const onRuleDrop = (event, index) => {
    if (dragIdxRef.current < 0 || !event.dataTransfer.types.includes('text/rule-idx')) return
    event.preventDefault()
    event.stopPropagation()
    moveRule(dragIdxRef.current, index)
    dragIdxRef.current = -1
  }

  const removeFiles = useCallback(index => {
    if (busyRef.current || pickingRef.current) return
    const removed = index === undefined ? filesRef.current : filesRef.current.slice(index, index + 1)
    const next = index === undefined ? [] : filesRef.current.filter((_, i) => i !== index)
    void releaseHandles(removed.map(file => file.handleId))
    filesRef.current = next
    setFiles(next)
    setStatus('')
    renderPreview(next, rulesRef.current)
  }, [renderPreview])

  /* —— 双形态（等价原 kit.onMode） —— */
  useEffect(() => {
    const kit = PluginKit.create({ title: '批量重命名', height: 560 })
    kitRef.current = kit
    kit.onMode((mode) => {
      document.documentElement.dataset.mode = mode
      if (mode === 'quick') void api.ui.setHeight(filesRef.current.length ? 620 : 480).catch(() => {})
    })
    // 只接收用户拖入的文件，规则排序拖拽不触发文件授权。
    const app = appRef.current
    const onDragOver = (event) => {
      if (!event.dataTransfer?.types.includes('Files')) return
      event.preventDefault()
      app.classList.add('is-dragging')
    }
    const onDragLeave = (event) => {
      if (!app.contains(event.relatedTarget)) app.classList.remove('is-dragging')
    }
    const onDrop = (event) => {
      event.preventDefault()
      app.classList.remove('is-dragging')
      if (event.dataTransfer?.files.length) void addFiles(event.dataTransfer.files)
    }
    app.addEventListener('dragover', onDragOver)
    app.addEventListener('dragleave', onDragLeave)
    app.addEventListener('drop', onDrop)
    // 启动：恢复撤销映射（等价原 loadUndo）
    void (async () => {
      let saved
      try {
        saved = await kit.load('undoMap', [])
      } catch (e) {
        logWarn('undo', `撤销映射读取失败，本次启动撤销不可用：${errorText(e)}`)
        return
      }
      const mapping = Array.isArray(saved) && saved.length ? saved : null
      if (lastRunRef.current || busyRef.current) return
      lastRunRef.current = mapping
      setUndoHidden(!mapping)
    })()
    return () => {
      app.removeEventListener('dragover', onDragOver)
      app.removeEventListener('dragleave', onDragLeave)
      app.removeEventListener('drop', onDrop)
      clearTimeout(previewTimerRef.current)
      kit.destroy?.()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [addFiles])
  const hasFiles = files.length > 0
  const hasRules = rules.length > 0
  const currentRule = expandedRule === null ? null : rules[expandedRule]
  const locked = picking || busy
  const showFileActions = hasFiles || hasRules || !undoHidden
  const settingsButton = <UI.Button className="rn-settings" onClick={() => setSettingsOpen(true)}>设置</UI.Button>
  const sample = files[0] ?? { name: sampleName }
  const locateError = () => {
    setRulesOpen(false)
    requestAnimationFrame(() => {
      const first = appRef.current?.querySelector('.pv-row.blocked')
      first?.focus({ preventScroll: true })
      first?.scrollIntoView({ block: 'nearest' })
    })
  }
  const pickButton = <UI.Button id="pick-btn" variant={hasFiles ? 'default' : 'primary'} disabled={locked} onClick={() => void addFiles()}>
    {picking && <span className="enest-runner" aria-hidden="true" />}
    {picking ? '正在添加…' : '添加文件'}
  </UI.Button>

  return (
    <main className="rn-app" ref={appRef} data-wrap-preview={previewPrefs.value.wrapNames || undefined}
      data-rules-open={rulesOpen || undefined} data-stage={hasFiles ? 'preview' : hasRules ? 'editing' : 'start'}>
      {showFileActions && (
        <header className="rn-header">
          {hasFiles && <span id="queue-count">{files.length} 个文件</span>}
          {(hasFiles || hasRules) && pickButton}
          {hasFiles && <UI.Button className="rn-rules-toggle" aria-expanded={rulesOpen} onClick={() => setRulesOpen(!rulesOpen)}>{rulesOpen ? '收起规则' : '规则'}</UI.Button>}
          {hasFiles && <UI.Button id="clear-queue" onClick={() => removeFiles()} disabled={locked}>清空队列</UI.Button>}
          {!undoHidden && <UI.Button id="undo-btn" className="rn-undo" disabled={locked} onClick={() => void undo()}>
            <span aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon('undo', 15) }} />撤销
          </UI.Button>}
          {settingsButton}
        </header>
      )}

      <div className="rn-workbench">
        {!hasFiles && <section id="drop-zone" className="drop-zone" aria-label="添加文件">
          <span className="rn-drop-icon" aria-hidden="true" dangerouslySetInnerHTML={{ __html: pkIcon('upload', 30) }} />
          <h2>把文件拖到这里</h2>
          {!hasRules && <>
            <p>先预览新文件名，确认后再改名。</p>
            {pickButton}
          </>}
        </section>}

        <section className="rn-rules" aria-label="重命名规则">
          <div className="rn-rule-head">
            <h2>{hasRules ? '规则顺序' : '常用规则'}</h2>
            {!hasRules && !hasFiles && <span className="rn-example-label">示例文件 · {sampleName}</span>}
            <UI.MoreMenu label="添加规则" ariaLabel="添加规则" disabled={busy} triggerProps={{ id: 'rule-add' }}
              items={Object.entries(RULE_LABEL).map(([type, label]) => ({ key: type, label, onSelect: () => appendRule({ type }) }))} />
            {!showFileActions && settingsButton}
          </div>
          <div className="rn-templates">
            {TEMPLATES.map(template => {
              const example = applyRules([sample], [{ ...ruleTemplate(template.options.type), ...template.options }])[0].newName
              return <button key={template.label} className="rn-template" type="button" disabled={busy}
                title={`追加${template.label} · ${sample.name} → ${example}`} onClick={() => appendRule(template.options)}>
                <span className="rn-template-label">{template.label}</span>
                {!hasRules && !hasFiles && <span className="rn-template-example">{example}</span>}
              </button>
            })}
          </div>

          {hasRules && <ol id="rule-list" ref={ruleListRef} className="rule-list" aria-label="按顺序应用的规则">
            {rules.map((rule, index) => <li key={index} className={`rule-item${index === expandedRule ? ' is-open' : ''}${rule.enabled ? '' : ' is-off'}`}
              draggable={!busy} onDragStart={event => {
                dragIdxRef.current = index
                event.dataTransfer.setData('text/rule-idx', String(index))
              }} onDragEnd={() => { dragIdxRef.current = -1 }}
              onDragOver={event => { if (dragIdxRef.current >= 0) event.preventDefault() }} onDrop={event => onRuleDrop(event, index)}>
              <button type="button" className="rn-rule-select" title={ruleSummary(rule)} aria-expanded={index === expandedRule}
                onClick={() => setExpandedRule(index === expandedRule ? null : index)}>
                <span className="r-order">{index + 1}</span>
                <span>{RULE_LABEL[rule.type]}</span>
                <span className="r-summary">{ruleSummary(rule)}</span>
              </button>
              <label className="r-switch" title={rule.enabled ? '停用这条规则' : '启用这条规则'}>
                <input type="checkbox" checked={rule.enabled} disabled={busy} onChange={event => updateRule(index, 'enabled', event.target.checked)} />
                <span className="r-switch-track" aria-hidden="true"><span className="r-switch-thumb" /></span>
                <span className="visually-hidden">启用第 {index + 1} 条规则</span>
              </label>
              <UI.MoreMenu label="更多" ariaLabel={`第 ${index + 1} 条规则操作`} disabled={busy} items={[
                { key: 'edit', label: '编辑规则', onSelect: () => setExpandedRule(index) },
                { key: 'before', label: '向前移', disabled: index === 0, onSelect: () => moveRule(index, index - 1) },
                { key: 'after', label: '向后移', disabled: index === rules.length - 1, onSelect: () => moveRule(index, index + 1) },
                { key: 'remove', label: '删除规则', danger: true, onSelect: () => deleteRule(index) },
              ]} />
            </li>)}
          </ol>}
          {currentRule && <fieldset className="rn-rule-editor" disabled={busy} key={`${expandedRule}-${currentRule.type}`}>
            <legend className="visually-hidden">编辑{RULE_LABEL[currentRule.type]}规则</legend>
            <div className="r-params" data-rule={currentRule.type}>{renderRuleControls(currentRule, expandedRule)}</div>
            <UI.Button size="sm" onClick={() => setExpandedRule(null)}>收起</UI.Button>
          </fieldset>}
          {ruleError && <p id="rule-error" className="rule-error" role="alert">{ruleError}</p>}
        </section>

        {hasFiles && <section className="panel preview-panel" aria-label="改名预览">
          <div className="preview-head">
            <span>原文件名</span><span /><span>新文件名</span><span className="preview-size">大小</span><span className="preview-head-note">状态</span><span />
          </div>
          <PreviewRows rows={rows} files={files} locked={locked} onRemove={removeFiles} />
        </section>}
      </div>
      {(hasFiles || status || busy) && <footer className="rn-actionbar">
        <p id="status" role="status" title={busy ? undefined : status}>{busy ? <><span className="enest-runner" aria-hidden="true" />正在处理文件…</> : status}</p>
        {hasFiles && <>
          {rows.some(row => row.error) && <UI.Button onClick={locateError}>定位错误</UI.Button>}
          <span id="preview-meta" aria-live="polite">{previewMeta}</span>
          <UI.Button id="run-btn" className="rn-run" variant="primary" disabled={locked || runDisabled} onClick={() => void run()}>开始重命名</UI.Button>
        </>}
      </footer>}

      <SettingsFrame open={settingsOpen} onClose={() => setSettingsOpen(false)} title="批量重命名设置" status={previewPrefs.status}>
        <SettingsGroup title="预览">
          <SettingsSwitch label="长文件名自动换行" checked={previewPrefs.value.wrapNames}
            disabled={!previewPrefs.ready} onChange={(value) => void previewPrefs.setPreference('wrapNames', value)} />
        </SettingsGroup>
      </SettingsFrame>

      {/* 危险确认对话框：应用前摘要 */}
      <dialog id="confirm-dialog" ref={dialogRef} aria-labelledby="confirm-title">
        <form method="dialog">
          <h3 id="confirm-title">确认执行改名？</h3>
          <p className="pk-muted" id="confirm-summary">{confirmSummary}</p>
          <ul id="confirm-list" className="confirm-list pk-mono">
            {confirmList.map((name, i) => (
              <li key={i}>{name}</li>
            ))}
          </ul>
          <menu>
            <button value="cancel" className="pk-btn">取消</button>
            <button value="ok" className="pk-btn pk-btn-danger">确认执行</button>
          </menu>
        </form>
      </dialog>
    </main>
  )
}
