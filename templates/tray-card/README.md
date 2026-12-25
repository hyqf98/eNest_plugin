# 托盘贡献模板

插件往 eNest 托盘放菜单项和卡片的起点。

## 怎么用

把 `public/assets/vendor/your-plugin/` 整个目录拷进插件的 `public/assets/vendor/` 下，并把 `your-plugin` 改成插件名。把下面的清单片段和处理器合并进自己的 `plugin.json` 与入口脚本。

卡片页面只能放在 `public/assets/vendor/<插件名>/` 下：插件仓规定 `public/` 里只能有 `assets/`，`assets/` 里只能有 `market/` 和 `vendor/`。这里的文件不经打包、原样进安装包。

## 清单

```json
{
  "features": [
    {
      "code": "tray.card.sample",
      "title": "托盘卡片",
      "activation": { "type": "command" }
    },
    {
      "code": "tray.menu.sample",
      "title": "托盘菜单项",
      "activation": { "type": "command" }
    }
  ],
  "contributes": {
    "trayMenu": [
      { "id": "sample", "label": "菜单项名称", "labels": { "en-US": "Menu item" }, "toggle": true, "code": "tray.menu.sample" }
    ],
    "trayCards": [
      { "id": "sample", "title": "卡片标题", "titles": { "en-US": "Card title" }, "file": "assets/vendor/your-plugin/card.html", "code": "tray.card.sample" }
    ]
  }
}
```

`code` 都必须指向 `features` 里 `activation.type` 为 `command` 的功能。`toggle` 为真的菜单项点击后自动翻转勾选。

## 插件页面里

在渲染界面之前登记，不要等到进入插件时才登记。

```js
// 命令处理器。宿主为取卡片内容唤起插件时，原因是 launcher；
// 处理器只按功能码分发，不要拿原因当守门条件，否则托盘唤起会被拒。
await enest.launch.registerHandlers({
  command: async ({ code }) => {
    if (code === 'tray.menu.sample') {
      // 做这件事要做的事；需要记住勾选状态时用 enest.settings
      return { type: 'done' }
    }
    if (code === 'tray.card.sample') {
      // 宿主唤起插件只是为了让它跑起来；卡片内容经下面的 onCardQuery 回传，这里不用算。
      return { type: 'done' }
    }
    throw new Error('不支持的功能')
  }
})

// 宿主请本插件提供某张卡片的内容；算好后用同一个 reqId 回传。
enest.tray.onCardQuery(async ({ reqId, cardId }) => {
  const data = await readSomethingFor(cardId)
  await enest.tray.respondCard(reqId, data)
})

// 可选：运行时改自己菜单项的文字或勾选。
await enest.tray.setMenuState('sample', { label: '已暂停', checked: true })
```

卡片里的「打开插件主界面」由宿主完成，用的是卡片声明里的 `code`，插件不用自己打开界面。

## 卡片页面里

`card.html` 与 `card.js` 是机制部分，一般只需要改 `render`。四条规则：

1. 内容画完后调 `tray.setHeight(高度)`，否则卡片停在占位高度。
2. 不能联网、不能用 `fetch`、不能内联脚本。数据只能从 `tray.onData` 来。
3. 页面是原样拷贝的，不经过打包：只能写原生 HTML 和 JS，用不了 React、`@enest/plugin-kit` 和插件自己的界面组件。
4. 要打开插件主界面用 `tray.open({ code })`，宿主会收起面板。

主题颜色由宿主下发到根元素上，变量名和插件主界面、宿主一致：`--text`、`--text-2`、`--text-3`、`--accent`、`--ok`、`--warning`、`--danger`、`--border`、`--border-strong`，随明暗模式切换。`applyTheme` 负责写入，样式表里直接 `var(--text)` 用，并给一份兜底值让握手前的片刻也有颜色。卡片的底色、边框和圆角由宿主画，页面保持透明。

## 限制

1. 每个插件最多 8 个菜单项、4 张卡片。
2. 一次回传的卡片内容不超过 256 KB，宿主等 2.5 秒。别在回传前做慢的事。
3. 卡片页面只能读自己所在目录及以下的文件。
4. 单张卡片最高 420 像素，超过后在卡片内部滚动。
