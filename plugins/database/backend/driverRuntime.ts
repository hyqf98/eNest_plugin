import type { ExtensionRuntime } from '@enest/workbench-extensions'
import type { DbDriver, DriverProcessRuntime } from '@backend/drivers'
import type { DbDriverDescriptor } from '@backend/contracts/db-workbench'

let runtime: ExtensionRuntime<DbDriver> | undefined
let processRuntime: DriverProcessRuntime | undefined

export function setDriverRuntime(value: ExtensionRuntime<DbDriver>, children?: DriverProcessRuntime) {
  runtime = value
  processRuntime = children
}

export async function driverDescriptors(): Promise<DbDriverDescriptor[]> {
  const manifests = await runtime?.descriptors() ?? []
  return manifests.flatMap(manifest => {
    const detail = manifest.descriptor as unknown as Omit<DbDriverDescriptor, 'id' | 'views' | 'completion'>
    if (!detail || typeof detail.label !== 'string' || typeof detail.family !== 'string' ||
        typeof detail.language !== 'string' || !/^[a-z][a-z0-9._+-]{0,63}$/i.test(detail.language) ||
        !['native','http','websocket','file'].includes(detail.transport) || detail.capabilities?.connect?.state !== 'available') return []
    const editor = detail.editor
    if (editor !== undefined && (!editor || typeof editor !== 'object' || Array.isArray(editor) ||
        editor.mode !== undefined && !['sql','json','text'].includes(editor.mode) ||
        editor.keywords !== undefined && (!Array.isArray(editor.keywords) || editor.keywords.some(keyword => typeof keyword !== 'string')) ||
        editor.functions !== undefined && (!Array.isArray(editor.functions) || editor.functions.some(fn => !fn || typeof fn.name !== 'string' || !Array.isArray(fn.parameters) || fn.parameters.some((parameter: unknown) => typeof parameter !== 'string'))))) return []
    for (const fields of [detail.connectionFields, detail.settings]) {
      if (fields !== undefined && (!Array.isArray(fields) || fields.some(field => !field || typeof field.key !== 'string' || typeof field.label !== 'string'))) return []
    }
    if (detail.queryTemplates !== undefined && (!Array.isArray(detail.queryTemplates) || detail.queryTemplates.some(template => !template || typeof template.label !== 'string' || typeof template.text !== 'string'))) return []
    const views = (manifest.views ?? []).map(view => ({ id: view.id, title: view.title, type: view.type ?? 'view', actions: [...(view.actions ?? [])] }))
    return [{ ...detail, id: manifest.id, views, completion: !!manifest.completion }]
  })
}

export async function acquireDriver(id: string): Promise<{ provider: DbDriver; completion: boolean; processRuntime?: DriverProcessRuntime; release(): void }> {
  const lease = await runtime?.acquire(id)
  if (!lease) throw new Error(`数据库驱动不可用：${id}。请在驱动市场安装或启用对应扩展。`)
  if (!lease.provider || lease.provider.id !== id || ['test','open','close','execute','listDatabases','listSchemas','listTables','describeTable','completionCatalog'].some(method => typeof (lease.provider as unknown as Record<string, unknown>)[method] !== 'function')) {
    lease.release()
    throw new Error(`数据库驱动不满足接口契约：${id}`)
  }
  return { provider: lease.provider, completion: !!lease.manifest.completion, processRuntime, release: lease.release }
}
