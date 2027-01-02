/**
 * app/completion.js — 命令补全控制器与命令动作：惰性创建 SshCompletion、危险命令确认、历史记录
 *
 * 补全跟随终端输入（不单独命令框）；controller 单例挂在 core.state.completionController。
 * allowCommand / recordCommand 被 sendInput 与 commandActions 共用。
 */
import { createCommandActions } from '../commandActions.js'
import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { $, api, store, dict, state, toast, library, historyOwner, terminalWrite, confirmDialog, activeSession } from './core.js'
import { renderHintMeta, renderRight, terminalCommand } from './render.js'

export const allowCommand = async (command,session) => {
  const danger = dict.matchDanger(command,store.findProfile(session.profileId)?.env)
  return !danger || confirmDialog(danger.reason + '\n\n' + command, { title:'危险命令', okText:'仍要执行', danger:true })
}

export const recordCommand = (command,session) => { if (store.state.ui.recordHistory) store.pushHistory({ profileId:historyOwner(session), command, ts:Date.now() }); if ($('drawer')?.classList.contains('open')) renderRight() }

export const commandActions = createCommandActions({
  getSession: () => activeSession()?.draft?.active ? null : activeSession(),
  send: terminalWrite, beforeExecute: allowCommand,
  onExecuted: (command, session) => { recordCommand(command,session); session.lastCommand = ''; getCompletion().hide() },
  onInserted: () => { getCompletion().hide(); renderHintMeta() },
  onError: error => toast(pluginErrorMessage(error, '命令操作失败，请检查当前会话。'), 'warn'),
})

export function getCompletion() {
  if (!state.completionController) state.completionController = window.SshCompletion.create({
    getSession: activeSession,
    library: () => library,
    getSources: () => {
      const session = activeSession()
      const { completion, fontSize } = store.state.ui
      return {
        hasCommandRegistry: !!window.SshWorkbenchBridge?.completionShortcuts,
        profileId: historyOwner(session),
        environment: store.findProfile(session?.profileId)?.env,
        history: store.state.history,
        snippets: completion?.snippets === false ? [] : store.state.snippets.filter(item => dict.matchesSnippet(item, session?.target)),
        fontSize,
        preferences: { ...completion, userCommands: [] },
      }
    },
    send: (session, data) => terminalWrite(session.sessionId, data),
    readDirectory: input => api.sftpList(input.sessionId, input.path),
    readCommands: input => api.sshExec(input),
    onStatus: renderHintMeta,
    onError: error => toast(api.errMessage(error), 'error'),
  })
  return state.completionController
}

export function runCompletion(force = false) {
  return getCompletion().run(force)
}

export async function submitHint(cmdOverride, target = activeSession()) {
  return commandActions.execute(cmdOverride ?? terminalCommand(), target)
}
