/**
 * app/commands.js — 终端命令动作：从历史/常用填入或执行、字号增减、复制终端选中
 *
 * 填入只把命令送进终端输入行；执行走 commandActions（含危险命令确认）。
 */
import { api, store, sessions, toast, err, activeSession } from './core.js'
import { renderCenterTabs } from './render.js'
import { commandActions, submitHint } from './completion.js'

/** 字号上下限（侧栏「更多」菜单的字号 +/−） */
const FONT_MIN = 10, FONT_MAX = 24

export async function fillHint(cmd, target = activeSession()) {
  store.setUi({ centerTab: 'term' })
  renderCenterTabs()
  window.dispatchEvent(new Event('ssh-activate-terminal'))
  return commandActions.insert(cmd, target)
}

export async function runHint(cmd, target = activeSession()) {
  window.dispatchEvent(new Event('ssh-activate-terminal'))
  return submitHint(cmd, target)
}

export function bumpFont(delta) {
  const next = Math.max(FONT_MIN, Math.min(FONT_MAX, (Number(store.state.ui.fontSize) || 13) + delta))
  store.setUi({ fontSize: next }, true)
  for (const s of sessions.values()) s.term?.setFontSize?.(next)
}

export async function copyTerm() {
  const s = activeSession()
  const text = s?.term?.getSelection?.() || s?.buffer || ''
  if (!text) {
    toast('无可复制内容', 'warn')
    return
  }
  try {
    await api.copyText(text)
  } catch (e) {
    toast(err(e), 'error')
  }
}
