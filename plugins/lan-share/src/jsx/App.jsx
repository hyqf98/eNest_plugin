/**
 * 局域网传件主界面管理收发视图、待发队列与分享生命周期。
 * 分享协议运行在插件自己的后端，文件仍由宿主原生选择器授权。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import * as React from 'react'
import * as UI from '../ui/index.jsx'
import { createToolSettings } from '@enest/plugin-kit/tool-settings'
import { logWarn } from '@enest/plugin-kit/log'
import { pkIcon } from '@enest/plugin-kit/icons'
import '@enest/plugin-kit/tool-settings.css'
import { fmtBytes } from '../js/util.mjs'
import { loadHistory, pushHistory, recordFromShare, historyLine, historyMeta } from '../js/history.mjs'
import { createShareApi } from '../js/share-api.mjs'
import { startActivity } from '@enest/plugin-kit/activity'
import { ShareDetails } from './ShareDetails.jsx'

const api = window.enest || window.zapi
const shareApi = createShareApi(api)

const DURATIONS = [5, 10, 30, 60]
const DEFAULT_PREFERENCES = { minutes: 10 }
const { SettingsFrame, SettingsGroup, SettingsSelect, usePreferences } = createToolSettings(React, UI)

export function App() {
  const kitRef = useRef(null)
  const layoutRef = useRef(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const sharingPrefs = usePreferences('lan-share.preferences.v1', DEFAULT_PREFERENCES, (value) => ({
    minutes: DURATIONS.includes(value.minutes) ? value.minutes : DEFAULT_PREFERENCES.minutes,
  }))

  const [mode, setModeState] = useState('send') // send | receive
  const [picked, setPicked] = useState([])      // { handleId, name, size }
  const [durationOverride, setDurationOverride] = useState(null)
  const minutes = durationOverride ?? sharingPrefs.value.minutes
  const [share, setShare] = useState(null)      // LanShareStatus
  const [picking, setPicking] = useState(false)
  const [starting, setStarting] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [logs, setLogs] = useState([])
  const [history, setHistory] = useState([])
  const [deviceName, setDeviceName] = useState('')
  const [recvDir, setRecvDir] = useState('')
  const [statusText, setStatusText] = useState('')
  const queueBusy = picking || starting

  const status = useCallback((text) => setStatusText(text || ''), [])

  const shareRef = useRef(share)
  shareRef.current = share
  const historyRef = useRef(history)
  historyRef.current = history

  const timerRef = useRef(null)
  const offRequestRef = useRef(null)
  const offStoppedRef = useRef(null)
  const offStatusRef = useRef(null)
  const nameTimerRef = useRef(null)
  const pickingRef = useRef(false)
  const startingRef = useRef(false)
  const stoppingRef = useRef(false)
  const mountedRef = useRef(false)

  /* —— 待发送队列（等价原 renderPicked） —— */
  const queueTotal = picked.length
    ? `${picked.length} 个文件 · 共 ${fmtBytes(picked.reduce((sum, p) => sum + p.size, 0))}`
    : ''

  const removePicked = useCallback((handleId) => {
    setPicked(previous => previous.filter(item => item.handleId !== handleId))
    status('')
  }, [status])

  const pickFiles = useCallback(async (dropped) => {
    if (pickingRef.current || startingRef.current || shareRef.current) return
    pickingRef.current = true
    setPicking(true)
    try {
      const handles = dropped ? await api.localFiles.fromDrop(dropped)
        : await api.localFiles.pick({ kind: 'file', access: 'read', multiple: true })
      if (!mountedRef.current || !handles?.length) return
      const next = [...picked]
      for (const handle of handles) {
        if (handle.kind !== 'file') continue
        if (next.some(item => item.handleId === handle.id || (item.name === handle.name && item.size === handle.size))) continue
        next.push({ handleId: handle.id, name: handle.name, size: handle.size })
      }
      const added = next.length - picked.length
      if (added) setPicked(next)
      status(added ? `已加入 ${added} 个文件` : '文件已在队列中')
    } catch (error) {
      if (mountedRef.current) kitRef.current?.toast(error?.message || '添加文件失败，请重新选择', 'error')
    } finally {
      pickingRef.current = false
      if (mountedRef.current) setPicking(false)
    }
  }, [picked, status])

  /* —— 投放区拖拽（等价原 bindDrop，depth 计数保留） —— */
  const [armed, setArmed] = useState(false)
  const dropDepth = useRef(0)
  const onDropZone = {
    onDragOver: (event) => { event.preventDefault(); if (!queueBusy) setArmed(true) },
    onDragEnter: (event) => { event.preventDefault(); if (!queueBusy) { dropDepth.current++; setArmed(true) } },
    onDragLeave: () => { dropDepth.current = Math.max(0, dropDepth.current - 1); if (!dropDepth.current) setArmed(false) },
    onDrop: (event) => {
      event.preventDefault(); dropDepth.current = 0; setArmed(false)
      const files = Array.from(event.dataTransfer?.files || [])
      if (files.length) void pickFiles(files)
    },
    onClick: (event) => { if (!event.target.closest('button')) void pickFiles() },
  }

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

  const clearHistory = useCallback(async () => {
    const previous = historyRef.current
    const empty = []
    historyRef.current = empty
    setHistory(empty)
    try {
      await kitRef.current.save('history', { v: 2, entries: empty })
    } catch (error) {
      void logWarn('history', `清空历史保存失败：${error?.message ?? error}`)
      if (!mountedRef.current) return
      if (historyRef.current === empty) {
        historyRef.current = previous
        setHistory(previous)
      }
      kitRef.current?.toast('清空分享历史失败，请重试', 'error')
    }
  }, [])

  /* —— 停止轮询与订阅（等价原 stopTick） —— */
  const stopTick = useCallback(() => {
    if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null }
    offRequestRef.current?.(); offRequestRef.current = null
    offStoppedRef.current?.(); offStoppedRef.current = null
    offStatusRef.current?.(); offStatusRef.current = null
  }, [])

  const finishShareRef = useRef(null)
  const activityRef = useRef(null)

  const startShare = useCallback(async () => {
    if (!picked.length || pickingRef.current || startingRef.current || shareRef.current) return
    startingRef.current = true
    setStarting(true)
    const kit = kitRef.current
    try {
      const started = await shareApi.start({
        files: picked.map(item => ({ handleId: item.handleId })),
        minutes,
      })
      if (!mountedRef.current) { await shareApi.stop(started.shareId); return }
      shareRef.current = started
      const activity = startActivity('局域网分享')
      activityRef.current = activity
      activity.update(null, picked.length)
      setShare(started)
      status('')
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
        finishShareRef.current?.(message, event.status, event.reason === 'backend exited')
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
  }, [picked, minutes, saveHistory, status])

  const finishShare = useCallback((message, finalStatus, failed = false) => {
    if (!shareRef.current) return
    const done = finalStatus || shareRef.current
    activityRef.current?.end(failed ? 'error' : 'cancelled')
    activityRef.current = null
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
      const confirmed = await shareApi.stop(id)
      if (!mountedRef.current || shareRef.current?.shareId !== id) return
      const done = await shareApi.status(id)
      if (!mountedRef.current || shareRef.current?.shareId !== id) return
      if (done ? !done.stopped : !confirmed) {
        kitRef.current?.toast('未确认分享已停止，请重试或关闭插件', 'error')
        return
      }
      finishShare('分享已停止', done)
    } catch (error) {
      if (mountedRef.current && shareRef.current?.shareId === id) kitRef.current?.toast(error.message || '无法确认停止，请关闭插件', 'error')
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

  const pickDir = useCallback(async () => {
    try {
      const handles = await api.localFiles.pick({ kind: 'directory', access: 'read' })
      const dir = handles?.find(handle => handle.kind === 'directory')
      if (!mountedRef.current || !dir) return
      const next = dir.displayPath || dir.name || '已选择的目录'
      await kitRef.current.save('recvDir', next)
      if (!mountedRef.current) return
      setRecvDir(next)
      kitRef.current.toast('已记住接收目录', 'success')
    } catch (error) {
      if (mountedRef.current) kitRef.current?.toast(error.message || '无法记住接收目录，请重新选择', 'error')
    }
  }, [])

  /* —— 宿主适配器：PluginKit 一次初始化，回调用 latest-ref 桥接 —— */
  useEffect(() => {
    mountedRef.current = true
    const kit = window.PluginKit.create({ title: '局域网传件', height: 480 })
    kitRef.current = kit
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
      activityRef.current?.end()
      offBeforeClose?.()
      clearTimeout(nameTimerRef.current)
      stopTick()
      kit.destroy?.()
    }
  }, [renderHistoryFrom, stopTick])

  const send = mode === 'send'
  useEffect(() => {
    layoutRef.current?.scrollTo(0, 0)
  }, [mode, share?.shareId])

  return (
    <main className="lan-app">
      <header className="app-head">
        <h1 className="shell-only">局域网分享</h1>
        <div className="mode-seg" role="tablist" aria-label="发送或接收">
          <button id="mode-send" type="button" className="mode-btn" role="tab" aria-selected={send}
            onClick={() => setModeState('send')}>{share ? '发送中' : '发送'}</button>
          <button id="mode-receive" type="button" className="mode-btn" role="tab" aria-selected={!send}
            onClick={() => setModeState('receive')}>接收</button>
        </div>
        <UI.SettingsGear className="pk-set-inline" onClick={() => setSettingsOpen(true)} />
      </header>

      <div className="layout" ref={layoutRef}>
        {/* 主舞台：发送（投放 / 分享中） */}
        <section className="stage panel" id="send-panel" role="tabpanel" aria-label="发送" hidden={!send}>
          {/* 待发送：大投放区 */}
          {!share ? (
            <div id="idle-view" className={'view' + (picked.length ? ' has-queue' : '')}>
              <div id="drop-zone" className={'drop-zone' + (armed ? ' armed' : '')} aria-busy={queueBusy} {...onDropZone}>
                <svg className="dz-glyph" viewBox="0 0 48 48" aria-hidden="true">
                  <path d="M24 30V10m0 0l-8 8m8-8l8 8" />
                  <path d="M10 32v4a4 4 0 0 0 4 4h20a4 4 0 0 0 4-4v-4" />
                </svg>
                <p className="dz-title">把文件拖到这里</p>
                <p className="dz-sub">仅限本机局域网 · 6 位取件码</p>
                <button id="pick-btn" type="button" className="btn primary" disabled={queueBusy}
                  onClick={() => void pickFiles()}>选择文件</button>
              </div>
              <ul id="picked-list" className="picked-list" hidden={picked.length === 0}>
                {picked.map((item) => (
                  <li key={item.handleId}>
                    <span className="f-name" title={item.name}>{item.name}</span>
                    <span className="f-size">{fmtBytes(item.size)}</span>
                    <button type="button" className="pk-iconbtn pk-iconbtn--sm" data-tone="danger"
                      aria-label={`移除 ${item.name}`} title={`移除 ${item.name}`}
                      disabled={queueBusy} onClick={() => removePicked(item.handleId)}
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
                      <button key={min} type="button" data-min={min} aria-pressed={minutes === min} disabled={queueBusy}
                        onClick={() => setDurationOverride(min)}>{min} 分</button>
                    ))}
                  </div>
                  <button id="start-btn" type="button" className="btn primary" disabled={picked.length === 0 || queueBusy}
                    onClick={() => void startShare()}>{starting ? '正在开启…' : '开始分享'}</button>
                </div>
              </div>
            </div>
          ) : (
            <ShareDetails key={share.shareId} share={share} logs={logs} stopping={stopping}
              onStop={stopShare} onCopy={value => kitRef.current.copy(value)} />
          )}
          <p id="status" role="status" aria-live="polite" className="status-line">{statusText}</p>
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
              <button id="pick-dir-btn" type="button" className="btn ghost" onClick={pickDir}>选择目录</button>
            </div>
            <p className="hint">这里仅记录常用目录。下载位置由浏览器决定。</p>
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
                aria-label="清空分享历史" title="清空分享历史" onClick={clearHistory}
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
