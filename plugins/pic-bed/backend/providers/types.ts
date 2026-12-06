/**
 * 图床适配器的统一接口。每个图床实现一份，新增图床只需加一个文件并在 providers/index.ts 登记。
 * 上传的输入是「字节来源」而不是整块缓冲：本地文件由宿主按 256 KiB 分块读出，
 * 适配器自己决定是边读边发（流式）还是先收齐（需要先算摘要或长度的协议）。
 */

import type { BedKind, Field } from '../../src/shared/contracts.ts'

/** 上传时可供读取的字节来源。length 在打开后可知。 */
export interface ByteSource {
  readonly fileName: string
  readonly mime: string
  /** 总字节数 */
  size(): Promise<number>
  /**
   * 顺序读取下一块；读完返回空。同一来源同一时刻只能有一个读取者。
   * 返回的是 Uint8Array（宿主的 files.read 原样给的是 Uint8Array）。
   */
  read(): Promise<Uint8Array>
  /** 重新从头读（需要先算摘要再上传的协议会用） */
  restart(): Promise<void>
}

/** 由内存字节构成的来源（剪贴板图片、服务端口收到的 multipart 文件） */
export class MemorySource implements ByteSource {
  readonly fileName: string
  readonly mime: string
  private readonly bytes: Uint8Array
  private readonly chunkSize: number
  private offset = 0
  constructor(fileName: string, mime: string, bytes: Uint8Array, chunkSize = 256 * 1024) {
    this.fileName = fileName
    this.mime = mime
    this.bytes = bytes
    this.chunkSize = chunkSize
  }

  async size(): Promise<number> { return this.bytes.length }
  async read(): Promise<Uint8Array> {
    if (this.offset >= this.bytes.length) return new Uint8Array(0)
    const end = Math.min(this.offset + this.chunkSize, this.bytes.length)
    const chunk = this.bytes.subarray(this.offset, end)
    this.offset = end
    return chunk
  }
  async restart(): Promise<void> { this.offset = 0 }
}

export interface UploadContext {
  /** 解析后的凭据（明文只在内存中使用，不写日志、不回传页面） */
  secret(key: string): string
  /** 解析后的非凭据配置 */
  config(key: string): string
  /** HTTP 请求入口；已带超时、UA、大小上限 */
  http: Http
  /** 最终用于上传的文件名（已按命名规则处理） */
  fileName: string
  /** 进度回调，0–100 */
  progress(percent: number): void
  /** 是否已请求取消；适配器在长操作之间检查 */
  aborted(): boolean
}

export interface UploadResult {
  /** 对外可访问的图片地址 */
  url: string
  /** 删除远端所需的元数据；由适配器定义并自行解释 */
  remote: Record<string, unknown>
  /** 图片宽高；读不出时为 0 */
  width?: number
  height?: number
}

export interface RemoveContext {
  secret(key: string): string
  config(key: string): string
  http: Http
}

/** 拉取远端图片字节（相册缩略图用） */
export interface FetchContext {
  secret(key: string): string
  config(key: string): string
  http: Http
}

export interface PicBedProvider {
  readonly kind: BedKind
  readonly label: string
  readonly summary: string
  readonly fields: Field[]
  /** 是否支持删除远端；false 时相册里只能删记录 */
  readonly canDelete: boolean
  /** 保存前校验配置，返回错误文案或 null */
  validate(config: Record<string, string>, secretKeys: string[]): string | null
  upload(ctx: UploadContext, source: ByteSource): Promise<UploadResult>
  remove?(ctx: RemoveContext, remote: Record<string, unknown>): Promise<void>
}

/** 统一的 HTTP 请求入口：所有适配器经这里发请求 */
export interface Http {
  request(input: HttpRequest): Promise<HttpResponse>
}

export interface HttpRequest {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'HEAD' | 'MKCOL' | 'PROPFIND' | 'PATCH'
  url: string
  headers?: Record<string, string>
  /** 三选一：内存正文 / 流式正文（带长度）/ 无正文 */
  body?: Uint8Array
  stream?: { read(): Promise<Uint8Array>; size: number }
  timeoutMs?: number
  /** 响应体上限，超出即中止 */
  maxBytes?: number
}

export interface HttpResponse {
  status: number
  headers: Record<string, string>
  body: Uint8Array
}

/** 适配器抛出的错误：message 会原样显示给用户 */
export class ProviderError extends Error {
  /** 服务端 HTTP 状态；0 表示请求没有到达服务端（网络、超时、本地校验） */
  readonly status: number
  constructor(message: string, status = 0) {
    super(message)
    this.name = 'ProviderError'
    this.status = status
  }
}
