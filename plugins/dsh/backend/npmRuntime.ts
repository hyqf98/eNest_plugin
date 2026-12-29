/** 只把 npm 的安装结果交给 DSH。缓存和日志随本次安装目录一起清理。 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { basename, delimiter, dirname, isAbsolute, join } from 'node:path'
import { backendContext, emitDshEvent, type PluginRuntimeScope } from '@backend/runtimeContext'
import { ownDshChild } from '@backend/dshRuntimeService'

const NPM_INSTALL_TIMEOUT_MS = 15 * 60 * 1000

function npmCommand(env: NodeJS.ProcessEnv): { executable: string; args: string[] } {
  const dirs = (env.PATH ?? '').split(delimiter).filter(isAbsolute)
  if (process.platform === 'win32') {
    // Windows 无法直接 spawn .cmd。使用 Node.js 运行 npm 自带脚本，避免拼接命令行。
    const candidates = dirs.map(dir => join(dir, 'node_modules', 'npm', 'bin', 'npm-cli.js'))
    const current = env.npm_execpath
    if (current && isAbsolute(current) && basename(current) === 'npm-cli.js') candidates.push(current)
    const cli = candidates.find(file => existsSync(file))
    if (cli) {
      const node = dirs.map(dir => join(dir, 'node.exe')).find(file => existsSync(file))
      if (!node) env.ELECTRON_RUN_AS_NODE = '1'
      return { executable: node ?? backendContext().appExecPath, args: [cli] }
    }
  } else {
    // 从访达启动时通常缺少本机安装的 Node.js 路径，npm 的脚本也需要该路径。
    if (process.platform === 'darwin') {
      dirs.push('/opt/homebrew/bin', '/usr/local/bin')
      env.PATH = [...new Set(dirs)].join(delimiter)
    }
    const executable = dirs.map(dir => join(dir, 'npm')).find(file => existsSync(file))
    if (executable) return { executable, args: [] }
  }
  throw new Error('未找到 npm，请安装带 npm 的 Node.js 并重新打开 eNest')
}

export async function npmInstallRuntime(
  pluginId: string, version: string, staging: string, scope: PluginRuntimeScope
): Promise<void> {
  if (!scope.isCurrent()) throw new Error('插件已关闭，安装已取消')
  const work = dirname(staging)
  const env = { ...process.env, npm_config_update_notifier: 'false' }
  const command = npmCommand(env)
  // 直接运行软件包的 lib/bin.js，省去迁移数据目录时可能失效的 .bin 命令链接。
  const args = [
    ...command.args, 'install', `@deepseek-ai/dsh@${version}`, '--global=false', '--omit=dev', '--no-audit', '--no-fund',
    '--no-bin-links', '--loglevel=error', '--prefix', staging, '--cache', join(work, 'npm-cache'), '--logs-dir', join(work, 'npm-logs')
  ]
  emitDshEvent(pluginId, { type: 'runtime-progress', phase: 'download-start', detail: `正在下载 DSH v${version}` })
  const child = spawn(command.executable, args, { cwd: work, env, stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true })
  const owned = ownDshChild(pluginId, child)
  let stderr = ''
  child.stderr.on('data', chunk => { stderr = (stderr + String(chunk)).slice(-4096) })
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const completed = new Promise<number | null>((resolve, reject) => {
      child.once('error', reject)
      child.once('close', code => resolve(code))
    })
    const code = await Promise.race([completed, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('安装超过 15 分钟，请检查网络后重试')), NPM_INSTALL_TIMEOUT_MS)
      timer.unref()
    })])
    if (!scope.isCurrent()) throw new Error('插件已关闭，安装已取消')
    if (code !== 0) {
      const detail = stderr.replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/gi, '$1***@').trim().slice(-400)
      throw new Error(`npm 安装失败（退出码 ${code}）\n${detail}`)
    }
  } finally {
    if (timer) clearTimeout(timer)
    if (!owned.exited) owned.stop()
    await owned.waitForExit()
  }
}
