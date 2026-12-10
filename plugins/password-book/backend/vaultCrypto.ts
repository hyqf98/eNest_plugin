/**
 * 密码本加密原语：AES-256-GCM 对称加密 + PBKDF2-SHA256 口令派生。
 *
 * 为什么不复用宿主：宿主 vault 只做 safeStorage（系统钥匙串）本机加密，密钥不可导出、
 * 也无法跨机器解密，而宿主 GitHub 同步明确排除 vault 目录。密码本需要「加密后随插件
 * KV 同步、换机能用同步密码解开」，所以这里自带一层可移植的加密格式。
 *
 * 格式约定（所有密文字段都带版本号，便于日后换算法）：
 *   cipher blob: { v: 1, iv: base64url(12B), tag: base64url(16B), ct: base64url }
 *   key blob:    { v: 1, kdf: 'pbkdf2-sha256', iter, salt: base64url(16B), iv, tag, ct }
 *
 * 安全边界：任何错误都不回显明文；派生和加解密都是纯函数，不碰磁盘与网络。
 */
import { createCipheriv, createDecipheriv, pbkdf2, randomBytes, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

const derive = promisify(pbkdf2)

export const KEY_BYTES = 32
export const IV_BYTES = 12
export const TAG_BYTES = 16
export const SALT_BYTES = 16
/** PBKDF2 迭代次数：600k 是 2023+ 的常见下限，单次派生在普通机器约 0.2–0.6 秒。 */
export const DEFAULT_ITERATIONS = 600_000
const MIN_ITERATIONS = 100_000
const MAX_ITERATIONS = 4_000_000

const b64 = (buffer: Buffer): string => buffer.toString('base64url')
const unb64 = (text: unknown, expected: number): Buffer => {
  if (typeof text !== 'string') throw new Error('密文格式无效')
  const buffer = Buffer.from(text, 'base64url')
  if (buffer.length !== expected) throw new Error('密文格式无效')
  return buffer
}

/** 对称加密：返回可 JSON 化的密文块，明文不进入返回值以外的地方。 */
export function encrypt(key: Buffer, plaintext: string): { v: 1; iv: string; tag: string; ct: string } {
  if (key.length !== KEY_BYTES) throw new Error('密钥长度无效')
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  return { v: 1, iv: b64(iv), tag: b64(cipher.getAuthTag()), ct: b64(ct) }
}

/** 对称解密：认证失败（密码错/数据被改）统一报「解密失败」，不泄露原因。 */
export function decrypt(key: Buffer, blob: unknown): string {
  if (key.length !== KEY_BYTES) throw new Error('密钥长度无效')
  if (!blob || typeof blob !== 'object') throw new Error('密文格式无效')
  const record = blob as { v?: unknown; iv?: unknown; tag?: unknown; ct?: unknown }
  if (record.v !== 1) throw new Error('密文版本不受支持')
  const iv = unb64(record.iv, IV_BYTES), tag = unb64(record.tag, TAG_BYTES)
  if (typeof record.ct !== 'string') throw new Error('密文格式无效')
  const ct = Buffer.from(record.ct, 'base64url')
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, iv)
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8')
  } catch {
    throw new Error('解密失败：同步密码不正确或数据已损坏')
  }
}

/** 由同步密码派生密钥；salt 每次重新生成，同密码不同 salt 得到不同密钥。 */
export async function deriveKey(password: string, salt: Buffer, iterations: number): Promise<Buffer> {
  if (typeof password !== 'string' || !password) throw new Error('同步密码不能为空')
  if (password.length > 256) throw new Error('同步密码过长')
  if (salt.length !== SALT_BYTES) throw new Error('salt 长度无效')
  const rounds = Math.round(Number(iterations))
  if (!Number.isFinite(rounds) || rounds < MIN_ITERATIONS || rounds > MAX_ITERATIONS) throw new Error('派生迭代次数无效')
  return derive(password, salt, rounds, KEY_BYTES, 'sha256')
}

/** 把主密钥用同步密码包起来（写入插件 KV，随同步走）。 */
export async function sealKey(masterKey: Buffer, password: string, iterations = DEFAULT_ITERATIONS): Promise<{ v: 1; kdf: 'pbkdf2-sha256'; iter: number; salt: string; iv: string; tag: string; ct: string }> {
  if (masterKey.length !== KEY_BYTES) throw new Error('主密钥长度无效')
  const salt = randomBytes(SALT_BYTES)
  const wrapping = await deriveKey(password, salt, iterations)
  const encrypted = encrypt(wrapping, masterKey.toString('base64url'))
  return { kdf: 'pbkdf2-sha256', iter: iterations, salt: b64(salt), ...encrypted }
}

/** 用同步密码解开主密钥（换机首次解锁走这条路径）。 */
export async function openKey(blob: unknown, password: string): Promise<Buffer> {
  if (!blob || typeof blob !== 'object') throw new Error('密钥文件无效')
  const record = blob as { v?: unknown; kdf?: unknown; iter?: unknown; salt?: unknown }
  if (record.v !== 1 || record.kdf !== 'pbkdf2-sha256') throw new Error('密钥文件版本不受支持')
  const salt = unb64(record.salt, SALT_BYTES)
  const wrapping = await deriveKey(password, salt, Number(record.iter))
  const encoded = decrypt(wrapping, blob)
  const masterKey = Buffer.from(encoded, 'base64url')
  if (masterKey.length !== KEY_BYTES) throw new Error('密钥文件无效')
  return masterKey
}

/** 常量时间比较，避免按字节提前返回。 */
export function sameKey(left: Buffer, right: Buffer): boolean {
  return left.length === right.length && timingSafeEqual(left, right)
}

export const newMasterKey = (): Buffer => randomBytes(KEY_BYTES)
