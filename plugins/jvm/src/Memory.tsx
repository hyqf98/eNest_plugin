/** 堆内存区域、按类统计与堆转储的对象视图分开呈现，避免把一类对象的总和当成单体。 */
import { Suspense, useMemo, useState } from 'react'
import type { Heap, HeapObject, JobType, Session } from './shared/contracts'
import { Button, Choice, Empty, Help, Input, Meter, Stat, Switcher } from './controls'
import { AreaMap, GraphLoading, Plot, Series } from './graph'
import { NativeAreas } from './Startup'
import { bytes, decimal, clock, dateTime, mb, percent, readable, simple } from './format'
import type { Scope } from './analysis'

export interface DetailProps {
  session: Session
  data: Scope
  run: (type: JobType, seconds?: number) => void
  busy: boolean
  openFiles: () => void
}
export function Memory({ data, session, run, busy }: DetailProps) {
  const [metric, setMetric] = useState('堆内存')
  const { frame: f, frames } = data
  const metrics: Record<string, 'heap' | 'nonHeap' | 'direct' | 'allocation' | 'rss'> = {
    堆内存: 'heap',
    非堆: 'nonHeap',
    直接内存: 'direct',
    分配速度: 'allocation',
    进程内存: 'rss',
  }
  const key = metrics[metric]
  const pool = f?.pools || []
  const actual = pool.filter((p) => p.used > 0)
  const note = session.env?.nativeMemory
  return (
    <>
      <div className="stats">
        <Stat label="堆已用" value={bytes(f?.heap)} term="堆内存" />
        <Stat label="已申请" value={bytes(f?.committed)} />
        <Stat label="堆上限" value={bytes(f?.max)} />
        <Stat label="非堆" value={bytes(f?.nonHeap)} />
        <Stat label="直接内存" value={bytes(f?.direct)} term="直接内存" />
        <Stat label="每秒分配" value={bytes(f?.allocation)} term="分配量" />
      </div>
      <div className="split">
        <section>
          <div className="bar">
            <h3>内存变化</h3>
            <Choice
              label="内存指标"
              value={metric}
              change={setMetric}
              options={['堆内存', '非堆', '直接内存', '分配速度', '进程内存']}
            />
          </div>
          {frames.some((x) => x[key] != null) ? (
            <Series
              name={metric}
              labels={frames.map((x) => clock(x.at))}
              data={frames.map((x) => x[key])}
              format={bytes}
            />
          ) : (
            <Empty>所选区间未采集这个指标。</Empty>
          )}
        </section>
        <section>
          <div className="bar">
            <h3>各区域占用</h3>
            <Help term="元空间" />
          </div>
          {!actual.length ? (
            <Empty>连接深入分析后可读取内存池。</Empty>
          ) : (
            actual.map((p) => (
              <div className="pool" key={p.name}>
                <div className="bar">
                  <span>{p.name}</span>
                  <b>
                    {bytes(p.used)} / {bytes(p.max > 0 ? p.max : p.committed)}
                  </b>
                </div>
                <Meter value={p.used} max={p.max > 0 ? p.max : p.committed} />
                <small>
                  {p.max > 0 ? '上限' : '已申请'} ·{' '}
                  {percent((p.used / Math.max(1, p.max > 0 ? p.max : p.committed)) * 100)}
                </small>
              </div>
            ))
          )}
          {f?.mapped != null && <p>文件映射　{bytes(f.mapped)}</p>}
        </section>
      </div>
      {session.mode === 'live' && (
        <section>
          <div className="bar">
            <h3>原生内存</h3>
            <Button disabled={busy} onClick={() => run('native')}>
              读取内存明细
            </Button>
          </div>
          <p>
            需要在启动时配置 <code>-XX:NativeMemoryTracking=summary</code>
            ，可以查看线程栈、类和编译器实际申请的内存。
          </p>
          <NativeAreas report={note} />
        </section>
      )}
    </>
  )
}

function ObjectDetail({ item }: { item: HeapObject }) {
  return (
    <div className="object-detail">
      <h3 className="break">
        {item.name} <small>{item.id}</small>
      </h3>
      <div className="stats">
        <Stat label="自身大小" value={bytes(item.bytes)} term="自身大小" />
        <Stat label="保留大小" value={bytes(item.retained)} term="保留大小" />
        {item.length != null && <Stat label="数组长度" value={decimal(item.length)} />}
      </div>
      <div className="inline">
        <b>最近支配者</b>
        <Help term="支配者" />
      </div>
      <code className="break">{item.dominator || '未定位'}</code>
      <div className="inline">
        <b>最短根引用路径</b>
        <Help term="根引用" />
      </div>
      <div className="path">
        {item.path?.map((part, i) => (
          <code className="break" key={i}>
            {part}
          </code>
        )) || <small>未找到可用的强引用路径。</small>}
      </div>
      {!!item.children?.length && (
        <details>
          <summary>它直接引用的对象 · 最多 16 个</summary>
          {item.children.map((c, i) => (
            <div className="break" key={i}>
              {c}
            </div>
          ))}
        </details>
      )}
    </div>
  )
}
function Objects({ heap }: { heap: Heap }) {
  const [metric, change] = useState('自身大小')
  const [filter, limit] = useState('全部大小')
  const [selected, pick] = useState<string>()
  const [query, search] = useState('')
  const field = metric === '保留大小' ? 'retained' : 'bytes'
  const objects = (heap.objects || [])
    .filter(
      (x) =>
        Number(x[field]) >= (parseFloat(filter) || 0) * mb &&
        (x.name + ' ' + x.id).toLowerCase().includes(query.toLowerCase()),
    )
    .sort((a, b) => Number(b[field]) - Number(a[field]))
  const item = objects.find((x) => x.id === selected) || objects[0]
  return (
    <>
      <div className="bar">
        <div className="inline">
          <Switcher value={metric} options={['自身大小', '保留大小']} change={change} />
          <Help term={metric} />
        </div>
        <div className="inline">
          <Choice
            value={filter}
            options={['全部大小', '0.5 MB 以上', '1 MB 以上', '10 MB 以上', '100 MB 以上']}
            change={limit}
            label="大对象大小"
          />
          <Input
            type="search"
            placeholder="类名或对象地址"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </div>
      </div>
      {item ? (
        <div className="split wide">
          <div>
            <AreaMap
              items={objects.slice(0, 36).map((o) => ({ name: simple(o.name) + ' ' + o.id, value: o[field]! }))}
              choose={(i) => {
                if (objects[i]) pick(objects[i].id)
              }}
            />
            <small>
              面积表示{metric}。点击色块可查引用关系。{field === 'retained' ? '保留量可能重叠，请分别查看。' : ''}
            </small>
            <table>
              <thead>
                <tr>
                  <th>对象</th>
                  <th>地址</th>
                  <th>自身大小</th>
                  <th>保留大小</th>
                </tr>
              </thead>
              <tbody>
                {objects.map((o) => (
                  <tr key={o.id} className={item === o ? 'chosen' : ''}>
                    <td>
                      <Button className="link break" onClick={() => pick(o.id)}>
                        {o.name}
                      </Button>
                    </td>
                    <td>
                      <code>{o.id}</code>
                    </td>
                    <td>{bytes(o.bytes)}</td>
                    <td>{bytes(o.retained)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ObjectDetail item={item} />
        </div>
      ) : (
        <Empty>没有匹配的对象。可降低大小门槛或查看自身大小。</Empty>
      )}
    </>
  )
}
function Classes({ heap, base }: { heap: Heap; base?: Heap }) {
  const [query, search] = useState('')
  const [order, sort] = useState('总大小')
  const [page, setPage] = useState(0)
  const [kind, chart] = useState('矩形图')
  const rows = useMemo(() => {
    const previous = new Map(base?.rows.map((item) => [readable(item.name), item]))
    return heap.rows
      .map((item) => {
        const name = readable(item.name),
          before = previous.get(name)
        return {
          ...item,
          name,
          delta: before ? item.bytes - before.bytes : undefined,
          added: before ? item.count - before.count : undefined,
        }
      })
      .filter((r) => r.name.toLowerCase().includes(query.toLowerCase()))
      .sort((a, b) => {
        if (order === '数量') return b.count - a.count
        if (order === '平均大小') return b.bytes / b.count - a.bytes / a.count
        if (order === '新增大小') return (b.delta ?? -Infinity) - (a.delta ?? -Infinity)
        if (order === '新增数量') return (b.added ?? -Infinity) - (a.added ?? -Infinity)
        return b.bytes - a.bytes
      })
  }, [base, heap, query, order])
  const top = rows.slice(0, 30)
  const change = (s: string) => {
    search(s)
    setPage(0)
  }
  return (
    <>
      <div className="bar">
        <div className="inline">
          <Switcher value={kind} change={chart} options={['矩形图', '气泡图']} />
          <small>{kind === '矩形图' ? '面积代表同类对象总占用' : '横轴为数量，纵轴为平均大小，气泡代表总量'}</small>
        </div>
        <div className="inline">
          <Input type="search" placeholder="搜索对象类型" value={query} onChange={(e) => change(e.target.value)} />
          <Choice
            label="对象排序"
            value={order}
            options={['总大小', '数量', '平均大小', ...(base ? ['新增大小', '新增数量'] : [])]}
            change={(v) => {
              sort(v)
              setPage(0)
            }}
          />
        </div>
      </div>
      {kind === '矩形图' ? (
        <AreaMap
          items={top.map((r) => ({ name: r.name, value: r.bytes }))}
          choose={(i) => {
            if (top[i]) change(top[i].name)
          }}
        />
      ) : (
        <Plot
          label="对象数量与平均大小"
          choose={(i) => {
            if (top[i]) change(top[i].name)
          }}
          option={{
            grid: { top: 24, bottom: 32, right: 45, left: 80 },
            xAxis: { type: 'log', min: 1 },
            yAxis: { type: 'log', min: 1, axisLabel: { formatter: bytes } },
            series: [
              {
                type: 'scatter',
                data: top.map((r) => ({
                  name: r.name,
                  value: [r.count, Math.max(1, r.bytes / r.count)],
                  symbolSize: 9 + 42 * Math.sqrt(r.bytes / Math.max(1, heap.bytes)),
                })),
              },
            ],
          }}
        />
      )}
      {base && <p>与 {dateTime(base.at)} 对比。两份统计中都出现的类型才计算差值。</p>}
      <table>
        <thead>
          <tr>
            <th>类型</th>
            <th>实例数</th>
            <th>总大小</th>
            <th>平均大小</th>
            <th>占比</th>
            {base && (
              <>
                <th>新增数量</th>
                <th>新增大小</th>
              </>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.slice(page * 60, page * 60 + 60).map((r, i) => (
            <tr key={i}>
              <td className="break">{r.name}</td>
              <td>{decimal(r.count)}</td>
              <td>{bytes(r.bytes)}</td>
              <td>{bytes(r.bytes / r.count)}</td>
              <td>{percent((100 * r.bytes) / heap.bytes)}</td>
              {base && (
                <>
                  <td>{decimal(r.added)}</td>
                  <td>{r.delta == null ? '—' : (r.delta < 0 ? '−' : '+') + bytes(Math.abs(r.delta))}</td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="bar">
        <small>共 {rows.length} 种类型</small>
        <div className="inline">
          <Button disabled={!page} onClick={() => setPage(page - 1)}>
            上一页
          </Button>
          {page + 1}
          <Button disabled={rows.length <= (page + 1) * 60} onClick={() => setPage(page + 1)}>
            下一页
          </Button>
        </div>
      </div>
    </>
  )
}
export function HeapView({ session, run, busy, openFiles, base }: DetailProps & { base?: Heap }) {
  const heap = session.heap
  const [type, change] = useState(heap?.objects ? '单个对象' : '按类型')
  return (
    <>
      <div className="bar">
        <h3>对象与引用</h3>
        <div className="inline">
          <Button onClick={openFiles} disabled={busy}>
            导入堆转储
          </Button>
          {session.mode !== 'file' && (
            <Button disabled={busy} onClick={() => run('histogram')}>
              {heap ? '再次统计并对比' : '获取对象统计'}
            </Button>
          )}
        </div>
      </div>
      {!heap ? (
        <Empty>获取当前进程的对象统计，或打开 .hprof 堆文件查看单个大对象和引用路径。</Empty>
      ) : (
        <>
          <div className="stats">
            <Stat label="对象总量" value={decimal(heap.count)} />
            <Stat label="统计大小" value={bytes(heap.bytes)} />
            <Stat label="类型数" value={decimal(heap.classes)} />
            {heap.roots != null && <Stat label="根引用记录" value={decimal(heap.roots)} term="根引用" />}
            <Stat label="采集时间" value={clock(heap.at)} />
          </div>
          <p>{heap.note}</p>
          {heap.objects && <Switcher value={type} options={['单个对象', '按类型']} change={change} />}
          <Suspense fallback={<GraphLoading />}>
            {heap.objects && type === '单个对象' ? <Objects heap={heap} /> : <Classes heap={heap} base={base} />}
          </Suspense>
        </>
      )}
    </>
  )
}
