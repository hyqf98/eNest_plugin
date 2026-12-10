/**
 * 主密钥的取用与同步密码包裹。后端无状态：主密钥始终由调用方传入引用或明文，
 * 不在后端进程里长期缓存。
 *
 * 为什么这样切分（受宿主能力白名单约束，见 pluginBackendCapabilities.ts）：
 *   后端只能调 secret.resolve / storage.get / storage.set，**没有 vault.set**。
 *   所以「把主密钥写进系统钥匙串」只能由页面调 enest.vault.set 完成；
 *   后端只负责「用主密钥加解密」和「用同步密码包/解主密钥」。
 *
 * 两份存储：
 *   1. 宿主 vault  —— 页面 vault.set('pb.master', 主密钥base64)，返回的 ref 存 KV `pb.masterRef`。
 *                     本机启动时后端用 secret.resolve 取回主密钥，无需输密码。
 *   2. 插件 KV `pb.keyblob` —— 主密钥被同步密码包起来，随宿主 GitHub 同步走；换机时用密码解开。
 */
import { KEY_BYTES, decrypt, encrypt, newMasterKey, openKey, sealKey } from './vaultCrypto'

export const VAULT_KEY = 'pb.master'
export const KEYBLOB_STORAGE_KEY = 'pb.keyblob'
export const MASTER_REF_KEY = 'pb.masterRef'

export type Unknown = Record<string, unknown>

/** 校验主密钥形态：base64url 解出正好 32 字节。 */
export function decodeMasterKey(value: unknown): Buffer {
  if (typeof value !== 'string' || !value) throw new Error('主密钥缺失')
  const key = Buffer.from(value, 'base64url')
  if (key.length !== KEY_BYTES) throw new Error('主密钥长度无效')
  return key
}

export const encodeMasterKey = (key: Buffer): string => key.toString('base64url')

/** 新建主密钥，返回给页面去写系统钥匙串。 */
export function createMasterKey(): string {
  return encodeMasterKey(newMasterKey())
}

/** 用主密钥加密一条密码。 */
export function sealWithMaster(masterKey: Buffer, plaintext: string): { v: 1; iv: string; tag: string; ct: string } {
  return encrypt(masterKey, plaintext)
}

/** 用主密钥解密一条密码。 */
export function openWithMaster(masterKey: Buffer, blob: unknown): string {
  return decrypt(masterKey, blob)
}

/** 用同步密码把主密钥包起来（写入插件 KV，随同步走）。 */
export function sealMasterForKeyblob(masterKey: Buffer, password: string) {
  return sealKey(masterKey, password)
}

/** 用同步密码解开主密钥（换机首次解锁）；返回 base64 供页面写系统钥匙串。 */
export async function openMasterFromKeyblob(blob: unknown, password: string): Promise<string> {
  const key = await openKey(blob, password)
  return encodeMasterKey(key)
}

/** 判断 KV 里是否存在同步密钥包裹（用于「先判断密钥是否存在」）。 */
export function isKeyblob(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false
  const record = value as Unknown
  return record.v === 1 && record.kdf === 'pbkdf2-sha256' && typeof record.salt === 'string'
    && typeof record.iv === 'string' && typeof record.tag === 'string' && typeof record.ct === 'string'
}
