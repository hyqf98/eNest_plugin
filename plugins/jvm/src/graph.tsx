/** 复用同一棵调用树显示线程栈与代码热点，路径按调用方到被调用方排列。 */
import { lazy, Suspense, useMemo, useState } from 'react'
import { Button, Empty, Help, Icon, Meter } from './controls'
import { decimal, percent, stackName } from './format'
export const Plot = lazy(() => import('./plots'))
export const AreaMap = lazy(() => import('./plots').then((m) => ({ default: m.AreaMap })))
export function GraphLoading() {
  return <Empty busy>正在绘制…</Empty>
}
interface Branch {
  name: string
  weight: number
  children: Map<string, Branch>
}
function tree(stacks: string[][]) {
  const root: Branch = { name: '全部调用', weight: 0, children: new Map() }
  for (const frames of stacks) {
    if (!frames.length) continue
    root.weight++
    let node = root
    for (const frame of frames.slice(-96).reverse()) {
      let child = node.children.get(frame)
      if (!child) {
        child = { name: frame, weight: 0, children: new Map() }
        node.children.set(frame, child)
      }
      child.weight++
      node = child
    }
  }
  return root
}
function children(node: Branch) {
  return Array.from(node.children.values()).sort((a, b) => b.weight - a.weight)
}
export function Flame({
  stacks,
  compact = false,
  treeView = false,
}: {
  stacks: string[][]
  compact?: boolean
  treeView?: boolean
}) {
  const [path, focus] = useState<string[]>([])
  const root = useMemo(() => tree(stacks), [stacks])
  let node = root
  const valid: string[] = []
  for (const key of path) {
    const child = node.children.get(key)
    if (!child) break
    valid.push(key)
    node = child
  }
  if (!root.weight) return <Empty>这段时间还没有调用栈样本。录制性能或导入线程文件后即可查看。</Empty>
  const levels: { item: Branch; left: number; keys: string[] }[][] = []
  function walk(item: Branch, keys: string[], left: number, depth: number) {
    if (item.weight / node.weight < 0.002 || depth >= (compact ? 6 : 96)) return
    levels[depth] ??= []
    levels[depth].push({ item, left, keys })
    let x = left
    for (const c of children(item)) {
      walk(c, [...keys, c.name], x, depth + 1)
      x += (c.weight / node.weight) * 100
    }
  }
  if (!treeView) walk(node, valid, 0, 0)
  return (
    <div className="flame-wrap">
      <div className="bar">
        <div className="inline shrink">
          <b>{treeView ? '调用树' : '火焰图'}</b>
          {!treeView && <Help term="火焰图" />}
          <small className="clip" title={node.name}>
            {valid.length ? node.name : decimal(root.weight) + ' 份样本'}
          </small>
        </div>
        {!!valid.length && (
          <div className="inline">
            <Button size="sm" onClick={() => focus(valid.slice(0, -1))}>
              上一级
            </Button>
            <Button size="sm" onClick={() => focus([])}>
              全部
            </Button>
          </div>
        )}
      </div>
      {treeView ? (
        <div className="stack-list">
          {children(node).map((item) => (
            <Button key={item.name} className="stack-node" onClick={() => focus([...valid, item.name])}>
              <Icon name={item.children.size ? 'chevronRight' : 'minus'} />
              <code>{item.name}</code>
              <Meter max={node.weight} value={item.weight} />
              {item.weight}
            </Button>
          ))}
          {!node.children.size && <Empty>已到达采样时正在执行的方法。</Empty>}
        </div>
      ) : (
        <div className="flame">
          {levels.map((level, index) => (
            <div className="flame-row" key={index}>
              {level.map(({ item, left, keys }) => (
                <button
                  type="button"
                  key={left}
                  className={'branch level' + ((index + Math.round(left / 25)) % 6)}
                  style={{ left: left + '%', width: (item.weight / node.weight) * 100 + '%' }}
                  title={item.name + ' · ' + item.weight + ' 份 · ' + percent((item.weight / root.weight) * 100)}
                  onClick={() => focus(index ? keys : valid.slice(0, -1))}
                >
                  {item.weight / node.weight > 0.055 ? stackName(item.name) : ''}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
export function Series({
  data,
  labels,
  name,
  format,
}: {
  data: (number | undefined)[]
  labels: string[]
  name: string
  format: (n: number) => string
}) {
  return (
    <Suspense fallback={<GraphLoading />}>
      <Plot
        label={name}
        option={{
          grid: { left: 76, right: 16, bottom: 30, top: 16 },
          xAxis: { type: 'category', data: labels, boundaryGap: false, axisLabel: { hideOverlap: true } },
          yAxis: {
            type: 'value',
            axisLabel: { formatter: format },
            splitLine: { lineStyle: { color: '#8999ad25' } },
          },
          tooltip: { trigger: 'axis', renderMode: 'richText', valueFormatter: format },
          series: [
            {
              type: 'line',
              name,
              data,
              showSymbol: data.length < 20,
              areaStyle: { opacity: 0.13 },
              lineStyle: { width: 2 },
            },
          ],
        }}
      />
    </Suspense>
  )
}
