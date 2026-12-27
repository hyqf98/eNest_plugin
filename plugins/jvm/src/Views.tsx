/** 共享选区的诊断、回收、热点、启动参数和前后对比。 */
import { useMemo, useState } from 'react'
import { Button, Choice, Empty, Help, Icon, Input, Meter, Stat, Switcher } from './controls'
import { bytes, decimal, percent, dateTime, elapsed, clock, stackName, quantile, readable } from './format'
import { LaunchTable, LaunchTool } from './Startup'
import { Flame, Series } from './graph'
import { methods, scope, type Tab } from './analysis'
import type { EventRow, Span } from './shared/contracts'
import type { DetailProps } from './Memory'

type Navigate = { tab: (value: Tab) => void; locate: (at: number) => void }
export function Overview({ data, session, tab, locate }: DetailProps & Navigate) {
  const { findings, frame: f, cpu } = data
  const stacks = useMemo(() => cpu.map((e) => e.stack!), [cpu])
  const event = data.events.filter((e) => e.kind === 'gc')
  return (
    <div className="split insight">
      <section>
        <div className="bar">
          <h3>
            诊断线索 <small>{findings.length || ''}</small>
          </h3>
          <small>{data.frames.length} 个采样点</small>
        </div>
        {findings.map((item, i) => (
          <div key={i} className={'finding ' + (item.high ? 'danger' : '')}>
            <Icon name={item.high ? 'error' : 'warn'} size={18} />
            <div>
              <div className="bar">
                <b>{item.title}</b>
                {item.at && (
                  <Button className="link time" title="定位到时间轴" onClick={() => locate(item.at!)}>
                    {clock(item.at)}
                  </Button>
                )}
              </div>
              <p>{item.detail}</p>
              <Button className="link" onClick={() => tab(item.tab)}>
                {item.next}
                <Icon name="chevronRight" size={13} />
              </Button>
            </div>
          </div>
        ))}
        {!findings.length && (
          <div className="finding ok">
            <Icon name="check" />
            <div>
              <b>{session.mode !== 'file' && data.frames.length < 3 ? '正在积累样本' : '所选区间暂无明确异常'}</b>
              <p>
                {session.mode === 'file'
                  ? '查看相关调用栈，核对是否有多次出现的等待或热点。'
                  : '如果刚才出现卡顿，可录制运行事件，或抓取线程栈查看代码位置。'}
              </p>
            </div>
          </div>
        )}
      </section>
      <section>
        <div className="bar">
          <h3>{cpu.length ? '热点调用' : '运行概况'}</h3>
          <Button
            className="link"
            onClick={() => tab(cpu.length ? '代码热点' : session.env ? '启动配置' : '线程栈')}
          >
            {cpu.length ? '查看全部' : session.env ? '查看启动配置' : '查看线程栈'}
            <Icon name="chevronRight" size={13} />
          </Button>
        </div>
        {cpu.length ? (
          <Flame compact stacks={stacks} />
        ) : (
          <>
            <div className="stats">
              <Stat label="活动线程" value={decimal(f?.threads)} />
              <Stat label="已加载类" value={decimal(f?.classes)} />
              <Stat label="每秒分配" value={bytes(f?.allocation)} term="分配量" />
            </div>
            <p>
              区间内收到 {event.length} 条回收记录，最近一次释放{' '}
              {event.at(-1)?.before != null
                ? bytes(Math.max(0, event.at(-1)!.before! - event.at(-1)!.after!))
                : '—'}
              。
            </p>
            {f?.max && f.max > 0 && (
              <>
                <div className="bar">
                  <span>堆内存</span>
                  <b>
                    {bytes(f.heap)} / {bytes(f.max)}
                  </b>
                </div>
                <Meter value={f.heap || 0} max={f.max} />
              </>
            )}
            {session.mode === 'live' && <p>需要看到具体代码时，点击「录制分析」。回看只覆盖开启后的事件。</p>}
          </>
        )}
      </section>
    </div>
  )
}
const eventNames: Record<string, string> = {
  SocketRead: '网络读取',
  SocketWrite: '网络发送',
  FileRead: '文件读取',
  FileWrite: '文件写入',
  JavaMonitorEnter: '等待进入同步区',
  JavaMonitorWait: '等待通知',
  ThreadPark: '线程挂起',
}
export function Events({ rows }: { rows: EventRow[] }) {
  const [query, set] = useState(''),
    [order, sort] = useState('耗时最长'),
    [page, to] = useState(0)
  const list = rows
    .filter(
      (e) =>
        !query ||
        [e.name, e.thread, ...(e.stack || [])].some((v) => v?.toLowerCase().includes(query.toLowerCase())),
    )
    .sort((a, b) =>
      order === '耗时最长'
        ? (b.ms || 0) - (a.ms || 0)
        : order === '数据量最大'
          ? (b.bytes || 0) - (a.bytes || 0)
          : b.at - a.at,
    )
  return (
    <>
      <div className="bar">
        <Input
          type="search"
          placeholder="搜索线程、资源或方法"
          value={query}
          onChange={(e) => {
            set(e.target.value)
            to(0)
          }}
        />
        <Choice
          value={order}
          change={(v) => {
            sort(v)
            to(0)
          }}
          label="事件排序"
          options={['耗时最长', '时间最近', '数据量最大']}
        />
      </div>
      {list.slice(page * 50, page * 50 + 50).map((row, i) => (
        <details className="event" key={i + ':' + row.at}>
          <summary>
            <time>{clock(row.at)}</time>
            <span className="clip" title={row.name}>
              {row.name.replace(/^\w+/, (s) => eventNames[s] || s)}
            </span>
            <small>{bytes(row.bytes)}</small>
            <b>{elapsed(row.ms)}</b>
          </summary>
          <div className="break">
            {row.name} · {row.thread || '未记录线程名'}
          </div>
          <div className="path">
            {row.stack?.map((x, n) => (
              <code key={n} className="break">
                {x}
              </code>
            ))}
          </div>
        </details>
      ))}
      <div className="bar">
        <small>{list.length} 条记录</small>
        <div className="inline">
          <Button disabled={!page} onClick={() => to(page - 1)}>
            上一页
          </Button>
          {page + 1}
          <Button disabled={list.length <= (page + 1) * 50} onClick={() => to(page + 1)}>
            下一页
          </Button>
        </div>
      </div>
    </>
  )
}
export function IOView({ data }: DetailProps) {
  const [mode, change] = useState('全部')
  const rows = data.events.filter(
    (e) => e.kind === 'io' && (mode === '全部' || e.name.startsWith(mode === '网络' ? 'Socket' : 'File')),
  )
  return (
    <>
      <div className="bar">
        <h3>读写耗时</h3>
        <Switcher value={mode} change={change} options={['全部', '文件', '网络']} />
      </div>
      {!rows.length ? (
        <Empty>录制期间有慢读写时，这里会显示文件、地址、线程和调用栈。</Empty>
      ) : (
        <>
          <div className="stats">
            <Stat label="采样读写量" value={bytes(rows.reduce((n, r) => n + (r.bytes || 0), 0))} />
            <Stat
              label="95 分位"
              term="95 分位"
              value={elapsed(
                quantile(
                  rows.map((x) => x.ms!),
                  0.95,
                ),
              )}
            />
            <Stat label="最慢一次" value={elapsed(Math.max(...rows.map((r) => r.ms || 0)))} />
          </div>
          <Series
            name="读写耗时"
            data={rows.map((e) => e.ms)}
            labels={rows.map((e) => clock(e.at))}
            format={elapsed}
          />
          <Events rows={rows} />
        </>
      )}
    </>
  )
}
export function Collection({ data, locate }: DetailProps & Pick<Navigate, 'locate'>) {
  const [mode, change] = useState('回收事件')
  const events = data.events.filter((e) => e.kind === 'gc')
  const list = mode === '暂停事件' ? data.events.filter((e) => e.kind === 'pause') : events
  const [selected, pick] = useState<number>()
  const point = list.find((e) => e.at === selected) || list.at(-1)
  const previous = data.frames.filter((f) => f.at < (point?.at || 0)).at(-1),
    next = data.frames.find((f) => f.at >= (point?.at || Infinity))
  const values = list.map((e) => e.ms || 0)
  return (
    <>
      <div className="bar">
        <Switcher value={mode} change={change} options={['回收事件', '暂停事件', '回收后内存']} />
        <Help term={mode === '暂停事件' ? '回收暂停' : '回收耗时'} />
      </div>
      <div className="stats">
        <Stat label="累计回收" value={decimal(data.frame?.gcCount)} />
        <Stat label="累计耗时" value={elapsed(data.frame?.gcMs)} />
        <Stat label="回收记录" value={decimal(events.length)} />
        <Stat label="暂停 95 分位" value={elapsed(data.p95)} term="95 分位" />
        <Stat label="最长暂停" value={elapsed(quantile(data.pauses, 1))} />
      </div>
      {!point ? (
        <Empty>
          {mode === '暂停事件' ? '录制分析后可以查看应用真正停下来的时间。' : '所选区间未收到对应事件。'}
        </Empty>
      ) : (
        <>
          <div className="split">
            <section>
              <h3>{mode === '回收后内存' ? '回收后剩余内存' : '耗时分布'}</h3>
              {mode === '回收后内存' ? (
                list.some((e) => e.after != null) ? (
                  <Series
                    name="回收后内存"
                    data={list.map((e) => e.after)}
                    labels={list.map((e) => clock(e.at))}
                    format={bytes}
                  />
                ) : (
                  <Empty>当前记录没有回收前后的内存值。</Empty>
                )
              ) : (
                [0, 10, 50, 100, 200, 500].map((low, i, levels) => {
                  const high = levels[i + 1] || Infinity
                  const n = values.filter((v) => v >= low && v < high).length
                  return (
                    <div className="distribution" key={low}>
                      <span>
                        {low}
                        {high === Infinity ? '+' : '–' + high} ms
                      </span>
                      <Meter value={n} max={values.length} />
                      <b>{n}</b>
                    </div>
                  )
                })
              )}
            </section>
            <section>
              <div className="bar">
                <h3>
                  {clock(point.at)} · {elapsed(point.ms)}
                </h3>
                <Button className="link" onClick={() => locate(point.at)}>
                  定位时间轴
                </Button>
              </div>
              <p>{point.name}</p>
              <p>
                回收前后　{bytes(point.before)} → {bytes(point.after)}
              </p>
              <p>
                相邻采样的处理器占用　{percent(previous?.cpu)} → {percent(next?.cpu)}
              </p>
              <p>
                相邻采样的线程数　{decimal(previous?.threads)} → {decimal(next?.threads)}
              </p>
            </section>
          </div>
          <table>
            <thead>
              <tr>
                <th>时间</th>
                <th>原因 / 阶段</th>
                <th>耗时</th>
                <th>回收前</th>
                <th>回收后</th>
                <th>释放空间</th>
              </tr>
            </thead>
            <tbody>
              {list
                .slice(-500)
                .reverse()
                .map((e, i) => (
                  <tr key={i} className={point === e ? 'chosen' : ''}>
                    <td>
                      <Button className="link" onClick={() => pick(e.at)}>
                        {clock(e.at)}
                      </Button>
                    </td>
                    <td>{e.name}</td>
                    <td>{elapsed(e.ms)}</td>
                    <td>{bytes(e.before)}</td>
                    <td>{bytes(e.after)}</td>
                    <td>{bytes(Number(e.before) - Number(e.after))}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </>
      )}
    </>
  )
}
export function Hot({ data }: DetailProps) {
  const [view, change] = useState('火焰图')
  const [query, set] = useState('')
  const cpu = data.cpu.filter(
    (e) => !query || [e.thread, ...e.stack!].some((x) => x?.toLowerCase().includes(query.toLowerCase())),
  )
  const samples = cpu.map((e) => e.stack!)
  const methodsList = methods(cpu)
  const allocations = data.events.filter(
    (e) =>
      e.kind === 'alloc' &&
      (!query ||
        [e.thread, e.name, ...(e.stack || [])].some((v) => v?.toLowerCase().includes(query.toLowerCase()))),
  )
  const totals = new Map<string, number>()
  for (const row of allocations) {
    const key = readable(row.name) + ' · ' + (row.stack?.[0] || '未记录调用位置')
    totals.set(key, (totals.get(key) || 0) + (row.bytes || 0))
  }
  const sorted = Array.from(totals).sort((a, b) => b[1] - a[1])
  return (
    <>
      <div className="bar">
        <Switcher value={view} change={change} options={['火焰图', '方法排行', '调用树', '对象分配']} />
        <Input type="search" placeholder="筛选线程、类或方法" value={query} onChange={(e) => set(e.target.value)} />
      </div>
      {view === '对象分配' ? (
        <>
          <div className="inline">
            <b>分配量估算 · {allocations.length} 份样本</b>
            <Help term="分配量" />
          </div>
          {!sorted.length && <Empty>没有分配样本。请尝试定时录制或导入含分配事件的飞行记录。</Empty>}
          {sorted.slice(0, 150).map(([name, value]) => (
            <div className="rank" key={name}>
              <code className="break">{name}</code>
              <Meter value={value} max={sorted[0][1]} />
              {bytes(value)}
            </div>
          ))}
        </>
      ) : view === '方法排行' ? (
        <>
          <p>按栈顶出现次数排序，反映采样热度。点击方法可筛选完整调用栈。</p>
          {!methodsList.length && <Empty>没有匹配的方法样本。</Empty>}
          {methodsList.slice(0, 200).map(([key, n]) => (
            <div className="rank" key={key}>
              <Button
                className="link break"
                onClick={() => {
                  set(key)
                  change('火焰图')
                }}
              >
                {key}
              </Button>
              <Meter max={cpu.length} value={n} />
              {percent((n / cpu.length) * 100)} · {n} 次
            </div>
          ))}
        </>
      ) : (
        <Flame stacks={samples} treeView={view === '调用树'} />
      )}
    </>
  )
}
export function EnvironmentView({ session, data, run, busy }: DetailProps) {
  const env = session.env || {}
  const stack = Number(env.flags?.ThreadStackSize) * 1024
  const effective = Number(env.flags?.MaxHeapSize) || data.frame?.max
  const size = Number(env.flags?.InitialHeapSize)
  const max = Math.max(effective || 0, size || 0, 1)
  return (
    <>
      <div className="bar">
        <h3>虚拟机与资源配额</h3>
        {session.mode === 'live' && (
          <Button disabled={busy} onClick={() => run('loaders')}>
            读取类加载器
          </Button>
        )}
      </div>
      <p className="break">
        {[
          env.vm,
          env.os,
          env.cores && env.cores + ' 个可用核心',
          env.started && dateTime(env.started) + ' 启动',
          env.collectors?.join('、'),
        ]
          .filter(Boolean)
          .join('　·　') || '当前数据源没有运行环境信息。'}
      </p>
      <div className="stats">
        <Stat label="类已加载" value={decimal(data.frame?.classes)} />
        <Stat label="类已卸载" value={decimal(data.frame?.unloaded)} />
        <Stat label="累计编译" value={elapsed(data.frame?.compile)} />
        <Stat label="单线程栈" value={stack > 0 ? bytes(stack) : '—'} />
        <Stat label="按平台线程数估算预留" value={stack > 0 ? bytes(stack * Number(data.frame?.threads)) : '—'} />
      </div>
      {env.limit && (
        <p>
          容器内存　{bytes(data.frame?.containerUsed)} / {bytes(env.limit)}　处理器配额与周期（微秒）　
          {env.quota || '未获取'}
        </p>
      )}
      {effective && effective > 0 && (
        <>
          <h3>堆空间配置</h3>
          {[
            ['初始', size],
            ['已用', data.frame?.heap],
            ['已申请', data.frame?.committed],
            ['上限', effective],
          ].map(([name, v]) => (
            <div key={name} className="distribution">
              <span>{name}</span>
              <Meter value={Number(v) || 0} max={max || effective} />
              <b>{bytes(Number(v))}</b>
            </div>
          ))}
        </>
      )}
      <LaunchTool />
      <LaunchTable env={env} frame={data.frame} />
      {session.env?.loaderStats && <pre>{session.env.loaderStats}</pre>}
      {data.frames.some((x) => x.classes) && (
        <>
          <h3>已加载类趋势</h3>
          <Series
            name="类数量"
            data={data.frames.map((f) => f.classes)}
            labels={data.frames.map((f) => clock(f.at))}
            format={(n) => decimal(n)}
          />
        </>
      )}
    </>
  )
}
export function Compare({
  session,
  data,
  baseline,
  pin,
}: DetailProps & { baseline?: Span; pin: (s?: Span) => void }) {
  const before = useMemo(() => (baseline ? scope(session, baseline) : undefined), [session, baseline])
  const metrics = [
    ['平均处理器占用', 'avgCpu', percent],
    ['平均堆内存', 'avgHeap', bytes],
    ['平均线程数', 'avgThreads', decimal],
    ['暂停 95 分位', 'p95', elapsed],
  ] as const
  return (
    <>
      <div className="bar">
        <h3>时间段对比</h3>
        <Button onClick={() => pin(data.span)}>{baseline ? '更新基准' : '将选区设为基准'}</Button>
      </div>
      {!before ? (
        <Empty>拖选一段时间，点击「将选区设为基准」，再拖选第二段时间进行对照。</Empty>
      ) : (
        <>
          <div className="split">
            {[before, data].map((s, i) => (
              <section key={i}>
                <h3>
                  {i ? '当前' : '基准'} · {clock(s.span.from)} 至 {clock(s.span.to)}
                </h3>
                {metrics.map(([name, field, format]) => (
                  <div className="compare-row" key={name}>
                    <div className="bar">
                      {name}
                      <b>{format(s[field])}</b>
                    </div>
                    <Meter value={s[field] || 0} max={Math.max(before[field] || 0, data[field] || 0)} />
                  </div>
                ))}
                <h3>高频方法</h3>
                {methods(s.cpu)
                  .slice(0, 12)
                  .map(([name, n]) => (
                    <div className="bar" key={name}>
                      <code title={name}>{stackName(name)}</code>
                      {percent((n / s.cpu.length) * 100)}
                    </div>
                  ))}
                {!s.cpu.length && <p>该段没有方法采样。</p>}
              </section>
            ))}
          </div>
          <Button onClick={() => pin()}>清除基准</Button>
        </>
      )}
    </>
  )
}
