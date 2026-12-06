/**
 * S3 兼容图床：AWS S3、Cloudflare R2、Backblaze B2、MinIO、多吉云、阿里云/腾讯云的 S3 兼容入口等。
 * 不依赖 AWS SDK：签名是自己实现的 SigV4（backend/sign.ts），请求用 Node 原生 fetch 流式发送。
 * 要点（参照 PicList 的实现与 S3 语义）：
 *  - virtual-host 与 path-style 两种寻址，由 endpoint / forcePathStyle 决定；
 *  - 上传 PUT /{key}，正文用 x-amz-content-sha256 参与签名（流式时先算出整份摘要）；
 *  - 删除 DELETE /{key}；
 *  - 对外地址：urlPrefix 优先，否则按 endpoint + bucket + key 拼。
 */

import { createHash } from 'node:crypto'
import { signS3Request, uriEncode } from '../sign.ts'
import { http } from '../http.ts'
import { ProviderError, type PicBedProvider } from './types.ts'
import type { ByteSource, RemoveContext, UploadContext } from './types.ts'

/** 单次 PUT 的正文上限；超过应改用分片上传，首版直接给出明确提示 */
const MAX_PUT_BYTES = 5 * 1024 * 1024 * 1024

/** 把配置拼成请求地址与对外地址前缀。 */
function resolveTarget(config: Record<string, string>, key: string): { requestUrl: string; publicUrl: string } {
  const bucket = (config.bucketName ?? '').trim()
  const rawEndpoint = (config.endpoint ?? '').trim()
  if (!bucket) throw new ProviderError('请填写存储桶名称')
  if (!rawEndpoint) throw new ProviderError('请填写 Endpoint')
  const endpoint = /^https?:\/\//i.test(rawEndpoint) ? rawEndpoint : `https://${rawEndpoint}`
  const url = new URL(endpoint.replace(/\/+$/, ''))
  const pathStyle = config.forcePathStyle === 'true'
  const encodedKey = key.split('/').map(segment => uriEncode(segment)).join('/')
  const requestUrl = pathStyle
    ? `${url.protocol}//${url.host}/${uriEncode(bucket)}/${encodedKey}`
    : `${url.protocol}//${bucket}.${url.host}/${encodedKey}`
  const prefix = (config.urlPrefix ?? '').trim().replace(/\/+$/, '')
  const publicUrl = prefix
    ? `${prefix}/${encodedKey}`
    : requestUrl
  return { requestUrl, publicUrl }
}

/** 两种上下文都能提供 secret / config；签名只用到这两项。 */
type CredentialContext = Pick<UploadContext, 'secret' | 'config'>

function signedHeaders(ctx: CredentialContext, method: 'PUT' | 'DELETE', requestUrl: string, payload: Uint8Array): Record<string, string> {
  const sessionToken = ctx.secret('sessionToken')
  const { headers } = signS3Request({
    method, url: requestUrl,
    region: ctx.config('region').trim() || 'us-east-1', service: 's3',
    accessKeyId: ctx.secret('accessKeyID'), secretAccessKey: ctx.secret('secretAccessKey'),
    headers: {},
    payload,
    ...(sessionToken ? { sessionToken } : {})
  })
  return headers
}

/** 把上传上下文里的配置读成普通对象，供寻址函数使用。 */
function configOf(ctx: UploadContext | RemoveContext): Record<string, string> {
  const config: Record<string, string> = {}
  for (const key of ['bucketName', 'endpoint', 'region', 'urlPrefix', 'uploadPath', 'forcePathStyle']) config[key] = ctx.config(key)
  return config
}

/**
 * SigV4 需要正文摘要：先把来源读一遍算出整份字节的 sha256，再由调用方 restart 后重读发送。
 * 小文件直接留在内存里重放；大文件交给来源自己 restart（本地文件由宿主重新定位读取）。
 */
async function digestOf(source: ByteSource): Promise<{ digest: Uint8Array; buffered: Uint8Array | null }> {
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const chunk = await source.read()
    if (!chunk.length) break
    chunks.push(chunk); total += chunk.length
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length }
  return { digest: new Uint8Array(createHash('sha256').update(bytes).digest()), buffered: total <= 8 * 1024 * 1024 ? bytes : null }
}

/** S3 的错误响应是 XML；只提取 <Code> 与 <Message> 给用户。 */
function describe(status: number, body: Uint8Array): string {
  const text = new TextDecoder('utf-8').decode(body.subarray(0, 4096))
  const code = /<Code>([^<]+)<\/Code>/.exec(text)?.[1]
  const message = /<Message>([^<]+)<\/Message>/.exec(text)?.[1]
  return [code ?? `HTTP ${status}`, message].filter(Boolean).join('：')
}

export const s3: PicBedProvider = {
  kind: 's3',
  label: 'S3 兼容',
  summary: 'AWS S3、Cloudflare R2、Backblaze B2、MinIO、多吉云等兼容 S3 协议的对象存储',
  canDelete: true,
  fields: [
    { key: 'accessKeyID', label: 'Access Key ID', type: 'secret', required: true },
    { key: 'secretAccessKey', label: 'Secret Access Key', type: 'secret', required: true },
    { key: 'bucketName', label: '存储桶', type: 'text', required: true },
    { key: 'endpoint', label: 'Endpoint', type: 'text', required: true, placeholder: 'https://<account>.r2.cloudflarestorage.com', hint: 'R2 的 region 填 auto' },
    { key: 'region', label: 'Region', type: 'text', placeholder: 'us-east-1 / auto' },
    { key: 'urlPrefix', label: '自定义域名', type: 'text', placeholder: 'https://img.example.com', hint: '公共访问域名或 CDN；留空则用 endpoint 直链' },
    { key: 'uploadPath', label: '存放路径', type: 'text', placeholder: 'img', hint: '对象键前缀，可留空' },
    { key: 'forcePathStyle', label: 'Path-style 寻址', type: 'switch', hint: 'MinIO 等自建服务通常需要' },
    { key: 'sessionToken', label: '会话令牌（可选）', type: 'secret', hint: 'STS 临时凭据才需要' }
  ],
  validate(config, secretKeys) {
    for (const key of ['accessKeyID', 'secretAccessKey']) if (!secretKeys.includes(key)) return '请填写访问密钥'
    if (!config.bucketName?.trim()) return '请填写存储桶名称'
    if (!config.endpoint?.trim()) return '请填写 Endpoint'
    return null
  },

  async upload(ctx, source) {
    const directory = ctx.config('uploadPath').trim().replace(/^\/+|\/+$/g, '')
    const key = directory ? `${directory}/${ctx.fileName}` : ctx.fileName
    const size = await source.size()
    if (size > MAX_PUT_BYTES) throw new ProviderError('文件超过 5 GiB，首版不支持分片上传')
    const { requestUrl, publicUrl } = resolveTarget(configOf(ctx), key)
    const { digest, buffered } = await digestOf(source)
    ctx.progress(20)
    const headers = signedHeaders(ctx, 'PUT', requestUrl, digest)
    headers['content-type'] = source.mime || 'application/octet-stream'
    // 小文件直接发内存里的副本（已算过摘要，内容一致）；大文件重读来源
    const body = buffered ? { body: buffered } : (await source.restart(), { stream: { read: () => source.read(), size } })
    const response = await http.request({ method: 'PUT', url: requestUrl, headers, timeoutMs: 120_000, ...body })
    if (response.status !== 200) throw new ProviderError(`S3 上传失败：${describe(response.status, response.body)}`, response.status)
    return { url: publicUrl, remote: { key, bucket: ctx.config('bucketName').trim() } }
  },

  async remove(ctx, remote) {
    const key = String(remote.key ?? '')
    if (!key) throw new ProviderError('这条记录缺少对象键，无法删除云端文件')
    const config = configOf(ctx)
    if (typeof remote.bucket === 'string' && remote.bucket) config.bucketName = remote.bucket
    const target = resolveTarget(config, key)
    const headers = signedHeaders(ctx, 'DELETE', target.requestUrl, new Uint8Array(0))
    const response = await http.request({ method: 'DELETE', url: target.requestUrl, headers })
    // S3 删除不存在的对象也返回 204；只有明确的错误状态才报错
    if (response.status >= 300) throw new ProviderError(`S3 删除失败：${describe(response.status, response.body)}`, response.status)
  }
}
