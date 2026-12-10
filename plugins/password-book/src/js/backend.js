/**
 * backend.call 包装：密码加解密、同步密钥包裹、强度与生成。
 * demo 模式（window.__preview）返回写死的演示结果，保证截图与无后端预览可用。
 *
 * 注意：这里只做参数转发，密钥内容不进日志、不进异常文本。
 */
const api = () => window.enest || window.zapi

export const isDemo = () => Boolean(window.__preview)

export function backendReady() {
  return Boolean(api()?.backend?.call)
}

async function call(method, args = []) {
  const host = api()
  if (!host?.backend?.call) throw new Error('后端接口不可用，请更新 eNest 壳子后重试')
  return host.backend.call(method, args)
}

export const backend = {
  /** 新建主密钥（全新安装时调用一次）。 */
  createMasterKey: async () => isDemo() ? { masterKey: 'demo-master-key' } : call('createMasterKey', []),
  /** 用主密钥加密一条密码。 */
  sealEntry: async ({ masterKey, password }) => isDemo()
    ? { blob: { v: 1, iv: 'demo', tag: 'demo', ct: 'demo' } }
    : call('sealEntry', [{ masterKey, password }]),
  /** 用主密钥解密一条密码。 */
  openEntry: async ({ masterKey, blob }) => isDemo()
    ? { password: demoPasswordValue() }
    : call('openEntry', [{ masterKey, blob }]),
  /** 用同步密码包裹主密钥。 */
  sealKeyblob: async ({ masterKey, password }) => isDemo()
    ? { blob: { v: 1, kdf: 'pbkdf2-sha256', iter: 1, salt: 'd', iv: 'd', tag: 'd', ct: 'd' } }
    : call('sealKeyblob', [{ masterKey, password }]),
  /** 用同步密码解开 keyblob。 */
  openKeyblob: async ({ blob, password }) => isDemo()
    ? { masterKey: 'demo-master-key' }
    : call('openKeyblob', [{ blob, password }]),
  /** 判断本机钥匙串与 KV 里的密钥状态。 */
  keyState: async () => isDemo()
    ? { hasLocalRef: true, hasSyncKey: true }
    : call('keyState', []),
  /** 从系统钥匙串取回主密钥（页面 vault 无明文 get）。 */
  resolveMaster: async ({ ref }) => isDemo()
    ? { masterKey: 'demo-master-key' }
    : call('resolveMaster', [{ ref }]),
  /** 旧数据迁移：解密本插件旧 vault 条目。 */
  revealSecret: async ({ ref }) => isDemo()
    ? { secret: demoPasswordValue() }
    : call('revealSecret', [{ ref }]),
  strength: async password => isDemo() ? demoStrength(password) : call('strength', [password]),
  generatePassword: async options => isDemo()
    ? { password: demoPassword(options) }
    : call('generatePassword', [options || {}]),
}

/* —— demo 固定结果（截图与预览环境，无真实后端） —— */
function demoPasswordValue() { return 'demo-8fQ!v2x9' }
function demoStrength(password) {
  const len = String(password || '').length
  const score = Math.max(12, Math.min(96, 18 + len * 3 + (/[A-Z]/.test(password) ? 8 : 0) + (/\d/.test(password) ? 8 : 0) + (/[^\w]/.test(password) ? 12 : 0)))
  const label = score < 45 ? 'weak' : score < 75 ? 'fair' : 'strong'
  const issues = []
  if (len < 8) issues.push('长度不足 8 位')
  if (len < 12) issues.push('建议长度达到 12 位以上')
  if (!/[A-Z]/.test(password)) issues.push('建议混合大小写')
  if (!/\d/.test(password)) issues.push('建议包含数字')
  if (!/[^\w]/.test(password)) issues.push('建议包含符号')
  return { score, label, issues }
}
function demoPassword(options = {}) {
  const length = Math.max(8, Math.min(64, Number(options.length) || 20))
  let text = 'Kv7#mQz9'
  const pool = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789!@#$%'
  while (text.length < length) text += pool[text.length % pool.length]
  return text.slice(0, length)
}
