// 托盘卡片页面的脚本模板。一般只需要替换 render，其余是机制，不要改动。
(() => {
  'use strict'
  const tray = window.enestTray
  const root = document.getElementById('root')

  // 把宿主送来的数据画出来。换成你自己的结构；画完后必须报高度。
  function render(data) {
    root.replaceChildren()
    if (data === null || data === undefined) {
      root.className = 'empty'
      root.textContent = '暂时没有内容'
    } else {
      root.className = ''
      // 示例：把数据当成一段文字显示。真实卡片在这里画列表、图表或任何内容。
      const body = document.createElement('div')
      body.textContent = typeof data === 'string' ? data : JSON.stringify(data)
      root.append(body)
    }
    // 内容变化后报高度：宿主据此调整卡片在面板里占的高度，上限由宿主决定。
    reportHeight()
  }

  // 量出页面自然高度并上报。字体加载、折叠展开、异步渲染之后都要再调一次。
  function reportHeight() {
    tray.setHeight(Math.ceil(document.body.getBoundingClientRect().height))
  }

  // 卡片里的按钮要打开插件主界面时调用；code 必须是清单 features 里声明过的命令功能码。
  // 不传 code 时用卡片声明里的 code。
  function openMain(code) {
    void tray.open(code ? { code } : undefined)
  }

  // 套用主题：宿主推来的变量名就是主题令牌名（--text、--accent 等），原样写到根元素上，
  // 样式表里直接用 var(--text)。握手前还没收到主题，样式表里的兜底值先顶着。
  function applyTheme(theme) {
    if (!theme) return
    document.documentElement.dataset.enestTheme = theme.mode
    for (const [name, value] of Object.entries(theme.tokens ?? {})) {
      if (typeof value === 'string') document.documentElement.style.setProperty(name, value)
    }
  }

  applyTheme(tray.theme())
  tray.onTheme(applyTheme)

  // 面板每次打开宿主都会请插件重新提供内容；数据到达时 render 被调用。
  // 加载中的占位由宿主负责，这里不用画。
  tray.onData((_reqId, data) => render(data))

  // 握手：告诉宿主桥已就绪。必须在监听都注册完之后调用。
  tray.ready()
})()
