/**
 * app/assets-io.js — 连接与常用命令的导入导出：整库导出（可剥离密钥引用）、JSON 导入（merge / replace）、
 * 常用命令导出
 *
 * 导出格式标识与版本在 constants.js，导入解析与导出约定一致，不可单侧更名。
 */
import { api, store, toast, err, promptDialog, confirmDialog, downloadJson } from './core.js'
import { renderLeft } from './render-tree.js'
import { EXPORT_FORMAT_PROFILES, EXPORT_FORMAT_SNIPPETS, EXPORT_VERSION } from '../constants.js'

/* ========== import / export ========== */
export async function exportAssets(stripSecrets) {
  const profiles = store.state.profiles.map((p) => {
    const copy = store.clone(p)
    if (stripSecrets !== false) {
      delete copy.secretRef
      if (copy.proxy) copy.proxy = { ...copy.proxy, secretRef: undefined, ephemeralSecret: undefined }
      if (copy.jump) copy.jump = { ...copy.jump, secretRef: undefined }
      if (copy.jumps) copy.jumps = copy.jumps.map(hop => ({ ...hop, secretRef: undefined, ephemeralSecret: undefined }))
    }
    return copy
  })
  const data = {
    format: EXPORT_FORMAT_PROFILES,
    version: EXPORT_VERSION,
    exportedAt: new Date().toISOString(),
    profiles,
    groups: store.state.groups,
    tags: store.allTags(),
  }
  const ok = await downloadJson('enest-ssh-connections.json', data)
  try {
    await api.copyText(JSON.stringify(data, null, 2))
  } catch {
    /* ignore */
  }
  if (ok) toast('已导出', 'success')
}

export async function importAssets() {
  const text = await promptDialog('导入 JSON', '', '')
  if (text == null || !text.trim()) return
  let data
  try {
    data = JSON.parse(text)
  } catch (e) {
    toast(err(e), 'error')
    return
  }
  const profiles = Array.isArray(data) ? data : data.profiles || []
  const groups = Array.isArray(data) ? [] : data.groups || []
  const mode = (await confirmDialog('merge 合并？取消则询问 replace', {
    title: '导入模式',
    okText: 'merge',
    cancelText: '选择 replace',
  }))
    ? 'merge'
    : await confirmDialog('整库替换？', {
        title: 'replace',
        okText: 'replace',
        danger: true,
      })
      ? 'replace'
      : null
  if (!mode) return

  if (mode === 'replace') {
    // 先检查整批目标，避免清空后才发现有正在用的连接。保留同标识的旧档案供写入时核对地址。
    const ids = new Set()
    for (const profile of profiles) {
      if (!profile?.host || !profile.id) continue
      const issue = store.profileEditIssue(profile)
      if (issue) return toast(issue, 'warn')
      ids.add(profile.id)
    }
    store.state.profiles = store.state.profiles.filter(profile => ids.has(profile.id))
    store.state.groups = []
  }
  for (const g of groups) {
    if (!g || !g.id) continue
    const exists = store.state.groups.find(
      (x) => x.id === g.id || (x.name === g.name && (x.parentId || '') === (g.parentId || ''))
    )
    if (!exists) store.upsertGroup(g)
  }
  let merged = 0
  for (const p of profiles) {
    if (!p || !p.host) continue
    const key = (p.name || '') + '|' + p.host + '|' + (p.username || '')
    const found = store.state.profiles.find(
      (x) => x.name + '|' + x.host + '|' + (x.username || '') === key
    )
    if (found && mode === 'merge') {
      const next = { ...found, ...p, id: found.id, secretRef: found.secretRef || p.secretRef }
      store.upsertProfile(next)
      merged++
    } else if (!found || mode === 'replace') {
      store.upsertProfile({ ...p, id: p.id || store.uid('prof') })
    }
  }
  await store.flushAll()
  renderLeft()
  toast('导入完成 ' + merged, 'success')
}

export async function exportSnippets() {
  downloadJson('enest-ssh-snippets.json', {
    format: EXPORT_FORMAT_SNIPPETS,
    version: EXPORT_VERSION,
    snippets: store.state.snippets,
  })
  try {
    await api.copyText(JSON.stringify(store.state.snippets, null, 2))
  } catch {
    /* ignore */
  }
}
