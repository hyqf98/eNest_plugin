/** 当前分享的文件选择、取件信息和下载日志，只切换已分享文件的展示内容。 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Select } from '../ui/index.jsx'
import { fmtRemain, fmtTime } from '../js/util.mjs'

function DownloadCode({ url, localOnly }) {
  const canvasRef = useRef(null)
  const [failed, setFailed] = useState(false)
  useLayoutEffect(() => {
    const canvas = canvasRef.current
    try {
      const qr = window.qrcode(0, 'M')
      qr.addData(url)
      qr.make()
      const count = qr.getModuleCount()
      const scale = Math.max(2, Math.floor(124 / (count + 8)))
      const size = (count + 8) * scale
      const context = canvas.getContext('2d')
      canvas.width = size
      canvas.height = size
      context.fillStyle = '#ffffff'
      context.fillRect(0, 0, size, size)
      context.fillStyle = '#000000'
      for (let row = 0; row < count; row++) {
        for (let column = 0; column < count; column++) {
          if (qr.isDark(row, column)) context.fillRect((column + 4) * scale, (row + 4) * scale, scale, scale)
        }
      }
      setFailed(false)
    } catch {
      setFailed(true)
    }
  }, [url])
  return (
    <div className="qr-block">
      <canvas id="qr-canvas" ref={canvasRef} hidden={failed} aria-label="下载二维码" />
      <span className="qr-caption">{failed ? '二维码不可用，请复制链接' : localOnly ? '仅本机可用' : '手机扫码下载'}</span>
    </div>
  )
}

function Countdown({ expiresAt }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  return <span id="countdown" className="meter-value pk-mono">{fmtRemain(expiresAt - now)}</span>
}

export function ShareDetails({ share, logs, stopping, onStop, onCopy }) {
  const [fileId, setFileId] = useState(share.files[0].id)
  const file = share.files.find(item => item.id === fileId) ?? share.files[0]
  const ips = share.ips.length ? share.ips : ['127.0.0.1']
  const urls = ips.map(ip => `http://${ip}:${share.port}/d/${file.id}?code=${share.code}`)

  return (
    <div id="live-view" className="view">
      <div className="live-grid">
        <DownloadCode url={urls[0]} localOnly={!share.ips.length} />
        <div className="live-info">
          {share.files.length > 1 ? (
            <Select ariaLabel="选择下载文件" value={file.id} onChange={setFileId}
              options={share.files.map(item => ({ value: item.id, label: <span className="download-name" title={item.name}>{item.name}</span> }))} />
          ) : <span className="download-name" title={file.name}>{file.name}</span>}
          <div className="code-block">
            <span className="field-label">取件码</span>
            <span id="share-code" className="code-value pk-mono">{share.code}</span>
            <button id="copy-code" type="button" className="pk-btn pk-btn-sm" disabled={stopping}
              onClick={() => void onCopy(share.code)}>复制取件码</button>
          </div>
          <ul id="addr-list" className="addr-list pk-mono">
            {urls.map(url => (
              <li key={url}>
                <a href={stopping ? undefined : '#'} aria-disabled={stopping} title={`${url}（点击复制）`}
                  onClick={event => { event.preventDefault(); if (!stopping) void onCopy(url) }}>{url.replace(/^http:\/\//, '')}</a>
              </li>
            ))}
          </ul>
        </div>
        <div className="live-meter">
          <div className="meter-cell">
            <span className="meter-label">剩余</span>
            <Countdown expiresAt={share.expiresAt} />
          </div>
          <div className="meter-cell">
            <span className="meter-label">下载</span>
            <span id="dl-count" className="meter-value pk-mono">{share.downloads} 次</span>
          </div>
          <div className="meter-cell">
            <span className="meter-label">连接</span>
            <span id="conn-count" className="meter-value pk-mono">{share.activeConnections ?? 0}</span>
          </div>
          <button id="stop-btn" type="button" className="btn danger" disabled={stopping} onClick={onStop}>{stopping ? <><span className="enest-runner" aria-hidden="true" />停止中…</> : '停止分享'}</button>
        </div>
      </div>
      <div className="log-block">
        <p className="block-title">下载请求</p>
        <ul id="req-log" className="req-log pk-mono">
          {logs.length === 0 ? (
            <li className="pk-empty-state is-compact">
              <strong className="pk-empty-title">暂无下载请求</strong>
              <p className="pk-empty-hint">等待接收方扫码。</p>
            </li>
          ) : [...logs].reverse().map((item, index) => (
            <li key={`${item.ts}-${index}`}>
              <span className="r-file" title={item.file}>{item.file}</span>
              <span className="r-ip">{item.ip}</span>
              <span className="r-ip">{fmtTime(item.ts)}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
