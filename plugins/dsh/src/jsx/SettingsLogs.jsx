import { useEffect, useRef, useState } from 'react'
import { Button, Input, Select } from '@dsh/ui/index.jsx'
import { IconRestart } from './icons.jsx'
import { EmptyState, InlineMessage, LoadingBlock, Panel } from './SettingsPrimitives.jsx'
import { listData } from './SettingsController.jsx'

// 搜索和展示共用脱敏后的文本，先处理鉴权头中的令牌，再遮盖整个字段。
function redactLog(line) {
  return String(line)
    .replace(/((?:bearer|basic)\s+)[^\s,"'}]+/gi, '$1[已隐藏]')
    .replace(/((?:[a-z_]*api[_-]?key|authorization|access[_-]?token|password|secret)[\s"']*[:=][\s"']*)([^\s,"'}]+)/gi, '$1[已隐藏]')
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, '[已隐藏]')
    .replace(/([?&](?:token|key|auth|password)=)[^\s&]+/gi, '$1[已隐藏]')
    .replace(/(\w+:\/\/)[^\s/@]+:[^\s/@]+@/g, '$1[已隐藏]@')
}

const issue = /\b(?:warn(?:ing)?|error|fatal|exception|failed)\b|失败|异常|警告|错误/i

export function SettingsLogs({ controller }) {
  const { logs } = controller.resources
  const { logKind, selectLogs } = controller
  const [query, setQuery] = useState('')
  const [onlyIssues, setOnlyIssues] = useState(false)
  const output = useRef(null)
  const text = query.trim().toLowerCase()
  const lines = listData(logs.data).map(redactLog)
  const visible = lines.filter(line => (!onlyIssues || issue.test(line)) && line.toLowerCase().includes(text))
  const busy = Boolean(controller.pending || logs.loading)

  // 最新输出在底部，筛选后从第一条命中开始读。
  useEffect(() => {
    if (output.current) output.current.scrollTop = text || onlyIssues ? 0 : output.current.scrollHeight
  }, [logs.data, logs.loading, text, onlyIssues])

  return (
    <Panel className="dsh-logs">
      <div className="dsh-settings-backup-toolbar">
        <Select className="dsh-log-source" value={logKind} ariaLabel="日志进程" disabled={busy} onChange={kind => void selectLogs(kind)}
          options={[{ value: 'web', label: '桌面工作区' }, { value: 'sdk', label: '快速对话' }]} />
        <Button disabled={busy} onClick={() => void selectLogs(logKind)}><span className="dsh-settings-icon" aria-hidden="true"><IconRestart /></span>刷新日志</Button>
      </div>
      <div className="dsh-log-search">
        <Input type="search" aria-label="搜索日志" placeholder="搜索最近 100 行" value={query} onChange={event => setQuery(event.target.value)} />
        <Button aria-pressed={onlyIssues} onClick={() => setOnlyIssues(!onlyIssues)}>仅异常</Button>
        {!busy && !logs.error && <span aria-live="polite">{visible.length} / {lines.length} 行</span>}
      </div>
      <InlineMessage>{logs.error}</InlineMessage>
      {logs.loading ? <LoadingBlock label="正在读取日志…" /> : !logs.error && (visible.length ? (
        <pre className="dsh-settings-log" ref={output} tabIndex={0} aria-label="进程日志">
          {visible.map((line, index) => <span key={index} className={issue.test(line) ? 'is-issue' : undefined}>{line}{'\n'}</span>)}
        </pre>
      ) : lines.length ? (
        <EmptyState title="没有符合条件的日志" action={<Button onClick={() => { setQuery(''); setOnlyIssues(false) }}>清除筛选</Button>} />
      ) : <EmptyState title="当前没有日志输出">服务启动后，可在这里刷新查看输出。</EmptyState>)}
      <p className="dsh-settings-help">常见密钥和鉴权信息已隐藏。分享前请检查路径和业务信息。</p>
    </Panel>
  )
}
