import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'

test('Kafka driver loads with the real external CommonJS package in an ESM utility', async () => {
  const entry = new URL('../../../../extensions/middleware/kafka/backend/index.ts', import.meta.url)
  const require = createRequire(entry)
  const result = await build({
    entryPoints: [fileURLToPath(entry)],
    bundle: true, write: false, platform: 'node', format: 'esm', tsconfig: fileURLToPath(new URL('../../backend/tsconfig.json', import.meta.url)),
    plugins: [{ name: 'real-kafkajs-external', setup(builder) {
      builder.onResolve({ filter: /^kafkajs$/ }, () => ({ path: pathToFileURL(require.resolve('kafkajs')).href, external: true }))
    } }]
  })
  const module = await import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64'))
  assert.equal(module.kafkaDriver.kind, 'kafka')
  assert.equal(typeof module.kafkaDriver.configsDescribe, 'function')
})
