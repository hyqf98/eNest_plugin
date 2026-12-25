# 素描本主题设计说明

主题 id：`com.github.eNest.sketchbook / sketchbook`。本文只记录这套外观的设计决策与实现边界，契约细节以 [主题包规范](../../docs/developer/themes.md) 与 [工作区协议](../../docs/developer/home.md) 为准。

## 纸面和桌面

宿主用 `plugin.json` 的浅深模式解析背景、纸张、墨色和强调色。四套桌面共用稳定的色板标识，渐变在当前 `--bg` 和 `--surface-2` 上混入少量色彩。修改色板时，同步清单里的色样和 `lib/palettes.js` 中的受限页面预览。色板仅使用宿主允许的绘制函数。

| 色板 | 标识 | 色调 |
| --- | --- | --- |
| 暖沙日光 | `warmSand` | 麦色和草木绿 |
| 晨雾中性 | `morningMist` | 灰绿和暖灰 |
| 陶土纸感 | `terracotta` | 陶红和赭石 |
| 冷雾青灰 | `coolMist` | 水蓝和湖青 |

## 首页和详情

首页左侧放书签、分类和设置入口，右侧固定搜索栏，正文独立滚动。主推荐用水彩山景，其余推荐和分类卡片共享图标、详情和打开动作。窄窗口把书签移到搜索栏下方。类别按实际目录生成，已安装视图在本地筛选。

宿主返回启动目录和不透明句柄。主题按名称、别名和说明匹配建议，缓存仅在当前运行代次和目录修订内有效。详情用原生对话框隔开底下的列表，截图和说明并排，窄屏依次排列。关闭后恢复卡片焦点和列表位置。

## 设置页

宿主导航中以主题名标识自绘页。切到其它标签后，宿主卸载隔离页面。页面通过 `window.enestSettings` 取得当前快照和字段句柄。自绘页使用书签分组和独立滚动的纸页，窄窗口改用横排书签。嵌入模式直接透出宿主桌面，独立预览使用对应纸色。

颜色和键盘输入的草稿通过「应用」或回车提交，滑杆在拖动结束时提交。收到新快照后按字段恢复焦点，清理已失效的草稿。字体和本地媒体选择交给宿主的「主题」分区。

### 握手顺序（踩过的坑）

宿主 8 秒内收不到 `ready()` 就判定主题设置不可用、回退系统设置。所以：

1. 拿到桥之后**立刻 `ready()`**，前面不能有任何可能抛错的准备；
2. 再订阅 `onState`、取首帧 `getState()`；
3. 订阅与首帧各自 try/catch，渲染失败只在页面内显示错误。

之前把 `ready()` 放在取快照之后，任何一步异常都会拖死握手 —— 表现就是设置页顶部出现「主题设置暂不可用」。

## 零构建约束（重要）

主题工作区在**开发态源码加载**时由宿主直接从磁盘读取并注入 `script-src 'self'` 的 CSP（见 `src/main/home/homeSessionPolicy.ts`：loopback 例外只对内置首页开放）。因此：

- 工作区必须是**浏览器可直接执行的纯 ESM**，不能有 JSX / TS / 打包语法；
- CSS 用 `<link>` 引入，不能写 `import './x.css'`（Vite 语法，原生浏览器按 MIME 拒绝），也不能用 `@import` 跨目录；
- DOM 用 `lib/dom.js` 的 `h()` 构造，避免模板字符串注入；
- 共享纸面层（`lib/paper.css`、`lib/paper-ui.css`、`lib/dom.js`、`lib/icons.js`、`lib/sketchPrimitives.js`）放在 `lib/`，不放在 `src/`：`settingsPage` 的 `enest-settings` 协议**拒绝 `src/` 目录**（见 `chromeAssetPath`），而工作区遵循独立的包内资源规则。

样式台与浏览器演示从 `plugin.json` 动态导入本包主题声明。注意：Vite 会把 JSON 转成 ES 模块，所以**不能写 `with { type: 'json' }`** —— 那会让浏览器按严格 JSON 模块校验 MIME，而 dev 服务返回 `text/javascript`，整条 import 会被拒绝。

## 无障碍

按钮和书签保留可见焦点，搜索框通过外层轮廓反馈焦点。设置分组支持方向键、Home 和 End。低动效档和系统「减少动态效果」下停用持续漂移，隐藏预热时暂停背景动画。

## 结构

```text
plugin.json                 主题包（V2）+ homePages + settingsPage 声明
lib/                        跨页面共享的纸面层（paper.css / paper-ui.css）与零构建 DOM 工具
index.html + src/index/     主题样式台：便签、图标、通知、色板
homes/sketchbook.html       主题工作区入口
settings/preferences.html   自绘设置页（隔离沙箱，只用 enestSettings）
src/market/                 市场工作区：controller（握手 / 路由 / 动作）+ SketchMarket（UI）+ market.css
src/quick/                  Quick 呈现页
src/shared/                 applyAppearance（快照 → CSS 变量）、previewTheme（声明预览）
public/assets/market/       icon.svg、README.md、CHANGELOG.md、screenshots
```

## 实现边界

- 首页是隔离页面，只拿到 `enestWorkspace`；设置入口走 `openSettings` 动作，不读 `shellApi`。
- 设置页只有 `enestSettings`：白名单字段句柄与原生分组入口，拿不到普通插件桥、任意网络或文件能力。
- 纸面、桌面纹理与漂移都在本页自绘：首页视图默认不透明，不能依赖壳层背景透出。
- 壳层背景使用宿主内置光效（`none` / `aurora` / `ripple` / `fold` / `orbit`）；插件不能注入 shader 或任意 CSS。
- 市场卡片的图标与截图只接受 `enest-home://catalog/<id>/...` 槽位；README 走受控 fetch，渲染为纯文本。
- 演示数据与预览钩子只在 `import.meta.env.DEV` 下动态引入。

## 本地验证

```bash
cd eNest_plugin
node scripts/validate-manifests.mjs
node scripts/build-plugin.mjs sketchbook
node scripts/pack-plugin.mjs sketchbook
# 单页调样式（浏览器直开，mock 数据）
cd plugins/sketchbook && npx vite --host 127.0.0.1 --port 5210
#   http://127.0.0.1:5210/homes/sketchbook.html      市场工作区
#   http://127.0.0.1:5210/settings/preferences.html 自绘设置页（预览桥）
#   http://127.0.0.1:5210/index.html                 主题样式台
```
