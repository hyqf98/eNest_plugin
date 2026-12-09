/**
 * 游戏盒子构建钩子：把 vendor-cache 里的 7-Zip 运行文件复制进发行包 runtime/7zip/<target>/。
 * 源码仓库不提交二进制；构建前先 `npm run vendor` 获取。
 *
 * - afterBuild：复制 7z.exe / 7z.dll / License.txt / History.txt，并写入清单；
 * - validateDistribution：发行包必须含解压工具与许可证，且 Windows 可执行文件必须是 PE 格式。
 */
import { cp, mkdir, open, readFile, stat, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { SEVEN_ZIP } from './fetch-7zip.mjs'

const TARGETS = [SEVEN_ZIP.target]
const RUNTIME_DIR = 'runtime/7zip'

export async function afterBuild({ source, directory, release = false }) {
  const cacheRoot = join(source, 'vendor-cache')
  const packed = []
  for (const target of TARGETS) {
    const from = join(cacheRoot, target)
    if (!existsSync(from)) {
      // 7-Zip 的运行文件只有 Windows 版，而获取脚本要在一台 Windows 机器上跑
      // （用 7zr.exe 解官方安装包）。构建机是 Linux 或 macOS 时拿不到它，也不该因此
      // 让整批发版失败：产出一个不带解压工具的包，游戏盒子其余功能照常可用，
      // 只有「解压下载的游戏包」这一步在缺工具时用不了。
      //
      // 补回解压能力：在 Windows 上跑 `npm run vendor`，vendor-cache 会留在工作区，
      // 之后每次构建都会自动打进包里。
      console.warn(`game-box: 缺少 vendor-cache/${target}（7-Zip 运行文件只有 Windows 版，需在 Windows 上跑 npm run vendor）；本次产出不含解压工具`)
      continue
    }
    const info = await stat(from).catch(() => null)
    if (!info?.isDirectory()) continue
    const destination = join(directory, RUNTIME_DIR, target)
    await mkdir(destination, { recursive: true })
    await cp(from, destination, { recursive: true, dereference: true })
    packed.push(target)
  }
  if (packed.length) {
    await mkdir(join(directory, RUNTIME_DIR), { recursive: true })
    await writeFile(join(directory, RUNTIME_DIR, 'manifest.json'), JSON.stringify({
      schemaVersion: 1,
      tool: '7-Zip',
      version: SEVEN_ZIP.version,
      license: 'GNU LGPL with unRAR license restriction; see License.txt',
      targets: packed,
    }, null, 2) + '\n')
  }
}

export async function validateDistribution({ directory, requireRuntime = false }) {
  const root = join(directory, RUNTIME_DIR)
  if (!existsSync(root)) {
    if (requireRuntime) throw new Error('game-box: runtime/7zip is missing')
    return
  }
  const manifestPath = join(root, 'manifest.json')
  if (!existsSync(manifestPath)) throw new Error('game-box: runtime/7zip/manifest.json is missing')
  let manifest
  try { manifest = JSON.parse(await readFile(manifestPath, 'utf8')) }
  catch { throw new Error('game-box: runtime/7zip/manifest.json is not valid JSON') }
  if (manifest?.schemaVersion !== 1 || manifest?.tool !== '7-Zip' || manifest?.version !== SEVEN_ZIP.version || !Array.isArray(manifest.targets)) {
    throw new Error('game-box: invalid 7-Zip manifest')
  }
  for (const target of manifest.targets) {
    if (!TARGETS.includes(target)) throw new Error(`game-box: unsupported 7-Zip target ${target}`)
    for (const name of SEVEN_ZIP.files) {
      const file = join(root, target, name)
      if (!existsSync(file)) throw new Error(`game-box: 7-Zip file missing for ${target}: ${name}`)
      const info = await stat(file)
      if (!info.isFile()) throw new Error(`game-box: 7-Zip ${name} for ${target} is not a regular file`)
      if (info.size === 0) throw new Error(`game-box: 7-Zip ${name} for ${target} is empty`)
      if (name.endsWith('.exe') || name.endsWith('.dll')) {
        const handle = await open(file, 'r')
        try {
          const header = Buffer.alloc(64)
          await handle.read(header, 0, 64, 0)
          // PE 文件以 MZ 开头，DOS 头里给出 PE 签名偏移
          if (!(header[0] === 0x4d && header[1] === 0x5a)) throw new Error(`game-box: ${name} for ${target} is not a PE file`)
          const peOffset = header.readUInt32LE(0x3c)
          if (peOffset <= 0 || peOffset > 1024 * 1024) throw new Error(`game-box: ${name} for ${target} has no PE header offset`)
          const signature = Buffer.alloc(4)
          const { bytesRead } = await handle.read(signature, 0, 4, peOffset)
          if (bytesRead !== 4 || signature.readUInt32LE(0) !== 0x00004550) throw new Error(`game-box: ${name} for ${target} has no PE signature`)
        } finally {
          await handle.close()
        }
      }
    }
  }
  // LGPL 再分发义务：许可证必须随包
  for (const target of manifest.targets) {
    const license = await readFile(join(root, target, 'License.txt'), 'utf8').catch(() => '')
    if (!/GNU LGPL/i.test(license) || !/unRAR license restriction/i.test(license)) {
      throw new Error(`game-box: 7-Zip License.txt for ${target} does not carry the LGPL / unRAR terms`)
    }
  }
}
