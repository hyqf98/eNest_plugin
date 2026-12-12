/** Isolated visual fixtures: no real files, credentials, network, clipboard or OS processes. */

export function installPreviewFixture({ pluginId, mode = 'shell' }) {
  // 演示用的家目录。必须定义在函数内部：本函数被 page.addInitScript 序列化后注入页面，
  // 模块作用域的常量不会跟着过去，页面里引用就成了未定义变量（曾导致 anything 搜索报
  // 「DEMO_HOME is not defined」）。
  const DEMO_HOME = '/Users/demo'
  const events = new Map(), values = new Map(), now = 1791856800000
  // 任务管理器的演示数据：直接驱动界面，供市场截图使用，不接触真实系统
  // 采样帧经 backend.event 推给页面，与宿主后端的推送通道一致
  const emitFrame = (payload) => { for (const callback of events.get('backend.event') ?? []) callback(payload) }
  // 图床管理的演示数据：没有真实后端时，config.get 必须返回完整结构，
  // 否则页面 setBeds(undefined) 后在 useMemo 里 .find 直接崩溃、整页空白。
  const picBedPreview = (method) => {
    const definitions = [
      { kind: 's3', label: 'S3 兼容存储', summary: 'AWS S3、Cloudflare R2、MinIO 等', canDelete: true, fields: [
        { key: 'endpoint', label: '端点地址', type: 'text', required: true, placeholder: 'https://s3.example.com' },
        { key: 'bucket', label: '存储桶', type: 'text', required: true },
        { key: 'pathPrefix', label: '路径前缀', type: 'text', required: false, placeholder: 'images/' },
        { key: 'accessKeyId', label: 'Access Key ID', type: 'secret', required: true },
        { key: 'secretAccessKey', label: 'Secret Access Key', type: 'secret', required: true }
      ] },
      { kind: 'github', label: 'GitHub 仓库', summary: '图片存进仓库，用 jsDelivr 或原始地址访问', canDelete: true, fields: [
        { key: 'owner', label: '仓库所有者', type: 'text', required: true },
        { key: 'repo', label: '仓库名', type: 'text', required: true },
        { key: 'branch', label: '分支', type: 'text', required: false, placeholder: 'main' },
        { key: 'token', label: '访问令牌', type: 'secret', required: true }
      ] },
      { kind: 'webdav', label: 'WebDAV', summary: '坚果云、Nextcloud 等支持 WebDAV 的网盘', canDelete: true, fields: [
        { key: 'endpoint', label: '服务地址', type: 'text', required: true },
        { key: 'username', label: '用户名', type: 'text', required: true },
        { key: 'password', label: '密码', type: 'secret', required: true }
      ] }
    ]
    const beds = [
      { id: 'demo-bed-s3', kind: 's3', name: '团队图床', config: { endpoint: 'https://s3.example.com', bucket: 'assets', pathPrefix: 'images/' }, secretSet: ['accessKeyId', 'secretAccessKey'], createdAt: now - 86400000 * 30 },
      { id: 'demo-bed-github', kind: 'github', name: 'GitHub 备用', config: { owner: 'demo', repo: 'images', branch: 'main' }, secretSet: ['token'], createdAt: now - 86400000 * 12 }
    ]
    const settings = { defaultBedId: 'demo-bed-s3', linkFormat: 'markdown', customLinkTemplate: '![$fileName]($url)', autoCopy: true, naming: 'timestamp', deleteRemote: false }
    const items = [
      ['demo-img-1', 'enest-plugin-market.png', 'image/png', 1200, 800, 1243904, 26],
      ['demo-img-2', 'ink-river-poster.webp', 'image/webp', 1600, 900, 486912, 120],
      ['demo-img-3', 'screenshot-home.png', 'image/png', 1440, 900, 892160, 380],
      ['demo-img-4', 'wireframe-v3.png', 'image/png', 960, 640, 342016, 1500]
    ].map(([id, fileName, mime, width, height, bytes, minutesAgo]) => ({
      id, bedId: 'demo-bed-s3', bedKind: 's3', fileName, mime, width, height, bytes,
      url: `https://cdn.example.com/images/${fileName}`, createdAt: now - minutesAgo * 60000, remote: {}
    }))
    if (method === 'config.get') return { beds, settings, definitions }
    if (method === 'settings.save') return { settings }
    if (method === 'gallery.list') return { items, total: items.length }
    if (method === 'gallery.image') return { kind: 'proxy', url: items[0].url, mime: items[0].mime }
    if (method === 'tasks.list') return []
    if (method === 'system.hello') return { platform: 'darwin', version: '0.0.1' }
    if (method === 'bed.test') return { ok: true, url: items[0].url }
    return { beds, settings, definitions }
  }
  // 壁纸社的演示数据：sources.list / settings.get 在首屏就调用，返回非数组会让
  // 页面在 sourceList.find 上崩溃白屏。
  const wallpaperPreview = (method) => {
    const sources = [
      { id: 'wallhaven', name: 'Wallhaven', description: '综合壁纸站（演示数据）', mediaTypes: ['image'], requiresKey: false, builtin: true, enabledByDefault: true, supportsSearch: true, supportsPagination: true, enabled: true, hasKey: false, available: true },
      { id: 'bing', name: 'Bing 每日壁纸', description: '每日一张（演示数据）', mediaTypes: ['image'], requiresKey: false, builtin: true, enabledByDefault: true, supportsSearch: false, supportsPagination: false, enabled: true, hasKey: false, available: true }
    ]
    const settings = {
      defaultFit: 'cover', backgroundEnabled: false, libraryPath: null,
      enabledSources: ['wallhaven', 'bing'], sourceKeyRefs: {},
      rotation: { enabled: false, intervalMinutes: 30, order: 'random', fit: null, displayIds: [] },
      engineSettings: {}, selectedEngineId: 'native'
    }
    if (method === 'sources.list') return sources
    if (method === 'sources.setEnabled') return sources
    if (method === 'sources.search') return { items: [], total: 0, page: 1, hasMore: false, sourceId: 'wallhaven' }
    if (method === 'sources.cancel') return { ok: true }
    if (method === 'settings.get') return settings
    if (method === 'settings.update') return settings
    if (method === 'settings.migrateDefaultFit') return settings
    if (method === 'wallpaper.capabilities') return {
      platform: 'darwin', arch: 'arm64', session: 'desktop',
      // 静态壁纸能力：字段必须齐全，页面会直接读 static.fits 且没有可选链保护。
      static: { supported: true, platform: 'darwin', session: 'desktop', multiMonitor: true, fits: ['fill', 'fit', 'stretch', 'center', 'tile', 'span'], current: false },
      displays: [{ id: '1', index: 0, name: '内置显示器', width: 1440, height: 900, primary: true }],
      engines: [], activeEngineId: 'native',
      engineStatus: { state: 'stopped' }
    }
    if (method === 'wallpaper.status') return { running: false, displays: [] }
    if (method === 'rotation.get') return settings.rotation
    if (method === 'scripts.list') return []
    if (method === 'library.list') return { items: [], folder: null }
    return settings
  }
  const sysguardPreview = (method, args) => {
    if (method === 'system.hello') return { platform: 'darwin', elevated: false, canDisconnect: false, history: { enabled: true, keepDays: 7, maxBytes: 200 * 1024 * 1024 } }
    if (method === 'hardware.get') return {
      model: 'Mac mini · 演示', osName: 'macOS', osVersion: '27.0',
      cpu: { name: 'Apple M2', physicalCores: 8, performanceCores: 4, efficiencyCores: 4, baseClockGhz: null, logicalCount: 8 },
      memory: { totalBytes: 16 * 1024 ** 3, formFactor: null, speedMts: null, slotsUsed: null, slotsTotal: null, type: '统一内存' },
      disks: [{ name: 'disk0', kind: 'SSD', totalBytes: 500 * 1000 ** 3, mount: '/' }],
      networks: [{ name: 'Wi-Fi', interfaceName: 'en0', kind: 'Wi-Fi', linkSpeedMbps: 1200, ipv4: null, ipv6: null, macAddress: '00:00:00:00:00:00' }],
      gpus: [{ name: 'Apple M2', dedicatedTotalBytes: null, driverVersion: null }]
    }
    const frame = (offset, at = now - offset * 1000) => ({
      tier: 'fast', at,
      cpu: { percent: 32 + Math.sin(offset / 6) * 12, perCore: [30, 25, 22, 18, 40, 35, 20, 15], logicalCount: 8, physicalCount: 8, frequencyMhz: null, temperatureC: null, powerW: null },
      memory: { totalBytes: 16 * 1024 ** 3, usedBytes: 12.4 * 1024 ** 3, cachedBytes: 3.8 * 1024 ** 3, swapTotalBytes: null, swapUsedBytes: null },
      disk: { readBytesPerSec: 4.2 * 1024 ** 2, writeBytesPerSec: 1.8 * 1024 ** 2, activePercent: null },
      network: { receivedBytesPerSec: 128 * 1024, sentBytesPerSec: 46 * 1024 },
      gpu: { percent: 24, engines: null, dedicatedUsedBytes: null, dedicatedTotalBytes: null, temperatureC: null, powerW: null },
      battery: { installed: false, percent: null, charging: null, cycleCount: null },
      counts: { processCount: 512, threadCount: 20480, handleCount: 13221, uptimeSec: 96 * 3600 },
      unsupported: []
    })
    const processes = [
      ['WindowServer', 170, 38.2, 780 * 1024 ** 2, true, true],
      ['Code Helper (Renderer)', 5201, 12.4, 410 * 1024 ** 2, false, false],
      ['Microsoft Edge', 8812, 9.1, 1.4 * 1024 ** 3, true, false],
      ['WeType', 77591, 4.3, 180 * 1024 ** 2, false, false],
      ['node', 6120, 2.8, 130 * 1024 ** 2, false, false],
      ['Docker', 4402, 1.4, 520 * 1024 ** 2, true, false],
      ['mds_stores', 233, 1.1, 64 * 1024 ** 2, false, true],
      ['launchd', 1, 0.2, 8.3 * 1024 ** 2, false, true]
    ].map(([name, pid, cpu, mem, hasWindow, isOsComponent]) => ({
      pid, parentPid: 1, identity: `${name}:${pid}`, name, path: `/Applications/${name.split(' ')[0]}.app/${name}`,
      commandLine: null, user: 'demo', cpuPercent: cpu, memoryBytes: mem,
      diskReadBytesPerSec: null, diskWriteBytesPerSec: null, networkBytesPerSec: null, gpuPercent: null,
      threadCount: 12, handleCount: 220, startTimeMs: now - 3600_000, hasWindow, isOsComponent
    }))
    if (method === 'sample.start' || method === 'sample.once') {
      for (let back = 59; back >= 0; back--) emitFrame({ event: 'sample.frame', data: frame(back) })
      emitFrame({ event: 'sample.frame', data: { tier: 'medium', at: now, processes, unsupported: [] } })
      return true
    }
    if (method === 'sample.stop' || method === 'sample.hidden' || method === 'sample.processesWanted') return true
    if (method === 'services.list') return [
      { id: 'example.helper', displayName: '演示后台服务', pid: 63343, state: 'running', startKind: 'manual', startKindLabel: '手动', description: null, needsElevation: false },
      { id: 'example.updater', displayName: '演示更新程序', pid: null, state: 'stopped', startKind: 'auto', startKindLabel: '自动', description: null, needsElevation: true }
    ]
    if (method === 'startup.list') return [
      { id: 'login:eNest', name: 'eNest', publisher: 'eNest', enabled: true, location: '登录项', locationKind: 'packaged', command: '/Applications/eNest.app', missing: false, needsElevation: false },
      { id: 'agent:demo', name: '演示代理', publisher: 'Demo Inc.', enabled: false, location: '~/Library/LaunchAgents', locationKind: 'folder', command: 'example.agent', missing: false, needsElevation: false }
    ]
    if (method === 'connections.list') return [
      { pid: 8812, processName: 'Microsoft Edge', protocol: 'TCP', family: 4, localAddress: '192.168.1.20', localPort: 53812, remoteAddress: '142.250.66.78', remotePort: 443, state: 'established', token: 't1' },
      { pid: 6120, processName: 'node', protocol: 'TCP', family: 4, localAddress: '127.0.0.1', localPort: 5202, remoteAddress: null, remotePort: null, state: 'listen', token: 't2' }
    ]
    if (method === 'history.config') return { enabled: true, keepDays: 7, maxBytes: 200 * 1024 * 1024 }
    if (method === 'history.series') {
      const [from, to, buckets] = args
      const span = to - from
      const series = Array.from({ length: buckets }, (_, i) => ({
        at: from + (span * (i + 0.5)) / buckets,
        cpu: 30 + Math.sin(i / 9) * 12, memUsed: 12.4 * 1024 ** 3, diskR: 4e6, diskW: 1.5e6, netRx: 1.2e5, netTx: 6e4, gpu: 22
      }))
      return { series, frameCount: buckets * 12 }
    }
    if (method === 'history.moment') return { at: now, top: processes.slice(0, 5).map(item => ({ pid: item.pid, name: item.name, cpu: item.cpuPercent, mem: item.memoryBytes })), distanceMs: 1200 }
    if (method === 'file.locks') return [{ pid: 5201, name: 'Code Helper (Renderer)' }]
    return true
  }

  window.__appearanceSnapshot ||= {
    version: 2,
    revision: 1,
    theme: { source: 'enest.builtin', id: 'tech', name: '刻度', version: 1, legacy: false },
    requestedMode: 'light',
    mode: 'light',
    tokens: {},
    fonts: { body: 'Avenir Next, PingFang SC, sans-serif', heading: 'Songti SC, serif', mono: 'Menlo, monospace', scale: 1 },
    components: { controlRadius: 6, cardRadius: 8, panelRadius: 7, borderWidth: 1 },
    background: { media: null, effect: 'structure', texture: 'grid', intensity: .5, speed: 1, direction: 0 },
    layout: { variant: 'tech', density: 1, gap: 10, sidebarWidth: 220, contentWidth: 1200, columns: 4 },
    animation: { requested: 'medium', effective: 'medium', continuous: true },
    home: { source: 'enest.builtin', id: 'home', variant: 'tech' },
    diagnostics: []
  }
  const listener = (name, callback) => { if (!events.has(name)) events.set(name, new Set()); events.get(name).add(callback); return () => events.get(name)?.delete(callback) }
  const seed = {
    'db.connections': [{ id: 'demo-postgres', name: '产品分析 · 演示', driver: 'postgres', host: 'analytics.example.test', port: 5432, database: 'workspace', username: 'readonly', readOnly: true, env: 'dev', favorite: true }],
    'rdp.profiles': [{ id: 'demo-design', name: '设计工作站 · 演示', host: 'studio.example.test', port: 3389, protocol: 'rdp', username: 'designer', tags: ['设计'], tunnel: { enabled: false }, viewOnly: true }],
    'rdp.groups': [], 'rdp.recent': [],
    'ssh.profiles': [{ id: 'demo-ssh', name: '开发服务器 · 演示', host: 'dev.example.test', port: 22, username: 'developer', auth: 'password', tags: ['开发'], groupId: '' }],
    'todos_v2': { version: 2, lists: ['收件箱', '本周发布'], tasks: [
      { id: 'demo-task-1', text: '检查插件小窗布局与键盘操作', list: '本周发布', priority: 'high', pinned: true, tags: ['体验'], note: '覆盖 480 × 320 与 720 × 420 两种尺寸。', subtasks: [{ text: '检查内容溢出', done: true }, { text: '确认快捷键提示', done: false }] },
      { id: 'demo-task-2', text: '整理 API 示例与权限说明', list: '本周发布', tags: ['文档'] },
      { id: 'demo-task-3', text: '为工具补充界面截图', list: '收件箱', tags: ['设计'] }
    ] },
    'notes_v2': { version: 2, notes: [
      { id: 'demo-note-1', title: '把常用工具放回工作流', text: '# 本周的三个重点\n\n让插件启动更快，让小窗操作更顺手，让每一次授权都清楚。\n\n- 检查布局与键盘体验\n- 补充文档中的完整示例\n- 为每个插件拍一张真实截图\n\n> 少一点切换，多一点专注。', color: '#7fa894', pinned: true, tags: ['工作', '灵感'], updatedAt: now },
      { id: 'demo-note-2', title: '发布前检查', text: '构建 · 校验 · 归档 · 核对资源', color: '#cfa467', tags: ['清单'], updatedAt: now - 1000 }
    ] },
    'totp_v1': { entries: [{ id: 'demo-totp', issuer: 'eNest Demo', account: 'demo@example.test', secret: 'JBSWY3DPEHPK3PXP', digits: 6, period: 30, algorithm: 'SHA1' }] },
    'hosts-manager.v1': { version: 1, common: '# 公共\n10.0.0.1\tinner.example.com\n', switchedTo: 'demo-env-dev', switched: true, activeId: 'demo-env-dev', environments: [
      { id: 'demo-env-dev', name: '开发环境', content: '# 开发环境\n127.0.0.1\tapi.example.com\n127.0.0.1\tstatic.example.com\n' },
      { id: 'demo-env-test', name: '测试环境', content: '# 测试环境\n10.0.1.8\tapi.example.com\n10.0.1.9\tstatic.example.com\n' },
      { id: 'demo-env-prod', name: '生产环境', content: '# 生产环境\n203.0.113.10\tapi.example.com\n203.0.113.11\tstatic.example.com\n' }
    ] }
  }
  if (pluginId === 'drawboard') {
    seed['drawboard.data.v1'] = null  // 画板截图场景由 market-scenarios 的 __drawboardDemo 现画
  }
  for (const [key, value] of Object.entries(seed)) values.set(key, value)
  const handlers = {
    getPluginId: () => pluginId.includes('.') ? pluginId : `com.github.eNest.${pluginId}`,
    getEnterCode: () => 'main',
    getLaunchMode: () => mode, getLaunchContext: () => ({ mode, code: 'main', payload: null }),
    'launch.getContext': () => 'view',
    'storage.get': async key => values.get(key) ?? null,
    'storage.set': async (key, value) => { values.set(key, value); return true },
    'storage.remove': async key => values.delete(key),
    'storage.keys': async () => [...values.keys()],
    'storage.blobs.put': async ({ dataUrl, name }) => {
      const id = 'preview-blob-' + values.size, bytes = Math.floor(dataUrl.length * .75)
      values.set('blob:' + id, { dataUrl, name, bytes })
      return { id, bytes }
    },
    'storage.blobs.get': async id => values.get('blob:' + id) ?? null,
    'storage.blobs.remove': async id => values.delete('blob:' + id),
    'settings.get': async () => null,
    'theme.getAppearance': async () => structuredClone(window.__appearanceSnapshot),
    'theme.onAppearanceChange': callback => {
      window.__appearanceListeners ||= new Set()
      window.__appearanceListeners.add(callback)
      return () => window.__appearanceListeners.delete(callback)
    },
    'clipboard.readText': async () => 'eNest，让常用工具回到工作流里。',
    'clipboard.readImage': async () => null,
    'clipboard.history.list': async () => [{ id: 'clip-demo', type: 'text', text: '让常用工具回到工作流里。', content: '让常用工具回到工作流里。', createdAt: now, timestamp: now, pinned: true }],
    'clipboard.history.query': async () => ({ items: [{ id: 'clip-demo', type: 'text', text: '让常用工具回到工作流里。', preview: '让常用工具回到工作流里。', ts: now, bytes: 42, pinned: true, sourceApp: { name: 'eNest · 演示' } }], total: 1, nextCursor: null }),
    'clipboard.capabilities': async () => ({ paste: true, permissionRequired: false }),
    'clipboard.history.get': async () => null,
    'background.call': async (method, args = []) => {
      const history = { 'history.query': 'clipboard.history.query', 'history.list': 'clipboard.history.list', 'history.get': 'clipboard.history.get' }
      if (history[method]) return handlers[history[method]](...args)
      return true
    },
    'sys.processes': async () => [{ pid: 4201, name: 'eNest', command: 'eNest', user: 'demo', pcpu: 1.8, rss: 145600 }, { pid: 4210, name: 'Vite', command: 'vite', user: 'demo', pcpu: .6, rss: 68400 }],
    'sys.ports': async () => [{ pid: 4210, name: 'Vite', port: 5173, address: '127.0.0.1', protocol: 'TCP', state: 'LISTEN' }],
    'sys.cpuUsage': async () => 12.4,
    // 屏幕助手要读显示器列表：缺这条时 host.screen.displays() 返回 true，
    // 页面在 list.some 上一崩到底，整页白屏。
    'screen.displays': async () => [{ id: 1, primary: true, scaleFactor: 2, bounds: { x: 0, y: 0, width: 1440, height: 900 } }],
    'screen.capture': async () => ({ dataUrl: 'data:image/png;base64,iVBORw0KGgo=', width: 1000, height: 650, displayId: 1 }),
    'localFiles.pick': async () => ['batch-rename', 'lan-share'].includes(pluginId) ? [
      { id: 'demo-file-1', name: '项目说明.pdf', kind: 'file', size: 142600, displayPath: '演示文件' },
      { id: 'demo-file-2', name: '界面设计.png', kind: 'file', size: 286720, displayPath: '演示文件' }
    ] : pluginId === 'screen-assistant' ? [{ id: 'demo-image', name: '海岸配色.png', kind: 'file', size: 32768, displayPath: '隔离演示图片' }] : [],
    'localFiles.read': async ({ handleId }) => {
      if (handleId !== 'demo-image') throw new Error('Unknown demonstration file handle')
      const canvas = document.createElement('canvas'); canvas.width = 1000; canvas.height = 650
      const context = canvas.getContext('2d'), sky = context.createLinearGradient(0, 0, 0, 650)
      sky.addColorStop(0, '#cfddd8'); sky.addColorStop(1, '#f6e9cd'); context.fillStyle = sky; context.fillRect(0, 0, 1000, 650)
      context.fillStyle = '#e5b46e'; context.beginPath(); context.arc(752, 158, 78, 0, Math.PI * 2); context.fill()
      for (const [color, y, bend] of [['#789c95', 320, 95], ['#416f70', 440, -70], ['#244c55', 560, 60]]) {
        context.fillStyle = color; context.beginPath(); context.moveTo(0, y); context.bezierCurveTo(240, y - bend, 620, y + bend, 1000, y - 60); context.lineTo(1000, 650); context.lineTo(0, 650); context.closePath(); context.fill()
      }
      context.fillStyle = '#fff7e9'; context.font = '600 22px sans-serif'; context.fillText('COASTAL STUDY / 01', 50, 592)
      return canvas.toDataURL('image/png')
    },
    'localFiles.fromDrop': async () => [],
    'ssh.listProfiles': async () => [], 'ssh.keys': async () => [],
    'db.dialects': async () => ['postgres', 'mysql', 'sqlite'],
    'db.listDrivers': async () => ['postgres', 'mysql', 'sqlite'],
    'vault.has': async () => false,
    'pin.list': async () => [], 'pin.getAll': async () => [],
    'focusTimer.get': async () => ({ state: { status: 'idle', phase: 'focus', cycle: 1, remainingMs: 1500000, options: { task: '', focusMin: 25, breakMin: 5, longBreakMin: 15 } }, records: [] }),
    'timers.list': async () => [], 'timer.list': async () => [],
    'net.fetch': async () => ({ status: 200, ok: true, data: {}, body: '{}' }),
    'backend.call': async (method, args = []) => {
      if (pluginId === 'dsh' && method === 'workbench') {
        const [request, jobId] = args
        const runtime = { available: false, source: 'none', engine: 'node', dshHome: '(演示数据)' }
        const results = {
          'runtime.detect': runtime,
          'runtime.status': { runtime, sdk: { running: false, initialized: false }, web: { running: false, profile: 'preview', portRetries: 0 } },
          'settings.get': { webProfile: 'preview', sdkProfile: 'preview', webPortPolicy: 'auto', webPort: 3000 },
          'profiles.list': [{ name: 'preview', exists: true, bundles: [], plugins: [], webCompatible: true, sdkCompatible: true }],
          'runtime.versions.list': [], 'runtime.versions.available': [], 'backup.list': [], 'logs.tail': [],
          'sessions.list': [{ sessionId: 'demo-session', title: '梳理下一版工作计划', updatedAt: now }],
          'sessions.read': { events: [{ type: 'user/message', message: '帮我整理今天的开发任务。', timestamp: now }, { type: 'assistant/message', message: '先完成插件构建与验证，再检查小窗布局和发布资源。', timestamp: now + 1000 }] },
        }
        if (!jobId || !Object.hasOwn(results, request?.action)) throw new Error('隔离预览只支持查看演示数据')
        const data = results[request.action]
        setTimeout(() => emitFrame({ event: 'dsh.job', data: { jobId, ok: true, data } }), 0)
        return { jobId }
      }
      if (pluginId === 'middleware' && method === 'workbench') {
        if (['kinds.list', 'session.list'].includes(args[0]?.action)) return []
        throw new Error('隔离预览不连接中间件服务')
      }
      if (pluginId === 'ccswitch') {
        const app = args[0]?.app
        if (method === 'apps') return [{ app: 'codex', installed: true, active: true, configPaths: [] }]
        if (method === 'read') return { app, active: app === 'codex', files: [] }
        if (method === 'live') return {
          app, providers: app === 'codex'
            ? [{ id: 'demo', name: '演示供应商', baseUrl: 'https://demo.invalid', model: 'demo', current: true, hasKey: false }]
            : []
        }
        if (method === 'backups' || method === 'sessions.list') return []
        throw new Error('隔离预览不支持读取真实会话或更改应用配置')
      }
      if (method === 'providers') return {
        platform: 'darwin',
        providers: [
          { id: 'spotlight', label: 'Spotlight (mdfind)', available: true, detail: 'macOS 系统索引，即时搜索（演示数据）' },
          { id: 'everything', label: 'Everything HTTP', available: false, detail: '未配置 Everything HTTP 端口' }
        ],
        active: 'spotlight'
      }
      if (method === 'search') {
        const dir = `${DEMO_HOME}/Studio/enest`
        const mk = (name, ext, isDirectory, size, minutesAgo) => ({ path: `${dir}/${name}`, name, dir, ext, isDirectory, size, mtimeMs: now - minutesAgo * 60000 })
        const pool = [
          mk('icons', '', true, 0, 51),
          mk('release-notes-draft.md', 'md', false, 4218, 12),
          mk('Node 22 升级记录.md', 'md', false, 12980, 134),
          mk('enest-plugin-market.png', 'png', false, 1243904, 420),
          mk('季度目标 review.key', 'key', false, 8375509, 1580),
          mk('analytics-2026Q3.xlsx', 'xlsx', false, 346112, 2760),
          mk('registry-backup-10-08.json', 'json', false, 88410, 4300),
          mk('wireframes-v3.sketch', 'sketch', false, 15982592, 65),
          mk('deploy.sh', 'sh', false, 940, 9000)
        ]
        const terms = String(args[0] ?? '').toLowerCase().split(/\s+/).filter(Boolean).map(term => term.replace(/[*"]/g, '')).filter(Boolean)
        const hits = terms.length ? pool.filter(file => terms.every(term => file.name.toLowerCase().includes(term))) : []
        return { results: hits, provider: 'spotlight', total: hits.length, collected: hits.length, truncated: false, elapsedMs: 38 }
      }
      if (method === 'readText') return {
        content: '# Node 22 升级记录\n\n- rolldown 需要 styleText，Node 18 已不够用\n- 切到 node@22 后 vite 8 与 esbuild 均正常\n- CI 三个平台都要固定到 22.x\n\n> 下一步：把 postinstall 指向 ignored 脚本的问题一并收掉。',
        encoding: 'utf-8', truncated: false, size: 12980
      }
      if (method === 'open' || method === 'reveal' || method === 'trash' || method === 'stat') return true
      if (pluginId === 'sysguard') return sysguardPreview(method, args)
      if (pluginId === 'pic-bed') return picBedPreview(method)
      if (pluginId === 'wallpaper-wall') return wallpaperPreview(method)
      return true
    }
  }
  // contextBridge exposes enumerable objects. Plugin-owned facades spread both the root and namespaces.
  const members = {
    '': 'launch mcp setTitle setIcon setBadge resize setDirty onNotice onSaveRequested ui theme home hotkey i18n contribute settings quickInput deadlineTasks storage background auxiliary files clipboard screen net fs sys shell notify vault localFiles on off onEnter onOut runtime backend onBeforeSuspend onBeforeClose onDestroy getPluginId getEnterCode getLaunchMode onModeChange',
    launch: 'getContext registerHandlers', mcp: 'registerHandlers',
    ui: 'setTitle setIcon setBadge resize setHeight openInShell openSettings setInputContext focus focusSearch dismissQuick toast getThemeTokens onThemeChange',
    theme: 'getTokens getAppearance onAppearanceChange register', home: 'register',
    hotkey: 'register unregister onHotkey', i18n: 'getLocale onLocaleChange',
    contribute: 'replaceLaunchIndex launchIndexState markLaunchIndexDirty registerQuickProvider unregisterQuickProvider onQuickQuery respondQuickQuery',
    settings: 'register get set onChange', quickInput: 'configure release escape readContext onChange onAction',
    deadlineTasks: 'start get pause resume skip cancel onChange',
    storage: 'files blobs assets get set flush commit remove clear session',
    'storage.files': 'list get remove export', 'storage.blobs': 'put get remove',
    'storage.assets': 'put list get remove delete', 'storage.session': 'get set remove clear',
    background: 'call', auxiliary: 'open send close list', files: 'stream',
    'files.stream': 'open write finish abort',
    clipboard: 'capabilities requestPermission readText writeText readImage writeImage writeFiles paste inspectFiles revealFile',
    screen: 'capture displays', net: 'fetch websocket socket onNetData onNetClose onChunk',
    'net.websocket': 'connect send close onMessage onClose', 'net.socket': 'connect send close list serveWs',
    fs: 'rename renameBatch', sys: 'processes ports cpuUsage kill', shell: 'saveFile openExternal saveTextFile resolvePath',
    vault: 'set has remove', localFiles: 'read pick pickSave fromDrop list reveal prepareDrag startDrag endDrag',
    runtime: 'acquireActivity releaseActivity', backend: 'call stop'
  }
  const surfaces = new Map()
  function api(path = '') {
    if (surfaces.has(path)) return surfaces.get(path)
    const keys = Object.hasOwn(members, path) ? members[path].split(' ') : null
    const target = keys ? {} : function (...args) {
      if (handlers[path]) return handlers[path](...args)
      const last = path.split('.').at(-1)
      if (/^on[A-Z]/.test(last)) return listener(path, args[0])
      if (path === 'on') return listener(args[0], args[1])
      if (path === 'off') return events.get(args[0])?.delete(args[1])
      if (last === 'acquire' || last === 'begin') return Promise.resolve({ token: 'demo', release() {} })
      if (last === 'list' || last === 'getAll') return Promise.resolve([])
      return Promise.resolve(true)
    }
    const surface = new Proxy(target, { get(target, key, receiver) {
      if (key === 'then') return undefined
      if (typeof key !== 'string' || Reflect.has(target, key)) return Reflect.get(target, key, receiver)
      return api(path ? path + '.' + key : key)
    } })
    surfaces.set(path, surface)
    for (const key of keys ?? []) target[key] = api(path ? path + '.' + key : key)
    return surface
  }
  window.enest = api()
  window.__preview = {
    mode(value) { mode = value; for (const callback of events.get('onModeChange') ?? []) callback(mode) },
    enter() { for (const callback of events.get('onEnter') ?? []) callback({ mode, code: 'main', payload: null }) }
  }
}
