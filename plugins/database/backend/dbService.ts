/**
 * dbService — utility process only; no Electron main APIs.
 * 数据库会话 / 查询 / 补全 / applyChanges / 导入插件服务（聚合导出）。
 * 业务配置保存在插件 KV；插件 facade 通过宿主通用能力解析选中文件与私有密钥。
 * Only facade-validated input reaches the drivers; the shell has no database dispatcher.
 */
export type { DbSession } from './dbSessionCore'
export { requireSession } from './dbSessionCore'
export {
  dbTest,
  dbOpen,
  dbClose,
  dbListSessions,
  dbTransaction,
  dbExecute,
  dbExplain,
  dbCancel,
  dbCompletion,
  releaseDbSessions
} from './dbQuery'
export {
  dbScanKeys,
  dbObjectsList,
  dbObjectDetails,
  dbSchemaTree,
  dbSchemaDescribe,
  dbSchemaDdl,
  dbDialectsList,
  dbReleaseView,
  dbInvokeView
} from './dbSchema'
export { dbApplyChanges, dbImportPreview, dbImportRun } from './dbChanges'
