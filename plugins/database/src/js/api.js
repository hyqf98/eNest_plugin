/** Public API aggregation; implementation modules depend on the bridge, not on this entry. */
export {
  api, hostCall, hostLag, toast, notify, setTitle, clipboardWrite,
  StorageKeys, storageGet, storageSet, storageRemove, Vault
} from './host-bridge.js'
export { DbHost, toConnectionInput, sessionKeyOf, acceptDatabaseFileHandle } from './db-host.js'
export { setFollowShellTheme, getFollowShellTheme, registerPluginSettings, applyShellTheme, saveTextFile } from './shell-theme.js'
