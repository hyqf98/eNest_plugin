/**
 * 浏览器预览夹具：在没有 eNest 宿主时伪造 window.enest，并提供有内容的演示数据，
 * 让界面可以在普通浏览器里打开核对样式。生产包不包含这个文件。
 *
 * 外观令牌用宿主真实的值（由 scripts 生成后写进下面的 APPEARANCE），
 * 直接内联到 <html> 的 style 上——与宿主注入插件页面的方式一致，内联优先级最高。
 */
import APPEARANCE from './appearance-tokens.json'

const params = new URLSearchParams(location.search)
const theme = params.get('theme') === 'dark' ? 'dark' : 'light'

function applyTheme(mode) {
  const root = document.documentElement
  for (const [key, value] of Object.entries(APPEARANCE[mode])) root.style.setProperty(key, value)
  root.dataset.theme = mode
  root.style.colorScheme = mode
}
applyTheme(theme)
// 按 T 切换明暗，方便逐视图核对
window.addEventListener('keydown', event => {
  if (event.key.toLowerCase() === 't' && !event.target.closest('input, textarea')) applyTheme(rootTheme() === 'dark' ? 'light' : 'dark')
})
function rootTheme() { return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light' }

/* ---------------- 演示数据 ---------------- */

const DEFINITIONS = [
  { kind: 's3', label: 'S3 兼容', summary: 'AWS S3、Cloudflare R2、Backblaze B2、MinIO、多吉云等兼容 S3 协议的对象存储', fields: [], canDelete: true },
  { kind: 'github', label: 'GitHub', summary: '把图片提交到 GitHub 仓库，适合与 jsDelivr 等加速域名搭配', fields: [], canDelete: true },
  { kind: 'smms', label: 'SM.MS', summary: '免费的公共图床，注册后用 API Token 即可上传', fields: [], canDelete: true },
  { kind: 'webdav', label: 'WebDAV', summary: '支持 WebDAV 协议的网盘或自建服务（坚果云、Nextcloud、AList 等）', fields: [], canDelete: true },
  { kind: 'imgur', label: 'Imgur', summary: '国外公共图床；可用 Client-ID 匿名上传，或用账户令牌传到自己的相册', fields: [], canDelete: true },
  { kind: 'custom', label: '自定义接口', summary: '把文件上传到你自己的接口，按点路径从响应里取图片地址', fields: [], canDelete: false },
  { kind: 'piclist', label: 'PicList', summary: '转发给本机正在运行的 PicList，用它已配置好的图床', fields: [], canDelete: true }
]

const BEDS = [
  { id: 'b1', kind: 's3', name: '我的 R2', config: { bucketName: 'images', endpoint: 'https://abc.r2.cloudflarestorage.com' }, secretSet: ['accessKeyID', 'secretAccessKey'], createdAt: 1 },
  { id: 'b2', kind: 'github', name: 'GitHub 图床', config: { repo: 'me/images' }, secretSet: ['token'], createdAt: 2 },
  { id: 'b3', kind: 'webdav', name: '坚果云', config: {}, secretSet: ['password'], createdAt: 3 }
]

const SETTINGS = { defaultBedId: 'b1', linkFormat: 'markdown', customLinkTemplate: '![$fileName]($url)', autoCopy: true, naming: 'timestamp', deleteRemote: false }

/** 演示缩略图：用 canvas 生成带色块与编号的图片，不依赖网络 */
function demoImage(seed, size = 320) {
  const canvas = document.createElement('canvas')
  canvas.width = size; canvas.height = size
  const context = canvas.getContext('2d')
  const hue = (seed * 47) % 360
  const gradient = context.createLinearGradient(0, 0, size, size)
  gradient.addColorStop(0, `hsl(${hue} 55% 62%)`)
  gradient.addColorStop(1, `hsl(${(hue + 60) % 360} 50% 42%)`)
  context.fillStyle = gradient
  context.fillRect(0, 0, size, size)
  context.fillStyle = 'rgba(255,255,255,.85)'
  context.font = `600 ${Math.round(size / 5)}px system-ui, sans-serif`
  context.textAlign = 'center'; context.textBaseline = 'middle'
  context.fillText(String(seed), size / 2, size / 2)
  return canvas.toDataURL('image/png')
}

const GALLERY = Array.from({ length: 18 }, (_, index) => {
  const bed = BEDS[index % BEDS.length]
  const stamp = new Date(Date.now() - index * 37 * 60 * 1000)
  return {
    id: 'g' + (index + 1), bedId: bed.id, bedKind: bed.kind,
    // 与后端 timestamp 命名规则的输出同形：YYYYMMDDHHmmssSSS-摘要6位.png（否则瓦片标签走不到短标签分支）
    fileName: `${stamp.getFullYear()}${String(stamp.getMonth() + 1).padStart(2, '0')}${String(stamp.getDate()).padStart(2, '0')}${String(stamp.getHours()).padStart(2, '0')}${String(stamp.getMinutes()).padStart(2, '0')}${String(stamp.getSeconds()).padStart(2, '0')}${String(stamp.getMilliseconds()).padStart(3, '0')}-${(index * 7919 % 0xffffff).toString(16).padStart(6, '0')}.png`,
    url: `https://img.example.com/${index + 1}.png`, width: 1920, height: 1080, bytes: 180_000 + index * 12_000,
    mime: 'image/png', createdAt: stamp.getTime(), remote: { key: `${index + 1}.png` }
  }
})

const TASKS = [
  { id: 't1', fileName: '20261206201530042-a1b2c3.png', bedName: '我的 R2', state: 'done', progress: 100, url: 'https://img.example.com/1.png', error: '', itemId: 'g1' },
  { id: 't2', fileName: '20261206201204117-d4e5f6.png', bedName: '我的 R2', state: 'done', progress: 100, url: 'https://img.example.com/2.png', error: '', itemId: 'g2' },
  { id: 't3', fileName: 'screenshot-长期保存的文件名特别长的情况.png', bedName: 'GitHub 图床', state: 'uploading', progress: 62, url: '', error: '', itemId: '' },
  { id: 't4', fileName: '20261206195811009-9a8b7c.png', bedName: '坚果云', state: 'failed', progress: 0, url: '', error: 'WebDAV 上传失败：HTTP 401（请检查用户名与应用密码）', itemId: '' }
]

/* ---------------- 宿主桥 ---------------- */

const listeners = new Map()
const on = (event, cb) => { if (!listeners.has(event)) listeners.set(event, new Set()); listeners.get(event).add(cb) }
const off = (event, cb) => listeners.get(event)?.delete(cb)
const emit = (event, data) => { for (const cb of listeners.get(event) ?? []) cb(data) }

let serviceEnabled = params.get('service') === 'on'
const serviceStatus = () => ({ state: serviceEnabled ? 'running' : 'stopped', address: serviceEnabled ? 'http://127.0.0.1:36677' : '', error: '', enabled: serviceEnabled, updatedAt: Date.now() })

const backend = {
  'system.hello': () => ({ pluginId: 'com.github.eNest.pic-bed', mode: 'page', platform: 'win32' }),
  'config.get': () => ({ beds: BEDS, settings: SETTINGS, definitions: DEFINITIONS }),
  'config.save': args => {
    const bed = args[0]
    if (!bed.name?.trim()) throw new Error('请填写图床名称')
    const saved = { ...bed, id: bed.id || 'b' + (BEDS.length + 1), secretSet: Object.keys(bed.secrets ?? {}) }
    const index = BEDS.findIndex(item => item.id === saved.id)
    if (index >= 0) BEDS[index] = saved; else BEDS.push(saved)
    return { beds: BEDS, settings: SETTINGS }
  },
  'config.removeBed': () => ({ beds: BEDS.filter(item => item.id !== BEDS[BEDS.length - 1].id), releaseRefs: [] }),
  'bed.test': () => ({ ok: true, url: 'https://img.example.com/test.png' }),
  'gallery.list': args => {
    const query = args[0] ?? {}
    const keyword = (query.keyword ?? '').toLowerCase()
    const items = GALLERY.filter(item => (!query.bedId || item.bedId === query.bedId) && (!keyword || item.fileName.toLowerCase().includes(keyword)))
    return { items: items.slice(0, query.limit ?? 60), total: items.length }
  },
  'gallery.image': args => ({ kind: 'data', dataUrl: demoImage(Number(args[0].slice(1)) || 1), mime: 'image/png' }),
  'gallery.remove': args => ({ removed: args[0], failed: [] }),
  'upload.handle': args => {
    const taskId = 't' + Date.now()
    const bed = BEDS.find(item => item.id === args[0].bedId)
    emit('backend.event', { event: 'upload.progress', data: { id: taskId, fileName: args[0].fileName, bedName: bed?.name ?? '', state: 'uploading', progress: 18, url: '', error: '', itemId: '' } })
    return { taskId }
  },
  'upload.cancel': () => ({ ok: true }),
  'tasks.list': () => TASKS
}

window.enest = {
  backend: { call: async (method, args) => { if (!backend[method]) throw new Error('未知后端方法：' + method); return backend[method](args ?? []) }, stop: async () => undefined },
  on, off,
  getEnterCode: () => params.get('view') ?? undefined,
  onEnter: () => () => undefined,
  onOut: () => () => undefined, onBeforeClose: () => () => undefined, onBeforeSuspend: () => () => undefined, onDestroy: () => () => undefined,
  getLaunchMode: () => 'shell', onModeChange: () => () => undefined,
  getPluginId: () => 'com.github.eNest.pic-bed',
  localFiles: {
    pick: async () => [{ id: 'h1', name: 'demo.png', kind: 'file', size: 120000, displayPath: 'C:\\demo.png' }],
    fromDrop: async () => [{ id: 'h1', name: 'demo.png', kind: 'file', size: 120000, displayPath: 'C:\\demo.png' }]
  },
  clipboard: { readImage: async () => ({ dataUrl: demoImage(99), width: 320, height: 320 }), writeText: async () => true },
  vault: { set: async () => ({ secretRef: 'ref-' + Math.random().toString(36).slice(2) }), has: async () => true, remove: async () => true },
  ui: { toast: async payload => { console.info('[toast]', payload.level ?? 'info', payload.body); return true } },
  settings: { set: async (key, value) => { if (key === 'serviceEnabled') { serviceEnabled = value === true; emit('service.changed', serviceStatus()) } return true } },
  service: { status: async () => serviceStatus() },
  shell: { openExternal: async () => true }
}
