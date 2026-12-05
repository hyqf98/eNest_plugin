/**
 * composition.js — 应用组合根，显式安装视图所需的窄动作接口，控制层不再被视图反向导入
 */
import { actions } from './actions.js'
import { closeTab, connectActive, connectProfile } from './connections.js'
import { groupMenuItems, profileMenuItems } from './handlers.js'
import { openProfileForm } from './profile-form.js'
import { bindSftpActions } from './render-sftp.js'
import { bindTreeActions } from './render-tree.js'
import { bindChromeActions } from './render.js'
import { bindSessionActions, canMergeTerminalSplit, openLocal, orderPinnedTabs, persistWorkspace, setActiveTab } from './sessions.js'
import { sftpEntryMenuItems, sftpRefresh } from './sftp.js'

export function composeApp() {
  bindChromeActions(Object.freeze({
    setActiveTab,
    persistWorkspace,
    orderPinnedTabs,
    canMergeTerminalSplit,
    openLocal,
    closeTab,
    connectProfileById: actions.connectProfileById,
    editProfile: actions.editProfile,
    profileMenuItems,
    openProfileForm,
  }))
  bindTreeActions(Object.freeze({ connectProfile, profileMenuItems, groupMenuItems }))
  bindSftpActions(Object.freeze({ sftpRefresh, sftpEntryMenuItems }))
  bindSessionActions(Object.freeze({ connectActive }))
}
