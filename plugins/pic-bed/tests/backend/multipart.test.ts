// 上传服务的 multipart 解析：二进制安全、多个文件、文本字段、特殊文件名。
import assert from 'node:assert/strict'
import test from 'node:test'
import { parseMultipart } from '../../backend/http-service.ts'

const BOUNDARY = '----PicBedBoundary'
const CRLF = '\r\n'

/** 按标准 multipart 格式拼出请求体；文件内容用原始字节 */
function build(parts: Array<{ name: string; fileName?: string; mime?: string; content: Uint8Array | string }>): Buffer {
  const chunks: Buffer[] = []
  for (const part of parts) {
    let head = `--${BOUNDARY}${CRLF}content-disposition: form-data; name="${part.name}"`
    if (part.fileName !== undefined) head += `; filename="${part.fileName}"`
    head += CRLF
    if (part.mime) head += `content-type: ${part.mime}${CRLF}`
    head += CRLF
    chunks.push(Buffer.from(head, 'utf-8'))
    chunks.push(Buffer.isBuffer(part.content) ? part.content : typeof part.content === 'string' ? Buffer.from(part.content, 'utf-8') : Buffer.from(part.content))
    chunks.push(Buffer.from(CRLF, 'utf-8'))
  }
  chunks.push(Buffer.from(`--${BOUNDARY}--${CRLF}`, 'utf-8'))
  return Buffer.concat(chunks)
}

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52, 0xff, 0x00, 0xfe])

test('parses a single file and keeps its bytes intact', () => {
  const body = build([{ name: 'list', fileName: 'a.png', mime: 'image/png', content: png }])
  const parsed = parseMultipart(body, `multipart/form-data; boundary=${BOUNDARY}`)
  assert.equal(parsed.files.length, 1)
  assert.equal(parsed.files[0].fileName, 'a.png')
  assert.equal(parsed.files[0].mime, 'image/png')
  assert.equal(parsed.files[0].fieldName, 'list')
  // 内容必须逐字节一致：包含 \r\n 与 0x00 的二进制不能被改动
  assert.deepEqual([...parsed.files[0].bytes], [...png])
})

test('parses multiple files together with text fields', () => {
  const second = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])
  const body = build([
    { name: 'type', content: 'image' },
    { name: 'list', fileName: 'one.png', mime: 'image/png', content: png },
    { name: 'list', fileName: 'two.jpg', mime: 'image/jpeg', content: second }
  ])
  const parsed = parseMultipart(body, `multipart/form-data; boundary=${BOUNDARY}`)
  assert.equal(parsed.files.length, 2)
  assert.equal(parsed.fields.type, 'image')
  assert.deepEqual([...parsed.files[1].bytes], [...second])
})

test('file content that happens to contain CRLF or a partial boundary is not split', () => {
  // 图片数据里出现 \r\n-- 并不会提前截断：只有完整的「换行 + 边界」才是分隔符
  const tricky = new Uint8Array([...new TextEncoder().encode('\r\n--nottheboundary'), 0x00, 0x13, 0x37])
  const body = build([{ name: 'list', fileName: 'x.bin', mime: 'application/octet-stream', content: tricky }])
  const parsed = parseMultipart(body, `multipart/form-data; boundary=${BOUNDARY}`)
  assert.equal(parsed.files.length, 1)
  assert.deepEqual([...parsed.files[0].bytes], [...tricky])
})

test('handles empty files, quoted boundaries and non-ASCII file names', () => {
  const body = build([
    { name: 'list', fileName: '截图 2026.png', mime: 'image/png', content: new Uint8Array(0) },
    { name: 'list', fileName: 'second.png', mime: 'image/png', content: png }
  ])
  const parsed = parseMultipart(body, `multipart/form-data; boundary="${BOUNDARY}"`)
  assert.equal(parsed.files.length, 2)
  assert.equal(parsed.files[0].fileName, '截图 2026.png')
  assert.equal(parsed.files[0].bytes.length, 0)
  assert.deepEqual([...parsed.files[1].bytes], [...png])
})

test('rejects a request without a boundary', () => {
  assert.throws(() => parseMultipart(Buffer.from('x'), 'multipart/form-data'), /boundary/)
})
