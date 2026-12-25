/**
 * __ssh-ai-host.js — 临时验收脚手架，用完删除。
 *
 * 作用：在浏览器里直接打开 SSH 插件时，宿主（eNest 这个 Electron 壳）不会注入 window.enest。
 * 这里在入口脚本之前挂一份假的 window.enest，让「AI 助手」面板能在内置浏览器里验收。
 * 只做验证脚手架，不改任何产品代码。
 *
 * 对接的宿主字段以这几处源码为准：
 *   - packages/ssh-backend/client.js          createSshHost：backend.call(method, args) / on('backend.event')
 *   - packages/ai-assistant/src/models.mjs    net.fetch + net.onChunk 流式通道、供应商存储键
 *   - plugins/ssh/src/js/ai/bridge.mjs         AI 工具用到的 ssh.workbench action
 *   - plugins/ssh/src/js/store.js              插件自己的 KV 键名
 *
 * 控制台里的观察入口：
 *   window.__sshAiCalls    每次 ssh.exec 的调用记录（命令、会话、时间）
 *   window.__sshAiLog      假宿主收到的全部 backend.call / net.fetch 请求
 *   window.__sshAiStorage  内存里的 KV 全量
 *   window.__sshAiHost     假宿主对象本身
 *
 * 地址栏参数：
 *   ?auto=0        不自动连接、不自动打开助手面板（想从界面上自己点一遍时用）
 *   ?view=files    自动连接后停在指定视图（默认 ai，还可以是 terminal / files / resources）
 */
;(function () {
  'use strict'

  /* ═════════════════════════ 开关与常量 ═════════════════════════ */

  const params = new URLSearchParams(location.search)
  const AUTO = params.get('auto') !== '0'
  const START_VIEW = params.get('view') || 'ai'

  /** 已保存连接的 id，和下面 PROFILES 一致 */
  const PROFILE_PROD = 'prof_prod_gateway'
  const PROFILE_DEV = 'prof_local_test'

  /**
   * 假的凭据引用。有它，连接时就不会弹密码框
   * （app/connections.js 的 completePayloadCredentials 只在完全没凭据时才问）。
   */
  const SECRET_REF = {
    password: 'vault:ssh.ai-scaffold.password',
    key: 'vault:ssh.ai-scaffold.key',
  }

  /** 假 AI 接口的地址。baseUrl 会被 normalizeBaseUrl 规范化，这里直接带上 /v1 */
  const LLM_BASE = `${location.origin}/__ssh-ai-llm/v1`

  const noop = () => {}
  const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)))

  /* ═════════════════════════ 调用记录 ═════════════════════════ */

  window.__sshAiCalls = []
  window.__sshAiLog = []
  const note = (kind, method, args) => {
    window.__sshAiLog.push({ ts: Date.now(), kind, method, args: clone(args) })
    if (window.__sshAiLog.length > 800) window.__sshAiLog.shift()
  }

  /* ═════════════════════════ 假数据：两台服务器 ═════════════════════════ */

  const GB = 1024 ** 3
  const MB = 1024 ** 2
  const T0 = Date.now()
  const MINUTE = 60 * 1000
  const HOUR = 60 * MINUTE
  const DAY = 24 * HOUR

  /**
   * 两台服务器的「现状」。读资源、进程、端口、服务都从这里取。
   * 生产网关负载偏高（CPU 78%、/data 快满），本机测试很空闲，模型总结时两种情况都能看到。
   */
  const MACHINES = {
    [PROFILE_PROD]: {
      hostname: 'prod-gateway-01',
      platform: 'linux',
      cpuPercent: 78.4,
      cpuModel: 'Intel Xeon Gold 6330',
      cpuCores: 8,
      memTotal: 16 * GB,
      memUsed: 11.6 * GB,
      swapTotal: 2 * GB,
      swapUsed: 0.9 * GB,
      load1: 6.82,
      load5: 5.14,
      load15: 4.02,
      uptimeSec: 47 * DAY / 1000 + 3 * HOUR / 1000 + 1200,
      tempC: 68,
      processCount: 214,
      disks: [
        { mount: '/', usedPercent: 71.2, used: 71 * GB, total: 100 * GB },
        { mount: '/data', usedPercent: 88.6, used: 443 * GB, total: 500 * GB },
      ],
      net: [
        { iface: 'eth0', rxKbps: 8420.5, txKbps: 21530.2 },
        { iface: 'eth1', rxKbps: 120.4, txKbps: 96.7 },
      ],
      gpus: [],
      processes: [
        { pid: 1, name: 'systemd', user: 'root', cpuPercent: 0.1, memoryBytes: 11.5 * MB, startTime: 'Mon09 12:01:11' },
        { pid: 842, name: 'nginx: worker process', user: 'www-data', cpuPercent: 12.6, memoryBytes: 186 * MB, startTime: 'Mon09 12:01:40' },
        { pid: 1207, name: 'java -jar gateway.jar', user: 'app', cpuPercent: 54.2, memoryBytes: 3.9 * GB, startTime: 'Mon09 12:02:03' },
        { pid: 1533, name: 'redis-server 127.0.0.1:6379', user: 'redis', cpuPercent: 2.1, memoryBytes: 96 * MB, startTime: 'Mon09 12:02:10' },
        { pid: 2210, name: 'node /srv/web/server.js', user: 'app', cpuPercent: 6.8, memoryBytes: 312 * MB, startTime: 'Mon09 12:05:44' },
        { pid: 3018, name: 'sshd: app@pts/0', user: 'root', cpuPercent: 0.0, memoryBytes: 9.2 * MB, startTime: 'Tue10 08:12:37' },
        { pid: 3099, name: 'tail -f /var/log/nginx/access.log', user: 'app', cpuPercent: 0.3, memoryBytes: 4.1 * MB, startTime: 'Tue10 08:40:02' },
        { pid: 4102, name: 'prometheus-node-exporter', user: 'prometheus', cpuPercent: 1.4, memoryBytes: 22 * MB, startTime: 'Mon09 12:02:31' },
      ],
      ports: [
        { protocol: 'tcp', address: '0.0.0.0', port: 22, pid: 980, process: 'sshd' },
        { protocol: 'tcp', address: '0.0.0.0', port: 80, pid: 812, process: 'nginx' },
        { protocol: 'tcp', address: '0.0.0.0', port: 443, pid: 812, process: 'nginx' },
        { protocol: 'tcp', address: '127.0.0.1', port: 6379, pid: 1533, process: 'redis-server' },
        { protocol: 'tcp', address: '0.0.0.0', port: 8080, pid: 1207, process: 'java' },
        { protocol: 'tcp', address: '127.0.0.1', port: 9100, pid: 4102, process: 'prometheus-node' },
        { protocol: 'tcp6', address: '::', port: 3000, pid: 2210, process: 'node' },
      ],
      services: [
        { name: 'nginx.service', state: 'active running', description: 'A high performance web server and a reverse proxy server' },
        { name: 'redis-server.service', state: 'active running', description: 'Advanced key-value store' },
        { name: 'ssh.service', state: 'active running', description: 'OpenBSD Secure Shell server' },
        { name: 'docker.service', state: 'active running', description: 'Docker Application Container Engine' },
        { name: 'gateway.service', state: 'active running', description: 'eNest API gateway (spring boot)' },
        { name: 'cron.service', state: 'active running', description: 'Regular background program processing daemon' },
        { name: 'postgresql.service', state: 'inactive dead', description: 'PostgreSQL RDBMS（这台机器上停用了）' },
        { name: 'auditd.service', state: 'failed', description: 'Security Auditing Service' },
      ],
      docker: [
        { ID: 'a1b2c3d4e5f6', Names: 'gateway', Image: 'registry.local/enest/gateway:1.8.2', Status: 'Up 47 hours', Ports: '0.0.0.0:8080->8080/tcp' },
        { ID: '0f9e8d7c6b5a', Names: 'redis', Image: 'redis:7.2', Status: 'Up 47 hours', Ports: '127.0.0.1:6379->6379/tcp' },
      ],
      files: {
        '/etc/nginx/nginx.conf': [
          'user  www-data;',
          'worker_processes  auto;',
          'pid        /run/nginx.pid;',
          '',
          'events {',
          '    worker_connections  1024;',
          '}',
          '',
          'http {',
          '    include       /etc/nginx/mime.types;',
          '    default_type  application/octet-stream;',
          '    sendfile      on;',
          '    keepalive_timeout  65;',
          '    include /etc/nginx/conf.d/*.conf;',
          '}',
          '',
        ].join('\n'),
        '/etc/nginx/conf.d/gateway.conf': [
          'upstream gateway {',
          '    server 127.0.0.1:8080;',
          '    keepalive 32;',
          '}',
          '',
          'server {',
          '    listen 80;',
          '    server_name gw.example.internal;',
          '    return 301 https://$host$request_uri;',
          '}',
          '',
        ].join('\n'),
        '/etc/ssh/sshd_config': [
          '# sshd_config（脚手架假数据）',
          'Port 22',
          'PermitRootLogin prohibit-password',
          'PubkeyAuthentication yes',
          'PasswordAuthentication no',
          'X11Forwarding no',
          'MaxSessions 10',
          '',
        ].join('\n'),
        '/var/log/nginx/error.log': [
          '[Mon09 12:03:11.204] [error] 812#812: *41 upstream timed out (110: Connection timed out) while reading response header from upstream, client: 10.0.8.9, server: gw.example.internal, request: "GET /api/health HTTP/1.1", upstream: "http://127.0.0.1:8080/api/health"',
          '[Tue10 07:55:02.118] [warn] 812#812: *9182 an upstream response is buffered to a temporary file',
          '',
        ].join('\n'),
      },
    },
    [PROFILE_DEV]: {
      hostname: 'dev-local',
      platform: 'linux',
      cpuPercent: 4.2,
      cpuModel: 'Apple M2 (virtualized)',
      cpuCores: 4,
      memTotal: 8 * GB,
      memUsed: 2.3 * GB,
      swapTotal: 0,
      swapUsed: 0,
      load1: 0.42,
      load5: 0.58,
      load15: 0.61,
      uptimeSec: 5 * HOUR / 1000 + 40 * MINUTE / 1000,
      tempC: 41,
      processCount: 96,
      disks: [{ mount: '/', usedPercent: 36.4, used: 182 * GB, total: 500 * GB }],
      net: [{ iface: 'eth0', rxKbps: 88.1, txKbps: 42.3 }],
      gpus: [],
      processes: [
        { pid: 1, name: 'systemd', user: 'root', cpuPercent: 0.0, memoryBytes: 9.8 * MB, startTime: 'Tue10 06:00:02' },
        { pid: 611, name: 'sshd: /usr/sbin/sshd -D', user: 'root', cpuPercent: 0.0, memoryBytes: 14 * MB, startTime: 'Tue10 06:00:19' },
        { pid: 904, name: 'containerd', user: 'root', cpuPercent: 0.6, memoryBytes: 48 * MB, startTime: 'Tue10 06:00:35' },
        { pid: 1440, name: 'postgres -D /var/lib/postgres', user: 'postgres', cpuPercent: 1.1, memoryBytes: 132 * MB, startTime: 'Tue10 06:01:02' },
        { pid: 2077, name: 'python3 app.py', user: 'dev', cpuPercent: 2.0, memoryBytes: 86 * MB, startTime: 'Tue10 08:14:55' },
      ],
      ports: [
        { protocol: 'tcp', address: '0.0.0.0', port: 22, pid: 611, process: 'sshd' },
        { protocol: 'tcp', address: '127.0.0.1', port: 5432, pid: 1440, process: 'postgres' },
        { protocol: 'tcp', address: '127.0.0.1', port: 8000, pid: 2077, process: 'python3' },
      ],
      services: [
        { name: 'ssh.service', state: 'active running', description: 'OpenBSD Secure Shell server' },
        { name: 'postgresql.service', state: 'active running', description: 'PostgreSQL RDBMS' },
        { name: 'nginx.service', state: 'inactive dead', description: 'A high performance web server（开发机没启动）' },
      ],
      docker: [],
      files: {
        '/home/dev/app/app.py': [
          'from flask import Flask',
          '',
          'app = Flask(__name__)',
          '',
          '@app.get("/health")',
          'def health():',
          '    return {"ok": True}',
          '',
          'if __name__ == "__main__":',
          '    app.run(host="127.0.0.1", port=8000)',
          '',
        ].join('\n'),
        '/etc/hosts': ['127.0.0.1\tlocalhost', '::1\t\tlocalhost ip6-localhost ip6-loopback', ''].join('\n'),
      },
    },
  }

  /** 远程目录树：AI 的 ssh_sftp_list 和右侧文件面板都读它。键是目录路径。 */
  const DIRECTORY = {
    '.': [
      { name: 'app', type: 'dir', size: 4096, mtime: T0 - 8 * DAY },
      { name: 'logs', type: 'dir', size: 4096, mtime: T0 - 10 * MINUTE },
      { name: 'notes.txt', type: 'file', size: 512, mtime: T0 - 2 * HOUR },
    ],
    '/': [
      { name: 'etc', type: 'dir', size: 4096, mtime: T0 - 40 * DAY },
      { name: 'home', type: 'dir', size: 4096, mtime: T0 - 9 * DAY },
      { name: 'var', type: 'dir', size: 4096, mtime: T0 - 40 * DAY },
    ],
    '/etc': [
      { name: 'nginx', type: 'dir', size: 4096, mtime: T0 - 30 * DAY },
      { name: 'ssh', type: 'dir', size: 4096, mtime: T0 - 40 * DAY },
    ],
    '/etc/nginx': [
      { name: 'nginx.conf', type: 'file', size: 466, mtime: T0 - 30 * DAY },
      { name: 'conf.d', type: 'dir', size: 4096, mtime: T0 - 12 * DAY },
    ],
    '/etc/nginx/conf.d': [{ name: 'gateway.conf', type: 'file', size: 236, mtime: T0 - 12 * DAY }],
    '/etc/ssh': [{ name: 'sshd_config', type: 'file', size: 148, mtime: T0 - 40 * DAY }],
    '/var': [{ name: 'log', type: 'dir', size: 4096, mtime: T0 - 5 * MINUTE }],
    '/var/log': [{ name: 'nginx', type: 'dir', size: 4096, mtime: T0 - 5 * MINUTE }],
    '/var/log/nginx': [{ name: 'error.log', type: 'file', size: 1180, mtime: T0 - 5 * MINUTE }],
    '/home': [{ name: 'app', type: 'dir', size: 4096, mtime: T0 - 9 * DAY }],
    '/home/app': [{ name: 'start.sh', type: 'file', size: 210, mtime: T0 - 9 * DAY }],
  }

  const PROFILES = [
    {
      id: PROFILE_PROD,
      name: '生产网关',
      host: '10.0.8.21',
      port: 22,
      username: 'root',
      env: 'prod',
      authType: 'password',
      secretRef: SECRET_REF.password,
      favorite: true,
      tags: ['production', 'gateway'],
      note: '对外网关',
      fingerprintPolicy: 'tofu',
      keepAliveSec: 30,
      timeoutMs: 20000,
      term: 'xterm-256color',
      lastConnectedAt: T0 - 2 * MINUTE,
    },
    {
      id: PROFILE_DEV,
      name: '本机测试',
      host: '127.0.0.1',
      username: 'dev',
      port: 22,
      env: 'dev',
      authType: 'key',
      secretRef: SECRET_REF.key,
      // 本轮已授权的私钥句柄：有它，连接时就不会要求选私钥文件
      privateKeyHandleId: 'handle_scaffold_key',
      privateKeyHint: '~/.ssh/id_ed25519_scaffold',
      favorite: false,
      tags: ['dev'],
      note: '本地开发用',
      fingerprintPolicy: 'tofu',
      keepAliveSec: 30,
      timeoutMs: 20000,
      term: 'xterm-256color',
      lastConnectedAt: T0 - 26 * HOUR,
    },
  ]

  /** 已信任的主机指纹（trust.list） */
  const TRUSTED = [
    { host: '10.0.8.21', port: 22, fingerprint: 'SHA256:scaffoldProdFingerprint', firstSeen: T0 - 40 * DAY },
    { host: '127.0.0.1', port: 22, fingerprint: 'SHA256:scaffoldDevFingerprint', firstSeen: T0 - 3 * DAY },
  ]

  /* ═════════════════════════ 内存 KV 与密钥库 ═════════════════════════ */

  /**
   * 预置的 KV。键名对照：
   *   ssh.profiles / ssh.groups / ssh.history / ssh.snippets / ssh.ui   plugins/ssh/src/js/store.js 的 KEYS
   *   ssh.ai.providers.v1                                              packages/ai-assistant/src/models.mjs 的 PROVIDERS_KEY()
   *   ssh.preferences.v2                                               plugins/ssh/src/js/workbench/index.js 的 PREFERENCES
   */
  const SEED = {
    'ssh.profiles': PROFILES,
    'ssh.groups': [{ id: 'grp_production', name: '生产', parentId: '', sort: 0 }],
    // 命令历史，新条目在最前。ssh_history 工具读它
    'ssh.history': [
      { id: 'hist_1', profileId: PROFILE_PROD, command: 'systemctl status gateway', exitCode: 0, durationMs: 84, ts: T0 - 3 * MINUTE, tags: [], pinned: false },
      { id: 'hist_2', profileId: PROFILE_PROD, command: 'tail -n 200 /var/log/nginx/error.log', exitCode: 0, durationMs: 41, ts: T0 - 8 * MINUTE, tags: [], pinned: false },
      { id: 'hist_3', profileId: PROFILE_PROD, command: 'df -h', exitCode: 0, durationMs: 12, ts: T0 - 15 * MINUTE, tags: [], pinned: false },
      { id: 'hist_4', profileId: PROFILE_PROD, command: 'top -bn1 | head -20', exitCode: 0, durationMs: 380, ts: T0 - 20 * MINUTE, tags: [], pinned: false },
      { id: 'hist_5', profileId: PROFILE_DEV, command: 'python3 app.py', exitCode: 130, durationMs: 92000, ts: T0 - 26 * HOUR, tags: [], pinned: false },
    ],
    // 常用命令片段。ssh_snippets 工具读它
    'ssh.snippets': [
      { id: 'snip_1', title: '看网关日志', command: 'tail -n 200 /var/log/nginx/error.log', tags: ['日志'] },
      { id: 'snip_2', title: '重启网关', command: 'systemctl restart gateway', tags: ['服务'] },
      { id: 'snip_3', title: '磁盘占用', command: 'df -h', tags: ['资源'] },
    ],
    // 插件界面状态。workspace 留空：启动后先停在服务器总览，再由下面的自动连接进终端
    'ssh.ui': {
      paper: 'glass',
      fontSize: 13,
      recordHistory: true,
      maskHistory: true,
      rightOpen: true,
      sidebarCollapsed: false,
      sidebarWidth: 240,
      workspace: null,
    },
    // AI 供应商。形状见 models.mjs 的 sanitize()：{ id, name, baseUrl, model, secretRef, isDefault, reasoningEfforts }
    'ssh.ai.providers.v1': [
      {
        id: 'prov_scaffold',
        name: '验收用假模型',
        baseUrl: LLM_BASE,
        model: 'scaffold-mock',
        // 留空：假接口不校验凭据，请求里就不会带 auth.secretRef
        secretRef: '',
        isDefault: true,
        reasoningEfforts: [],
      },
    ],
    'ssh.preferences.v2': { shortcuts: {}, monitorInterval: 5000 },
  }

  /** @type {Map<string, unknown>} */
  const kv = new Map(Object.entries(clone(SEED)))

  const storage = {
    get(key, fallback = null) {
      return kv.has(key) ? clone(kv.get(key)) : fallback
    },
    set(key, value) {
      kv.set(key, clone(value))
      return Promise.resolve(true)
    },
    remove(key) {
      kv.delete(key)
      return Promise.resolve(true)
    },
    /** launch-index 保存连接时走它：[{ op: 'set', key, value }] 或 [{ op: 'remove', key }] */
    commit(operations) {
      const list = Array.isArray(operations) ? operations : []
      for (const op of list) {
        if (!op) continue
        if (op.op === 'set') kv.set(op.key, clone(op.value))
        else if (op.op === 'remove') kv.delete(op.key)
      }
      return Promise.resolve({ ok: true, committed: list.length })
    },
    flush() {
      return Promise.resolve(true)
    },
  }

  /** 密钥库：引用 -> 明文。假宿主只在内存里放着，不会出现在任何请求里 */
  const secrets = new Map([
    [SECRET_REF.password, 'scaffold-password'],
    [SECRET_REF.key, 'scaffold-private-key'],
  ])

  const vault = {
    has(secretRef) {
      return Promise.resolve(secrets.has(String(secretRef || '')))
    },
    get(secretRef) {
      return Promise.resolve(secrets.has(String(secretRef || '')) ? secrets.get(String(secretRef)) : null)
    },
    set(key, secret) {
      const ref = String(key || '')
      secrets.set(ref, String(secret ?? ''))
      // 返回形状见 plugins/ssh/src/js/api/storage.js 的 vaultSet：{ secretRef }
      return Promise.resolve({ secretRef: ref })
    },
    remove(secretRef) {
      secrets.delete(String(secretRef || ''))
      return Promise.resolve(true)
    },
  }

  /* ═════════════════════════ 事件订阅 ═════════════════════════ */

  /** eventName -> Set<listener> */
  const listeners = new Map()

  function on(event, listener) {
    if (typeof listener !== 'function') return noop
    if (!listeners.has(event)) listeners.set(event, new Set())
    listeners.get(event).add(listener)
    return () => off(event, listener)
  }

  function off(event, listener) {
    listeners.get(event)?.delete(listener)
  }

  function emit(event, data) {
    for (const listener of [...(listeners.get(event) || [])]) {
      try {
        listener(data)
      } catch (error) {
        console.warn('[ssh-ai 脚手架] 事件监听器出错', event, error)
      }
    }
  }

  /**
   * 后端事件统一走 backend.event 信封 { event, data }。
   * packages/ssh-backend/client.js 的 relay 按信封里的 event 名再分发给各监听器。
   */
  const emitBackend = (event, data) => emit('backend.event', { event, data })

  /* ═════════════════════════ 会话表（假后端） ═════════════════════════ */

  /** sessionId -> 会话信息。会话状态本来在插件内存里，这里是假后端自己的那一侧 */
  const sessions = new Map()
  let sessionSeq = 0

  const machineOf = profileId => MACHINES[profileId] || MACHINES[PROFILE_PROD]

  function requireSession(sessionId) {
    const session = sessions.get(String(sessionId || ''))
    if (!session) throw new Error('会话不存在或已断开，请先登录那台服务器')
    return session
  }

  /** 资源快照。给数值加一点随时间的抖动，资源条和总览看起来才是活的 */
  function sampleOf(profileId) {
    const m = machineOf(profileId)
    const wobble = (value, ratio) => Math.max(0, value + Math.sin(Date.now() / 9000) * value * ratio)
    const memUsed = Math.min(m.memTotal, Math.round(wobble(m.memUsed, 0.01)))
    return {
      platform: m.platform,
      ts: Date.now(),
      cpuPercent: Number(wobble(m.cpuPercent, 0.08).toFixed(1)),
      cpuModel: m.cpuModel,
      cpuCores: m.cpuCores,
      memTotal: m.memTotal,
      memUsed,
      memPercent: Number(((memUsed / m.memTotal) * 100).toFixed(1)),
      swapTotal: m.swapTotal,
      swapUsed: m.swapUsed,
      load1: m.load1,
      load5: m.load5,
      load15: m.load15,
      uptimeSec: m.uptimeSec + Math.round((Date.now() - T0) / 1000),
      disks: clone(m.disks),
      net: m.net.map(item => ({
        iface: item.iface,
        rxKbps: Number(wobble(item.rxKbps, 0.15).toFixed(1)),
        txKbps: Number(wobble(item.txKbps, 0.15).toFixed(1)),
      })),
      gpus: clone(m.gpus),
      tempC: m.tempC,
      processCount: m.processCount,
    }
  }

  const DF_H =
    'Filesystem      Size  Used Avail Use% Mounted on\n' +
    '/dev/vda1       100G   71G   29G  72% /\n' +
    '/dev/vdb1       500G  443G   57G  89% /data'

  /**
   * 假的命令输出。AI 的 ssh_exec 和终端里敲回车共用它。
   * 只认几条只读命令，别的统一回「找不到命令」。
   */
  function outputOf(command) {
    const text = String(command || '').trim()
    if (!text) return ''
    const [head] = text.split(/\s+/)
    const known = {
      'df': DF_H,
      'df -h': DF_H,
      whoami: 'root',
      hostname: MACHINES[PROFILE_PROD].hostname,
      uptime: ' 09:41:02 up 47 days,  3:20,  1 user,  load average: 6.82, 5.14, 4.02',
      'free': '               total        used        free      shared  buff/cache   available\nMem:            15Gi       11Gi       1.1Gi       64Mi       3.2Gi       3.1Gi\nSwap:          2.0Gi       921Mi       1.1Gi',
      'free -h': '               total        used        free      shared  buff/cache   available\nMem:            15Gi       11Gi       1.1Gi       64Mi       3.2Gi       3.1Gi\nSwap:          2.0Gi       921Mi       1.1Gi',
      ls: 'app  data  logs',
      pwd: '/root',
      date: new Date().toString(),
    }
    if (known[text]) return known[text] + '\n'
    if (known[head]) return known[head] + '\n'
    if (/^(cat|head|tail|less|more)\b/.test(text)) {
      const path = text.split(/\s+/).filter(part => part.startsWith('/')).pop()
      const content = path && MACHINES[PROFILE_PROD].files[path]
      return content != null ? content : `cat: ${path || ''}: No such file or directory\n`
    }
    return `bash: ${head}: command not found\n`
  }

  /** ssh.exec：记录到 window.__sshAiCalls，返回假输出 */
  function execCommand(input) {
    const session = requireSession(input.sessionId)
    const command = String(input.command || '')
    const stdout = outputOf(command)
    const record = {
      ts: Date.now(),
      sessionId: session.sessionId,
      profileId: session.profileId,
      target: `${session.username}@${session.host}`,
      command,
      timeoutMs: input.timeoutMs,
      stdout,
      exitCode: command.trim() ? 0 : null,
    }
    window.__sshAiCalls.push(record)
    note('ssh.exec', 'ssh.exec', [input])
    return { stdout, stderr: '', exitCode: record.exitCode, durationMs: 12 }
  }

  /** ssh.sftp.list：按路径返回假目录项。形状见 packages/ssh-backend/src/sessionSftp.ts 的 sshSftpList */
  function listDirectory(input) {
    requireSession(input.sessionId)
    const base = String(input.path || '.')
    const entries = DIRECTORY[base]
    if (!entries) throw new Error(`ENOENT: no such file or directory, opendir '${base}'（脚手架只内置了几个目录，见 __ssh-ai-host.js 的 DIRECTORY）`)
    const join = name => (base === '.' ? name : base.endsWith('/') ? `${base}${name}` : `${base}/${name}`)
    return entries.map(entry => ({ ...clone(entry), path: join(entry.name) }))
  }

  /**
   * ssh.workbench({ action, sessionId, ... })。
   * 写操作一律拒绝：验收脚手架不能让任何东西真的被改掉。
   */
  function workbench(input) {
    const action = String(input.action || '')
    // 不绑定会话的 action
    switch (action) {
      case 'trust.list': return clone(TRUSTED)
      case 'transfer.list': return []
      case 'tunnel.list': return []
      case 'auth.respond': return true
      default: break
    }
    const session = requireSession(input.sessionId)
    const machine = machineOf(session.profileId)
    const path = String(input.path || '')
    switch (action) {
      /* ── 只读：AI 工具和工具坞都会读 ── */
      case 'system.snapshot': return sampleOf(session.profileId)
      case 'system.processes': return clone(machine.processes)
      case 'system.ports': return clone(machine.ports)
      case 'system.services': return clone(machine.services)
      case 'system.docker': return clone(machine.docker)
      case 'files.stat': {
        const isFile = Object.hasOwn(machine.files, path)
        const entries = DIRECTORY[path]
        if (!isFile && !entries) throw new Error(`ENOENT: no such file or directory, stat '${path}'`)
        const size = isFile ? machine.files[path].length : 4096
        return { name: path.split('/').pop() || path, path, type: isFile ? 'file' : 'dir', size, mtime: T0 - 3600 * 1000, mode: isFile ? 0o100644 : 0o40755, uid: 0, gid: 0 }
      }
      case 'files.read': {
        // 形状见 packages/ssh-backend/src/sshFiles.ts 的 readRemoteFile：{ content, mtime, hash }
        if (!Object.hasOwn(machine.files, path)) throw new Error(`ENOENT: no such file or directory, open '${path}'（脚手架只内置了几个文件，见 __ssh-ai-host.js 的 MACHINES[*].files）`)
        return { content: machine.files[path], mtime: T0 - 3600 * 1000, hash: 'scaffold-hash' }
      }
      case 'files.preview': {
        // 形状对齐 packages/ssh-backend/src/filePreview.ts 的 previewDescriptor
        const content = machine.files[path] ?? ''
        return { kind: 'text', mime: 'text/plain', size: content.length, mtime: T0 - 3600 * 1000 }
      }
      case 'files.previewChunk': {
        const content = machine.files[path] ?? ''
        const offset = Math.max(0, Number(input.offset) || 0)
        const bytes = new TextEncoder().encode(content.slice(offset, offset + 384 * 1024))
        let binary = ''; for (const b of bytes) binary += String.fromCharCode(b)
        return btoa(binary)
      }
      /* ── 写操作：一律拒绝 ── */
      case 'files.write': throw new Error('验收脚手架不允许写文件')
      case 'files.renameBatch': throw new Error('验收脚手架不允许改名')
      case 'files.copy': throw new Error('验收脚手架不允许复制')
      case 'files.move': throw new Error('验收脚手架不允许移动')
      case 'files.prepareDrag': throw new Error('验收脚手架不允许拖出文件')
      case 'process.signal': throw new Error('验收脚手架不允许结束进程')
      case 'service.action': throw new Error('验收脚手架不允许操作服务')
      case 'docker.action': throw new Error('验收脚手架不允许操作容器')
      case 'transfer.upload': throw new Error('验收脚手架不支持传输')
      case 'transfer.download': throw new Error('验收脚手架不支持传输')
      case 'transfer.remoteCopy': throw new Error('验收脚手架不支持传输')
      case 'transfer.retry': throw new Error('验收脚手架不支持传输')
      case 'tunnel.open': throw new Error('验收脚手架不支持隧道')
      case 'trust.remove': throw new Error('验收脚手架不允许移除信任')
      case 'config.import': throw new Error('验收脚手架不支持导入')
      default: throw new Error(`验收脚手架没有实现这个操作：${action}`)
    }
  }

  /** backend.call(method, args) 的 method -> 处理函数表 */
  const handlers = {
    /* ── 连接生命周期 ── */
    'ssh.connect'(args) {
      const input = args[0] || {}
      const profile = PROFILES.find(item => item.id === input.profileId) || PROFILES[0]
      const sessionId = `scaffold_sess_${++sessionSeq}`
      const clamp = (value, fallback, max) => Math.max(1, Math.min(max, Math.round(Number(value) || fallback)))
      // 形状见 packages/ssh-backend/src/contracts.ts 的 SshSessionInfo；line 是假 shell 的当前输入行，不外传
      const info = {
        sessionId,
        profileId: profile.id,
        host: input.host || profile.host,
        port: Number(input.port) || 22,
        username: input.username || profile.username,
        status: 'connected',
        connectedAt: Date.now(),
        cols: clamp(input.cols, 120, 500),
        rows: clamp(input.rows, 32, 300),
        target: { os: 'linux', shell: 'bash', distro: 'ubuntu' },
      }
      sessions.set(sessionId, { ...info, line: '' })
      return { ...info }
    },
    'ssh.attach'(args) {
      const session = requireSession(args[0])
      // 横幅紧跟 attach 推出去，和真后端的顺序一致：先出连接提示，用户随后敲的命令才排在它下面
      const banner =
        `\r\n\x1b[32m[ssh-ai 脚手架]\x1b[0m 已连到假服务器 ${session.username}@${session.host}。这里没有真机器。\r\n` +
        `AI 助手在左侧竖条靠下的「AI 助手」按钮里。\r\n\r\n` +
        `${session.username}@${session.host}:~# `
      emitBackend('ssh.data', { type: 'ssh.data', sessionId: session.sessionId, data: banner })
      return true
    },
    'ssh.write'(args) {
      const [sessionId, data] = args
      const session = requireSession(sessionId)
      // 假装是一个会回显的 shell：按键原样回显，回车时追加假输出
      let out = ''
      for (const ch of String(data || '')) {
        if (ch === '\r' || ch === '\n') {
          out += `\r\n${outputOf(session.line)}${session.username}@${session.host}:~# `
          session.line = ''
        } else if (ch === '\x7f') {
          if (session.line) {
            session.line = session.line.slice(0, -1)
            out += '\b \b'
          }
        } else if (ch >= ' ') {
          session.line += ch
          out += ch
        }
      }
      if (out) setTimeout(() => emitBackend('ssh.data', { type: 'ssh.data', sessionId, data: out }), 12)
      return true
    },
    'ssh.resize'(args) {
      const session = requireSession(args[0])
      session.cols = Math.max(1, Math.min(500, Math.round(Number(args[1]) || session.cols)))
      session.rows = Math.max(1, Math.min(300, Math.round(Number(args[2]) || session.rows)))
      return true
    },
    'ssh.disconnect'(args) {
      const sessionId = String(args[0] || '')
      const session = sessions.get(sessionId)
      if (session?.metrics) clearInterval(session.metrics)
      sessions.delete(sessionId)
      if (session) setTimeout(() => emitBackend('ssh.exit', { type: 'ssh.exit', sessionId, code: 0 }), 20)
      return true
    },
    'ssh.listSessions'() {
      return [...sessions.values()].map(({ line, metrics, ...info }) => ({ ...info }))
    },
    'ssh.test'() {
      return { ok: true, message: '脚手架：测试连接总是成功' }
    },
    'ssh.exec'(args) {
      return execCommand(args[0] || {})
    },

    /* ── 指标与后台监控 ── */
    'ssh.metrics.start'(args) {
      const session = requireSession(args[0])
      if (session.metrics) clearInterval(session.metrics)
      const interval = Math.max(1000, Number(args[1]) || 5000)
      session.metrics = setInterval(() => emitBackend('ssh.metrics', { type: 'ssh.metrics', sessionId: session.sessionId, sample: sampleOf(session.profileId) }), interval)
      return true
    },
    'ssh.metrics.stop'(args) {
      const session = sessions.get(String(args[0] || ''))
      if (session?.metrics) clearInterval(session.metrics)
      if (session) delete session.metrics
      return true
    },
    'ssh.metrics.latest'(args) {
      const session = requireSession(args[0])
      return sampleOf(session.profileId)
    },
    'ssh.monitor.sync'(args) {
      const targets = Array.isArray(args[0]) ? args[0] : []
      for (const target of targets) {
        const status = { profileId: target.profileId, state: 'live', attempts: 1, sample: sampleOf(target.profileId), sampledAt: Date.now() }
        setTimeout(() => emitBackend('ssh.monitor', { type: 'ssh.monitor', profileId: target.profileId, status }), 60)
      }
      return true
    },
    'ssh.monitor.list'() {
      return []
    },
    'ssh.monitor.refresh'() {
      return true
    },
    'ssh.monitor.stop'() {
      return true
    },
    'ssh.monitor.interval'() {
      return true
    },

    /* ── 命令补全 ── */
    'ssh.completion.suggest'() {
      return { items: [], word: '' }
    },

    /* ── SFTP ── */
    'ssh.sftp.list'(args) {
      return listDirectory(args[0] || {})
    },
    'ssh.sftp.mkdir'() {
      throw new Error('验收脚手架不允许新建目录')
    },
    'ssh.sftp.rename'() {
      throw new Error('验收脚手架不允许改名')
    },
    'ssh.sftp.delete'() {
      throw new Error('验收脚手架不允许删除')
    },
    'ssh.sftp.chmod'() {
      throw new Error('验收脚手架不允许改权限')
    },
    'ssh.sftp.download'() {
      return { ok: false, error: '验收脚手架不支持文件传输' }
    },
    'ssh.sftp.upload'() {
      return { ok: false, error: '验收脚手架不支持文件传输' }
    },

    /* ── 工作台复合通道 ── */
    'ssh.workbench'(args) {
      return workbench(args[0] || {})
    },

    /* ── 桌面小组件：不弹系统窗口 ── */
    'ssh.widget.read'() {
      return []
    },
    'ssh.widget.acquire'() {
      return { lease: 'scaffold_lease', granted: false, reason: 'unsupported' }
    },
    'ssh.widget.snapshot'() {
      return sampleOf(PROFILE_PROD)
    },
    'ssh.widget.release'() {
      return true
    },

    /* ── 本机终端、本机文件：明确报错，不假装成功 ── */
    'local.open'() {
      throw new Error('验收脚手架不支持本机终端')
    },
    'local.file'() {
      throw new Error('验收脚手架不支持本机文件')
    },
    'local.write'() {
      throw new Error('验收脚手架不支持本机终端')
    },
    'local.resize'() {
      return true
    },
    'local.close'() {
      return true
    },
  }

  const backend = {
    call(method, args) {
      note('backend', method, args)
      const handler = Object.hasOwn(handlers, method) ? handlers[method] : null
      if (!handler) return Promise.reject(new Error(`验收脚手架没有实现后端方法：${method}`))
      try {
        return Promise.resolve(handler(args || []))
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)))
      }
    },
  }

  /* ═════════════════════════ 假的 OpenAI 兼容流式接口 ═════════════════════════ */

  /** UTF-8 文本 -> base64。btoa 只认 Latin1，所以先转字节 */
  function base64(text) {
    const bytes = new TextEncoder().encode(text)
    let binary = ''
    const CHUNK = 0x8000
    for (let i = 0; i < bytes.length; i += CHUNK) binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
    return btoa(binary)
  }

  const sse = payload => `data: ${payload}\n\n`
  const delta = (fields) => sse(JSON.stringify({ choices: [{ delta: fields }] }))
  const content = text => delta({ content: text })

  /** 一条 tool_call 的开头：带 index、id、函数名 */
  const callOpen = (index, id, name, args = '') =>
    delta({ tool_calls: [{ index, id, type: 'function', function: { name, arguments: args } }] })
  /** tool_call 的参数续片 */
  const callArgs = (index, args) => delta({ tool_calls: [{ index, function: { arguments: args } }] })

  /** 从请求体里取最后一条用户消息 */
  function lastUserText(body) {
    const messages = Array.isArray(body?.messages) ? body.messages : []
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i]?.role === 'user' && typeof messages[i].content === 'string') return messages[i].content
    }
    return ''
  }

  /** 对话里最后一条是不是工具结果（说明上一轮模型调了工具，这是第二轮） */
  function afterToolResult(body) {
    const messages = Array.isArray(body?.messages) ? body.messages : []
    const last = messages[messages.length - 1]
    return last?.role === 'tool'
  }

  /** 从用户消息里认出想执行的命令 */
  function commandFrom(text) {
    const trimmed = String(text || '').trim()
    if (/(执行|运行|跑一下|帮我跑)/.test(trimmed)) {
      const match = trimmed.match(/(?:执行|运行|跑一下|帮我跑)\s*[「"'`]?([a-zA-Z][\w.+-]*(?:\s+[\w./@:%+=-]+)*)/)
      if (match) return match[1].trim()
    }
    // 消息里直接写了命令：以常见命令开头，后面跟参数
    const inline = trimmed.match(/(?:^|[\s「"'`(（，,。；;：:])(df -h|du -sh \S+|free -h|uptime|whoami|hostname|uname -a|ls(?: -\w+)?(?: \S+)?|ps aux|top -bn1|cat \S+|systemctl (?:status|restart|start|stop) \S+|docker ps|netstat -tlnp|ss -tlnp|ip addr|ifconfig|journalctl -u \S+)(?=$|[\s」"'`)），,。；;：:？?！!])/)
    if (inline) return inline[1].trim()
    return ''
  }

  const resourcesSummary =
    '生产网关现在偏忙。\n\n' +
    '| 指标 | 数值 | 判断 |\n' +
    '| --- | --- | --- |\n' +
    '| CPU | 78%，8 核，负载 6.82 / 5.14 / 4.02 | 负载接近核数，主要被 java 网关进程吃掉（54%） |\n' +
    '| 内存 | 11.6 / 16 GB（73%），swap 用了 0.9 GB | 偏紧，已经开始用交换分区 |\n' +
    '| 磁盘 | / 71%，/data 89% | /data 快满了，需要清一清 |\n' +
    '| 网络 | eth0 收 8.4 MB/s、发 21.5 MB/s | 正常 |\n' +
    '| 运行 | 已连续运行 47 天，214 个进程 | 正常 |\n\n' +
    '最该先处理的是 /data 的磁盘占用。'

  const plainReply =
    '好的，我在。这是一段假回复，用来看面板的排版：\n\n' +
    '1. 普通文字和**加粗**是否正常显示\n' +
    '2. 列表有没有缩进\n' +
    '3. 代码块能不能横向滚动\n\n' +
    '```\n$ df -h\nFilesystem      Size  Used Avail Use% Mounted on\n/dev/vdb1       500G  443G   57G  89% /data\n```\n\n' +
    '想看工具调用，可以问「这台机器资源怎么样」；想看确认卡，可以说「执行 df -h」。'

  /**
   * 决定这一轮回什么。
   *   - 用户消息里带「资源」或「怎么样」：第一轮回 tool_calls 调 ssh_resources，工具结果回来后第二轮回文字总结
   *   - 用户消息里带「执行」或写了具体命令：回 tool_calls 调 ssh_exec（参数 {"command":"df -h"}），用来触发确认卡
   *   - 其他：直接回一段文字
   */
  function decide(body) {
    const text = lastUserText(body)
    const second = afterToolResult(body)
    const command = commandFrom(text)
    const wantsExec = /执行/.test(text) || !!command
    const wantsResources = /资源|怎么样/.test(text)

    if (wantsExec) {
      if (second) {
        const id = (body.messages || []).filter(message => message.role === 'tool').length
        return { kind: 'text', text: `命令执行完了（退出码 0）。上面是它的输出，这是假的第 ${id} 次执行结果。\n\n这段话用来确认：确认卡点「同意」之后，工具行、输出和总结的先后顺序对不对。` }
      }
      return { kind: 'tool', name: 'ssh_exec', args: { command: command || 'df -h' } }
    }
    if (wantsResources) {
      if (second) return { kind: 'text', text: resourcesSummary }
      return { kind: 'tool', name: 'ssh_resources', args: {} }
    }
    return { kind: 'text', text: plainReply }
  }

  /** 把一轮回复拆成 SSE 事件序列 */
  function eventsFor(plan) {
    const out = []
    if (plan.kind === 'tool') {
      out.push(callOpen(0, 'call_scaffold_1', plan.name, ''))
      const args = JSON.stringify(plan.args || {})
      // 参数分两片推，验证累积逻辑
      out.push(callArgs(0, args.slice(0, Math.ceil(args.length / 2))))
      out.push(callArgs(0, args.slice(Math.ceil(args.length / 2))))
      out.push(delta({}))
    } else {
      // 文字按小段推，模拟逐字输出
      const pieces = String(plan.text).match(/[\s\S]{1,6}/g) || []
      for (const piece of pieces) out.push(content(piece))
      out.push(delta({ finish_reason: 'stop' }))
    }
    out.push(sse('[DONE]'))
    return out
  }

  const STREAM = { chunkDelayMs: 18, startDelayMs: 30 }
  let reqSeq = 0

  const net = {
    /** 订阅流式分片。必须在 fetch 之前订阅；返回取消订阅函数 */
    onChunk(listener) {
      return on('__net.chunk', listener)
    },

    /**
     * 假的 fetch。形状见 packages/ai-assistant/src/models.mjs 的 chatOnce：
     *   - 返回 { reqId, status, headers }，不是 Response 对象
     *   - 流式内容经 onChunk 回调给：{ reqId, chunk, done, error }，chunk 是 base64
     *   - 分片里的 reqId 必须等于这里返回的 reqId
     */
    fetch(request) {
      const url = String(request?.url || '')
      note('net', `${request?.method || 'GET'} ${url}`, request?.body ? safeParse(request.body) : null)

      // 非流式或 GET /models：整包 JSON
      if (/\/models\/?$/.test(url)) {
        return Promise.resolve({
          status: 200,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ object: 'list', data: [{ id: 'scaffold-mock', object: 'model', owned_by: 'scaffold' }] }),
        })
      }
      if (!/\/chat\/completions/.test(url)) {
        return Promise.resolve({ status: 404, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ error: { message: '脚手架只实现了 /models 和 /chat/completions' } }) })
      }
      if (!request?.stream) {
        const plan = decide(safeParse(request.body))
        const message = plan.kind === 'tool'
          ? { role: 'assistant', content: null, tool_calls: [{ id: 'call_scaffold_1', type: 'function', function: { name: plan.name, arguments: JSON.stringify(plan.args || {}) } }] }
          : { role: 'assistant', content: plan.text }
        return Promise.resolve({
          status: 200,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id: 'chatcmpl-scaffold', object: 'chat.completion', model: 'scaffold-mock', choices: [{ index: 0, message, finish_reason: plan.kind === 'tool' ? 'tool_calls' : 'stop' }] }),
        })
      }

      // 流式
      const reqId = `req_scaffold_${++reqSeq}`
      const events = eventsFor(decide(safeParse(request.body)))
      // 必须等 fetch 的 Promise 落定、调用方把回执记下来之后再推分片，否则会被它丢掉
      setTimeout(() => {
        events.forEach((event, index) => {
          setTimeout(() => emit('__net.chunk', { reqId, chunk: base64(event), done: false }), index * STREAM.chunkDelayMs)
        })
        const end = events.length * STREAM.chunkDelayMs + 20
        setTimeout(() => emit('__net.chunk', { reqId, chunk: '', done: true }), end)
      }, STREAM.startDelayMs)
      return Promise.resolve({ reqId, status: 200, headers: { 'content-type': 'text/event-stream' } })
    },
  }

  function safeParse(text) {
    try {
      return typeof text === 'string' ? JSON.parse(text) : text
    } catch {
      return null
    }
  }

  /* ═════════════════════════ 其余宿主能力：空实现 ═════════════════════════ */

  const destroyCallbacks = new Set()

  const host = {
    storage,
    vault,
    backend,
    net,

    getLaunchMode: () => 'shell',
    getEnterCode: () => null,

    ui: {
      toast({ message, type } = {}) {
        ;(window.__sshAiToasts || (window.__sshAiToasts = [])).push({ message: String(message ?? ''), type: type || 'info', ts: Date.now() })
        console.info(`[ssh-ai 脚手架] toast(${type || 'info'})：${message}`)
        return Promise.resolve(true)
      },
      setTitle(title) {
        document.title = String(title || 'SSH')
        return Promise.resolve(true)
      },
      openInShell() {
        return Promise.resolve({ ok: false, reason: 'scaffold' })
      },
      onThemeChange() {
        return noop
      },
      resize() {
        return Promise.resolve(true)
      },
      focus() {},
      setInputContext() {},
      getThemeTokens() {
        return Promise.resolve({ mode: 'light', tokens: {} })
      },
    },

    notify() {
      return Promise.resolve(true)
    },
    clipboard: {
      writeText(text) {
        console.info('[ssh-ai 脚手架] 写入剪贴板：', text)
        return Promise.resolve(true)
      },
    },
    log: {
      write() {
        return Promise.resolve(true)
      },
    },
    shell: {
      saveTextFile() {
        return Promise.resolve({ ok: false, canceled: true })
      },
    },
    auxiliary: {
      open() {
        return Promise.resolve({ id: null, ok: false })
      },
      send() {
        return Promise.resolve(false)
      },
      close() {
        return Promise.resolve(true)
      },
      list() {
        return Promise.resolve([])
      },
    },
    // 本机文件句柄：选择框会弹系统窗口，脚手架一律返回「用户取消了」
    localFiles: {
      pick() {
        return Promise.resolve([])
      },
      list() {
        return Promise.resolve([])
      },
      reveal() {
        return Promise.resolve(false)
      },
      read() {
        return Promise.reject(new Error('验收脚手架不支持本机文件'))
      },
      startDrag() {
        return Promise.reject(new Error('验收脚手架不支持拖拽'))
      },
      endDrag() {},
      fromDrop() {
        return Promise.resolve([])
      },
    },
    // Quick 启动索引：宿主不支持时的形状，插件会静默跳过发布
    contribute: {},
    launch: {},
    mcp: undefined,
    settings: undefined,

    on,
    off,
    onOut(listener) {
      return on('out', listener)
    },
    onEnter(listener) {
      return on('enter', listener)
    },
    onModeChange(listener) {
      return on('modechange', listener)
    },
    onBeforeClose(listener) {
      return on('beforeclose', listener)
    },
    onDestroy(listener) {
      destroyCallbacks.add(listener)
      return () => destroyCallbacks.delete(listener)
    },
    onThemeChange(listener) {
      return on('themechange', listener)
    },
  }

  /* ═════════════════════════ 挂到 window ═════════════════════════ */

  window.enest = host
  window.__sshAiHost = host
  Object.defineProperty(window, '__sshAiStorage', {
    enumerable: true,
    get: () => Object.fromEntries(kv),
  })

  /* ═════════════════════════ 自动连接并打开助手面板 ═════════════════════════ */

  /**
   * 会话状态只存在插件自己的内存里（app/sessions.js 的 sessions 表），宿主那边没有。
   * 所以「一打开就有已连接的会话」只能靠在插件启动完成后，替用户连一次。
   * 连接走插件自己的 connectProfile，和用户点连接是同一条路径。
   */
  function autoConnect() {
    const bridge = window.SshWorkbenchBridge
    if (!bridge) {
      console.warn('[ssh-ai 脚手架] 没找到 SshWorkbenchBridge，跳过自动连接')
      return
    }
    const profile = window.SshStore?.findProfile?.(PROFILE_PROD) || PROFILES[0]
    // 连接选项留空：profile 里已经有 secretRef，不会再弹密码框
    const connect = bridge.connectProfile(profile)
    const done = () => {
      const session = bridge.activeSession?.()
      console.info('[ssh-ai 脚手架] 已连接假会话：', session && { profileId: session.profileId, sessionId: session.sessionId, status: session.status })
      if (START_VIEW !== 'terminal') bridge.navigate?.(START_VIEW)
    }
    Promise.resolve(connect).then(done, error => console.warn('[ssh-ai 脚手架] 自动连接失败：', error))
  }

  function boot() {
    console.info('[ssh-ai 脚手架] 假宿主已挂到 window.enest。观察入口：__sshAiCalls / __sshAiLog / __sshAiStorage')
    if (!AUTO) {
      console.info('[ssh-ai 脚手架] auto=0：不自动连接。点左侧连接列表里的「生产网关」即可连接。')
      return
    }
    autoConnect()
  }

  if (window.SshWorkbenchBridge) boot()
  else window.addEventListener('ssh-workbench-ready', boot, { once: true })
})()
