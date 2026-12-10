/** 纯逻辑自测：password-kit 熵/密码短语。
    运行：node --test plugins-logic.test.mjs （需 Node 18+，WebCrypto 走 globalThis.crypto） */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..', '..', '..')
const pwCore = await import(join(root, 'plugins/password-kit/src/js/core.mjs'))

// —— password-kit ——
test('熵估计与生成约束', () => {
  assert.equal(pwCore.entropyEstimate({ length: 16, sets: ['lower', 'upper', 'digit', 'symbol'] }), 99)
  assert.throws(() => pwCore.generatePassword({ length: 3 }), /6–128/)
  assert.throws(() => pwCore.generatePassword({ length: 8, sets: [] }), /至少选择一种字符集/)
})
test('生成密码满足每类至少一个字符', () => {
  for (let i = 0; i < 30; i++) {
    const pw = pwCore.generatePassword({ length: 12, sets: ['lower', 'upper', 'digit', 'symbol'] })
    assert.equal(pw.length, 12)
    assert.match(pw, /[a-z]/)
    assert.match(pw, /[A-Z]/)
    assert.match(pw, /[0-9]/)
    assert.ok(/[!@#$%^&*_\-+=?]/.test(pw), '含符号')
  }
})
test('PIN：长度与纯数字', () => {
  const pin = pwCore.generatePin(8)
  assert.equal(pin.length, 8)
  assert.match(pin, /^\d{8}$/)
  assert.throws(() => pwCore.generatePin(2), /4–16/)
  assert.equal(pwCore.pinEntropy(6), 19)
})
test('密码短语：词数、分隔符、熵', () => {
  const phrase = pwCore.generatePassphrase({ words: 5, separator: '.', capitalize: true })
  const parts = phrase.split('.')
  assert.ok(parts.length === 5 || parts.length === 6, '5 词或带数字后缀 6 段')
  const words = parts.filter((p) => /^[A-Z][a-z]+$/.test(p))
  assert.equal(words.length, 5)
  for (const w of words) assert.ok(pwCore.PASSPHRASE_WORDLIST.includes(w.toLowerCase()), '词在词表内')
  assert.ok(pwCore.passphraseEntropy({ words: 5 }) >= 59)
  // 空分隔符
  const joined = pwCore.generatePassphrase({ words: 3, separator: '', appendNumber: false })
  assert.doesNotMatch(joined, /[.\-_ ]/)
})
test('词表无重复且规模稳定', () => {
  const list = pwCore.PASSPHRASE_WORDLIST
  assert.equal(new Set(list).size, list.length)
  assert.ok(list.length > 1400)
})
test('检查器：guessEntropy 与规则提示', () => {
  assert.ok(pwCore.guessEntropy('Tr0ub4dour&3') > 40)
  assert.equal(pwCore.guessEntropy(''), 0)
  assert.ok(pwCore.guessEntropy('123456') < 30)
  const issues = pwCore.strengthIssues('123456')
  assert.ok(issues.some((s) => s.includes('12 位')))
  assert.ok(pwCore.strengthIssues('abcdefgh1').some((s) => s.includes('大写')))
  assert.ok(pwCore.crackTimeEstimate(128).seconds > pwCore.crackTimeEstimate(40).seconds)
})
