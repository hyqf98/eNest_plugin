/** Isolated visual fixtures: no real files, credentials, network, clipboard or OS processes. */

export function installPreviewFixture({ pluginId, mode = 'shell' }) {
  pluginId = pluginId.replace(/^com\.github\.eNest\./, '')
  // 演示用的家目录。必须定义在函数内部：本函数被 page.addInitScript 序列化后注入页面，
  // 模块作用域的常量不会跟着过去，页面里引用就成了未定义变量（曾导致 anything 搜索报
  // 「DEMO_HOME is not defined」）。
  const DEMO_HOME = '/Users/demo'
  const events = new Map(), values = new Map(), now = 1791856800000
  // 任务管理器的演示数据：直接驱动界面，供市场截图使用，不接触真实系统
  // 采样帧经 backend.event 推给页面，与宿主后端的推送通道一致
  const emitFrame = (payload) => { for (const callback of events.get('backend.event') ?? []) callback(payload) }
  // 同一段订单服务样本供市场页复看各诊断分区，正式插件没有演示分支。
  function jvmPreview(method, args) {
    const targets = ['order-service.jar', 'gateway.jar', 'inventory.jar', 'SearchApplication', 'GradleDaemon'].map((name, i) => ({
      id: 'process-' + i, source: 'local', name, pid: [24718, 18245, 35101, 5312, 25801][i], version: i === 2 ? '21' : '17',
      container: i === 2 ? 'inventory' : undefined,
    }))
    if (method === 'jvm.list') return { targets, notes: [] }
    if (method === 'jvm.interval' || method === 'jvm.pause') return args[1]
    if (method === 'jvm.replay') return args[1] ? now : 0
    if (method !== 'jvm.attach') return true
    const mb = 1024 * 1024
    const at = i => now - (150 - i) * 2000
    const spike = (i, center, width) => Math.exp(-(((i - center) / width) ** 2))
    const frames = Array.from({ length: 151 }, (_, i) => ({
      at: at(i), uptime: 300020000 + i * 2000, threads: 132 + Math.round(4 * Math.sin(i)), classes: 17350 + i,
      cpu: 32 + 11 * Math.sin(i / 3) + 5 * Math.sin(i * 1.7) + 6 * Math.sin(i / 9) + 47 * spike(i, 88, 5) + 28 * spike(i, 45, 3) + 25 * spike(i, 149, 7),
      heap: (860 + i * 2.4 + (i % 19) * 35 + 30 * Math.sin(i * .7)) * mb, max: 2048 * mb, committed: 2048 * mb,
      blocked: Math.round(1.1 + .9 * Math.sin(i / 2) + .45 * Math.cos(i * 1.4) + 11 * spike(i, 88, 2.5) + 4 * spike(i, 44, 3) + 5 * spike(i, 140, 4)),
      allocation: (60 + 16 * Math.sin(i / 4)) * mb, gcCount: 400 + Math.floor(i / 19), gcMs: 3780 + i * 3,
      direct: 98 * mb, nonHeap: 241 * mb, compile: 5800, unloaded: 51,
      pools: ['G1 Eden Space', 'G1 Survivor Space', 'G1 Old Gen', 'Metaspace'].map((name,n) => ({ name, used: [251, 43, 1200, 65][n] * mb, committed: [512, 64, 1400, 90][n] * mb, max: -1 })),
    }))
    const events = frames.flatMap((f, i) => {
      const stack = [i % 3 ? 'OrderCache.refresh:62' : 'JsonMapper.decode:114', i % 3 ? 'OrderService.load:37' : 'OrderMapper.find:42', 'OrderController.query:53', 'Dispatcher.dispatch:71', 'Worker.run:23', 'Thread.run:840']
      const rows = [{ kind: 'cpu', name: 'ExecutionSample', at: f.at, stack }]
      if (i % 19 === 0 && i) rows.push({ kind: 'gc', at: f.at, name: 'G1 Young · Evacuation Pause', ms: 24, before: frames[i - 1].heap, after: f.heap })
      if (i % 5 === 0) rows.push({ kind: 'pause', at: f.at, name: 'GC Pause', ms: 12 + Math.abs(Math.sin(i)) * 28 + 134 * spike(i, 90, 2) })
      if (i % 10 === 0) rows.push({kind:'io', at:f.at, name:'SocketRead · localhost', bytes:1600, ms:20, stack})
      if (i % 4 === 0) rows.push({kind:'alloc', at:f.at, name:'com.demo.Order', bytes:32000, stack})
      return rows
    })
    const threads = Array.from({length:18}, (_, i) => ({ id:String(i+1), name:'worker-'+(i+1), state:i>0 && i<=5?'BLOCKED':'RUNNABLE',
      frames:events.filter(e=>e.stack)[i].stack, locks:i===0?['OrderCache@533']:[], owner:i>0 && i<=5?'1':undefined, cpu:i===0?62:1,
      wait:i>0 && i<=5?'OrderCache@533':undefined }))
    const objects = Array.from({length:22},(_,i)=>({ id:'0x'+(796736+i*500).toString(16), name:['byte[]','Order[]','char[]','Object[]'][i%4],
      bytes:Math.round(58*mb/(i+1)), retained:Math.round(68*mb/(i+1)), path:['OrderService','OrderCache','data[]'],dominator:'OrderCache' }))
    const heap = { at:now, objects, count:503309, bytes:1463*mb, classes:1203, rows:objects.slice(0,4).map((o,i)=>({name:o.name,count:560-i*80,bytes:o.bytes})) }
    return { id:'demo', target:targets.find(t=>t.id===args[0]),mode:'live',frames,events,heap,dumps:[{at:now,threads,total:threads.length}],
      env:{version:'17',vm:'OpenJDK 64-Bit Server VM',os:'Linux',cores:8,recording:true,args:['-Xms1g','-Xmx2g','-Xss1m','-XX:MaxMetaspaceSize=256m','-XX:+UseG1GC'],
        flags:{InitialHeapSize:String(1024*mb),MaxHeapSize:String(2048*mb),ThreadStackSize:'1024',MaxMetaspaceSize:String(256*mb),UseG1GC:'true'}} }
  }
  // 隔离插画由浏览器在本地生成。只在预览请求对应图片时绘制，切换列表复用结果。
  const scenery = [
    ['风过山谷', '#c9ded4', '#ffe5bc', '#558981', '#1f484a'],
    ['蓝色黎明', '#263f76', '#accee1', '#466a9b', '#182a54'],
    ['落日来信', '#ee9579', '#fee9b1', '#ab5962', '#442d52'],
    ['雪山之巅', '#83b6cf', '#f6f2e9', '#7791ab', '#384660'],
    ['雾中森林', '#aac6b5', '#f3eed3', '#658274', '#1c403b'],
    ['紫藤夜行', '#5a4a89', '#ecb7cc', '#795880', '#322e60'],
    ['沙丘远方', '#f4cd94', '#fff1ce', '#dd9057', '#984b34'],
    ['青岛潮汐', '#66b4d6', '#d5f4ec', '#3b8cac', '#1a4469'],
    ['漫长暖冬', '#9898b6', '#ffddcb', '#796a8b', '#45334c'],
    ['群星入海', '#192849', '#6a91ba', '#354e78', '#0e1e39'],
    ['日照金山', '#558697', '#ffc598', '#b57963', '#384555'],
    ['竹海深处', '#649d98', '#daefcb', '#458675', '#164748'],
  ]
  const art = new Map()
  function illustration(index, format = 'wall') {
    const key = format + ':' + index
    if (art.has(key)) return art.get(key)
    const [title, sky, light, ridge, dark] = scenery[index]
    const canvas = document.createElement('canvas')
    const portrait = format === 'book'
    const w = canvas.width = portrait ? 360 : format === 'preview' ? 1920 : 640
    const h = canvas.height = portrait ? 510 : w * 9 / 16
    const ctx = canvas.getContext('2d')
    const gradient = ctx.createLinearGradient(0, 0, 0, h * .78)
    gradient.addColorStop(0, sky)
    gradient.addColorStop(1, light)
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, w, h)
    ctx.fillStyle = '#fff4cd'
    ctx.beginPath()
    ctx.arc(w * (.22 + (index * 7 % 11) * .05), h * (portrait ? .43 : .31), Math.min(w, h) * (.09 + .015 * (index % 4)), 0, Math.PI * 2)
    ctx.fill()
    for (let layer = 0; layer < 5; layer++) {
      ctx.fillStyle = layer < 3 ? ridge : dark
      ctx.globalAlpha = .34 + .16 * layer
      ctx.beginPath()
      ctx.moveTo(0, h)
      for (let x = 0; x <= 180; x++) {
        const phase = x / 24 + index + layer * 3
        const silhouette = .08 * Math.sin(phase) + .045 * Math.cos(2.4 * phase + layer)
        const peaks = index % 3 === 0 ? .14 * Math.abs(Math.sin(phase * 1.7)) : 0
        const trees = index % 3 === 1 && layer > 2 ? .06 * (x % 3 === 0) : 0
        ctx.lineTo(x * w / 180, h * (.54 + .093 * layer + silhouette - peaks - trees))
      }
      ctx.lineTo(w, h)
      ctx.fill()
    }
    ctx.globalAlpha = 1
    if (portrait) {
      ctx.fillStyle = '#fff'
      ctx.textAlign = 'center'
      ctx.font = 'bold 40px serif'
      ctx.fillText(title, w / 2, h * .86)
    }
    const dataUrl = canvas.toDataURL('image/jpeg', .91)
    art.set(key, dataUrl)
    return dataUrl
  }
  let streamCounter = 0
  // 让剪辑器实际解码一段无声的本地生成素材，URL 随预览页面释放。
  let movie
  async function previewMovie() {
    const image = new Image()
    image.src = illustration(0)
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = 640
    canvas.height = 360
    const ctx = canvas.getContext('2d')
    const stream = canvas.captureStream(15)
    try {
      const recorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8' })
      const chunks = []
      const finished = new Promise((resolve, reject) => {
        recorder.ondataavailable = event => chunks.push(event.data)
        recorder.onerror = event => reject(event.error)
        recorder.onstop = () => resolve(new Blob(chunks, { type: 'video/webm' }))
      })
      recorder.start()
      for (let frame = 0; frame < 12; frame++) {
        ctx.drawImage(image, -frame * 2, 0, 668, 376)
        await new Promise(resolve => setTimeout(resolve, 70))
      }
      recorder.stop()
      const file = await finished
      const videoUrl = URL.createObjectURL(file)
      window.addEventListener('pagehide', () => URL.revokeObjectURL(videoUrl), { once: true })
      return { mediaId: 'preview-film', videoUrl, origin: location.origin, waveformUrl: null,
        info: { duration: .84, width: 640, height: 360, frameRate: 15, hasAudio: false, size: file.size } }
    } finally {
      stream.getTracks().forEach(track => track.stop())
    }
  }
  const galleryRoot = { rootId: 'preview', name: '山海旅行', displayPath: '示例相册' }
  const galleryNode = { rootId: 'preview', entryId: 'preview-root', name: galleryRoot.name, depth: 0, mediaCount: scenery.length, hasChildren: false }
  let galleryLinked = false
  function galleryPreview(method) {
    switch (method) {
      case 'roots.add': {
        const added = !galleryLinked
        galleryLinked = true
        return { entry: galleryRoot, added }
      }
      case 'roots.list': return galleryLinked ? [galleryRoot] : []
      case 'media.origin': return { origin: location.origin }
      case 'tree.load': return galleryLinked ? [{ node: galleryNode, children: [] }] : []
      case 'folder.subfolders': return []
      case 'folder.list': return {
        total: scenery.length,
        items: scenery.map(([name], index) => ({ entryId: 'preview-image-' + index, parentEntryId: galleryNode.entryId,
          rootId: galleryRoot.rootId, name: name + '.jpg', ext: 'jpg', kind: 'image', size: Math.floor(illustration(index).length * .75),
          mtime: now - 60000 * index, thumbUrl: illustration(index) })),
      }
      default: throw new Error('示例相册只支持浏览')
    }
  }
  function readingPreview(method, args) {
    const comic = pluginId === 'comic-house'
    const field = comic ? 'comics' : 'books'
    const source = { sourceKey: 'preview', sourceName: comic ? '画册精选' : '山海书房' }
    const works = scenery.map(([title], index) => ({
      ...source, id: String(index), bookId: String(index), title, author: ['苏木', '林溪', '云岫'][index % 3],
      cover: 'https://preview.invalid/cover/' + index, tags: ['旅行', '自然'], description: '一段穿过山谷和海岸的旅程。',
    }))
    const group = { ...source, [field]: works }
    switch (method) {
      case 'sources.list': return [{ key: source.sourceKey, name: source.sourceName, enabled: true, version: '1.0.0' }]
      case 'home.aggregate': return [{ ...source, sections: [{ title: '本周推荐', [field]: works }] }]
      case 'filters.aggregate': return [{ ...source, rankings: ['本周热门'], categories: [] }]
      case 'ranking.aggregate':
      case 'explore.aggregate': return [group]
      case 'filters.load':
      case 'search.load': return group
      case 'search.aggregate': {
        const streamId = String(++streamCounter)
        const matches = works.filter(item => item.title.includes(args[0]))
        setTimeout(() => {
          emitFrame({ event: method, data: { ...source, streamId, [field]: matches, done: 1, total: 1 } })
          emitFrame({ event: method, data: { streamId, finished: true } })
        }, 0)
        return { streamId, total: 1 }
      }
      case 'cover.load':
      case 'image.load': {
        const index = Number(String(args[1]).split('/').at(-1))
        return { mime: 'image/jpeg', base64: illustration(index, 'book').split(',')[1] }
      }
      case 'comic.info':
      case 'book.info': return { ...works[Number(args[1])], chapters: [], episodes: [] }
      case 'cache.status': return { cachedChapters: [], cachedEpisodes: [] }
      case 'cache.list':
      case 'sources.builtinList':
      case 'sources.repos': return []
      default: throw new Error('离线书架只提供示例作品')
    }
  }
  function gamePreview(method, args) {
    const query = args[0] || {}
    const section = query.section || 'pc'
    const items = scenery.map(([title], index) => ({
      id: String(index), title, kind: ['pc', 'console'].includes(section) ? 'game' : section,
      section, source: 'ode', sourceId: String(index), subtitle: '', cover: '', coverToken: String(index),
      category: index % 2 ? '探索' : '冒险', sizeText: '', meta: [], favorite: false, installed: false,
    }))
    switch (method) {
      case 'settings.get': return {
        downloadDir: '', installDir: '', concurrentTasks: 2, connectionsPerTask: 4, speedLimit: 0,
        pansouBaseUrl: '', autoInstall: false, removePackage: false, sourcePc: 'ode', sourceConsole: 'ode', sourceSoftware: 'ode',
      }
      case 'auth.info': return { state: 'unknown', nickname: '', savedAccount: '' }
      case 'task.list':
      case 'library.managed': return []
      case 'library.facets': return {
        categories: [{ id: '', label: '全部分类' }, { id: '探索', label: '探索' }, { id: '冒险', label: '冒险' }],
        sorts: [], sources: [{ id: 'ode', label: '离线示例', available: true, hint: '' }],
      }
      case 'library.list': {
        const rows = items.filter(item => (!query.category || item.category === query.category) && item.title.includes(query.keyword || ''))
        return { items: rows, page: 1, totalPages: 1, total: rows.length }
      }
      case 'media.load': return { mime: 'image/jpeg', url: illustration(Number(args[0])) }
      case 'library.detail': return {
        item: items[Number(args[0])], media: [{ token: args[0], type: 'image' }], description: '离线展示作品',
        datetime: '', sizeText: '', installedSizeText: '', minConfig: '', recommendConfig: '', officialUrl: '',
        configSpec: { min: [], recommend: [] }, packages: [], trainerOptions: [], trainerGuides: [],
      }
      default: throw new Error('离线游戏库只提供浏览')
    }
  }
  // 图床管理的演示数据：没有真实后端时，config.get 必须返回完整结构，
  // 否则页面 setBeds(undefined) 后在 useMemo 里 .find 直接崩溃、整页空白。
  const picBedPreview = (method, args) => {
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
    if (method === 'gallery.image') {
      const index = items.findIndex(item => item.id === args[0])
      if (index < 0) throw new Error('预览图片不存在')
      return { kind: 'data', dataUrl: illustration(index), mime: 'image/jpeg' }
    }
    if (method === 'tasks.list') return []
    if (method === 'system.hello') return { platform: 'darwin', version: '0.0.1' }
    if (method === 'bed.test') return { ok: true, url: items[0].url }
    return { beds, settings, definitions }
  }
  // 壁纸页和小窗使用同一份目录，缩略图与预览图只解析下方分配的本地编号。
  const wallpaperSettings = {
    defaultFit: 'fill', backgroundEnabled: false, libraryPath: null,
    enabledSources: ['wallhaven', 'bing-daily'], sourceKeyRefs: {},
    rotation: { enabled: false, intervalMinutes: 30, source: 'library', order: 'random', fit: 'fill', includeDynamic: false },
    engineSettings: { fpsLimit: 30, mute: true, pauseOnFullscreen: true, pauseOnBattery: true, pauseOnLock: true, lowPower: false, quality: 'medium', videoQuality: 'original' },
    selectedEngineId: 'native',
  }
  const wallpaperPreview = (method, args) => {
    const input = args[0] ?? {}
    const sorting = { key: 'sorting', label: '排序', type: 'sort', default: 'date_added', options: [
      { value: 'date_added', label: '最新' }, { value: 'toplist', label: '排行榜' }, { value: 'favorites', label: '收藏' },
    ] }
    const sources = [
      { id: 'wallhaven', name: 'Wallhaven', supportsSearch: true, supportsPagination: true, facets: { items: [sorting] } },
      { id: 'bing-daily', name: 'Bing 每日壁纸', supportsSearch: false, supportsPagination: false, facets: { items: [] } },
    ].map(source => ({ ...source, description: '本地预览插画', mediaTypes: ['image'], requiresKey: false, builtin: true, enabledByDefault: true, enabled: wallpaperSettings.enabledSources.includes(source.id), hasKey: false, available: true }))
    const state = { running: false, appliedCount: 0 }
    const engine = { state: 'stopped' }
    if (method === 'sources.list') return sources
    if (method === 'sources.setEnabled') {
      const source = sources.find(item => item.id === input.sourceId)
      if (source) source.enabled = !!input.enabled
      wallpaperSettings.enabledSources = sources.filter(item => item.enabled).map(item => item.id)
      return sources
    }
    if (method === 'sources.search') {
      const { sourceId, query = '', page = 1, perPage = 24, filters = {} } = input
      const source = sources.find(item => item.id === sourceId)
      const gallery = scenery.map(([title, color], index) => {
        const url = 'https://preview.invalid/' + sourceId + '/' + index
        return {
          sourceId, remoteId: String(index), title, mediaType: 'image', thumbUrl: url, previewUrl: url, fullUrl: url,
          width: 1920, height: 1080, mime: 'image/jpeg', color, author: '本地示例', downloadAllowed: true, exportAllowed: false,
        }
      })
      if (filters.sorting === 'toplist') gallery.reverse()
      if (filters.sorting === 'favorites') gallery.unshift(...gallery.splice(4, 4))
      const matches = sourceId === 'bing-daily' ? gallery.slice(3, 9) : gallery.filter(item => item.title.includes(query.trim()))
      return { items: matches.slice((page - 1) * perPage, page * perPage), total: matches.length, page, hasMore: page * perPage < matches.length, facets: source?.facets }
    }
    if (method === 'thumbs.get' || method === 'media.preview') {
      const index = Number(input.item?.remoteId ?? input.url?.split('/').at(-1))
      const dataUrl = illustration(index, method === 'thumbs.get' ? 'wall' : 'preview')
      return { dataUrl, bytes: Math.floor(dataUrl.split(',')[1].length * .75), width: 1920, height: 1080, mediaType: 'image' }
    }
    if (method === 'sources.cancel') return { ok: true }
    if (method === 'library.download') throw new Error('离线预览仅供浏览')
    if (method === 'settings.update') Object.assign(wallpaperSettings, input)
    if (method.startsWith('settings.')) return structuredClone(wallpaperSettings)
    if (method === 'wallpaper.capabilities') return {
      platform: 'darwin', arch: 'arm64', session: 'desktop',
      static: { supported: true, platform: 'darwin', session: 'desktop', multiMonitor: true, fits: ['fill', 'fit', 'stretch', 'center', 'tile', 'span'], current: false },
      displays: [{ id: '1', index: 0, name: '内置显示器', width: 1440, height: 900, primary: true }],
      engines: [], activeEngineId: 'native', engineStatus: engine,
    }
    if (method === 'rotation.get') return { settings: wallpaperSettings.rotation, state }
    if (method === 'background.status') return { enabled: false, rotation: state, engine, settings: wallpaperSettings, libraryPath: null }
    if (method === 'scripts.list' || method === 'engines.list') return []
    if (method === 'library.list') return { items: [], totalBytes: 0, folder: { path: '演示媒体库', exists: true, writable: false } }
    throw new Error('离线预览只支持浏览示例壁纸')
  }
  // 表情包的索引和图片都经过宿主的分块响应，用同一个请求编号匹配结束事件。
  function memePreview({ url, stream }) {
    const words = ['好耶', '收到', '等一下', '开工啦', '辛苦了', '赞', '在路上', '今天加油', '没问题', '谢谢', '太棒了', '晚安']
    const images = ['🌟', '👌', '⏳', '☕', '🍵', '👍', '🚲', '🌻', '✨', '💐', '🎉', '🌙']
    const catalog = words.map((label, index) => ({ id: index, label, src: 'local/' + index + '.png', width: 256, height: 256, category: 'daily' }))
    const reqId = String(++streamCounter)
    const json = url.endsWith('.json')
    const body = json ? JSON.stringify(url.endsWith('index.json') ? { categories: [{ slug: 'daily', title: '日常', count: catalog.length }] } : catalog) : ''
    if (stream) {
      let chunk
      if (json) chunk = btoa(String.fromCharCode(...new TextEncoder().encode(body)))
      else {
        const index = Number(url.split('/').at(-1).split('.')[0])
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = 256
        const ctx = canvas.getContext('2d')
        ctx.fillStyle = scenery[index][2]
        ctx.fillRect(0, 0, 256, 256)
        ctx.textAlign = 'center'
        ctx.font = '110px sans-serif'
        ctx.fillText(images[index], 128, 147)
        ctx.font = 'bold 34px sans-serif'
        ctx.fillStyle = scenery[index][4]
        ctx.fillText(words[index], 128, 213)
        chunk = canvas.toDataURL('image/png').split(',')[1]
      }
      setTimeout(() => {
        for (const receive of events.get('net.onChunk') ?? []) receive({ reqId, chunk, done: true })
      }, 0)
    }
    return { ok: true, reqId, status: 200, headers: { 'content-type': json ? 'application/json' : 'image/png' }, body }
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
    'mw.connections': [
      { id: 'orders', kind: 'kafka', name: '订单事件', env: 'dev', bootstrapServers: 'order.example.test:9092', readOnly: true },
      { id: 'payments', kind: 'kafka', name: '支付通知', env: 'test', bootstrapServers: 'pay.example.test:9092', readOnly: true },
      { id: 'device', kind: 'mqtt', name: '设备状态', env: 'staging', brokerUrl: 'mqtt://device.example.test:1883', readOnly: true },
    ],
    'db.queryHistory': [
      { id: 'total', sql: 'SELECT status, count(*) FROM orders GROUP BY status', ts: now, rowCount: 5, connectionId: 'demo-postgres' },
      { id: 'revenue', sql: 'SELECT sum(amount) FROM payments', ts: now - 3600000, rowCount: 1, connectionId: 'demo-postgres' },
    ],
    'db.connections': [{ id: 'demo-postgres', name: '产品分析 · 演示', driver: 'postgres', host: 'analytics.example.test', port: 5432, database: 'workspace', username: 'readonly', readOnly: true, env: 'dev', favorite: true }],
    'rdp.profiles': [{ id: 'demo-design', name: '设计工作站 · 演示', host: 'studio.example.test', port: 3389, protocol: 'rdp', username: 'designer', tags: ['设计'], tunnel: { enabled: false }, viewOnly: true }],
    'rdp.groups': [], 'rdp.recent': [],
    'ssh.profiles': [
      { id: 'demo-ssh', name: '开发网关', host: 'dev.example.test', port: 22, username: 'developer', env: 'dev', authType: 'agent', tags: ['开发'], groupId: '' },
      { id: 'demo-log', name: '日志服务', host: 'logs.example.test', port: 22, username: 'reader', env: 'staging', authType: 'agent', tags: ['日志'], groupId: '' },
    ],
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
  if (pluginId === 'tvbox') {
    seed.history = scenery.slice(0, 6).map(([vodName], index) => ({ siteKey: 'demo', siteName: '风景短片',
      vodId: String(index), vodName, vodPic: 'https://preview.invalid/poster/' + index,
      positionSec: 120 + index * 75, at: now - index * 3600000 }))
  }
  if (pluginId === 'screen-assistant') {
    const items = scenery.slice(0, 4).map(([name], index) => ({
      name, id: 'capture-' + index, kind: 'image', ext: 'jpg', fileId: 'preview-' + index,
      thumbId: 'preview-' + index, createdAt: now - index * 3600000, width: 640, height: 360,
      bytes: Math.floor(illustration(index).split(',')[1].length * .75),
    }))
    seed['sa.library.v2'] = { version: 2, items }
  }
  if (pluginId === 'mindmap') {
    const root = { id: 'root', text: '山野旅行', children: [] }
    const branches = { 路线: ['沿海栈道', '森林步道'], 行装: ['相机', '冲锋衣'], 住宿: ['山间小屋', '营地'], 行程: ['日出', '星空'] }
    root.children = Object.entries(branches).map(([text, topics], index) => ({
      id: 'branch-' + index, text,
      children: topics.map((topic, i) => ({ id: 'topic-' + index + '-' + i, text: topic, children: [] })),
    }))
    const entry = { id: 'journey', name: root.text, updatedAt: new Date(now).toISOString(), nodeCount: 13 }
    seed['mindmap.index.v1'] = { maps: [entry], activeId: entry.id }
    seed['mindmap.doc.journey'] = { ...entry, layout: 'mindmap', createdAt: entry.updatedAt, root }
  }
  if (pluginId === 'pomodoro') {
    seed.pomodoro_journal_v2 = { version: 2, bank: 'a', chunks: 1, deleted: [], legacySourceImported: true }
    seed['pomodoro_journal_v2.a.0'] = ['整理阅读笔记', '准备周会提纲', '校对文档', '整理收件箱', '绘制流程图'].map((task, index) => {
      const endedAt = Date.now() - [0, 1, 1, 3, 5][index] * 86400000 - index * 3600000
      return { id: 'focus-' + index, task, phase: 'focus', outcome: 'completed', counted: true, startedAt: endedAt - 1500000, endedAt, durationMs: 1500000 }
    })
  }
  if (pluginId === 'drawboard') {
    seed['drawboard.data.v1'] = null  // 画板截图场景由 market-scenarios 的 __drawboardDemo 现画
  }
  for (const [key, value] of Object.entries(seed)) values.set(key, value)
  const clips = [
    { id: 'clip-demo', type: 'text', preview: '周末徒步路线：沿海栈道 → 松林 → 观景台' },
    { id: 'clip-image', type: 'image', width: 640, height: 360, preview: '山谷日出' },
    { id: 'clip-note', type: 'text', preview: '集合时间 07:30，记得带上雨衣和水。' },
    { id: 'clip-files', type: 'files', preview: '旅行清单.md', files: [{ name: '旅行清单.md', path: '/Users/demo/旅行清单.md' }] },
  ].map((item, index) => ({ ...item, ts: now - index * 60000, sourceApp: { name: '演示' } }))
  const handlers = {
    getPluginId: () => pluginId.includes('.') ? pluginId : `com.github.eNest.${pluginId}`,
    getEnterCode: () => 'main',
    getLaunchMode: () => mode, getLaunchContext: () => ({ mode, code: 'main', payload: null }),
    'launch.getContext': () => 'view',
    'storage.get': async key => values.get(key) ?? null,
    'storage.set': async (key, value) => { values.set(key, value); return true },
    'storage.remove': async key => values.delete(key),
    'storage.commit': async operations => {
      for (const { op, key, value } of operations) {
        if (op === 'remove') values.delete(key)
        if (op === 'set') values.set(key, structuredClone(value))
      }
      return { ok: true }
    },
    'deadlineTasks.get': async () => ({ task: null, receipts: [] }),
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
    'clipboard.history.list': async () => clips,
    'clipboard.history.query': async ({ type, query } = {}) => {
      const items = clips.filter(item => (!type || item.type === type) && item.preview.includes(query || ''))
      return { items, total: items.length, nextCursor: null }
    },
    'clipboard.inspectFiles': async paths => paths.map(path => ({ path, exists: true, directory: false })),
    'clipboard.capabilities': async () => ({ paste: true, permissionRequired: false }),
    'clipboard.history.get': async id => {
      const item = clips.find(entry => entry.id === id)
      return item?.type === 'image' ? { ...item, dataUrl: illustration(0) } : item ?? null
    },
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
      { id: 'demo-file-1', name: '项目说明.pdf', kind: 'file', size: 142600, displayPath: '演示文件/项目说明.pdf' },
      { id: 'demo-file-2', name: '界面设计.png', kind: 'file', size: 286720, displayPath: '演示文件/界面设计.png' }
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
    'localFiles.directoryGrants': async () => [],
    'ssh.listProfiles': async () => [], 'ssh.keys': async () => [],
    'db.dialects': async () => ['postgres', 'mysql', 'sqlite'],
    'db.listDrivers': async () => ['postgres', 'mysql', 'sqlite'],
    'vault.has': async () => false,
    'pin.list': async () => [], 'pin.getAll': async () => [],
    'focusTimer.get': async () => ({ state: { status: 'idle', phase: 'focus', cycle: 1, remainingMs: 1500000, options: { task: '', focusMin: 25, breakMin: 5, longBreakMin: 15 } }, records: [] }),
    'timers.list': async () => [], 'timer.list': async () => [],
    'net.fetch': async input => {
      if (pluginId === 'memes') return memePreview(input)
      if (pluginId === 'translate') {
        const source = new URL(input.url).searchParams.get('q')
        const text = '从山顶可以看到整片海湾。'
        return { status: 200, ok: true, body: JSON.stringify([[[text, source]], null, 'en']) }
      }
      if (pluginId === 'net-kit') {
        const reqId = String(++streamCounter)
        const chunk = btoa(JSON.stringify({ name: 'coastal-route', distance: 14, unit: 'km', stops: ['dune', 'forest', 'bay'] }))
        setTimeout(() => {
          for (const receive of events.get('net.onChunk') ?? []) {
            receive({ reqId, chunk })
            receive({ reqId, done: true })
          }
        }, 0)
        return { reqId, status: 200, ok: true, headers: { 'content-type': 'application/json' } }
      }
      return { status: 200, ok: true, data: {}, body: '{}' }
    },
    'backend.call': async (method, args = []) => {
      if (pluginId === 'jvm') return jvmPreview(method, args)
      if (pluginId === 'media-browser') return galleryPreview(method)
      if (pluginId === 'video-editor') {
        if (method === 'system.hello') return { platform: 'darwin', ffmpeg: false, ffprobe: false }
        if (method === 'media.open') return movie
        if (method === 'media.thumbs') return { template: '', width: 160 }
        if (method === 'media.waveform') return { url: null }
        if (method === 'media.close') return null
        throw new Error('示例视频仅用于预览剪辑')
      }
      if (pluginId === 'tvbox') {
        if (method === 'site.list' || method === 'config.list' || method === 'openlist.accounts') return []
        if (method === 'live.list') return { sources: [], inlineGroups: [] }
        if (method === 'config.current') return null
        if (method === 'image.load') return { mime: 'image/jpeg', base64: illustration(Number(args[0].split('/').at(-1)), 'book').split(',')[1] }
      }
      if (['database', 'middleware'].includes(pluginId) && ['extensions.state', 'extensions.refresh'].includes(method)) {
        return {
          sources: [{ id: 'hyqf98/eNest_plugin', official: true, counts: { published: 0, forTarget: 0, compatible: 0 } }],
          installed: [], catalog: [], errors: [],
        }
      }
      if (pluginId === 'database') {
        if (method === 'db.workbench' && args[0]?.action === 'drivers.list') {
          return [['mysql', 'MySQL', 3306], ['postgres', 'PostgreSQL', 5432]].map(([id, label, defaultPort]) => ({
            id, label, defaultPort, family: 'relational', language: 'sql', transport: 'native',
            capabilities: { connect: { state: 'available' } }, settings: [], views: [],
            connectionFields: [{ type: 'checkbox', key: 'ssl', label: '加密连接' }],
          }))
        }
        if (method === 'db.authorize' || method === 'db.close') return true
        if (method === 'db.listSessions') return []
        if (method === 'db.test') return { ok: true, version: '本地预览' }
        throw new Error('离线预览仅提供连接表单')
      }
      if (pluginId === 'ssh') {
        if (method === 'local.open') return { target: { os: 'macos', shell: 'zsh' } }
        if (method === 'ssh.listSessions' || method === 'ssh.monitor.list') return []
        if (method === 'ssh.workbench' && args[0]?.action === 'trust.list') return []
        if (method === 'ssh.connect') throw new Error('离线预览只展示服务器资料')
      }
      if (pluginId === 'comic-house' || pluginId === 'novel-house') return readingPreview(method, args)
      if (pluginId === 'game-box') return gamePreview(method, args)
      if (pluginId === 'markdown') {
        if (method === 'recent.list') return { list: [] }
        if (method === 'dir.recentRoots') return { roots: [] }
        if (method === 'scratch.read') return { text: '' }
      }
      if (pluginId === 'dsh' && method === 'workbench') {
        const [request, jobId] = args
        const runtime = { available: false, source: 'none', engine: 'node', dshHome: '(演示数据)' }
        const results = {
          'runtime.detect': runtime,
          'runtime.status': { runtime, sdk: { running: false, initialized: false }, web: { running: false, profile: 'preview', portRetries: 0 } },
          'settings.get': { webProfile: 'preview', sdkProfile: 'preview', webPortPolicy: 'auto', webPort: 3000 },
          'profiles.list': [{ name: 'preview', exists: true, bundles: [], plugins: [], webCompatible: true, sdkCompatible: true }],
          'runtime.versions.list': [], 'runtime.versions.available': [], 'backup.list': [],
          'logs.tail': ['09:00 读取本地配置', '09:01 WARN 等待工作区服务', '09:02 工作区服务已停止'],
          'sessions.list': [{ sessionId: 'demo-session', title: '梳理下一版工作计划', updatedAt: now }],
          'sessions.read': { events: [{ type: 'user/message', message: '帮我整理今天的开发任务。', timestamp: now }, { type: 'assistant/message', message: '先完成插件构建与验证，再检查小窗布局和发布资源。', timestamp: now + 1000 }] },
        }
        if (!jobId || !Object.hasOwn(results, request?.action)) throw new Error('隔离预览只支持查看演示数据')
        const data = results[request.action]
        setTimeout(() => emitFrame({ event: 'dsh.job', data: { jobId, ok: true, data } }), 0)
        return { jobId }
      }
      if (pluginId === 'middleware' && method === 'workbench') {
        const { action, input } = args[0]
        if (action === 'kinds.list') return [
          { kind: 'kafka', label: 'Apache Kafka', defaultPort: 9092, connectionFields: [{ key: 'bootstrapServers', label: '引导服务器', type: 'text', required: true }], capabilities: {}, ui: {} },
          { kind: 'mqtt', label: 'MQTT', defaultPort: 1883, connectionFields: [{ key: 'brokerUrl', label: '服务地址', type: 'text', required: true }], capabilities: {}, ui: {} },
        ]
        if (action === 'session.list') return []
        if (action === 'session.open') return { sessionKey: input.sessionKey, capabilities: {}, messageQueryModes: [] }
        if (action === 'session.close') return true
        if (action === 'overview') return {
          metrics: { topics: 16, inbound: 128, consumers: 24, lag: 9 },
          metricSpecs: [{ key: 'topics', label: '主题数' }, { key: 'inbound', label: '每秒消息' }, { key: 'consumers', label: '消费者' }, { key: 'lag', label: '积压消息' }],
          brokers: [1, 2, 3].map(id => ({ id, host: 'broker-' + id + '.example.test:9092', alive: true, roles: id === 1 ? 'Controller' : 'Broker' })),
        }
        throw new Error('隔离预览不连接中间件服务')
      }
      if (pluginId === 'codex-pets') {
        if (method === 'apps') return [{ app: 'codex', installed: true, active: true, configPaths: [] }]
        if (method === 'assets.list') return { entries: [] }
        throw new Error('离线预览只支持浏览宠物')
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
      if (pluginId === 'pic-bed') return picBedPreview(method, args)
      if (pluginId === 'wallpaper-wall') return wallpaperPreview(method, args)
      return true
    }
  }
  if (pluginId === 'screen-assistant') {
    const files = seed['sa.library.v2'].items
    handlers['storage.files.list'] = async () => ({ items: files.map(item => ({ id: item.fileId, extension: item.ext, size: item.bytes })), nextCursor: null })
    handlers['storage.assets.get'] = async id => ({ dataUrl: illustration(files.findIndex(item => item.thumbId === id)) })
    handlers['storage.files.get'] = async (id, { offset, length }) => {
      const base64 = illustration(files.findIndex(item => item.fileId === id)).split(',')[1]
      const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0))
      const end = Math.min(bytes.length, offset + length)
      return { offset, nextOffset: end < bytes.length ? end : null, bytes: bytes.buffer.slice(offset, end) }
    }
  }
  if (pluginId === 'media-browser') handlers['localFiles.pick'] = async () => [{ id: 'demo-folder', name: galleryRoot.name, kind: 'directory' }]
  if (pluginId === 'video-editor') handlers['localFiles.pick'] = async () => {
    movie ??= await previewMovie()
    return [{ id: 'demo-film', name: '风过山谷.webm', kind: 'file', displayPath: '隔离示例视频', size: movie.info.size }]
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
    vault: 'set has remove', localFiles: 'read pick pickSave fromDrop list directoryGrants reveal prepareDrag startDrag endDrag',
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
