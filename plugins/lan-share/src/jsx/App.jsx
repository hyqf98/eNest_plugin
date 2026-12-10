/**
 * 局域网传件主界面 —— React 版（原 src/js/main.js 命令式逻辑等价迁移）
 * DOM 结构 / 类名 / id 与原 index.html 完全一致，样式零改变；
 * 分享协议运行在插件自己的后端；文件仍由宿主原生选择器授权。
 * 业务核心 util.mjs / history.mjs 未改动；vendor qrcode.min.js 仍在 index.html 加载。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as React from 'react'
import * as UI from '../ui/index.jsx'
import { createToolSettings } from '@enest/plugin-kit/tool-settings'
import { logWarn } from '@enest/plugin-kit/log'
import { pkIcon } from '@enest/plugin-kit/icons'
import '@enest/plugin-kit/tool-settings.css'
import { fmtBytes, fmtTime, fmtRemain } from '../js/util.mjs'
import { loadHistory, pushHistory, recordFromShare, historyLine, historyMeta } from '../js/history.mjs'
import { createShareApi } from '../js/share-api.mjs'

const api = window.enest || window.zapi
const shareApi = createShareApi(api)

const DURATIONS = [5, 10, 30, 60]
const DEFAULT_PREFERENCES = { minutes: 10 }
const { SettingsFrame, SettingsGroup, SettingsSelect, usePreferences } = createToolSettings(React, UI)

export function App() {
  const kitRef = useRef(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const sharingPrefs = usePreferences('lan-share.preferences.v1', DEFAULT_PREFERENCES, (value) => ({
    minutes: DURATIONS.includes(value.minutes) ? value.minutes : DEFAULT_PREFERENCES.minutes,
  }))

  const [mode, setModeState] = useState('send') // send | receive
  const [picked, setPicked] = useState([])      // { handleId, name, size }
  const [durationOverride, setDurationOverride] = useState(null)
  const minutes = durationOverride ?? sharingPrefs.value.minutes
  const [share, setShare] = useState(null)      // LanShareStatus
  const [starting, setStarting] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [logs, setLogs] = useState([])
  const [history, setHistory] = useState([])
  const [deviceName, setDeviceName] = useState('')
  const [recvDir, setRecvDir] = useState('')
  const [statusText, setStatusText] = useState('')
  const [now, setNow] = useState(() => Date.now())

  const status = useCallback((text) => setStatusText(text || ''), [])

  const shareRef = useRef(share)
  shareRef.current = share
  const pickedRef = useRef(picked)
  pickedRef.current = picked
  const historyRef = useRef(history)
  historyRef.current = history

  const timerRef = useRef(null)
  const offRequestRef = useRef(null)
  const offStoppedRef = useRef(null)
  const offStatusRef = useRef(null)
  const nameTimerRef = useRef(null)
  const startingRef = useRef(false)
  const stoppingRef = useRef(false)
  const mountedRef = useRef(false)

  /* —— 分享中：倒计时/计数渲染（等价原 tick） —— */
  useEffect(() => {
    if (!share) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [share])

  /* —— 模式分段（setState 直驱 aria-selected / hidden，等价原 setMode） —— */

  /* —— 待发送队列（等价原 renderPicked） —— */
  const queueTotal = picked.length
    ? `${picked.length} 个文件 · 共 ${fmtBytes(picked.reduce((sum, p) => sum + p.size, 0))}`
    : ''

  const removePicked = useCallback((handleId) => {
    setPicked((prev) => prev.filter((p) => p.handleId !== handleId))
  }, [])

  const addFiles = useCallback(async (handlesOrFiles, selected = false) => {
    const list = Array.from(handlesOrFiles || [])
    if (!list.length) return
    const kit = kitRef.current
    try {
      const handles = selected ? list : await api.localFiles.fromDrop(list)
      let added = 0
      setPicked((prev) => {
        const next = [...prev]
        for (const h of handles) {
          if (h.kind !== 'file') continue
          if (next.some((p) => p.handleId === h.id)) continue
          if (next.some((p) => p.name === h.name && p.size === h.size)) continue
          next.push({ handleId: h.id, name: h.name, size: h.size })
          added++
        }
        return next
      })
      status(added ? `已加入 ${added} 个文件` : '文件已在队列中')
    } catch (err) {
      kit?.toast(err?.message || '拖入失败', 'error')
    }
  }, [status])

  const pickFiles = useCallback(() => {
    api.localFiles.pick({ kind: 'file', access: 'read', multiple: true })
      .then((handles) => addFiles(handles, true))
      .catch((error) => kitRef.current?.toast(error.message, 'error'))
  }, [addFiles])

  /* —— 投放区拖拽（等价原 bindDrop，depth 计数保留） —— */
  const [armed, setArmed] = useState(false)
  const dropDepth = useRef(0)
  const onDropZone = {
    onDragOver: (e) => { e.preventDefault(); setArmed(true) },
    onDragEnter: (e) => { e.preventDefault(); dropDepth.current++; setArmed(true) },
    onDragLeave: () => { dropDepth.current = Math.max(0, dropDepth.current - 1); if (!dropDepth.current) setArmed(false) },
    onDrop: (e) => {
      e.preventDefault(); dropDepth.current = 0; setArmed(false)
      void addFiles(e.dataTransfer?.files)
    },
    onClick: (e) => { if (e.target === e.currentTarget || e.target.closest('.dz-title,.dz-sub,.dz-glyph')) pickFiles() },
  }

  /* —— 二维码绘制（等价原 drawQr，canvas 逻辑原样） —— */
  const qrCanvasRef = useRef(null)
  const drawQr = useCallback((url) => {
    const canvas = qrCanvasRef.current
    if (!canvas) return
    try {
      const qr = window.qrcode(0, 'M')
      qr.addData(url)
      qr.make()
      const count = qr.getModuleCount()
      const scale = Math.max(2, Math.floor(124 / (count + 8)))
      const size = (count + 8) * scale
      const ctx = canvas.getContext('2d')
      canvas.width = size
      canvas.height = size
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, size, size)
      ctx.fillStyle = '#000000'
      for (let r = 0; r < count; r++) {
        for (let c = 0; c < count; c++) {
          if (qr.isDark(r, c)) ctx.fillRect((c + 4) * scale, (r + 4) * scale, scale, scale)
        }
      }
    } catch {
      status('二维码生成失败（地址过长），可复制下方链接手动输入')
    }
  }, [status])

  const shareUrls = useCallback((s) => {
    if (!s) return []
    const ips = s.ips.length ? s.ips : ['127.0.0.1']
    return ips.map((ip) => `http://${ip}:${s.port}/d/${s.files[0].id}?code=${s.code}`)
  }, [])

  /* —— 历史（storage v2，兼容 v1；等价原 loadAndRenderHistory/saveHistory） —— */
  const renderHistoryFrom = useCallback(async () => {
    const kit = kitRef.current
    if (!kit) return
    setHistory(loadHistory(await kit.load('history', [])))
  }, [])

  const saveHistory = useCallback(async (done) => {
    const kit = kitRef.current
    if (!kit) return
    const next = pushHistory(historyRef.current, recordFromShare(done))
    if (mountedRef.current) setHistory(next)
    historyRef.current = next
    await kit.save('history', { v: 2, entries: next }).catch((error) => { void logWarn('history', `分享历史保存失败：${error?.message ?? error}`) })
  }, [])

  /* —— 停止轮询与订阅（等价原 stopTick） —— */
  const stopTick = useCallback(() => {
    if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null }
    offRequestRef.current?.(); offRequestRef.current = null
    offStoppedRef.current?.(); offStoppedRef.current = null
    offStatusRef.current?.(); offStatusRef.current = null
  }, [])

  const finishShareRef = useRef(null)

  const startShare = useCallback(async () => {
    const pickedNow = pickedRef.current
    if (!pickedNow.length || startingRef.current) return
    startingRef.current = true
    setStarting(true)
    const kit = kitRef.current
    try {
      const started = await shareApi.start({
        files: pickedNow.map((p) => ({ handleId: p.handleId })),
        minutes,
      })
      if (!mountedRef.current) { await shareApi.stop(started.shareId); return }
      shareRef.current = started
      setShare(started)
      setLogs([])
      offRequestRef.current = shareApi.onRequest((event) => {
        if (event.shareId !== started.shareId) return
        setLogs((prev) => [...prev, { file: event.file, ip: event.ip, ts: event.ts }].slice(-50))
      })
      offStatusRef.current = shareApi.onStatus((current) => {
        if (current.shareId !== started.shareId) return
        shareRef.current = current
        setShare(current)
      })
      offStoppedRef.current = shareApi.onStopped((event) => {
        if (event.shareId !== started.shareId) return
        const message = event.reason === 'expired' ? '分享已到期，自动关闭'
          : event.reason === 'backend exited' ? '分享后端已退出，分享已停止' : '分享已停止'
        // 非到期停止对用户只显示「分享已停止」，这里把真实原因留进运行日志便于排查服务故障。
        if (event.reason !== 'expired') void logWarn('share-stopped', `分享停止，原因：${event.reason || '未知'}`)
        finishShareRef.current?.(message, event.status)
      })
      let checking = false
      timerRef.current = setInterval(async () => {
        if (checking || Date.now() < started.expiresAt + 1500) return
        checking = true
        try {
          const cur = await shareApi.status(started.shareId)
          if (mountedRef.current && shareRef.current?.shareId === started.shareId && (!cur || cur.stopped)) {
            finishShareRef.current?.('分享已到期，自动关闭', cur)
          }
        } catch {
          if (mountedRef.current && shareRef.current?.shareId === started.shareId) status('无法确认分享状态，请停止分享或关闭插件')
        } finally {
          checking = false
        }
      }, 1000)
      void saveHistory(started)
      try { if (api.notify) await api.notify({ title: '局域网传件已开启', body: `取件码 ${started.code}，${minutes} 分钟内有效` }) } catch { /* notify 可能被拒 */ }
    } catch (err) {
      if (mountedRef.current) kit?.toast(err?.message || '启动分享失败', 'error')
    } finally {
      startingRef.current = false
      if (mountedRef.current) setStarting(false)
    }
  }, [minutes, saveHistory, status])

  const finishShare = useCallback((message, finalStatus) => {
    if (!shareRef.current) return
    const done = finalStatus || shareRef.current
    shareRef.current = null
    stopTick()
    setShare(null)
    setPicked([])
    setStatusText('')
    void saveHistory(done)
    if (message) {
      kitRef.current?.toast(message, 'info')
      try { if (api.notify) void api.notify({ title: '局域网传件', body: message }) } catch { /* ignored */ }
    }
  }, [stopTick, saveHistory])
  finishShareRef.current = finishShare

  const stopShare = useCallback(async () => {
    const id = shareRef.current?.shareId
    if (!id || stoppingRef.current) return
    stoppingRef.current = true
    setStopping(true)
    try {
      await shareApi.stop(id)
      const done = await shareApi.status(id)
      if (mountedRef.current && shareRef.current?.shareId === id) finishShare('分享已停止', done)
    } catch (error) {
      if (mountedRef.current) kitRef.current?.toast(error.message || '无法确认停止，请关闭插件', 'error')
    } finally {
      stoppingRef.current = false
      if (mountedRef.current) setStopping(false)
    }
  }, [finishShare])

  /* —— 设备名 / 接收目录（等价原 bindPrefs，400ms 防抖保留） —— */
  const onDeviceNameInput = useCallback((e) => {
    const value = e.target.value
    setDeviceName(value)
    clearTimeout(nameTimerRef.current)
    nameTimerRef.current = setTimeout(() => {
      void kitRef.current?.save('deviceName', value.trim().slice(0, 24)).catch((error) => { void logWarn('prefs', `设备名保存失败：${error?.message ?? error}`) })
    }, 400)
  }, [])

  const pickDir = useCallback(() => {
    api.localFiles.pick({ kind: 'directory', access: 'read' })
      .then(async (handles) => {
        const dir = handles?.find((h) => h.kind === 'directory')
        if (!dir) return
        const next = dir.displayPath || dir.name || '已选择的目录'
        setRecvDir(next)
        await kitRef.current?.save('recvDir', next).catch((error) => { void logWarn('prefs', `接收目录偏好保存失败：${error?.message ?? error}`) })
        kitRef.current?.toast('已记住接收目录', 'success')
      })
      .catch((error) => kitRef.current?.toast(error.message, 'error'))
  }, [])

  const onPickDirClick = useCallback(() => { void pickDir() }, [pickDir])

  /* —— Quick / 桌面双形态（等价原 kit.onMode） —— */
  const modeRef = useRef(null)
  modeRef.current = (nextMode) => {
    document.documentElement.dataset.mode = nextMode
    if (nextMode === 'quick') {
      const live = shareRef.current != null
      void api.ui.setHeight(live ? 560 : 430).catch(() => {})
    }
  }

  /* —— 宿主适配器：PluginKit 一次初始化，回调用 latest-ref 桥接 —— */
  const startRef = useRef(startShare)
  startRef.current = startShare

  useEffect(() => {
    mountedRef.current = true
    const kit = window.PluginKit.create({ title: '局域网传件', height: 480 })
    kitRef.current = kit
    modeRef.current(kit.mode)
    kit.onMode((nextMode) => modeRef.current?.(nextMode))
    // The native backend shutdown also closes sockets if the page cannot acknowledge close.
    const offBeforeClose = api?.onBeforeClose?.(() => {
      const cur = shareRef.current
      if (cur) return shareApi.stop(cur.shareId).catch(() => {})
    })
    let alive = true
    void (async () => {
      await kit.ready
      if (!alive) return
      await renderHistoryFrom()
      if (!alive) return
      setDeviceName(String(await kit.load('deviceName', '') || ''))
      setRecvDir(String(await kit.load('recvDir', '') || ''))
    })()
    return () => {
      alive = false
      mountedRef.current = false
      offBeforeClose?.()
      clearTimeout(nameTimerRef.current)
      stopTick()
      kit.destroy?.()
    }
  }, [renderHistoryFrom, stopTick])

  /* —— 分享中实时渲染二维码（等价原 renderLive 中的 drawQr） —— */
  const urls = useMemo(() => shareUrls(share), [share?.shareId, shareUrls])
  useEffect(() => {
    if (share && urls[0]) drawQr(urls[0])
  }, [urls, drawQr, share])

  const send = mode === 'send'
  const logRows = logs.slice(-50).reverse()

  return (
    <main className="lan-app">
      <header className="app-head">
        <h1 className="shell-only">局域网分享</h1>
        <div className="mode-seg" role="tablist" aria-label="发送或接收">
          <button id="mode-send" type="button" className="mode-btn" role="tab" aria-selected={send}
            onClick={() => setModeState('send')}>发送</button>
          <button id="mode-receive" type="button" className="mode-btn" role="tab" aria-selected={!send}
            onClick={() => setModeState('receive')}>接收</button>
        </div>
        <UI.SettingsGear className="pk-set-inline" onClick={() => setSettingsOpen(true)} />
      </header>

      <div className="layout">
        {/* 主舞台：发送（投放 / 分享中） */}
        <section className="stage panel" id="send-panel" role="tabpanel" aria-label="发送" hidden={!send}>
          {/* 待发送：大投放区 */}
          {!share ? (
            <div id="idle-view" className="view">
              <div id="drop-zone" className={'drop-zone' + (armed ? ' armed' : '')} {...onDropZone}>
                <svg className="dz-glyph" viewBox="0 0 48 48" aria-hidden="true">
                  <path d="M24 30V10m0 0l-8 8m8-8l8 8" />
                  <path d="M10 32v4a4 4 0 0 0 4 4h20a4 4 0 0 0 4-4v-4" />
                </svg>
                <p className="dz-title">把文件拖到这里</p>
                <p className="dz-sub">仅限本机局域网 · 6 位取件码</p>
                <button id="pick-btn" type="button" className="btn primary"
                  onClick={(e) => { e.stopPropagation(); pickFiles() }}>选择文件</button>
              </div>
              <ul id="picked-list" className="picked-list" hidden={picked.length === 0}>
                {picked.map((item) => (
                  <li key={item.handleId}>
                    <span className="f-name" title={item.name}>{item.name}</span>
                    <span className="f-size">{fmtBytes(item.size)}</span>
                    <button type="button" className="pk-iconbtn pk-iconbtn--sm" data-tone="danger"
                      aria-label={`移除 ${item.name}`} title={`移除 ${item.name}`}
                      onClick={() => removePicked(item.handleId)}
                      dangerouslySetInnerHTML={{ __html: pkIcon('trash') }} />
                  </li>
                ))}
              </ul>
              <div id="queue-bar" className="queue-bar" hidden={picked.length === 0}>
                <span id="queue-total" className="queue-total pk-mono">{queueTotal}</span>
                <div className="duration-row">
                  <span className="field-label">有效时长</span>
                  <div className="segmented" id="duration" role="group" aria-label="分享时长">
                    {DURATIONS.map((min) => (
                      <button key={min} type="button" data-min={min} aria-pressed={minutes === min}
                        onClick={() => setDurationOverride(min)}>{min} 分</button>
                    ))}
                  </div>
                  <button id="start-btn" type="button" className="btn primary" disabled={picked.length === 0 || starting}
                    onClick={() => void startShare()}>{starting ? '正在开启…' : '开始分享'}</button>
                </div>
              </div>
            </div>
          ) : (
            /* 分享中：码 + 二维码 + 地址 + 状态 + 日志 */
            <div id="live-view" className="view">
              <div className="live-grid">
                <div className="qr-block">
                  <canvas id="qr-canvas" ref={qrCanvasRef} width="148" height="148" aria-label="下载二维码"></canvas>
                  <span className="qr-caption">手机扫码即下</span>
                </div>
                <div className="live-info">
                  <div className="code-block">
                    <span className="field-label">取件码</span>
                    <span id="share-code" className="code-value pk-mono">{share.code}</span>
                    <button id="copy-code" type="button" className="pk-iconbtn pk-iconbtn--sm"
                      aria-label="复制" title="复制"
                      onClick={() => { void kitRef.current?.copy(share.code) }}
                      dangerouslySetInnerHTML={{ __html: pkIcon('copy') }} />
                  </div>
                  <ul id="addr-list" className="addr-list pk-mono">
                    {urls.map((url) => (
                      <li key={url}>
                        <a href="#" title={`${url}（点击复制）`}
                          onClick={(e) => { e.preventDefault(); void kitRef.current?.copy(url) }}>{url.replace(/^http:\/\//, '')}</a>
                      </li>
                    ))}
                  </ul>
                  <div className="live-meter">
                    <div className="meter-cell">
                      <span className="meter-label">剩余</span>
                      <span id="countdown" className="meter-value pk-mono">{fmtRemain(share.expiresAt - now)}</span>
                    </div>
                    <div className="meter-cell">
                      <span className="meter-label">下载</span>
                      <span id="dl-count" className="meter-value pk-mono">{`${share.downloads} 次`}</span>
                    </div>
                    <div className="meter-cell">
                      <span className="meter-label">连接</span>
                      <span id="conn-count" className="meter-value pk-mono">{String(share.activeConnections ?? 0)}</span>
                    </div>
                    <button id="stop-btn" type="button" className="btn danger" disabled={stopping} onClick={() => void stopShare()}>{stopping ? '停止中…' : '停止分享'}</button>
                  </div>
                </div>
              </div>
              <div className="log-block">
                <p className="block-title">下载请求</p>
                <ul id="req-log" className="req-log pk-mono">
                  {logRows.length === 0 ? (
                    <li className="pk-empty-state">
                      <strong className="pk-empty-title">暂无下载请求</strong>
                      <p className="pk-empty-hint">等待接收方扫码。</p>
                    </li>
                  ) : logRows.map((item, i) => (
                    <li key={`${item.ts}-${i}`}>
                      <span className="r-file" title={item.file}>{item.file}</span>
                      <span className="r-ip">{item.ip}</span>
                      <span className="r-ip">{fmtTime(item.ts)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        </section>

        {/* 接收面板（本机作为接收端说明 + 接收目录记忆） */}
        <section className="panel" id="receive-panel" role="tabpanel" aria-label="接收" hidden={send}>
          <div className="view">
            <p className="block-title">在本机接收</p>
            <ol className="steps">
              <li>请发送方开启分享并出示二维码</li>
              <li>浏览器打开地址，输入取件码即可下载</li>
              <li>本插件不做接收端服务，接收经系统浏览器完成</li>
            </ol>
            <p className="block-title">接收目录</p>
            <div className="recv-dir">
              <span id="recv-dir" className={'recv-dir-value pk-mono' + (recvDir ? '' : ' empty')}
                title={recvDir || ''}>{recvDir || '未设置（使用浏览器默认下载目录）'}</span>
              <button id="pick-dir-btn" type="button" className="btn ghost" onClick={onPickDirClick}>选择目录</button>
            </div>
            <p className="hint">记忆常用接收目录，浏览器下载时可直接定位。</p>
          </div>
        </section>

        {/* 侧栏：设备名 + 历史 */}
        <aside className="side">
          <div className="panel device-panel">
            <p className="block-title">本机名称</p>
            <div className="device-row">
              <input id="device-name" className="device-input" type="text" maxLength={24}
                placeholder="如：演示工作台" aria-label="设备自定义名称"
                value={deviceName} onInput={onDeviceNameInput} />
            </div>
          </div>
          <div className="panel history-panel">
            <div className="panel-head">
              <p className="block-title">分享历史</p>
              <button id="clear-history" type="button" className="pk-iconbtn pk-iconbtn--sm" data-tone="danger" hidden={history.length === 0}
                aria-label="清空" title="清空"
                onClick={async () => {
                  setHistory([])
                  historyRef.current = []
                  await kitRef.current?.save('history', { v: 2, entries: [] }).catch((error) => { void logWarn('history', `清空历史保存失败：${error?.message ?? error}`) })
                }}
                dangerouslySetInnerHTML={{ __html: pkIcon('trash') }} />
            </div>
            <ul id="history-list" className="history-list">
              {history.length === 0 && (
                <li className="pk-empty-state"><strong className="pk-empty-title">暂无分享记录</strong></li>
              )}
              {history.slice(0, 12).map((entry) => (
                <li key={entry.id}>
                  <span className="h-files" title={entry.names}>{historyLine(entry)}</span>
                  <span className="h-meta">{historyMeta(entry)}</span>
                </li>
              ))}
            </ul>
          </div>
        </aside>
      </div>

      <p id="status" role="status" aria-live="polite" className="status-line">{statusText}</p>
      <SettingsFrame open={settingsOpen} onClose={() => setSettingsOpen(false)} title="局域网分享设置" status={sharingPrefs.status}>
        <SettingsGroup title="新建分享">
          <SettingsSelect label="默认有效期" note="仅影响新建的分享，不延长已发出的链接。" value={sharingPrefs.value.minutes}
            choices={DURATIONS.map(value => [value, `${value} 分钟`])} disabled={!sharingPrefs.ready}
            onChange={async (value) => { if (await sharingPrefs.setPreference('minutes', Number(value))) setDurationOverride(null) }} />
        </SettingsGroup>
      </SettingsFrame>
    </main>
  )
}
