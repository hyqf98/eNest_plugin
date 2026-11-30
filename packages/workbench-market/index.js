export { extensionViews, hasDriverSettings, renderDriverSettingsList, selectDriverSetting } from './settingsDirectory.js'
export const openDriverMarket = async options => (await import('./market.jsx')).openDriverMarket(options)
export const openDriverSettings = async options => (await import('./market.jsx')).openDriverSettings(options)
export const openDriverSettingsPage = async options => (await import('./market.jsx')).openDriverSettingsPage(options)
export const openExtensionView = async options => (await import('./extensionView.js')).openExtensionView(options)
export const exportLegacyRedisConnection = async record => (await import('./redisConnection.js')).exportLegacyRedisConnection(record)
export const importLegacyRedisConnection = async () => (await import('./redisConnection.js')).importLegacyRedisConnection()
