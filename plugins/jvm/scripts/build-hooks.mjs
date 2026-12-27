/** 编译单独的 Java 采集器。打包只带字节码，开发时热重载也使用同一份产物。 */
import { execFileSync } from 'node:child_process'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

export async function afterBuild({ source, directory }) {
  const classes = await mkdtemp(join(tmpdir(), 'enest-jvm-build-'))
  const src = join(source, 'collector')
  try {
    const sources = (await readdir(src)).filter((file) => file.endsWith('.java')).map((file) => join(src, file))
    execFileSync('javac', ['--release', '11', '-encoding', 'UTF-8', '-d', classes, ...sources], {
      stdio: 'inherit',
    })
    execFileSync('jar', [
      '--create',
      '--file',
      join(directory, 'backend', 'insight.jar'),
      '--main-class',
      'Insight',
      '-C',
      classes,
      '.',
    ])
  } finally {
    await rm(classes, { recursive: true, force: true })
  }
}

export async function validateDistribution({ directory }) {
  const files = execFileSync('jar', ['tf', join(directory, 'backend', 'insight.jar')], { encoding: 'utf8' }).split(
    /\r?\n/,
  )
  for (const part of ['Insight', 'HeapDump', 'Flight', 'Metrics']) {
    if (!files.includes(part + '.class')) throw new Error('JVM 采集程序缺少 ' + part)
  }
}
