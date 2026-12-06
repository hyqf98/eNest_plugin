/**
 * 图床适配器注册表。新增图床：在 providers/ 下加一个文件实现 PicBedProvider，然后在这里登记一行。
 * 页面的设置表单由各适配器的 fields 声明式驱动，不需要为某个图床单独写界面。
 */

import type { BedDefinition, BedKind } from '../../src/shared/contracts.ts'
import type { PicBedProvider } from './types.ts'
import { custom } from './custom.ts'
import { github } from './github.ts'
import { imgur } from './imgur.ts'
import { piclist } from './piclist.ts'
import { s3 } from './s3.ts'
import { smms } from './smms.ts'
import { webdav } from './webdav.ts'

const providers: ReadonlyArray<PicBedProvider> = [s3, github, smms, webdav, imgur, custom, piclist]

const byKind = new Map(providers.map(provider => [provider.kind, provider]))

export function providerOf(kind: string): PicBedProvider | undefined {
  return byKind.get(kind as BedKind)
}

/** 给页面的「添加图床」列表与表单定义 */
export function bedDefinitions(): BedDefinition[] {
  return providers.map(provider => ({ kind: provider.kind, label: provider.label, summary: provider.summary, fields: provider.fields, canDelete: provider.canDelete }))
}

/** 哪些字段是凭据：保存时进保险库，不进普通配置 */
export function secretKeysOf(kind: string): string[] {
  return (providerOf(kind)?.fields ?? []).filter(field => field.type === 'secret').map(field => field.key)
}
