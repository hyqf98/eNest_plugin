/**
 * completion.ts — SQL 补全聚合导出：catalog 缓存 / 上下文解析 / 候选生成（Spec DB-E）
 * 职责：解析 { sql, cursor } 的光标上下文，结合 CompletionCatalog 产出 CompletionResponse。
 *      Catalog 缓存 TTL 60s，key = sessionKey + database + schema。
 * 增强（IDEA DataGrip 式）：
 *   - CTE（WITH x AS (...)）与派生表（FROM (SELECT...) t）虚拟表：列从内层 SELECT 推导
 *   - INSERT INTO t (…) 建议尚未列出的列；UPDATE … SET 建议未赋值列
 *   - JOIN ON 同名列 / 后缀关联（user_id↔id）/ FK 元数据（driver 提供时）的完整条件建议
 *   - 子序列模糊匹配（精确 > 前缀 > 子序列），matchRanges 供前端高亮
 * 被 dbSessionManager.dbCompletion 调用；catalog 由各 driver 提供。
 * 方言专用词库由已安装驱动或目录元数据提供。
 */
export {
  catalogCacheKey,
  setCatalog,
  getCatalog,
  invalidateCatalog,
  isDdlSql,
  isWriteSql
} from './completion/catalog'
export {
  neutralize,
  identifierAtCursor,
  extractTableAliases,
  currentStatement,
  detectContext,
  type TableAliasInfo,
  type CompletionContext
} from './completion/context'
export {
  parseVirtualTables,
  type VirtualColumn,
  type VirtualTable
} from './completion/virtual'
export { buildCompletion, type CompletionBuildContext } from './completion/engine'
export { fuzzyMatch } from './completion/rank'
