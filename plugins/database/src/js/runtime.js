/** Shared orchestration state. No DOM queries, host calls or UI imports at module evaluation. */
import { state } from './store.js'

export const DOM_SELECTORS = {
  app: '#app', side: '#side', topMore: '#top-more', primaryAction: '#ide-primary-action',
  editorHost: '#editor-host', results: '#results', bottom: '#ide-bottom', bottomHead: '#ide-bottom-head',
  resizerBottom: '#resizer-bottom', resizerRight: '#resizer-right', rightPanel: '#right-panel',
  rightHead: '#ide-right-head', rightBody: '#ide-right-body', railRight: '#ide-rail-right',
  statusbar: '#ide-statusbar', editorArea: '#ide-editor-area',
  modalRoot: '#modal-root', toastLocal: '#local-toast'
}

export const rt = {
  // boot binds these after React has committed the shell.
  dom: Object.fromEntries(Object.keys(DOM_SELECTORS).map(key => [key, null])),
  editor: null,
  grid: null,
  side: null,
  statusBar: null,
  workbench: null,
  rightMode: ['changes', 'ddl', 'docs', 'resources', 'library', 'ai'].includes(state.ui.rightTool) ? state.ui.rightTool : 'changes',
  displayedResult: null,
  displayedResultData: null,
  bottomView: 'results',
  aiPanelDetached: null,
  ddlState: null,
  driverLoadRevision: 0,
  connectingConsoles: new Map(),
  consoleGenerations: new Map(),
  warmingCatalogs: new Map(),
  transactionWrites: new Map(),
  completionContexts: new Map(),
  connectionConfigRevisions: new Map(),
  // app/wire.js installs the complete callback contract before any component is created.
  ui: {}
}
