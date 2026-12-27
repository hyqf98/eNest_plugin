/** 从粘贴的启动脚本、VM.command_line 和启动日志里只提取容量与回收参数。原文只在当前弹窗使用。 */
import { useMemo, useState } from 'react'
import { Button, Help, Icon, Input, Meter, Modal } from './controls'
import { bytes, startup } from './format'
import type { Environment, Frame } from './shared/contracts'

export function LaunchTable({ env, frame }: { env: Environment; frame?: Frame }) {
  const [q, set] = useState('')
  const options = startup(env, frame)
  const filtered = options.filter((o) =>
    (o.name + ' ' + o.key + ' ' + (o.raw || '')).toLowerCase().includes(q.toLowerCase()),
  )
  const sizes = options.filter(
    (o) =>
      [
        'MaxHeapSize',
        'InitialHeapSize',
        'MaxMetaspaceSize',
        'MaxDirectMemorySize',
        'ThreadStackSize',
        'ReservedCodeCacheSize',
        'NewSize',
      ].includes(o.key) && o.raw,
  )
  return (
    <>
      <div className="bar">
        <h3>内存与回收选项</h3>
        <Input type="search" placeholder="例如 Xmx、栈、元空间" value={q} onChange={(e) => set(e.target.value)} />
      </div>
      <pre className="args">{env.args?.join(' ') || '未采集到显式内存参数'}</pre>
      {!frame && !!sizes.length && (
        <div className="stats">
          {sizes.map((s) => (
            <div className="stat" key={s.key}>
              <small>{s.name}</small>
              <strong>{s.value}</strong>
            </div>
          ))}
        </div>
      )}
      <p>
        按启动顺序展示，同名选项取末次指定值。
        {env.flags ? '实际值来自运行中的虚拟机，可能经过对齐或自动调整。' : '连接应用后可以查看运行时实际值。'}
      </p>
      <table>
        <thead>
          <tr>
            <th>用途</th>
            <th>启动参数</th>
            <th>指定值</th>
            {env.flags && <th>实际值</th>}
          </tr>
        </thead>
        <tbody>
          {filtered.map((o) => (
            <tr key={o.key}>
              <td>
                <div className="inline">
                  {o.name}
                  {o.help && <Help term={o.name} text={o.help} />}
                </div>
              </td>
              <td>
                <code>{o.raw || o.key}</code>
              </td>
              <td>{o.value || '未指定'}</td>
              {env.flags && <td>{o.actual}</td>}
            </tr>
          ))}
        </tbody>
      </table>
      {!filtered.length && <p>没有找到匹配的内存或回收选项。</p>}
    </>
  )
}

export function LaunchTool() {
  const [open, show] = useState(false),
    [command, set] = useState('')
  const args = useMemo(
    () =>
      command
        .replace(/["'\\\r\n]/g, ' ')
        .split(/\s+/)
        .filter((arg) =>
          /^-X(?:m[sxn]|ss)\d+[kKmMgGtT]?$|^-XX:(?:[+-][a-zA-Z\d]+|[a-zA-Z\d]+=(?:[\d.]+[kKmMgGtT]?|summary|detail|off|true|false))$/.test(
            arg,
          ),
        )
        .slice(0, 150),
    [command],
  )
  const close = () => {
    set('')
    show(false)
  }
  return (
    <>
      <Button className="launch-tool" onClick={() => show(true)}>
        <Icon name="terminal" />
        解析启动命令
      </Button>
      {open && (
        <Modal title="解析 JVM 启动命令" close={close} wide>
          <p>可粘贴完整命令或一组参数。仅在本页提取内存和回收选项，关闭即清空。</p>
          <textarea
            className="pk-input launch-text"
            aria-label="启动命令"
            value={command}
            maxLength={64000}
            spellCheck={false}
            onChange={(e) => set(e.target.value)}
            placeholder="java -Xms512m -Xmx4g -Xss1m -XX:MaxDirectMemorySize=256m -jar app.jar"
          />
          {!!command && <LaunchTable env={{ args }} />}
        </Modal>
      )}
    </>
  )
}

export function NativeAreas({ report }: { report?: string }) {
  if (!report) return null
  const rows = Array.from(
    report.matchAll(/(?:^\s*-\s*|\(\s*)([\w ]+?)\s*(?:\(|:\s*)reserved=(\d+)KB,\s*committed=(\d+)KB/gm),
    (m) => ({ name: m[1].trim(), reserved: Number(m[2]) * 1024, committed: Number(m[3]) * 1024 }),
  )
  const label: Record<string, string> = {
    'Java Heap': 'Java 堆',
    Class: '类信息',
    Thread: '线程',
    stack: '线程栈',
    Code: '代码缓存',
    GC: '垃圾回收',
    Compiler: '编译器',
    Metaspace: '元空间',
    Other: '其他',
  }
  if (!rows.length)
    return (
      <p>
        当前没有原生内存数据。用 <code>-XX:NativeMemoryTracking=summary</code> 启动应用后可查看已提交和预留容量。
      </p>
    )
  return (
    <>
      <h3>各区域已提交 / 预留容量</h3>
      <p>预留像先留出位置，已提交是系统已经承诺可用的部分。线程栈包含在线程总量中。</p>
      {rows.map((r, i) => (
        <div className="native-bar" key={i}>
          <span>{label[r.name] || r.name}</span>
          <Meter value={r.committed} max={r.reserved} />
          <b>
            {bytes(r.committed)} / {bytes(r.reserved)}
          </b>
        </div>
      ))}
      <details>
        <summary>查看原始统计</summary>
        <pre>{report}</pre>
      </details>
    </>
  )
}
