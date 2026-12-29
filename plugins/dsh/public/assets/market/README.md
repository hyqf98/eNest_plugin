# DSH 驾驶舱（com.github.eNest.dsh）

[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 的 eNest 插件封装。小窗快速对话，大桌面嵌入真实 DSH Web UI，独立管理中心负责内核、Profiles 和运行维护。

## 托盘任务

打开 eNest 托盘，DSH 卡片会显示工作区、快速对话和子任务的运行总数，最多列出 4 条。工作区显示最近提问时间，快速对话显示运行时长和当前阶段。展开托盘期间，每次读取完成 5 秒后刷新。点击卡片可回到驾驶舱。

卡片读取由当前插件启动的内核。工作区暂时无法连接时，卡片会单独提示，快速对话仍可查看。查看卡片本身无需启动内核。

## 进入管理中心

在驾驶舱或完全体工具栏点击设置图标，在 eNest「设置 → DSH 驾驶舱」打开管理入口，或在启动器输入 `dsh管理`、`dsh设置`、`dsh内核`。管理入口不会自动启动 DSH。

- **运行**：分别启动、停止或重启 Web 和 SDK。启动失败后仍可重启。端口自动分配，也可设置首选端口；占用时自动换口，不终止占用该端口的其它程序。
- **内核版本**：查看本地内核与可下载版本，下载后保留多个版本，切换到已安装版本。一键升级先停止进程并备份，再下载、校验和激活；入口健康检查失败会回滚。切换完成后由用户手动启动。
- **Profiles**：从出厂模板创建，编辑 bundles 有序栈、`cordis.patch.yml` 和环境变量。分别选择 Web 和 SDK 使用的兼容 Profile；保存或切换会停止进程，下次启动生效。
- **维护与诊断**：创建和恢复本地备份，查看真实进程日志、内核和数据目录；提供保留会话的配置重置，以及单独确认的完整环境重置。

关闭插件时，插件后端取消未完成的启动、下载和重试，停止自己的 DSH 子进程；宿主等待后端及已登记子进程退出，并在超时后兜底回收。切换到别的插件不等于关闭，运行任务和子进程持有活动租约，不会因此被休眠中断。

## Profile 与环境同步

DSH 原生 Profile 是组合配置，不等于独立的运行目录：

```text
DSH_HOME/profiles/<name>/
  package.json              # dsh.profile.bundles / dependencies
  cordis.patch.yml          # 原生配置补丁
  .enest-environment.json    # eNest 管理的子进程环境覆盖
```

Web 与 SDK 使用不同组合模板，管理中心按兼容性限制选择，避免把 Web 应用当作 SDK 运行。

**一键同步环境**把源 Profile 的 API Key、代理等受支持环境变量复制给目标 Profile，保留目标的 bundles、补丁和依赖，不会因为 Web 向 SDK 同步而破坏运行方式。覆盖前自动备份目标，并停止相关进程；再次启动后使用新配置。

受支持环境变量包括 DeepSeek / OpenAI / Anthropic API Key、`DEEPSEEK_BASE_URL`、HTTP(S)/ALL/NO_PROXY 及小写代理别名、`DSH_TELEMETRY_DISABLED`。其它提供者配置通过 DSH Models 或原生补丁管理。禁止覆盖 `PATH`、`NODE_OPTIONS`、`DSH_HOME`、Electron 等宿主启动参数。

环境覆盖只传给该 Profile 的子进程，不修改系统环境变量。DSH 不会原生读取 `profiles/<name>/.env`，因此不要把 eNest 的环境文件当作原生 DSH 文件。密钥在编辑器中默认遮罩，但本机环境文件和备份包含明文凭据，请妥善保护。

## 备份与清理边界

eNest 为 DSH 分配独立的插件数据目录。管理中心显示实际路径。旧版用户可以在「备份恢复」中核对来源，将旧配置、会话和备份复制为本机备份，再选择要恢复的内容。原目录保留，旧内核需在「内核版本」重新安装。

- 删除配置方案时，同时删除该方案的自动快照。手动备份、整机备份和共用会话会保留。请先停止正在使用该方案的进程，并选择其他启动方案。
- 卸载某个内核版本时，只停止使用该版本的进程并删除该版本的安装文件。其他版本、配置方案和会话会保留。
- 清空插件数据或卸载整个插件时，eNest 会清理插件私有目录中的内核、配置、会话和全部备份。系统安装的 DSH、系统主目录和旧版来源目录会保留。
- **重置配置**：先备份，清除 Profiles、主目录补丁、托管凭据、`.env` 和运行选择，保留会话、存储和日志。
- **重置全部环境**：先备份，再清理隔离的 DSH_HOME，包含会话。必须输入 `RESET HOME` 确认。
- 两种重置均保留已下载内核与备份，失败或误操作可从维护页恢复。
- 全量备份排除 `node_modules`，含 API 凭据，仅保存在本机。恢复前必须等待进程真正退出。

## 按需安装运行时与在线升级

DSH 的本机后端负责安装内核、维护配置和读取会话。在线安装需要带 npm 的 Node.js。管理中心从 npm 读取版本列表，使用独立的临时目录安装和校验所选版本，完成后清理下载缓存。

「仅下载」保留当前版本。选择「备份并升级」时，插件会先停止服务、备份已有数据，再安装并检查内核。升级失败时会尝试恢复之前的版本选择。

## 开发

在插件仓库根目录使用已有依赖：

```bash
npm run dev --workspace dsh
node scripts/build-plugin.mjs dsh
node scripts/pack-plugin.mjs dsh
npm run pack:runtime --workspace dsh
```

运行时版本固定在插件自己的 `plugins/dsh/scripts/runtime-contract.mjs` 的 `DSH_VERSION`。`package.json` 通过 `enestBuild.entry` 声明插件构建扩展；常规构建默认不安装或嵌入内核，显式传入 `--runtime` 才复用或安装对应本机平台的缓存。CI 平台矩阵调用 `plugins/dsh/scripts/pack-runtime.mjs`，显式构建 `dist/runtime/` 并输出带 SHA-256 边车的热更新 tgz 资产。需要本地捆绑内核调试时，用 `node scripts/build-plugin.mjs dsh --runtime`。

包含原生模块的运行时必须在目标平台构建和打包；跨平台投影不生成 DSH 内核资产。指定平台的分发若携带 `runtime/`，附件 `package.json` 必须显式声明并匹配 `platform`、`arch`，校验不会用当前机器的平台补写或猜测。已有 `runtime/` 的非投影分发在打包时可附带生成内核资产，但不会自动安装内核；没有 `runtime/` 的常规插件包不需要它。

插件后端源码和私有协议位于 `backend/`，更改后重新构建并关闭、重开插件实例；插件前端开发可使用 Vite 热更新。只有壳的通用后端协议或预加载能力变更才需要重启 eNest 开发进程。

迁移专项和后端类型检查可在插件仓库根目录显式运行：

```bash
npm run typecheck:backend --workspace dsh
npm run test:backend:migration --workspace dsh
```

专项使用临时目录和本地模拟运行时，不访问现有 DSH 配置或在线模型服务；旧测试仅归档于 `backend/tests/legacy/`，不包含在该命令中。

## 界面预览

![DSH 管理中心与服务状态](./screenshots/01-main.png)

现有截图展示驾驶舱，不代表本次管理中心的新布局。
