/**
 * password-book backend entry: 密码加解密、同步密钥包裹、密码强度与随机生成。
 * 经 Electron utility message port 与宿主通信，不引入 renderer 或宿主运行时。
 *
 * 协议：宿主先发 {type:'init'} 建立 host.request 通道；解密/密钥操作依赖 init，
 * strength/generatePassword 为纯计算，init 之前即可服务。
 *
 * 能力边界（宿主白名单）：后端只能 secret.resolve / storage.get / storage.set，
 * **没有 vault.set**。所以主密钥由页面写进系统钥匙串，后端只做「拿着主密钥加解密」。
 */
import { parentPort, type BackendMessagePort } from './parentPort'
import { generatePassword, passwordStrength } from './crypto'
import {
  KEYBLOB_STORAGE_KEY, MASTER_REF_KEY, createMasterKey, decodeMasterKey, encodeMasterKey,
  isKeyblob, openMasterFromKeyblob, openWithMaster, sealMasterForKeyblob, sealWithMaster,
} from './keyring'

const port = parentPort
if (!port) throw new Error('password-book backend requires an Electron utility parent')
const channel: BackendMessagePort = port

const PLUGIN_ID = 'com.github.eNest.password-book'
const MAX_SECRET_BYTES = 64 * 1024
const HOST_TIMEOUT_MS = 25_000
const REF_PATTERN = /^sv:com\.github\.eNest\.password-book:[A-Za-z0-9_-]+$/
const MASTER_KEY_PATTERN = /^[A-Za-z0-9_-]{43}$/

type Unknown = Record<string, unknown>

interface PendingHost {
  resolve(value: unknown): void
  reject(error: Error): void
  timer: ReturnType<typeof setTimeout>
}

let initialized = false
let closed = false
let hostSequence = 0
const hostControls = new Map<number, PendingHost>()

function assertReady(): void {
  if (closed) throw new Error('后端已关闭')
  if (!initialized) throw new Error('后端尚未就绪，请稍后重试')
}

function post(message: unknown): void {
  if (Buffer.byteLength(JSON.stringify(message) ?? '') > 8 * 1024 * 1024) throw new Error('后端结果超过 8 MiB 限制')
  channel.postMessage(message)
}

/** host.request：宿主控制能力，带超时与在途表 */
function hostRequest(method: string, params: Unknown): Promise<unknown> {
  assertReady()
  if (hostControls.size >= 32) return Promise.reject(new Error('后端控制请求过多，请稍后重试'))
  const id = ++hostSequence
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { hostControls.delete(id); reject(new Error('宿主确认超时')) }, HOST_TIMEOUT_MS)
    timer.unref()
    hostControls.set(id, { resolve, reject, timer })
    try {
      post({ type: 'host.request', id, method, params })
    } catch (error) {
      hostControls.delete(id)
      clearTimeout(timer)
      reject(error instanceof Error ? error : new Error(String(error)))
    }
  })
}

function objectArg(value: unknown, name: string): Unknown {
  if (value === undefined || value === null) return {}
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error(`${name} 参数无效`)
  return value as Unknown
}

function stringArg(value: unknown, name: string, options: { max?: number; min?: number; required?: boolean } = {}): string {
  const { max = 256, min = 0, required = false } = options
  if (value === undefined || value === null) {
    if (required) throw new Error(`${name} 不能为空`)
    return ''
  }
  if (typeof value !== 'string') throw new Error(`${name} 必须是字符串`)
  if (required && !value.trim()) throw new Error(`${name} 不能为空`)
  if (value.length > max) throw new Error(`${name} 超过最大长度 ${max}`)
  if (min && value.length < min) throw new Error(`${name} 至少需要 ${min} 个字符`)
  return value
}

/** 主密钥：页面传来的 base64url 形态，严格校验 32 字节。 */
function masterArg(value: unknown): Buffer {
  const text = stringArg(value, '主密钥', { max: 64, required: true })
  if (!MASTER_KEY_PATTERN.test(text)) throw new Error('主密钥格式无效')
  return decodeMasterKey(text)
}

const methods: Record<string, (...args: never[]) => unknown> = {
  /** 新建主密钥，返回 base64url 供页面写系统钥匙串。 */
  createMasterKey: () => ({ masterKey: createMasterKey() }),

  /** 用主密钥加密一条密码，返回可 JSON 化的密文块。 */
  sealEntry: (...args: never[]) => {
    const input = objectArg(args[0], '参数')
    const key = masterArg(input.masterKey)
    const plaintext = stringArg(input.password, '密码', { max: 256, required: true })
    return { blob: sealWithMaster(key, plaintext) }
  },

  /** 用主密钥解密一条密码。 */
  openEntry: (...args: never[]) => {
    const input = objectArg(args[0], '参数')
    const key = masterArg(input.masterKey)
    if (!input.blob || typeof input.blob !== 'object') throw new Error('密文无效')
    const plaintext = openWithMaster(key, input.blob)
    if (Buffer.byteLength(plaintext, 'utf8') > MAX_SECRET_BYTES) throw new Error('密码内容超出限制')
    return { password: plaintext }
  },

  /** 用同步密码把主密钥包起来，返回应写入 KV `pb.keyblob` 的密文。 */
  sealKeyblob: async (...args: never[]) => {
    const input = objectArg(args[0], '参数')
    const key = masterArg(input.masterKey)
    const password = stringArg(input.password, '同步密码', { max: 256, min: 8, required: true })
    return { blob: await sealMasterForKeyblob(key, password) }
  },

  /** 用同步密码解开 keyblob，返回主密钥 base64url 供页面写回系统钥匙串。 */
  openKeyblob: async (...args: never[]) => {
    const input = objectArg(args[0], '参数')
    const password = stringArg(input.password, '同步密码', { max: 256, required: true })
    if (!isKeyblob(input.blob)) throw new Error('同步密钥文件无效')
    return { masterKey: await openMasterFromKeyblob(input.blob, password) }
  },

  /**
   * 密钥状态：判断本机 vault 是否已缓存主密钥、KV 是否带同步密钥。
   * 「先判断密钥是否存在」由页面配合：本方法只报告事实，不代替页面决策。
   */
  keyState: async () => {
    const ref = await hostRequest('storage.get', { key: MASTER_REF_KEY }).catch(() => null)
    const blob = await hostRequest('storage.get', { key: KEYBLOB_STORAGE_KEY }).catch(() => null)
    return {
      hasLocalRef: typeof ref === 'string' && REF_PATTERN.test(ref),
      hasSyncKey: isKeyblob(blob),
    }
  },

  /** 兼容旧数据：解密本插件 vault 里的旧条目引用（迁移时一次性使用）。 */
  revealSecret: (...args: never[]) => {
    const input = objectArg(args[0], '参数')
    const ref = stringArg(input.ref, 'ref', { max: 512, required: true })
    if (!REF_PATTERN.test(ref)) throw new Error('密码引用格式无效')
    return hostRequest('secret.resolve', { ref }).then(resolved => {
      assertReady()
      if (resolved === null || resolved === undefined) throw new Error('密码不存在或已被删除')
      if (typeof resolved !== 'string' || !resolved) throw new Error('密码解密失败，请检查系统密钥库')
      if (Buffer.byteLength(resolved, 'utf8') > MAX_SECRET_BYTES) throw new Error('密码内容超出限制')
      return { secret: resolved }
    })
  },

  /**
   * 从系统钥匙串取回主密钥（页面 vault 只有 set/has/remove，无明文 get）。
   * 页面启动时调用一次，把 base64 主密钥放内存；本机日常无需输入同步密码。
   */
  resolveMaster: async (...args: never[]) => {
    const input = objectArg(args[0], '参数')
    const ref = stringArg(input.ref, 'ref', { max: 512, required: true })
    if (!REF_PATTERN.test(ref)) throw new Error('密钥引用格式无效')
    const resolved = await hostRequest('secret.resolve', { ref })
    if (typeof resolved !== 'string' || !resolved) throw new Error('系统钥匙串中的主密钥已失效，请重新解锁')
    if (!MASTER_KEY_PATTERN.test(resolved)) throw new Error('主密钥格式无效')
    return { masterKey: resolved }
  },

  /** 把主密钥的 vault 引用记进 KV，方便后端 keyState 判断本机是否已缓存。 */
  rememberMasterRef: (...args: never[]) => {
    const input = objectArg(args[0], '参数')
    const ref = stringArg(input.ref, 'ref', { max: 512, required: true })
    if (!REF_PATTERN.test(ref)) throw new Error('密钥引用格式无效')
    return hostRequest('storage.set', { key: MASTER_REF_KEY, value: ref }).then(() => ({ ok: true }))
  },

  strength: (...args: never[]) => {
    const password = stringArg(args[0], 'password', { max: 256, required: true })
    return passwordStrength(password)
  },

  generatePassword: (...args: never[]) => {
    const input = objectArg(args[0], '参数')
    const length = input.length === undefined ? 20 : input.length
    if (typeof length !== 'number' || !Number.isInteger(length)) throw new Error('length 必须是整数')
    for (const key of ['symbols', 'digits', 'uppercase', 'ambiguous'] as const) {
      if (input[key] !== undefined && typeof input[key] !== 'boolean') throw new Error(`${key} 必须是布尔值`)
    }
    return { password: generatePassword({ length, symbols: input.symbols as boolean | undefined, digits: input.digits as boolean | undefined, uppercase: input.uppercase as boolean | undefined, ambiguous: input.ambiguous as boolean | undefined }) }
  },
}

function shutdown(): void {
  if (closed) return
  closed = true
  for (const control of hostControls.values()) {
    clearTimeout(control.timer)
    control.reject(new Error('后端正在关闭'))
  }
  hostControls.clear()
  post({ type: 'shutdown.complete', ok: true })
  process.exit(0)
}

process.once('SIGTERM', shutdown)
process.once('SIGINT', shutdown)

channel.on('message', ({ data: raw }) => {
  const data = raw as { type?: unknown; id?: unknown; pluginId?: unknown; generation?: unknown; method?: unknown; args?: unknown; ok?: unknown; error?: unknown; data?: unknown } | undefined
  if (!data || typeof data !== 'object') return

  if (data.type === 'host.response') {
    const id = Number(data.id)
    const control = hostControls.get(id)
    if (!control) return
    hostControls.delete(id)
    clearTimeout(control.timer)
    if (data.ok === true) control.resolve(data.data)
    else control.reject(new Error(typeof data.error === 'string' && data.error ? data.error : '宿主控制请求失败'))
    return
  }

  if (data.type === 'shutdown') { shutdown(); return }

  if (data.type === 'init') {
    if (initialized || closed) return
    if (data.pluginId !== PLUGIN_ID || !Number.isSafeInteger(data.generation) || Number(data.generation) < 1) return
    const context = data as Unknown & { context?: unknown }
    if (!context || typeof context.context !== 'object' || context.context === null || (context.context as Unknown).protocolVersion !== 1) return
    initialized = true
    return
  }

  const { id, pluginId, method, args = [] } = data as { id?: unknown; pluginId?: unknown; method?: unknown; args?: unknown }
  if (!Number.isInteger(id) || pluginId !== PLUGIN_ID || typeof method !== 'string' || !Object.hasOwn(methods, method) || !Array.isArray(args)) return
  void (async () => methods[method]!(...args as never[]))().then(
    result => {
      if (closed) return
      const bytes = Buffer.byteLength(JSON.stringify(result) ?? '')
      if (bytes > 8 * 1024 * 1024) throw new Error('结果超过 8 MiB 限制')
      post({ id, ok: true, data: result })
    },
    error => {
      if (closed) return
      post({ id, ok: false, error: error instanceof Error ? error.message : String(error) })
    }
  )
})

// 保持 encodeMasterKey 的导入被使用（供未来直接复用）。
void encodeMasterKey
