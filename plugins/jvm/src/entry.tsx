/** 插件入口：默认发现本机应用，只有用户选择后才附加到目标。 */
import '@enest/plugin-kit/responsive.css'
import '@enest/plugin-kit/style.css'
import PluginKit from '@enest/plugin-kit'
import './ui/pk-ui.css'
import './main.css'
import { createRoot } from 'react-dom/client'
import { useEffect, useMemo, useRef, useState } from 'react'
import { bounds, scope, tabs, type Tab } from './analysis'
import { api, useWorkbench, type Workbench } from './useWorkbench'
import { Button, Choice, Empty, Help, Icon, Input, Modal, Tool } from './controls'
import { Login, Sidebar } from './Connections'
import { Timeline } from './timeline'
import { Collection, Compare, EnvironmentView, Hot, IOView, Overview } from './Views'
import { HeapView, Memory } from './Memory'
import { Threads } from './Threads'
import { intervals, limits, type Profile, type Session, type Span, type Target } from './shared/contracts'
import { clock, dateTime, uptime } from './format'
import { exportReport } from './report'

function Seconds({ record, work, close }: { record: boolean; work: Workbench; close: () => void }) {
  const [seconds, set] = useState(record ? 60 : work.rate)
  const max = record ? limits.maxSeconds : 300
  return (
    <Modal title={record ? '录制性能事件' : '自定义采样间隔'} close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (record) void work.run('record', seconds)
          else void work.changeRate(seconds)
          close()
        }}
      >
        <p>
          {record
            ? '采集接下来一段时间内正在执行的方法、对象分配、暂停和慢读写。录制会消耗目标进程的计算资源和临时磁盘空间。'
            : '按当前连接保存，暂停后仍可手动刷新。'}
        </p>
        <div className="inline wrap">
          {(record ? [15, 30, 60, 120] : intervals).map((n) => (
            <Button pressed={seconds === n} key={n} onClick={() => set(n)}>
              {n} 秒
            </Button>
          ))}
        </div>
        <label>
          秒数（1 至 {max}）
          <Input
            type="number"
            min={1}
            max={max}
            required
            value={seconds || ''}
            onChange={(e) => set(Number(e.target.value))}
          />
        </label>
        <Button type="submit" variant="primary">
          {record ? '开始录制' : '应用'}
        </Button>
      </form>
    </Modal>
  )
}
function Screen({ work, session, toggle, reconnect }: {
  work: Workbench
  session: Session
  toggle: () => void
  reconnect: () => void
}) {
  const [expanded, expand] = useState(false),
    [modal, dialog] = useState<'rate' | 'record' | 'replay'>()
  const file = session.mode === 'file'
  const [minutes, range] = useState(file ? 0 : 5)
  const [selection, select] = useState<Span>(),
    [baseline, pin] = useState<Span>()
  const [frozen, freeze] = useState<Span>()
  // 新录制完成后聚焦实际覆盖的时间段，避免旧选区把全部热点过滤掉。
  useEffect(() => {
    if (!file && session.from && session.to) {
      const period = { from: session.from, to: session.to }
      freeze(period)
      select(period)
    }
  }, [file, session.from, session.to])
  const full = bounds(session)
  const earliest = Math.min(full.from, full.to - 1000)
  const view = frozen || { from: minutes ? Math.max(earliest, full.to - minutes * 60000) : earliest, to: full.to }
  const span = selection || view
  const data = useMemo(() => scope(session, span), [session, span.from, span.to])
  const scroll = useRef<HTMLDivElement>(null)
  useEffect(() => {
    scroll.current?.scrollTo(0, 0)
  }, [work.tab])
  const choose = (s?: Span) => {
    freeze(s ? view : undefined)
    select(s)
  }
  const locate = (at: number) => choose({ from: at - 5000, to: at + 5000 })
  const run = work.run
  const props = { session, data, run, busy: work.busy || work.stale, openFiles: () => void run('import') }
  const tab = (name: Tab) => work.navigate(name)
  const ready = !work.stale && session.env?.recording
  const target = session.target
  const current = session.frames?.at(-1)
  const headline = [
    target.container && 'Docker · ' + target.container,
    target.pid ? '进程 ' + target.pid : '',
    session.env?.version && 'Java ' + session.env.version,
    current?.uptime && '已运行 ' + uptime(current.uptime),
  ]
    .filter(Boolean)
    .join('　·　')
  const rate = work.rate + ' 秒'
  const canPlot = (session.frames?.length ?? 0) > (file ? 1 : 0) || !!session.events?.length
  const save = async () => {
    try {
      if (await exportReport(session, data)) work.notice('分析报告已保存')
    } catch (e) {
      work.fail(e)
    }
  }
  const options = intervals.map((v) => v + ' 秒')
  if (!options.includes(rate)) options.push(rate)
  const visibleTabs = file
    ? tabs.filter((t) => {
        if (t === '大对象') return !!session.heap
        if (t === '线程栈') return !!session.dumps?.length || !!session.events?.length
        if (t === '启动配置') return !!session.env
        if (t === '洞察') return !session.heap
        if (t === '对比') return canPlot
        return !!session.events
      })
    : tabs
  const active = visibleTabs.includes(work.tab) ? work.tab : visibleTabs[0]
  return (
    <div className="screen">
      <header className="topbar">
        <div className="inline shrink">
          <Button onClick={toggle} title="切换连接列表">连接</Button>
          <div className="shrink">
            <h2 className="clip" title={target.name}>
              {target.name}
            </h2>
            <small className="clip">
              {file ? '导入于 ' + dateTime(work.importedAt) : work.stale && current
                ? '末次采样 ' + dateTime(current.at) : headline || '基础监控'}
            </small>
          </div>
          <span className={'live ' + (work.stale ? 'lost' : work.paused ? 'paused' : '')}>
            {file
              ? '文件'
              : work.stale
                ? '已断开'
                : work.paused
                  ? '已暂停'
                  : session.mode === 'basic'
                    ? '基础监控'
                    : '实时'}
          </span>
        </div>
        <div className="inline actionbar">
          {!file && !work.stale && (
            <>
              <Choice
                label="采样间隔"
                value={rate}
                options={[...options, '自定义']}
                change={(s) => (s === '自定义' ? dialog('rate') : void work.changeRate(parseInt(s)))}
              />
              <Button onClick={work.sample} disabled={work.busy}>刷新数据</Button>
              {ready && (
                <>
                  {work.replay ? (
                    <>
                      <Button disabled={work.busy} onClick={() => void run('replay')}>
                        分析最近 5 分钟
                      </Button>
                      <Button disabled={work.busy} onClick={() => void work.toggleReplay()}>
                        停止回看
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button disabled={work.busy} onClick={() => dialog('replay')}>
                        <Icon name="clock" />
                        开启回看
                      </Button>
                      <Button disabled={work.busy} variant="primary" onClick={() => dialog('record')}>
                        采集
                      </Button>
                    </>
                  )}
                </>
              )}
            </>
          )}
          {work.stale && !file && (
            <Button disabled={work.busy} onClick={reconnect}>{target.source === 'local' ? '刷新本机' : '重新连接'}</Button>
          )}
          <Button onClick={() => void save()} title={target.name + ' · ' + clock(span.from) + ' 至 ' + clock(span.to)}>导出报告</Button>
          <Button disabled={work.busy} onClick={() => void work.close()}>结束分析</Button>
        </div>
      </header>
      {work.replay > 0 && (
        <div className="note">从 {clock(work.replay)} 开始回看 · 按时间和空间滚动保留最近 5 分钟、最多 64 MB</div>
      )}
      {session.env?.note && <div className="note">{session.env.note}</div>}
      {session.mode === 'live' && !work.stale && !ready && (
        <div className="note">目标未提供飞行记录功能，可使用线程快照和内存统计。</div>
      )}
      {session.note && (
        <div className="note">
          {session.note}
          {session.from && session.to ? ' · ' + clock(session.from) + ' 至 ' + clock(session.to) : ''}
        </div>
      )}
      {!expanded && canPlot && (
        <Timeline
          session={session}
          tab={tab}
          view={view}
          minutes={minutes}
          setMinutes={range}
          selection={selection}
          select={choose}
          interval={work.rate}
        />
      )}
      <nav className="analysis-tools" aria-label="分析视图">
        <Choice label="分析视图" options={[...visibleTabs]} value={active} change={name => tab(name as Tab)} />
        {visibleTabs.includes('洞察') && data.findings.length > 0 && (
          <Button className="findings-link" onClick={() => tab('洞察')}>
            <i aria-hidden="true" /> {data.findings.length} 条洞察
          </Button>
        )}
        {canPlot && (
          <Tool
            icon={expanded ? 'collapse' : 'expand'}
            title={expanded ? '显示时间轴' : '展开分析区'}
            onClick={() => expand(!expanded)}
          />
        )}
      </nav>
      <div ref={scroll} className="details" key={active}>
        {active === '洞察' && <Overview {...props} tab={tab} locate={locate} />}
        {active === '堆内存' && <Memory {...props} />}
        {active === '大对象' && <HeapView {...props} base={work.base} />}
        {active === '回收' && <Collection {...props} locate={locate} />}
        {active === '线程栈' && <Threads {...props} />}
        {active === '代码热点' && <Hot {...props} />}
        {active === '文件与网络' && <IOView {...props} />}
        {active === '启动配置' && <EnvironmentView {...props} />}
        {active === '对比' && <Compare {...props} baseline={baseline} pin={pin} />}
      </div>
      <footer className="bar">
        <span>{file ? '文件分析' : current ? (work.stale ? '末次采样 ' : '更新于 ') + clock(current.at) : work.stale ? '已断开' : '正在连接'}</span>
        <span className="clip">
          {selection
            ? '查看选区 · ' + clock(span.from) + ' 至 ' + clock(span.to)
            : file
              ? '本地解析'
              : work.stale
                ? '已停止接收数据'
                : work.paused
                  ? '采样已暂停'
                  : '每 ' + work.rate + ' 秒采样 · 保留最近 60 分钟'}
        </span>
        {!file && !work.stale && (
          <Button size="sm" onClick={work.pause}>{work.paused ? '继续采样' : '暂停采样'}</Button>
        )}
      </footer>
      {modal === 'replay' ? (
        <Modal title="开启最近 5 分钟回看" close={() => dialog(undefined)}>
          <p>
            从现在开始滚动记录方法、锁、内存分配和慢读写。最多使用 64 MB
            记录空间。数据量大时实际覆盖时间会缩短。结束分析后停止采集。
          </p>
          <Button
            variant="primary"
            onClick={() => {
              dialog(undefined)
              void work.toggleReplay()
            }}
          >
            开启回看
          </Button>
        </Modal>
      ) : (
        modal && <Seconds record={modal === 'record'} work={work} close={() => dialog(undefined)} />
      )}
    </div>
  )
}

function App() {
  const work = useWorkbench()
  const [login, edit] = useState<Profile | null>()
  const [side, show] = useState(() => innerWidth >= 1080)
  const narrow = useRef(innerWidth < 1080)
  useEffect(() => {
    const resize = () => {
      const next = innerWidth < 1080
      if (next !== narrow.current) {
        narrow.current = next
        show(!next)
      }
    }
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [])
  const choose = (t: Target) => {
    if (narrow.current) show(false)
    void work.attach(t)
  }
  const open = () => {
    if (narrow.current) show(false)
    void work.run('import')
  }
  const reconnect = () => {
    const source = work.session?.target.source
    show(true)
    if (source === 'local') void work.refresh('local')
    else {
      const profile = work.profiles.find((item) => item.id === source)
      if (profile) edit(profile)
    }
  }
  const possible = Object.values(work.list).flatMap((s) => s.targets)
  // 首次发现应用时，只在正文展示一次进度。已有目标或会话时保留原内容。
  const finding = !work.session && !possible.length && !!work.loading && !work.job
  return (
    <main className={'jvm ' + (side ? 'with-side' : '')}>
      {side && (
        <>
          <button className="scrim" aria-label="收起连接列表" onClick={() => show(false)} />
          <Sidebar work={work} login={(v) => edit(v || null)} choose={choose} open={open} />
        </>
      )}
      <div className="content">
        {!finding && (work.loading || work.job || work.error || work.status) && (
          <div className={'notice ' + (work.error ? 'danger' : '')} role="status">
            <span className="inline">
              {(work.loading || work.job) && <span className="enest-runner" aria-hidden="true" />}
              {work.loading || work.job?.label || work.error || work.status}
            </span>
            {work.job ? (
              <Button size="sm" onClick={work.cancel}>
                取消任务
              </Button>
            ) : (
              !work.loading && <Tool icon="close" title="关闭提示" onClick={work.clear} />
            )}
          </div>
        )}
        {work.session ? (
          <Screen key={work.session.id} work={work} session={work.session} toggle={() => show(!side)} reconnect={reconnect} />
        ) : (
          <div className="welcome">
            <div className="bar">
              <Button onClick={() => show(!side)} aria-expanded={side}>连接</Button>
              <strong>{possible.some(t => t.source !== 'local') ? '本机与服务器' : '本机'}</strong>
              <Button disabled={work.busy} onClick={() => void work.refresh('local')}>刷新本机</Button>
            </div>
            {finding ? <Empty busy>{work.loading}</Empty> : (
              <div className="landing">
                <div className="wave-mark" aria-hidden="true">
                  {Array.from({ length: 56 }, (_, i) => (
                    <i
                      key={i}
                      style={{
                        height:
                          10 + Math.abs(Math.sin(i * 0.46)) * (14 + 67 * Math.exp(-(((i - 28) / 13) ** 2))) + '%',
                      }}
                    />
                  ))}
                </div>
                <h1>从哪里开始分析？</h1>
                {possible.length ? (
                  <div className="quick-targets">
                    {possible.slice(0, 4).map((t) => (
                      <Button key={t.id} disabled={work.busy} onClick={() => choose(t)}>
                        <Icon name="monitor" />
                        <b className="clip">{t.name}</b>
                        <small>
                          {t.container ||
                            (t.source === 'local' ? '本机' : work.profiles.find((p) => p.id === t.source)?.name)}{' '}
                          · {t.pid}
                        </small>
                        <Icon name="chevronRight" />
                      </Button>
                    ))}
                  </div>
                ) : (
                  <p>{work.discoveryError ? '读取本机应用失败，请刷新本机重试。' : '尚未发现 Java 应用，启动后请刷新本机。'}</p>
                )}
                <div className="inline">
                  <Button disabled={work.busy} onClick={() => edit(null)}>
                    连接服务器
                  </Button>
                  <Button disabled={work.busy} onClick={open}>
                    导入诊断文件
                  </Button>
                </div>
                <small>
                  堆转储 .hprof　·　线程栈 .txt / .log / .json　·　飞行记录 .jfr
                  <Help term="堆栈文件" />
                </small>
              </div>
            )}
          </div>
        )}
      </div>
      {login !== undefined && <Login work={work} profile={login || undefined} close={() => edit(undefined)} />}
    </main>
  )
}
// 侧栏、图表和空白页都读取宿主当前配色及后续变更。
PluginKit.useAppearanceLayout({ plugin: 'jvm', family: 'workbench' })
const root = createRoot(document.getElementById('root')!)
root.render(<App />)
api?.onDestroy?.(() => root.unmount())
