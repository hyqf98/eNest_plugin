
function dependency(name, mocks, fallback) {
  if (name === './filePreview') return load('./filePreview.ts')
  if (name === './hostBridge') return Object.assign({ acquirePluginActivity: () => () => {} }, ...Object.entries(mocks).filter(([key]) => key.startsWith('@main/') && !key.startsWith('@main/ssh/') && !key.endsWith('PluginRuntimeScope')).map(([,value]) => value))
  if (name === './runtimeScope') return mocks['@main/plugin/PluginRuntimeScope']
  return mocks[name] ?? mocks[name.replace('./', '@main/ssh/')] ?? fallback(name)
}
function sourcePath(file) {
  if (file === '../plugin/PluginRuntimeScope.ts') return new URL('../src/runtimeScope.ts', import.meta.url)
  return new URL(file.startsWith('./') && file.endsWith('.ts') ? '../src/' + file.slice(2) : file, import.meta.url)
}
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import ts from 'typescript'
const require = createRequire(import.meta.url)
function load(file, mocks = {}) {
  const source = readFileSync(sourcePath(file), 'utf8')
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const module = { exports: {} }
  new Function('require', 'module', 'exports', js)(name => dependency(name, mocks, require), module, module.exports)
  return module.exports
}
const system = load('./sshSystem.ts', { '@main/ssh/sshSessionManager': {} })
const files = load('./sshFiles.ts', { '@main/ssh/sshSessionManager': {}, '@main/plugin/localFiles': {}, '@main/plugin/activityRegistry': {} })
const config = load('./sshConfig.ts', { '@main/plugin/localFiles': {} })
const workbench = load('./sshWorkbench.ts', { '@main/ssh/sshSessionManager': {}, '@main/ssh/sshSystem': system, '@main/ssh/sshFiles': files, '@main/ssh/sshTrust': {}, '@main/ssh/sshConfig': config })

test('workbench permissions reject unknown, inherited and prefix-shaped actions', () => {
  assert.equal(workbench.sshWorkbenchPermission('files.read'), 'ssh.sftp')
  assert.equal(workbench.sshWorkbenchPermission('transfer.remoteCopy'), 'ssh.sftp')
  assert.equal(workbench.sshWorkbenchPermission('config.import'), 'ssh.session')
  for (const key of ['constructor', '__proto__', 'files.deleteAll', 'system.shell', '', 'transfer']) assert.equal(workbench.sshWorkbenchPermission(key), undefined)
})
test('filename validation rejects traversal and remote shell quoting preserves data', () => {
  for (const name of ['', '.', '..', '../a', 'a/b', 'a\\b', 'a\0b']) assert.throws(() => files.safeFileName(name))
  assert.equal(files.safeFileName('文档 $(touch dangerous).txt'), '文档 $(touch dangerous).txt')
  const raw = "a'\n$PATH; echo $(whoami) 中文"
  const result = spawnSync('/bin/sh', ['-c', `printf '%s' ${system.shellQuote(raw)}`], { encoding: 'utf8' })
  assert.equal(result.stdout, raw)
})
test('Linux CPU and network rates use only supplied per-session previous counters', () => {
  const sample = (cpu, rx, tx) => `---CPU---\ncpu ${cpu}\n---MEM---\nMemTotal: 1000 kB\nMemAvailable: 250 kB\n---LOAD---\n1.5 2 3\n---UPTIME---\n60 1\n---DISK---\nFilesystem 1024-blocks Used Available Capacity Mounted on\n/dev/sda 1000 250 750 25% /\n---NET---\neth0: ${rx} 0 0 0 0 0 0 0 ${tx} 0 0 0\n`
  const a = system.parseUnixSnapshot(sample('10 0 10 80 0 0 0 0', 1024, 2048), 'linux', undefined, 1000)
  const b = system.parseUnixSnapshot(sample('20 0 20 160 0 0 0 0', 3072, 6144), 'linux', a.counters, 3000)
  assert.equal(a.snapshot.cpuPercent, undefined)
  assert.ok(Math.abs(b.snapshot.cpuPercent - 20) < 0.001)
  assert.equal(b.snapshot.memPercent, 75)
  assert.deepEqual(b.snapshot.net, [{ iface: 'eth0', rxKbps: 1, txKbps: 2 }])
  const fresh = system.parseUnixSnapshot(sample('20 0 20 160 0 0 0 0', 3072, 6144), 'linux', undefined, 3000)
  assert.deepEqual(fresh.snapshot.net, [])
})
test('OpenSSH parser honors first values, wildcard defaults, aliases and ordered hops', () => {
  const { profiles, warnings } = config.parseOpenSshConfig(`Host prod\n HostName app.internal\n User deploy\n IdentityFile "~/.ssh/prod key"\n ProxyJump public,inner\nHost public\n HostName gateway.net\n Port 2222\nHost inner\n HostName gateway.internal\nHost *\n User root\n ServerAliveInterval 45\n Include conf.d/*\n ProxyCommand never-execute\n`, '/tmp/config', 'local')
  assert.equal(profiles.length, 3)
  assert.equal(profiles[0].username, 'deploy')
  assert.equal(profiles[0].authType, 'key')
  assert.equal(profiles[0].jumps[0].host, 'gateway.net')
  assert.equal(profiles[0].jumps[0].port, 2222)
  assert.equal(profiles[0].jumps[1].host, 'gateway.internal')
  assert.equal(profiles[0].keepAliveSec, 45)
  assert.equal(profiles[1].username, 'root')
  assert.equal(warnings.length, 2)
})
test('OpenSSH Match blocks are not applied and ProxyJump cycles are reported', () => {
  const { profiles, warnings } = config.parseOpenSshConfig('Host a\nHostName real\nProxyJump a\nMatch exec malicious\nUser nobody\nHost b\nUser good\n', '/tmp/config', 'local')
  assert.equal(profiles[0].username, 'local')
  assert.equal(profiles[1].username, 'good')
  assert.ok(warnings.some(w => w.includes('循环')))
})
test('host trust pins per plugin and rejects changed and strict unknown keys', async () => {
  const storage = new Map(), trust = load('./sshTrust.ts', { '@main/db/pluginStorage': { getPluginStorageValue: (id, key) => storage.get(id + key), setPluginStorageValue: (id, key, value) => storage.set(id + key, value) } })
  await trust.verifySshHost('p1', 'host', 22, 'SHA256:a')
  await assert.rejects(() => trust.verifySshHost('p1', 'host', 22, 'SHA256:b'), /变化/)
  await assert.rejects(() => trust.verifySshHost('p2', 'host', 22, 'SHA256:a', 'strict'), /严格/)
  await trust.verifySshHost('p2', 'host', 22, 'SHA256:b')
  assert.equal((await trust.listTrustedHosts('p1'))[0].fingerprint, 'SHA256:a')
})
test('new interactive shells only select markers for a recognized endpoint', async () => {
  const startup = load('./shellStartup.ts',{}), marker = 'abcd'.repeat(8)
  const detect = (...answers) => startup.remoteShellStartup(async () => answers.shift() || '',marker)
  assert.deepEqual((await detect('enest:Linux:bash:/bin/bash:ubuntu')).target,{os:'linux',shell:'bash',distro:'ubuntu'})
  assert.deepEqual((await detect('enest:Darwin:-zsh:/bin/zsh:')).target,{os:'macos',shell:'zsh',distro:''})
  assert.deepEqual((await detect('',String.raw`enest:C:\Windows\System32\cmd.exe`)).target,{os:'windows',shell:'cmd'})
  for (const [edition,shell] of [['Desktop','powershell'],['Core','pwsh']]) assert.deepEqual((await detect('','','enest:Win32NT:'+edition)).target,{os:'windows',shell})
  assert.equal(await detect('enest:Linux:sh:/bin/fish:ubuntu'),null); assert.throws(()=>startup.zshStartup('bad marker'))
  const setup = startup.bashStartup(marker), result = spawnSync('/bin/bash',['-c',`PS1='prefix'; PS0='prior'; ${setup}\n${setup}\nprintf 'CHECK:%s|%s' "$PS1" "$PS0"`],{encoding:'utf8'})
  assert.equal(result.status,0); const rendered = result.stdout.split('CHECK:')[1]; assert.equal(rendered.split('133;B').length,2); assert.equal(rendered.split('133;C').length,2); assert.match(rendered,/prior$/)
})
