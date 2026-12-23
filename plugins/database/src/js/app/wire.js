/**
 * wire.js — 把 app 层的 UI 回调注入 rt.ui（依赖注入的汇合点）。
 * services 层只依赖 runtime.js，运行时通过 rt.ui.xxx 回到 app 层；
 * app 层各文件之间也只通过 rt.ui 互调，避免 render / handlers / dialogs 之间的循环 import。
 * boot() 在创建任何控件之前调用 wireUi()；本文件不 import boot.js，避免循环，保证后续所有回调都能解析。
 */
import { rt } from '@db/runtime.js'
import * as render from './render.js'
import * as renderBottom from './render-bottom.js'
import * as handlers from './handlers.js'
import * as dialogs from './dialogs.js'
import * as connectionForm from './connection-form.js'
import { openAssistantTask as openAssistantTaskInWorkbench } from '../ai/assistant-task.mjs'

/** 需要跨文件回调的 app 层函数名（与各模块中 rt.ui.xxx 的引用一一对应） */
const UI_NAMES = [
  // render.js
  'renderAll', 'renderEditorTabs', 'renderEditorValue', 'renderToolbar', 'renderPrimaryAction', 'renderRightPanel', 'renderRightRail', 'openRightTool', 'closeRightTool', 'openDdlTool', 'toggleRightPanel', 'syncDockFromGrid', 'applySidebarCollapsed', 'setSidebarCollapsed', 'showLocalToast',
  // render-bottom.js
  'renderResultTabs', 'renderBottomHead', 'applyBottomVisibility', 'renderQuickResultBar', 'renderServerPager',
  // handlers.js
  'openChromeMenu', 'treeContext', 'editorTabContext', 'insertHistory', 'gridAction', 'newQueryDocument', 'openDocument', 'openSqlFile', 'activateTabContext', 'showDriverMarket', 'showDriverSettings', 'offerDriverMarket', 'importRedisConnection',
  'openAssistantTask',
  // dialogs.js
  'requestDialog', 'requestGroupDialog', 'confirmBatchChanges', 'showSqlPreview', 'openExportMenu', 'openImportWizard', 'openServerFilters',
  // connection-form.js
  'openConnectionForm',
]

export function wireUi() {
  const sources = {
    ...render,
    ...renderBottom,
    ...handlers,
    ...dialogs,
    ...connectionForm,
    openAssistantTask: (options = {}) => openAssistantTaskInWorkbench(rt.workbench, options)
  }
  const callbacks = Object.fromEntries(UI_NAMES.map(name => {
    if (typeof sources[name] !== 'function') throw new Error(`rt.ui.${name} 未找到实现`)
    return [name, sources[name]]
  }))
  Object.assign(rt.ui, callbacks)
}
