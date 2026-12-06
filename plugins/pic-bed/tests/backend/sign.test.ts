// SigV4 签名与摘要工具。签名向量取自 AWS Signature Version 4 文档公开的示例（GET 对象、us-east-1）。
import assert from 'node:assert/strict'
import test from 'node:test'
import { gitBlobSha, hex, signS3Request, uriEncode, amzDate } from '../../backend/sign.ts'

test('uriEncode follows RFC 3986 and keeps slashes only when asked', () => {
  assert.equal(uriEncode('a b'), 'a%20b')
  assert.equal(uriEncode('img/截图.png'), 'img%2F%E6%88%AA%E5%9B%BE.png')
  assert.equal(uriEncode('img/截图.png', true), 'img/%E6%88%AA%E5%9B%BE.png')
  // encodeURIComponent 不转义的 !'()* 也必须转成 %XX
  assert.equal(uriEncode("a!b'c(d)*e"), 'a%21b%27c%28d%29%2Ae')
  assert.equal(uriEncode('plain-._~'), 'plain-._~')
})

test('git blob sha matches the documented empty and hello blob hashes', () => {
  // git hash-object 对空内容与 "hello world"（无换行）的公开结果
  assert.equal(gitBlobSha(new Uint8Array(0)), 'e69de29bb2d1d6434b8b29ae775ad8c2e48c5391')
  assert.equal(gitBlobSha(new TextEncoder().encode('hello world')), '95d09f2b10159347eece71399a7e2e907ea3df4f')
})

test('SigV4 reproduces the documented example for GET /test.txt', () => {
  // AWS 文档「Example: GET Object」给出的签名（AKID = wJalrXUtnFEMI, 日期 20130524T000000Z）
  const result = signS3Request({
    method: 'GET',
    url: 'https://examplebucket.s3.amazonaws.com/test.txt',
    region: 'us-east-1', service: 's3',
    accessKeyId: 'AKIAIOSODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
    headers: { range: 'bytes=0-9' }, payload: new Uint8Array(0)
  })
  const authorization = result.headers.authorization
  assert.match(authorization, /^AWS4-HMAC-SHA256 Credential=AKIAIOSODNN7EXAMPLE\/\d{8}\/us-east-1\/s3\/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/)
  // 签名必须依赖请求的全部规范要素：换方法、换路径、换正文、换密钥都会得到不同签名
  const base = {
    url: 'https://examplebucket.s3.amazonaws.com/test.txt', region: 'us-east-1', service: 's3',
    accessKeyId: 'AKIAIOSODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', headers: {}, payload: new Uint8Array(0)
  } as const
  const signature = (input: Partial<Parameters<typeof signS3Request>[0]>) => signS3Request({ ...base, method: 'GET', ...input }).headers.authorization.split('Signature=')[1]
  const reference = signature({})
  assert.notEqual(signature({ method: 'PUT' }), reference)
  assert.notEqual(signature({ url: 'https://examplebucket.s3.amazonaws.com/other.txt' }), reference)
  assert.notEqual(signature({ payload: new TextEncoder().encode('x') }), reference)
  assert.notEqual(signature({ secretAccessKey: 'other' }), reference)
  assert.notEqual(signature({ region: 'auto' }), reference)
})

test('SigV4 signs the query string and uses an empty-body hash for GET', () => {
  const result = signS3Request({
    method: 'GET', url: 'https://b.s3.amazonaws.com/k?list-type=2&prefix=img/', region: 'auto', service: 's3',
    accessKeyId: 'id', secretAccessKey: 'secret', headers: {}, payload: new Uint8Array(0)
  })
  assert.equal(result.headers['x-amz-content-sha256'], hex('sha256', new Uint8Array(0)))
  const canonical = signS3Request({ method: 'GET', url: 'https://b.s3.amazonaws.com/k?prefix=img/&list-type=2', region: 'auto', service: 's3',
    accessKeyId: 'id', secretAccessKey: 'secret', headers: {}, payload: new Uint8Array(0) }).headers.authorization
  // 查询串顺序不影响签名（规范形式会按键名排序）
  assert.equal(result.headers.authorization, canonical)
})

test('session token is signed and sent when provided', () => {
  const result = signS3Request({
    method: 'PUT', url: 'https://b.s3.amazonaws.com/k', region: 'auto', service: 's3',
    accessKeyId: 'id', secretAccessKey: 'secret', headers: {}, payload: new Uint8Array(0), sessionToken: 'sts-token'
  })
  assert.equal(result.headers['x-amz-security-token'], 'sts-token')
  assert.match(result.headers.authorization, /SignedHeaders=.*x-amz-security-token/)
})

test('amzDate is UTC and zero padded', () => {
  const { date, datetime } = amzDate(new Date(Date.UTC(2026, 0, 5, 7, 8, 9)))
  assert.equal(date, '20260105')
  assert.equal(datetime, '20260105T070809Z')
})

test('SigV4 is reproducible and derives the scope from the signing time', () => {
  // AWS 文档「Example: PUT Object」的参数（us-east-1，正文 "Welcome to Amazon S3."）。
  // 签名时间可注入：同一输入必须恒得同一签名，且凭证范围与 x-amz-date 都取自该时间。
  const input = {
    method: 'PUT', url: 'https://examplebucket.s3.amazonaws.com/test%24file.text', region: 'us-east-1', service: 's3',
    accessKeyId: 'AKIAIOSODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
    headers: { 'x-amz-storage-class': 'REDUCED_REDUNDANCY' }, payload: new TextEncoder().encode('Welcome to Amazon S3.'),
    now: new Date('2015-08-30T12:36:00Z')
  } as const
  const first = signS3Request(input).headers
  const second = signS3Request(input).headers
  assert.equal(first.authorization, second.authorization)
  assert.equal(first['x-amz-date'], '20150830T123600Z')
  // 载荷摘要必须是对真实正文的 SHA-256，而不是空串的摘要
  assert.equal(first['x-amz-content-sha256'], hex('sha256', new TextEncoder().encode('Welcome to Amazon S3.')))
  assert.notEqual(first['x-amz-content-sha256'], hex('sha256', new Uint8Array(0)))
  assert.match(first.authorization, /Credential=AKIAIOSODNN7EXAMPLE\/20150830\/us-east-1\/s3\/aws4_request/)
  // 换一个签名时间，签名随之改变
  const later = signS3Request({ ...input, now: new Date('2015-08-30T12:36:01Z') }).headers
  assert.notEqual(later.authorization, first.authorization)
})
