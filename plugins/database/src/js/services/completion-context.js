/** Completion-session lifecycle shared by context readers and connection operations. */
import { rt } from '@db/runtime.js'
import { state } from '@db/store.js'
import { DbHost } from '@db/api.js'
import { createCompletionConsoleLifecycle } from '@db/sql-intelligence/runtime/consoleLifecycle.js'
import { invalidateCompletionContext } from '@db/completion.js'

export const completionConsoleLifecycle = createCompletionConsoleLifecycle({
  sessionKeys: state.runtime.consoleSessionKeys,
  generations: rt.consoleGenerations,
  contexts: rt.completionContexts,
  close: sessionKey => DbHost.close(sessionKey),
  invalidate: invalidateCompletionContext
})

export function invalidateConnectionCompletion(connectionId, reason, preserveSession = true) {
  void invalidateCompletionContext({ connectionId, preserveSession }, reason).catch(() => {})
}
