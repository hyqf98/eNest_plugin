import { loadTypeScriptSource } from '../../../scripts/tests/load-typescript-source.mjs'

/** Keep the existing host mocks while following the backend's package-local module graph. */
export function loadSshSource(file, mocks = {}) {
  const source = file === '../plugin/PluginRuntimeScope.ts' ? 'runtimeScope.ts' : file.replace(/^\.\//, '')
  return loadTypeScriptSource(new URL('../src/' + source, import.meta.url), {
    mocks,
    resolveMock(name) {
      if (name === './hostBridge') {
        const hostMocks = Object.entries(mocks)
          .filter(([key]) => key.startsWith('@main/') && !key.startsWith('@main/ssh/') && !key.endsWith('PluginRuntimeScope'))
          .map(([, value]) => value)
        return Object.assign({ acquirePluginActivity: () => () => {} }, ...hostMocks)
      }
      if (name === './runtimeScope') return mocks['@main/plugin/PluginRuntimeScope']
      if (name === './sessionCore' || name === './sessionExec') return mocks['@main/ssh/sshSessionManager']
      if (name.startsWith('./')) return mocks[name.replace('./', '@main/ssh/')]
    }
  })
}
