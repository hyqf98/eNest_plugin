/** 独立的静态报告，所有外部文本编码后写入，省略连接信息和文件、网络明细。 */
import { methods, type Scope } from './analysis'
import { bytes, dateTime, decimal, elapsed, percent, startup } from './format'
import type { Session } from './shared/contracts'
import { api, call } from './useWorkbench'
import css from './report.css?raw'

function escape(value: unknown) {
  return String(value ?? '—')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}
function chart(label: string, series: (number | undefined)[], format: (v: number) => string) {
  const values = series.filter((n): n is number => n != null && Number.isFinite(n))
  if (!values.length) return ''
  const max = Math.max(...values)
  const line = values
    .map(
      (n, i) =>
        Math.round((800 * i) / Math.max(1, values.length - 1)) + ',' + Math.round(82 - (76 * n) / Math.max(1, max)),
    )
    .join(' ')
  return (
    '<h3>' +
    label +
    ' · 峰值 ' +
    format(max) +
    '</h3><svg viewBox="0 0 800 88"><polyline points="' +
    line +
    '"/></svg>'
  )
}
function table(title: string, labels: string[], rows: unknown[][]) {
  if (!rows.length) return ''
  return (
    '<h2>' +
    title +
    '</h2><table><thead><tr>' +
    labels.map((t) => '<th>' + t + '</th>').join('') +
    '</tr></thead><tbody>' +
    rows.map((row) => '<tr>' + row.map((v) => '<td>' + escape(v) + '</td>').join('') + '</tr>').join('') +
    '</tbody></table>'
  )
}
export async function exportReport(session: Session, data: Scope) {
  const handle = await api.localFiles.pickSave({ defaultName: 'JVM-性能分析.html' })
  if (!handle) return false
  try {
    const title = 'JVM 洞察 · ' + escape(session.target.name)
    const html = [
      '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>' +
        title +
        '</title><style>' +
        css +
        '</style><main><h1>' +
        title +
        '</h1>',
      '<p>' + dateTime(data.span.from) + ' 至 ' + dateTime(data.span.to) + '</p>',
      '<p>平均处理器占用 ' +
        percent(data.avgCpu) +
        '　平均堆内存 ' +
        bytes(data.avgHeap) +
        '　暂停 95 分位 ' +
        elapsed(data.p95) +
        '</p>',
      table(
        '诊断线索',
        ['现象', '依据', '下一步'],
        data.findings.map((item) => [item.title, item.detail, item.next]),
      ),
      chart(
        '处理器',
        data.frames.map((f) => f.cpu),
        percent,
      ),
      chart(
        '堆内存',
        data.frames.map((f) => f.heap),
        bytes,
      ),
      chart(
        '阻塞线程',
        data.frames.map((f) => f.blocked),
        decimal,
      ),
      table(
        '热点方法',
        ['方法与代码位置', '样本量', '占比'],
        methods(data.cpu)
          .slice(0, 40)
          .map(([m, n]) => [m, n, percent((n / data.cpu.length) * 100)]),
      ),
      table(
        '内存与回收配置',
        ['设置', '指定值', '运行时'],
        startup(session.env || {}, data.frame).map((o) => [o.name, o.value, o.actual]),
      ),
      table(
        '对象统计',
        ['类型', '数量', '大小'],
        (session.heap?.rows || []).slice(0, 50).map((r) => [r.name, r.count, bytes(r.bytes)]),
      ),
      table(
        '大对象',
        ['类型', '自身大小', '保留大小'],
        (session.heap?.objects || [])
          .slice()
          .sort((a, b) => b.bytes - a.bytes)
          .slice(0, 30)
          .map((o) => [o.name, bytes(o.bytes), bytes(o.retained)]),
      ),
      table(
        '线程栈',
        ['线程', '状态', '当前代码位置'],
        (data.dump?.threads || []).slice(0, 100).map((t) => [t.name, t.state, t.frames[0]]),
      ),
      '<p>' + escape(session.heap?.note || session.note || '') + '</p></main></html>',
    ].join('')
    await call('save', handle.id, html)
    return true
  } finally {
    await api.localFiles.release([handle.id])
  }
}
