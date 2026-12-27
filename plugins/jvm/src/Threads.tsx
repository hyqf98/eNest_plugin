/** 线程样本按时间、编号与名称关联。将平台线程的调用深度和预留栈容量分开解释。 */
import { useMemo, useState, Suspense } from 'react'
import type { Dump, Thread } from './shared/contracts'
import type { DetailProps } from './Memory'
import { Button, Choice, Empty, Help, Input, Stat, Switcher } from './controls'
import { Flame, GraphLoading, Plot } from './graph'
import { bytes, decimal, elapsed, clock, percent, stackName, states } from './format'
import { Events } from './Views'

const pool = (name: string) => name.replace(/(?:[-_# ]?\d+)+$/, '') || name
function Stack({
  row,
  all,
  choose,
  dumps,
}: {
  row: Thread
  all: Thread[]
  choose: (id: string) => void
  dumps: Dump[]
}) {
  const owner = all.find((x) => x.id === row.owner)
  const history = dumps
    .map((d) => ({ at: d.at, thread: d.threads.find((t) => t.id === row.id && t.name === row.name) }))
    .filter((x) => x.thread)
  const same = history.length > 1 && history.every((x) => row.frames[0] && x.thread?.frames[0] === row.frames[0])
  return (
    <section className="stack-detail">
      <h3 className="break">
        {row.name} <small>#{row.id}</small>
      </h3>
      <div className="stats">
        <Stat label="栈深度" value={row.frames.length + ' 层'} />
        <Stat label="累计阻塞" value={elapsed(row.blocked)} />
        <Stat label="累计等待" value={elapsed(row.waited)} />
        <Stat label="累计分配" value={bytes(row.allocated)} />
      </div>
      {row.dead && <p className="danger">检测到循环等待。检查持锁顺序和嵌套调用。</p>}
      {row.wait && (
        <p className="break">
          等待资源　<code>{row.wait}</code>{' '}
          {owner && (
            <Button className="link" onClick={() => choose(owner.id)}>
              持有者 {owner.name}
            </Button>
          )}
        </p>
      )}
      {row.locks.length > 0 && <p className="break">持有　{row.locks.join('、')}</p>}
      {history.length > 1 && (
        <details open>
          <summary>{same ? '连续停在同一位置，检查是否在等待资源' : '多次快照的栈顶变化'}</summary>
          {history.map((x, i) => (
            <div key={i} className="break">
              {clock(x.at)}　{stackName(x.thread?.frames[0] || '没有栈帧')}
            </div>
          ))}
        </details>
      )}
      <div className="inline">
        <b>调用栈</b>
        <Help term="线程栈" />
      </div>
      <div className="path">
        {row.frames.map((line, i) => (
          <code className="break" key={i}>
            {line}
          </code>
        ))}
      </div>
      {!row.frames.length && <p>这份快照没有保留此线程的栈帧。</p>}
    </section>
  )
}
function Locks({ threads, choose }: { threads: Thread[]; choose: (id: string) => void }) {
  const waiting = threads.filter((t) => t.owner)
  const edges = waiting.slice(0, 36)
  const ids = [...new Set(edges.flatMap((t) => [t.id, t.owner!]))]
  if (!ids.length) return <Empty>这份快照没有发现可确定持有者的锁等待。等待通知或定时休眠也会让线程暂停。</Empty>
  return (
    <>
      <p>箭头从排队的线程指向持锁者，红线表示循环等待。显示前 36 条关联，滚轮缩放，点击线程查看调用栈。</p>
      <Suspense fallback={<GraphLoading />}>
        <Plot
          label="线程等待关系"
          choose={(i) => {
            if (ids[i]) choose(ids[i])
          }}
          option={{
            series: [
              {
                type: 'graph',
                layout: 'circular',
                roam: true,
                edgeSymbol: ['none', 'arrow'],
                edgeSymbolSize: 8,
                label: { show: true, position: 'right', width: 132, overflow: 'truncate' },
                data: ids.map((id) => {
                  const row = threads.find((t) => t.id === id)
                  return {
                    id,
                    name: row?.name || '#' + id,
                    symbolSize: 14 + Math.min(18, waiting.filter((t) => t.owner === id).length * 3),
                    itemStyle: { color: row?.dead ? '#dc504a' : '#108894' },
                  }
                }),
                links: edges.map((t) => ({
                  source: t.id,
                  target: t.owner,
                  lineStyle: { width: 2, opacity: 0.8, color: t.dead ? '#e2514c' : '#6e91a5', curveness: 0.14 },
                })),
              },
            ],
          }}
        />
      </Suspense>
      {waiting.map((t) => (
        <div className="lock-line" key={t.id}>
          <Button className="link" onClick={() => choose(t.id)}>
            {t.name}
          </Button>
          <code>{t.wait}</code> →{' '}
          <Button className="link" onClick={() => choose(t.owner!)}>
            {threads.find((x) => x.id === t.owner)?.name || '#' + t.owner}
          </Button>
        </div>
      ))}
    </>
  )
}
function Snapshot({ dump, dumps }: { dump: Dump; dumps: Dump[] }) {
  const [query, search] = useState(''),
    [state, filter] = useState('全部状态'),
    [sort, sortBy] = useState('单核占用')
  const [mode, show] = useState('线程明细'),
    [id, setId] = useState('')
  const all = dump.threads
  const rows = useMemo(
    () =>
      all
        .filter(
          (t) =>
            (state === '全部状态' || (states[t.state] || t.state) === state) &&
            (!query || [t.id, t.name, ...t.frames].some((x) => x.toLowerCase().includes(query.toLowerCase()))),
        )
        .sort((a, b) => {
          if (sort === '栈深度') return b.frames.length - a.frames.length
          if (sort === '分配量') return (b.allocated ?? 0) - (a.allocated ?? 0)
          if (sort === '累计等待') return (b.waited ?? 0) - (a.waited ?? 0)
          return (b.cpu ?? 0) - (a.cpu ?? 0)
        }),
    [all, state, query, sort],
  )
  const selected = rows.find((t) => t.id === id) || rows[0]
  function choose(next: string) {
    setId(next)
    filter('全部状态')
    search('')
    show('线程明细')
  }
  const groups = new Map<string, Thread[]>()
  for (const t of rows) {
    const key = pool(t.name)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(t)
  }
  const stacks = useMemo(() => rows.map((t) => t.frames), [rows])
  const counts = [...new Set(all.map((t) => states[t.state] || t.state))]
  return (
    <>
      <div className="stats">
        <Stat label="快照线程" value={dump.total} />
        <Stat label="可运行" value={all.filter((t) => t.state === 'RUNNABLE').length} />
        <Stat label="排队" value={all.filter((t) => t.state === 'BLOCKED').length} term="线程阻塞" />
        <Stat label="等待" value={all.filter((t) => t.state.endsWith('WAITING')).length} />
        <Stat label="死锁线程" value={all.filter((t) => t.dead).length} />
        <Stat label="最深调用" value={Math.max(0, ...all.map((t) => t.frames.length)) + ' 层'} />
      </div>
      {dump.total > all.length && <p>当前只展示 {all.length} 个线程的明细和分类统计。</p>}
      <div className="bar">
        <Switcher value={mode} options={['线程明细', '栈火焰图', '锁等待图', '线程池', '栈深分布']} change={show} />
        <Help term="锁等待" />
      </div>
      {mode !== '锁等待图' && (
        <div className="inline wrap">
          <Input
            type="search"
            value={query}
            placeholder="线程名、编号或方法"
            onChange={(e) => search(e.target.value)}
          />
          <Choice value={state} label="线程状态" options={['全部状态', ...counts]} change={filter} />
          <Choice
            value={sort}
            label="线程排序"
            options={['单核占用', '栈深度', '分配量', '累计等待']}
            change={sortBy}
          />
          <small>{rows.length} 个线程</small>
        </div>
      )}
      {mode === '锁等待图' ? (
        <Locks threads={all} choose={choose} />
      ) : mode === '栈火焰图' ? (
        <Flame stacks={stacks} />
      ) : mode === '线程池' ? (
        <>
          <p>按线程名去掉末尾编号后归组。点组名查看关联线程。</p>
          <table>
            <thead>
              <tr>
                <th>线程组</th>
                <th>数量</th>
                <th>排队</th>
                <th>等待</th>
                <th>可运行</th>
              </tr>
            </thead>
            <tbody>
              {Array.from(groups)
                .sort((a, b) => b[1].length - a[1].length)
                .map(([name, list]) => (
                  <tr key={name}>
                    <td>
                      <Button
                        className="link"
                        onClick={() => {
                          search(name)
                          show('线程明细')
                        }}
                      >
                        {name}
                      </Button>
                    </td>
                    <td>{list.length}</td>
                    <td>{list.filter((t) => t.state === 'BLOCKED').length}</td>
                    <td>{list.filter((t) => t.state.endsWith('WAITING')).length}</td>
                    <td>{list.filter((t) => t.state === 'RUNNABLE').length}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </>
      ) : mode === '栈深分布' ? (
        <Suspense fallback={<GraphLoading />}>
          <p>横轴为调用层数，纵轴为线程数。调用深度不等于已经占用的栈内存。</p>
          <Plot
            label="线程调用深度分布"
            option={{
              xAxis: {
                type: 'category',
                data: ['0–9', '10–19', '20–29', '30–39', '40–49', '50–59', '60–69', '70 层以上'],
              },
              yAxis: { type: 'value', minInterval: 1 },
              grid: { top: 22, bottom: 32, left: 40, right: 10 },
              series: [
                {
                  type: 'bar',
                  label: { show: true, position: 'top' },
                  data: Array.from(
                    { length: 8 },
                    (_, i) => rows.filter((t) => Math.min(7, Math.floor(t.frames.length / 10)) === i).length,
                  ),
                },
              ],
            }}
          />
        </Suspense>
      ) : (
        <div className="split">
          <div className="thread-rows">
            {rows.map((t) => (
              <Button
                key={t.id}
                className={'thread-row ' + (selected === t ? 'selected' : '')}
                onClick={() => setId(t.id)}
              >
                <span className="clip">
                  {t.name}
                  <small>
                    #{t.id} · {t.frames.length} 层
                  </small>
                </span>
                <small className={t.dead ? 'danger' : ''}>{t.dead ? '死锁' : states[t.state] || t.state}</small>
                <b>{percent(t.cpu)}</b>
              </Button>
            ))}
            {!rows.length && <Empty>没有匹配的线程。</Empty>}
          </div>
          {selected && <Stack row={selected} all={all} choose={choose} dumps={dumps} />}
        </div>
      )}
    </>
  )
}
export function Threads({ session, data, run, busy, openFiles }: DetailProps) {
  const dumps = session.dumps || []
  const [index, pick] = useState(-1)
  const dump = dumps[index] || data.dump || dumps.at(-1)
  const events = data.events.filter((e) => e.kind === 'lock' || e.kind === 'pin')
  return (
    <>
      <div className="bar">
        <div className="inline">
          <h3>线程快照</h3>
          <Help term="线程栈" />
          {dump && (
            <Choice
              label="查看快照"
              options={dumps.map((d, i) => i + 1 + ' · ' + clock(d.at))}
              value={dumps.indexOf(dump) + 1 + ' · ' + clock(dump.at)}
              change={(v) => pick(parseInt(v) - 1)}
            />
          )}
        </div>
        <div className="inline">
          <Button disabled={busy} onClick={openFiles}>
            导入线程文件
          </Button>
          {session.mode !== 'file' && (
            <>
              <Button
                disabled={busy}
                onClick={() => {
                  pick(-1)
                  run('threads', 3)
                }}
              >
                连抓 3 次
              </Button>
              <Button
                variant="primary"
                disabled={busy}
                onClick={() => {
                  pick(-1)
                  run('threads', 1)
                }}
              >
                抓取线程栈
              </Button>
            </>
          )}
        </div>
      </div>
      {dump ? (
        <>
          <p>
            {dump.name || '平台线程'} · {clock(dump.at)}　{dump === data.dump ? '' : '当前查看单独快照。'}
            {session.mode === 'live' ? ' 虚拟线程事件请查录制。' : ''}
          </p>
          <Snapshot dump={dump} dumps={dumps} />
        </>
      ) : (
        <Empty>抓取一次快照查看调用位置，或每隔 2 秒连续抓 3 次，对比哪些线程一直停在同一行。</Empty>
      )}
      {!!events.length && (
        <>
          <h3>录制中的等待与虚拟线程 · {decimal(events.length)}</h3>
          <Events rows={events} />
        </>
      )}
    </>
  )
}
