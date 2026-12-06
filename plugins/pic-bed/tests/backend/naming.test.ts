// 上传文件名的命名规则：三种规则、扩展名保留与非法字符清理。
import assert from 'node:assert/strict'
import test from 'node:test'
import { targetFileName } from '../../backend/upload.ts'

const digest = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90'
const now = new Date(2026, 0, 5, 7, 8, 9, 42)

test('origin keeps the file name and only sanitizes unsafe characters', () => {
  assert.equal(targetFileName('origin', 'photo.png', 'image/png', digest), 'photo.png')
  // 用 String.fromCharCode 拼路径分隔符，避免测试源码里的转义在不同 shell 下含义不同
  const sep = String.fromCharCode(92)
  // 冒号、星号、问号各被替换成一个连字符；扩展名里的点保留
  assert.equal(targetFileName('origin', ['C:', 'Users', 'me', 'a:b*?.jpg'].join(sep), 'image/jpeg', digest), 'a-b--.jpg')
  assert.equal(targetFileName('origin', '/home/me/screenshot.png', 'image/png', digest), 'screenshot.png')
  // 没有扩展名时按 mime 补
  assert.equal(targetFileName('origin', 'clipboard', 'image/png', digest), 'clipboard.png')
})

test('timestamp is zero padded including milliseconds and carries a short digest', () => {
  assert.equal(targetFileName('timestamp', 'x.png', 'image/png', digest, now), '20260105070809042-a1b2c3.png')
})

test('hash uses the first 16 hex characters of the content digest', () => {
  assert.equal(targetFileName('hash', 'whatever.jpeg', 'image/jpeg', digest), 'a1b2c3d4e5f60718.jpeg')
})

test('an empty sanitized stem falls back to a safe name', () => {
  assert.equal(targetFileName('origin', '   .png', 'image/png', digest), 'image.png')
})
