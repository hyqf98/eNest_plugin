/**
 * 按平台加载授权写入模块。三个平台模块都导出同名的 writeElevated，
 * 调用方不需要关心当前是什么系统。
 */

/** 各平台授权写入模块的统一形状 */
export interface ElevatedWriter {
  writeElevated(options: { from: string; to: string }): Promise<void>
}

let writer: Promise<ElevatedWriter> | undefined

export function elevatedWriter(): Promise<ElevatedWriter> {
  if (writer) return writer
  const load = async (): Promise<ElevatedWriter> => {
    if (process.platform === 'darwin') return import('./mac.ts')
    if (process.platform === 'win32') return import('./win.ts')
    if (process.platform === 'linux') return import('./linux.ts')
    throw new Error('当前平台不支持写入系统 hosts 文件')
  }
  writer = load()
  return writer
}
