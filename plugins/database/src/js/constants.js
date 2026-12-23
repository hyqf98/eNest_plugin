/**
 * constants.js — 全插件共享的常量 / 枚举 / 标签表
 * 只放无行为的纯数据；需要计算的派生值放在各自模块里。
 */

/** 容量上限（会话数 / 每会话编辑器数 / 单文档 SQL 字节数 / 历史条数） */
export const LIMITS = {
  sessions: 50,
  editorsPerSession: 20,
  sqlBytes: 1024 * 1024,
  history: 500
}

/** 连接环境 → 中文名（含 production / default 两个仅做展示的兜底项） */
export const ENV_LABEL = { dev: '开发', staging: '预发', prod: '生产', production: '生产', test: '测试', default: '其它连接' }

/** 连接表单「环境」下拉的可选项（可保存的 env 值，与 ENV_LABEL 不同：不含 production / default） */
export const CONNECTION_ENV_OPTIONS = { dev: '开发', staging: '预发', prod: '生产', test: '测试' }

/** 左侧连接树的分组顺序：收藏 → 开发 → 预发 → 生产 → 测试 → 其它；未列出的 env 按名称排在最后 */
export const CONNECTION_GROUP_ORDER = ['favorite', 'dev', 'staging', 'prod', 'production', 'test', 'default']

/** 可作为对象打开（数据 / DDL）的树节点类型 */
export const OBJECT_TYPES = new Set(['table', 'view', 'materialized_view', 'procedure', 'function', 'trigger', 'event', 'measurement', 'supertable', 'collection', 'key', 'other'])

/** 树节点类型 → 右侧灰字类型标签（database / schema / group 由行结构自解释，留空） */
export const NODE_LABEL = { database: '数据库', schema: '模式', group: '', table: '表', view: '视图', materialized_view: '物化视图', procedure: '过程', function: '函数', trigger: '触发器', event: '事件', measurement: '时序数据', supertable: '超级表', collection: '集合', key: '键', column: '字段', other: '对象' }

/** 设置页分区（id 与页面 section 的 id 一致，左栏目录与顶部分区索引共用） */
export const DATABASE_SETTINGS_SECTIONS = [
  ['settings-appearance', '外观'],
  ['settings-editor', '编辑器与查询'],
  ['settings-layout', '布局与数据'],
  ['settings-drivers', '数据库驱动'],
  ['settings-shortcuts', '快捷键'],
  ['settings-ai', 'AI 助手'],
  ['settings-completion', 'SQL 补全']
]

/** 右竖条工具窗口：顺序即竖条顺序，icon 取 icons.js 的 ICON 键名 */
export const RIGHT_TOOLS = {
  changes: { label: '变更', icon: 'compare' },
  ddl: { label: 'DDL', icon: 'table' },
  docs: { label: '代码提示', icon: 'function' },
  resources: { label: '资源中心', icon: 'resources' },
  library: { label: '文档与历史', icon: 'documents' },
  ai: { label: 'AI 助手', icon: 'console' }
}

/** 工作区 Tab kind → 图标名（Tab 条与左栏「会话」面板共用） */
export const TAB_KIND_ICON = { home: 'home', query: 'console', object: 'table', structure: 'table', compare: 'compare', settings: 'settings', history: 'history', documents: 'documents', connection: 'edit', import: 'documents', sync: 'swap', assistant: 'sparkles', drivers: 'resources' }

/** 结果网格变更项状态 → 中文名（右窗口「变更」列表） */
export const CHANGE_STATUS_LABEL = { dirty: '已修改', inserted: '新增', deleted: '删除', failed: '失败', clean: '干净' }

/** 数据比较结果状态 → 中文名 */
export const COMPARE_STATUS_LABEL = { equal: '相同', different: '修改', 'left-only': '仅左侧', 'right-only': '仅右侧', ambiguous: '键不唯一' }

/** 资源中心分类 → 标签 */
export const INSPECT_TABS = { client: '本插件连接池', sessions: '服务器会话', queries: '运行中查询', resources: '资源指标', locks: '锁与阻塞', jobs: '后台任务' }

/** 资源中心：按分类提取关键指标（中英文列名包含匹配），匹配不到回退带 unit 的数值列 */
export const OBSERVE_KPI_PLANS = {
  client: [{ label: '连接总数', match: ['total', 'count', 'pool', 'size', '总数'] }, { label: '活跃', match: ['active', 'busy', 'used', '活跃'] }, { label: '空闲', match: ['idle', 'free', '空闲'] }, { label: '等待中', match: ['wait', 'pending', 'queue', '等待'] }],
  sessions: [{ label: '会话总数', match: ['total', 'count', '总数'] }, { label: '活跃', match: ['active', 'running', '活跃'] }, { label: '睡眠', match: ['sleep', '睡眠'] }],
  queries: [{ label: '运行中', match: ['count', 'total', '运行'] }, { label: '最长耗时', match: ['time', 'duration', '耗时'] }],
  locks: [{ label: '等待锁', match: ['wait', '等待'] }, { label: '持有锁', match: ['hold', 'grant', '持有'] }],
  jobs: [{ label: '进行中', match: ['running', 'active', '进行'] }, { label: '排队', match: ['wait', 'pending', 'queue', '排队'] }]
}

/** 资源中心表格：状态列徽章色调（正则 → tone-* 类名后缀） */
export const OBSERVE_STATE_TONES = [
  [/run|active|执行|运行|进行|grant/i, 'run'],
  [/sleep|idle|空闲|睡眠/i, 'idle'],
  [/wait|pend|等待|阻塞|block|lock/i, 'wait'],
  [/error|fail|dead|abort|取消|失败|kill/i, 'bad']
]

/** 服务器筛选：操作符 → 中文名（顺序即下拉顺序） */
export const FILTER_OPERATORS = { eq: '等于', ne: '不等于', gt: '大于', gte: '大于等于', lt: '小于', lte: '小于等于', contains: '包含文本', in: '属于列表', 'is-null': '为空', 'not-null': '不为空' }

/** AI 助手思考程度档位（undefined = 网关默认） */
export const REASONING_EFFORTS = [
  { id: undefined, name: '默认', hint: '由模型决定' },
  { id: 'low', name: '低', hint: '更快，适合简单查询' },
  { id: 'medium', name: '中', hint: '平衡速度与质量' },
  { id: 'high', name: '高', hint: '更慢，适合复杂分析' }
]

/** 快捷键设置页：作用域 → 中文名 */
export const SHORTCUT_SCOPE_LABEL = { editor: '查询编辑器', query: '查询标签', grid: '结果表格', workbench: '工作台' }
export const SHORTCUT_GROUPS = ['查询', '编辑器', '结果', '工作台']
