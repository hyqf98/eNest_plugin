# 数据库插件后端

`index.ts` 是 Electron utility process 的后端入口，构建输出为插件 `dist/backend/index.cjs`。工作台维护连接、SQL 脚本执行、事务、CSV、比较及补全流程，不导入宿主运行时或静态驱动。

`package.json.enestBackend` 声明工作台入口和内置驱动。MySQL、PostgreSQL、Redis、MongoDB、TDengine 和 SQLite 各为独立扩展，源码位于 `extensions/database/`，分别打包自己的生产依赖。构建工作台或在插件目录运行 `npm run backend` 时，仅 MySQL 随插件放入 `dist/backend/bundled-extensions/`，不联网下载也可使用，无须导入 ZIP。修改内置驱动或共享工作台扩展源码后，运行 `npm run backend` 并重载开发插件。内置驱动直接验证插件包中的清单与文件，不复制到用户扩展目录；加载驱动代码和 MySQL 客户端发生在首次连接或连接检测时，列出驱动或打开设置不会执行驱动模块。

独立 MySQL ZIP 仍可显式安装并经确认覆盖内置版本。覆盖版停用时不会静默回落；卸载覆盖版后恢复内置版本。`dbService.ts` 为每个活动连接保留租约，连接及扩展视图未关闭期间不能切换同一驱动的版本。驱动缺失不会删除连接记录。

SQL 关键字与函数声明由编辑器 Worker 使用。清单顶层声明 `completion: true` 的驱动还可提供 `complete(input, catalog)`；工作台在连接可用时通过同一隔离只读元数据会话读取候选，与 Worker 结果合并。

SQL 执行边界的唯一源码是本插件 `backend/sqlScript.ts`；本地 `scripts/generate-execution-parser.mjs` 生成前端 `src/js/executionParser.js`，使用本插件声明的 TypeScript 开发依赖，不读取宿主目录。在数据库插件目录运行 `npm run parser:generate` 或只读 `npm run parser:check`。本插件 Vite 配置在 dev 启动和构建解析配置时自动生成，仓库通用 build 及默认 pack 也复用该配置；内容不变时不重写文件。直接打包已有 dist 的 `--no-build` 不生成源码。详见 [SQL 脚本执行边界](SQL_SCRIPT_EXECUTION.md)。

`contracts/`、连接与事务策略、权限动作路由、密码/文件能力组合和会话活动租约均在插件内。`facade.ts` 只通过通用 `host.request` 申请 `secret.resolve`、`files.resolve/pick/save`、`permission.authorize` 和 `activity.acquire/release`；宿主不携带 `db.*` 分发器或数据库 DTO。用户选择的文件路径只在可信本机后端解析，不接受 renderer 自带的 `filePath/sqlitePath/options.file`。SQLite 使用支持 `DatabaseSync.setAuthorizer` 的宿主运行时，每个连接在已登记的独立子进程中运行。取消或超时会结束并关闭该连接；重连前不能继续原事务或访问原内存库，不影响其他连接。

前端 `src/js/backend-api.mjs` 创建插件私有的 `api.db` 兼容对象，不修改冻结的 `window.enest`，实际通道为标准 `backend.call`。原生授权/选择器等待不消耗 SQL 执行时限；取消/关闭直接使用 250ms deadline，避免同步驱动阻塞时卡在授权预检。达到 deadline 由通用 `backend.stop` 终止并等待进程退出，后续需重连。`init` 必须匹配插件 id、generation、wcId 和协议版本；关闭时先停止连接，再退出进程。一个连接活动租约覆盖其整个事务期间，关闭后释放；迟到的旧连接响应不会释放新连接租约。

数据库 MCP 注册不依赖工作台页面是否打开。MCP 只使用可用的内置或已安装驱动、已有授权和有效文件句柄，不能弹出安装、授权或文件选择界面。
