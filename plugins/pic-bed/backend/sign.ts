/**
 * 签名与摘要工具：只依赖 node:crypto，零 npm 依赖。
 * 供 S3 的 SigV4 与各适配器的哈希、随机名使用。
 */

import { createHash, createHmac, randomBytes } from 'node:crypto'

export type HashName = 'sha256' | 'sha1' | 'md5'

export function hash(name: HashName, data: string | Uint8Array): Uint8Array {
  return new Uint8Array(createHash(name).update(data).digest())
}

export function hex(name: HashName, data: string | Uint8Array): string {
  return createHash(name).update(data).digest('hex')
}

export function hmacSha256(key: string | Uint8Array, data: string): Uint8Array {
  return new Uint8Array(createHmac('sha256', key).update(data).digest())
}

export function hmacSha1(key: string | Uint8Array, data: string): Uint8Array {
  return new Uint8Array(createHmac('sha1', key).update(data).digest())
}

export function base64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64')
}

export function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text)
}

/** RFC 3986 的 uriEncode：路径段用 encodePath 模式，查询串用 encodeQuery 模式。 */
export function uriEncode(value: string, keepSlashes = false): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    char => '%' + char.charCodeAt(0).toString(16).toUpperCase()
  ).replace(/%2F/gi, keepSlashes ? '/' : '%2F')
}

/** 32 位十六进制随机串 */
export function randomId(): string {
  return randomBytes(16).toString('hex')
}

/** Git blob 的 SHA-1：`sha1("blob " + 字节长度 + "\0" + 内容)`，用于识别已存在的同名文件。 */
export function gitBlobSha(bytes: Uint8Array): string {
  const header = utf8(`blob ${bytes.length}\0`)
  const all = new Uint8Array(header.length + bytes.length)
  all.set(header, 0)
  all.set(bytes, header.length)
  return hex('sha1', all)
}

/* ---------------- AWS Signature Version 4 ---------------- */

export interface SigV4Input {
  method: string
  /** 签名时间；缺省取当前时间。测试用固定时间对照公开的签名向量 */
  /** 完整请求地址，例如 https://bucket.s3.region.amazonaws.com/key */
  url: string
  region: string
  service: string
  accessKeyId: string
  secretAccessKey: string
  /** 需要参与签名的请求头（小写名）；不会修改调用方传入的对象 */
  headers: Record<string, string>
  /** 请求体摘要所用的原始字节 */
  payload: Uint8Array
  /** 会话令牌（STS 临时凭据，多吉云等） */
  sessionToken?: string
  now?: Date
}

export interface SigV4Result {
  /** 已补齐 Authorization、x-amz-date、x-amz-content-sha256、(可选) x-amz-security-token 的请求头 */
  headers: Record<string, string>
}

const EMPTY_SHA256 = hex('sha256', new Uint8Array(0))

/** 生成 YYYYMMDDTHHMMSSZ 形式的 AMZ 日期 */
export function amzDate(now = new Date()): { date: string; datetime: string } {
  const pad = (n: number): string => String(n).padStart(2, '0')
  const date = `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}`
  return { date, datetime: `${date}T${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}Z` }
}

/**
 * 计算 SigV4 的 Authorization 头。按 AWS 文档的规范：
 * canonical request → string to sign → 派生签名密钥 → HMAC-SHA256。
 * 只对传入的 headers 加签，host 与 x-amz-* 由本函数补齐。
 */
export function signS3Request(input: SigV4Input): SigV4Result {
  const url = new URL(input.url)
  const { date, datetime } = amzDate(input.now)
  const payloadHash = input.payload.length ? hex('sha256', input.payload) : EMPTY_SHA256
  const headers: Record<string, string> = { ...input.headers }
  headers['host'] = url.host
  headers['x-amz-date'] = datetime
  headers['x-amz-content-sha256'] = payloadHash
  if (input.sessionToken) headers['x-amz-security-token'] = input.sessionToken

  // 规范查询串：按键名排序后逐对编码
  const query = [...url.searchParams.entries()]
    .map(([key, value]) => [uriEncode(key), uriEncode(value)] as const)
    .sort(([a, av], [b, bv]) => a.localeCompare(b) || av.localeCompare(bv))
    .map(([key, value]) => `${key}=${value}`)
    .join('&')
  // 规范 URI：S3 对路径不做二次编码，但每个段单独编码并保留斜杠
  const canonicalUri = url.pathname.split('/').map(segment => uriEncode(decodeURIComponent(segment))).join('/')
  const signed = Object.keys(headers).map(name => name.toLowerCase()).sort()
  const canonicalHeaders = signed.map(name => `${name}:${headers[name].trim()}\n`).join('')
  const canonicalRequest = [input.method.toUpperCase(), canonicalUri, query, canonicalHeaders, signed.join(';'), payloadHash].join('\n')
  const scope = `${date}/${input.region}/${input.service}/aws4_request`
  const stringToSign = ['AWS4-HMAC-SHA256', datetime, scope, hex('sha256', utf8(canonicalRequest))].join('\n')
  const kDate = hmacSha256(`AWS4${input.secretAccessKey}`, date)
  const kRegion = hmacSha256(kDate, input.region)
  const kService = hmacSha256(kRegion, input.service)
  const kSigning = hmacSha256(kService, 'aws4_request')
  const signature = hex('sha256', hmacSha256(kSigning, stringToSign))
  return {
    headers: {
      ...headers,
      authorization: `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${scope}, SignedHeaders=${signed.join(';')}, Signature=${signature}`
    }
  }
}
