import { execFileSync } from 'node:child_process'
import { chmod, copyFile, mkdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'

const needed = target => target === 'universal' || target.startsWith('darwin-')
export async function afterBuild({ source, directory, target }) {
  if (!needed(target)) return
  const file = join(source, 'helper-cache/darwin/local-pty'), location = join(directory, 'runtime/macos')
  if (process.platform === 'darwin') {
    const built = (await stat(file).catch(() => null))?.mtimeMs || 0
    if ((await Promise.all(['terminal.c','build.sh'].map(name => stat(join(source, 'native/macos', name))))).some(item => item.mtimeMs > built)) execFileSync('sh', [join(source, 'native/macos/build.sh')])
  } else if (!await stat(file).catch(() => null) && process.env.ENEST_REQUIRE_ALL_HELPERS !== '1' && target === 'universal') return
  await mkdir(location, { recursive: true }); await copyFile(file, join(location, 'local-pty')); await chmod(join(location, 'local-pty'), 0o755)
}
export async function validateDistribution({ directory, target }) {
  if (!needed(target)) return
  const bytes = await readFile(join(directory, 'runtime/macos/local-pty')).catch(() => null)
  if (!bytes && target === 'universal' && process.platform !== 'darwin' && process.env.ENEST_REQUIRE_ALL_HELPERS !== '1') return
  if (bytes?.readUInt32BE(0) !== 0xcafebabe || bytes.readUInt32BE(4) !== 2 || ![0x1000007, 0x100000c].every(cpu => [bytes.readUInt32BE(8),bytes.readUInt32BE(28)].includes(cpu))) throw Error('SSH 本机终端需要 Intel / Apple Silicon 通用可执行文件')
}
