/** Exercise actual offline UI before photographing the rendered result. */
export async function runMarketScenario(page, id) {
  const fill = (selector, value) => page.locator(selector).fill(value)
  const click = selector => page.locator(selector).click()
  const wait = predicate => page.waitForFunction(predicate, undefined, { timeout: 4000 })
  // 部分菜单在触发器外层展开，统一从页面中按可见选项名称选择。
  const choose = async (trigger, name) => {
    await click(trigger)
    await page.getByRole('option', { name, exact: true }).click()
  }
  const checkMenuAction = async (menuName, actionName) => {
    await page.getByRole('button', { name: menuName, exact: true }).click()
    const action = page.getByRole('menuitem', { name: actionName, exact: true })
    await action.waitFor({ state: 'visible' })
    if (!await action.isEnabled()) throw new Error(`Menu action is disabled: ${menuName} / ${actionName}`)
    await action.press('Escape')
    await action.waitFor({ state: 'hidden' })
  }
  // 插件目录已切换为短名，case 标签保持 com.github.eNest.<短名> 全名形态
  const fullId = id.includes('.') ? id : `com.github.eNest.${id}`
  page.setDefaultTimeout(4000)
  switch (fullId) {
    case 'com.github.eNest.ai-canvas':
      await click('.ac-rail-btn[aria-label="添加节点"]')
      await fill('.ac-picker-search', '文本输入')
      await page.locator('.ac-picker-item-title', { hasText: /^文本输入$/ }).click()
      await fill('.react-flow__node textarea.ac-textarea', '提取旅行手记中的地点和出发时间。')
      await wait(() => document.querySelector('.react-flow__node textarea')?.value.includes('旅行手记'))
      return '搜索并添加文本输入节点，填写内容草稿'
    case 'com.github.eNest.ccswitch':
      await page.locator('.cc-navigation').getByRole('button', { name: 'Codex CLI', exact: true }).click()
      await wait(() => document.querySelector('#providers-body .provider-card'))
      await click('#btn-new-provider')
      await fill('#pf-name', '本机开发环境')
      await fill('#pf-baseurl', 'https://preview.invalid/v1')
      await fill('#pf-model', 'demo-model')
      await wait(() => document.querySelector('#drawer-provider:not([hidden]) #pf-model')?.value === 'demo-model')
      return '新建供应商草稿并填写演示端点和模型'
    case 'com.github.eNest.color-picker':
      await fill('#color-input', '#327D91')
      // 色样本身不带文字，HEX 值在数值区第一行。
      await wait(() => document.querySelector('.values .value code')?.textContent.toUpperCase().includes('#327D91'))
      await page.locator('.cp-ramp button').first().click()
      await wait(() => !document.querySelector('.values .value code')?.textContent.toUpperCase().includes('#327D91'))
      return '输入颜色并在同色系中选择另一种明度'
    case 'com.github.eNest.cron':
      await click('#mode-5')
      await fill('#expression', '30 9 * * 1-5')
      await click('#count-switch [data-count="5"]')
      await wait(() => document.querySelectorAll('.fire-table tbody .idx').length === 5 && document.querySelector('#expr-error')?.hidden)
      return '输入工作日上午九点半的规则，预览五次执行时间'
    case 'com.github.eNest.free-desktop':
      await click('#tab-canvas')
      await wait(() => document.querySelector('#panel-canvas:not([hidden]) #new'))
      await page.locator('#tab-canvas').press('ArrowLeft')
      await wait(() => document.querySelector('#tab-desktop[aria-selected=true]') && !document.querySelector('#panel-desktop').hidden)
      return '打开画布管理，再用方向键切回自由桌面'
    case 'com.github.eNest.image-gen':
      await fill('.ig-composer-textarea', '清晨的海岸栈道，远处是浅蓝色的雾和群山。')
      await click('.ig-stepper [aria-label="增加数量"]')
      await wait(() => document.querySelector('.ig-stepper-value')?.textContent === '2' && document.querySelector('.ig-composer-textarea')?.value.includes('栈道'))
      return '编辑生成提示词，设置两张输出并保留草稿'
    case 'com.github.eNest.media-browser':
      // 空状态同时有「本次关联」和「长期关联」两个按钮，按名字点临时关联那个。
      await page.getByRole('button', { name: '本次关联', exact: true }).click()
      await wait(() => document.querySelectorAll('.mb-grid .mb-card').length === 12)
      // 设置收在工具栏「更多操作」菜单里，网格密度是设置面板内的分段按钮。
      await click('[aria-label="更多操作"]')
      await page.getByRole('menuitem', { name: '设置', exact: true }).click()
      await click('[aria-label="网格密度"] button:nth-child(3)')
      await wait(() => document.querySelector('.mb-app')?.dataset.tileSize === 'large')
      await page.getByRole('button', { name: '关闭', exact: true }).first().click()
      await wait(() => !document.querySelector('[aria-label="网格密度"]'))
      await click('.mb-film-next')
      await wait(() => document.querySelector('.mb-film-caption span')?.textContent.includes('2 / 12'))
      // 关联后默认是胶片视图，多选一张要先切回网格。
      await page.getByRole('button', { name: '网格', exact: true }).click()
      await wait(() => document.querySelector('.mb-app')?.dataset.filmstrip === 'false')
      // macOS 的 Control + 单击会打开菜单。使用系统对应的多选键，验证实际选中状态。
      await page.locator('.mb-card').first().click({ modifiers: ['ControlOrMeta'] })
      await wait(() => document.querySelector('.mb-card[aria-selected=true]') && document.querySelector('.mb-toolbar')?.textContent.includes('已选 1'))
      return '载入十二张图片，切换大图密度、翻看胶片并选中一张'
    case 'com.github.eNest.net-kit':
      await fill('input[aria-label="请求网址"]', 'https://preview.invalid/routes/coast')
      await click('.nk-address button.pk-btn-primary')
      await wait(() => document.querySelector('.nk-response .nk-badge')?.textContent === '200' && document.querySelector('.nk-viewer')?.textContent.includes('coastal-route'))
      return '通过隔离接口读取分块响应并解析路线数据'
    case 'com.github.eNest.sketchbook':
      await fill('.sk-note-title', '沿海写生')
      await fill('.sk-note-body', '清晨出发，记得带上水彩和折叠凳。')
      await click('[aria-controls="sk-notice"]')
      await wait(() => document.querySelector('#sk-notice:not([hidden]) strong')?.textContent.includes('沿海写生'))
      return '编辑便签标题与正文并在主题中预览通知'
    case 'com.github.eNest.timestamp':
      await fill('#input', '1767225600')
      await wait(() => document.querySelector('#results')?.textContent.includes('1767225600000'))
      await click('.swap-button')
      await wait(() => document.querySelector('[aria-label="日期时间"]')?.value.includes('2026'))
      return '把秒级时间戳换成毫秒和日期'
    case 'com.github.eNest.translate':
      await fill('#input', 'You can see the entire bay from the summit.')
      await click('#translate')
      await wait(() => document.querySelector('#output')?.textContent.includes('从山顶可以看到整片海湾'))
      return '输入英文，解析隔离服务返回的中文译文'
    case 'com.github.eNest.tvbox':
      await click('.tb-rail-btn[aria-label="我的"]')
      await choose('.tb-library-page .pk-select-trigger', '观看历史')
      await wait(() => document.querySelectorAll('.tb-library-page[data-library="history"] .tb-card-name').length === 6)
      return '进入我的影视，切换到示例观看历史'
    case 'com.github.eNest.unit-convert':
      await click('[data-tab="temp"]')
      await page.locator('#uc-to-value').pressSequentially('212')
      await wait(() => Number(document.querySelector('#uc-from-value')?.value) === 100 && document.querySelector('#uc-to-value')?.value === '212')
      await fill('#uc-from-value', '25')
      await wait(() => Number(document.querySelector('#uc-to-value')?.value) === 77)
      await click('.uc-swap')
      await wait(() => Number(document.querySelector('#uc-from-value')?.value) === 77 && Number(document.querySelector('#uc-to-value')?.value) === 25)
      return '在右侧连续输入华氏 212 度，核对摄氏 100 度。再将摄氏 25 度换成华氏 77 度并交换单位。'
    case 'com.github.eNest.video-editor':
      await click('.ve-empty-actions button')
      await wait(() => document.querySelector('.ve-file-name')?.textContent === '风过山谷.webm' && document.querySelector('.ve-timeline'))
      await click('.ve-export-trigger')
      await wait(() => document.querySelector('.ve-export[role=region]'))
      await click('.ve-export [aria-label="关闭导出面板"]')
      await wait(() => !document.querySelector('.ve-export') && document.querySelector('.ve-timeline'))
      return '导入本地生成的无声短片，实际解码并打开导出设置后返回时间轴'
    case 'com.github.eNest.database': {
      // 首页是工作台概览，有连接时不再出现欢迎页的「新建连接」；入口在「连接与对象」导航里。
      await click('[data-shell-nav="connections"]')
      await page.locator('[data-new]').first().waitFor({ state: 'visible' })
      await page.locator('[data-new]').first().click()
      await page.locator('.db-connection-page [data-k=name]').waitFor({ state: 'visible' })
      await fill('.db-connection-page [data-k=name]', '订单库 · 演示')
      await fill('.db-connection-page [data-k=host]', 'orders.example.test')
      await fill('.db-connection-page [data-k=database]', 'orders')
      await fill('.db-connection-page [data-k=username]', 'reader')
      await click('.db-connection-page [data-k=readOnly]')
      await click('.db-connection-page [data-act=test]')
      await wait(() => document.querySelector('[data-el=form-hint]')?.dataset.state === 'success')
      return '填写只读连接草稿，展示离线连接回执'
    }
    case 'com.github.eNest.middleware':
      // 首页改为服务卡片：点「连接」后概览面板给出模拟节点和主题数，按钮变成「打开」。
      await page.locator('.mw-service[data-mw-id] [data-dash-action="connect"]').first().click()
      await wait(() => document.querySelector('.mw-service')?.dataset.state === 'connected' && document.querySelector('[data-dash-action="open"]'))
      return '连接订单事件，展示模拟节点与主题指标'
    case 'com.github.eNest.ssh':
      await wait(() => document.querySelectorAll('.sov-card:not([hidden])').length === 2)
      // 新建连接入口在「连接」导航里，侧栏平时收起。
      await click('.rail-btn[aria-label="连接"]')
      await page.locator('button[aria-label="新建连接"]').first().waitFor({ state: 'visible' })
      await click('button[aria-label="新建连接"]')
      await page.locator('#f-host').waitFor({ state: 'visible' })
      // 使用页面内的粘贴事件验证地址拆分，保留系统剪贴板内容。
      await page.locator('#f-host').evaluate(field => {
        const clipboardData = new DataTransfer()
        clipboardData.setData('text/plain', 'reader@dev.example.test:2222')
        field.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }))
      })
      await wait(() => document.querySelector('#f-host')?.value === 'dev.example.test' && document.querySelector('#f-username')?.value === 'reader' && document.querySelector('#f-port')?.value === '2222')
      await click('#btn-form-cancel')
      return '从连接导航打开新建连接，粘贴地址核对主机、用户名和端口'
    case 'com.github.eNest.remote-desktop':
      await page.getByRole('button', { name: '新建连接', exact: true }).first().click()
      await fill('#f-name', '设计工作站')
      await fill('#f-host', 'studio.example.test')
      await fill('#f-username', 'designer')
      return '查看远程桌面连接参数，保留未提交的示例草稿'
    case 'com.github.eNest.dsh':
      await wait(() => document.querySelector('.evt-assistant'))
      await click('.chat-filter')
      // 启动时自动打开最近的演示会话，此时输入框只读；先回到快速对话再填写草稿。
      await page.getByRole('button', { name: '回到当前', exact: true }).click()
      await wait(() => document.querySelector('#composer-input') && !document.querySelector('#composer-input').readOnly)
      await fill('#composer-input', '把这些任务按优先级整理成一份清单。')
      await page.getByRole('button', { name: '管理中心', exact: true }).click()
      await page.getByRole('tab', { name: '进程日志' }).click()
      await fill('[aria-label="搜索日志"]', '工作区')
      await click('.dsh-log-search button')
      await wait(() => document.querySelectorAll('.dsh-settings-log span').length === 1 && document.querySelector('.dsh-settings-log .is-issue')?.textContent.includes('WARN'))
      await page.getByRole('button', { name: '返回对话', exact: true }).click()
      await wait(() => document.querySelector('#composer-input')?.value.includes('按优先级'))
      return '筛选工作区异常日志，返回快速对话核对输入草稿'
    case 'com.github.eNest.wallpaper-wall':
      await wait(() => document.querySelector('.wh-feature-image')?.naturalWidth > 0)
      // 轮播按钮直接显示「上一张 / 下一张」，没有 aria-label。
      await page.locator('.wh-feature-dock').getByRole('button', { name: '下一张', exact: true }).click()
      await wait(() => document.querySelector('.wh-feature-title span')?.textContent.startsWith('2 /'))
      await page.locator('.wh-feature-dock').getByRole('button', { name: '上一张', exact: true }).click()
      await wait(() => document.querySelector('.wh-feature-title span')?.textContent.startsWith('1 /'))
      await click('.wh-feature-head [aria-label="本地库"]')
      await page.getByRole('button', { name: '选择目录', exact: true }).waitFor({ state: 'visible' })
      await click('.wh-rail-home')
      // 首页是全屏轮播，壁纸卡片和来源选择器在「发现」页，搜索一次后进入。
      await page.locator('.wh-feature-head').getByRole('button', { name: '搜索壁纸', exact: true }).click()
      await wait(() => document.querySelectorAll('.wh-card').length >= 3)
      await choose('.wh-source-picker', 'Bing 每日壁纸')
      await wait(() => document.querySelector('.wh-card-meta')?.textContent.includes('Bing 每日壁纸'))
      await choose('.wh-source-picker', 'Wallhaven')
      await wait(() => document.querySelector('.wh-card-meta')?.textContent.includes('Wallhaven') &&
        Array.from(document.querySelectorAll('.wh-card img')).filter(img => img.naturalWidth > 0).length >= 3)
      await click('.wh-rail-home')
      await wait(() => document.querySelector('.wh-pages')?.scrollTop === 0 && document.querySelector('.wh-feature-image')?.naturalWidth > 0)
      return '翻看热门壁纸，检查本地库的目录入口，在发现页切换来源后回到推荐页'
    case 'com.github.eNest.game-box':
      await fill('.gh-search input', '山')
      await page.locator('.gh-search input').press('Enter')
      await wait(() => document.querySelector('.gh-reset') && document.querySelectorAll('.gh-lib-card').length === 3)
      await click('.gh-reset')
      await wait(() => document.querySelectorAll('.gh-lib-card').length === 12)
      return '按名称搜索示例游戏，重置筛选并展示封面'
    case 'com.github.eNest.novel-house':
      await wait(() => document.querySelectorAll('.nh-card-hot').length === 12)
      await click('.nh-rail [aria-label="分类"]')
      await wait(() => document.querySelector('.nh-part-title')?.textContent.includes('山海书房') && document.querySelectorAll('.nh-grid .nh-card-title').length === 12)
      await click('.nh-rail [aria-label="书架"]')
      await choose('.nh-filter-picker .pk-select-trigger', '山海书房')
      await wait(() => document.querySelectorAll('.nh-card-hot').length === 12)
      return '浏览小说分类，回到书架后选择山海书房的推荐作品'
    case 'com.github.eNest.comic-house':
      await wait(() => document.querySelectorAll('.ch-card-hot').length === 12)
      await choose('.ch-filter-picker .pk-select-trigger', '排行 · 本周热门')
      await wait(() => document.querySelector('.ch-part-title')?.textContent.includes('本周热门'))
      await choose('.ch-filter-picker .pk-select-trigger', '画册精选')
      await wait(() => document.querySelectorAll('.ch-card-hot').length === 12)
      return '浏览隔离书架中的示例封面，切换热门分类后回到推荐页'
    case 'com.github.eNest.memes':
      await wait(() => Array.from(document.querySelectorAll('.mm-card-media img')).some(img => img.naturalWidth > 0))
      await fill('.mm-search-input', '好耶')
      await click('.mm-search-go')
      await wait(() => document.querySelectorAll('.mm-card').length === 1 && document.querySelector('.mm-card-media img')?.alt === '好耶')
      await click('.mm-search-clear')
      await wait(() => document.querySelectorAll('.mm-card').length > 1)
      return '搜索本地示例表情并清空筛选'
    case 'com.github.eNest.markdown':
      await click('.md-editor-pane .cm-content')
      await page.keyboard.insertText('# 山野旅行手记\n\n周六清晨从海边出发，沿着松林间的步道上山。\n\n## 行前准备\n\n- 带上轻便的雨衣和登山杖\n- 提前下载离线地图\n\n## 沿途记录\n\n山顶的云散开时，远处的港湾刚好亮了起来。')
      await wait(() => document.querySelectorAll('.md-outline-item').length === 3)
      // 大纲在侧栏里，侧栏默认收起，先展开再折叠标题。
      await click('.md-sidebar-fab')
      await page.locator('.md-outline-toggle button').waitFor({ state: 'visible' })
      await click('.md-outline-toggle button')
      await wait(() => document.querySelectorAll('.md-outline-item').length === 1)
      await click('.md-outline-toggle button')
      return '输入示例文稿，折叠并展开标题大纲'
    case 'com.github.eNest.mindmap':
      await click('.mm-search-trigger')
      await fill('.mm-search input', '日出')
      await wait(() => document.querySelector('.mm-search-count')?.textContent.includes('1 / 1'))
      await page.locator('.mm-search input').press('Escape')
      return '在旅行导图中搜索并定位主题'
    case 'com.github.eNest.pomodoro':
      await page.locator('.reuse-task').first().click()
      await wait(() => document.querySelector('#task')?.value === '整理阅读笔记')
      return '从历史记录复用专注任务，保留待开始状态'
    case 'com.github.eNest.gantt':
      await click('.gt-status-filter[data-status=done]')
      await wait(() => document.querySelector('.gt-status-filter[data-status=done]')?.getAttribute('aria-pressed') === 'true')
      await click('.gt-status-filter[data-status=done]')
      return '按完成状态筛选示例计划，再展示全部任务'
    case 'com.github.eNest.clipboard':
      await choose('.clip-query .pk-select-trigger', '文本')
      await click('.history-latest')
      await wait(() => document.querySelector('.clip-query .pk-select-value')?.textContent === '全部' && document.querySelector('#list .entry:first-child.active'))
      return '切换文本分类后回到最新记录'
    case 'com.github.eNest.chinese-calendar':
      await click('.cal .day[data-today]')
      await page.locator('.cal .day[data-selected]').press('ArrowRight')
      // 「今天」按钮不再带 today-btn 类名，按按钮名定位。
      await page.locator('.cal-nav').getByRole('button', { name: '今天', exact: true }).click()
      await wait(() => document.querySelector('.cal .day[data-selected][data-today]'))
      return '按方向键切换日期，再回到今天'
    case 'com.github.eNest.calculator':
      await fill('#expr', '(1280 + 720) * 0.85'); await page.locator('#expr').press('Enter')
      await fill('#expr', 'sqrt(144) * 32'); await page.locator('#expr').press('Enter')
      await fill('#expr', '256 * 1.25')
      await wait(() => document.querySelector('#result').textContent.includes('320'))
      return '输入三组算式，显示即时结果与计算历史'
    case 'com.github.eNest.codec':
      // 默认开启即时转换，输入后直接出结果；「执行」按钮只在关闭即时转换时才渲染。
      await fill('#input', 'eNest — 让常用工具回到工作流里。\nBuild once. Work anywhere.')
      await wait(() => document.querySelector('#output').value.length > 20)
      return '即时 Base64 编码并显示结果'
    case 'com.github.eNest.diff':
      await fill('#source', 'name: eNest\nversion: 1.0.0\nmode: shell\nplugins:\n  - calculator\n  - notes\n  - clipboard')
      await fill('#target', 'name: eNest\nversion: 1.1.0\nmode: quick\nplugins:\n  - calculator\n  - markdown\n  - clipboard\n  - screen-assistant')
      await wait(() => document.querySelector('#diff-view .diff-row.add') && document.querySelector('#diff-view .diff-row.del') && document.querySelector('#nav-next')?.disabled === false)
      await checkMenuAction('更多差异操作', '导出 patch')
      return '比较两个版本配置，显示行级与行内差异'
    case 'com.github.eNest.hash':
      await fill('#hash-input', 'eNest / local tools, thoughtful workflows')
      await wait(() => /[a-f0-9]{32}/.test(document.querySelector('#hash-list').textContent))
      return '计算演示文本的多算法摘要'
    case 'com.github.eNest.json-tools':
      await fill('#input', '{"name":"eNest","version":"1.1.0","window":{"width":720,"height":420},"features":["local-first","sandboxed","responsive"],"enabled":true}')
      await click('[data-action="format"]'); await wait(() => document.querySelector('#output').value.includes('\n'))
      return '格式化嵌套 JSON 并显示结果'
    case 'com.github.eNest.password-kit':
      // 结果工具条要等有生成结果才渲染，所以必须先填数量并生成。
      await fill('#count', '4'); await click('#generate')
      // 默认已掩码：每行各有「显示」按钮，没有全局的「显示内容」。
      await wait(() => document.querySelector('#result-count')?.textContent.trim() === '4 条' &&
        document.querySelectorAll('.secret-row').length === 4 &&
        [...document.querySelectorAll('.secret-row .secret')].every(node => /^•+$/.test(node.textContent)))
      return '在本地生成四条演示密码，仅显示掩码'
    case 'com.github.eNest.regex':
      await fill('#pattern', '(\\d{4})-(\\d{2})-(\\d{2})')
      await fill('#samples', '发布日期：2026-10-13\n文档更新：2026-10-15\n下一版本：2026-11-02')
      await fill('#replacement', '$1 年 $2 月 $3 日')
      await wait(() => document.querySelector('#match-list').children.length >= 3)
      return '匹配三个日期并展示捕获组与替换结果'
    case 'com.github.eNest.screen-assistant': {
      await page.locator('.sa-stage').waitFor({ state: 'visible' })
      await click('.sa-rail-btn[aria-label="媒体库"]')
      await fill('.sa-search input', '山谷')
      await wait(() => document.querySelectorAll('.sa-grid > :not(.sa-day)').length === 1)
      await fill('.sa-search input', '')
      await click('.sa-rail-btn[aria-label="拍摄"]')
      return '按名称筛选本地示例图片，再回到拍摄台'
    }
    case 'com.github.eNest.pic-bed':
      await click('.pb-rail-item[aria-label="相册"]')
      await wait(() => Array.from(document.querySelectorAll('.pb-tile-image img')).filter(img => img.naturalWidth > 0).length === 4)
      return '打开本地示例相册，读取四张插画'
    case 'com.github.eNest.batch-rename':
      await click('#pick-btn')
      await page.locator('.rn-template', { hasText: '连续编号' }).click()
      await wait(() => document.querySelectorAll('.pv-new').length === 2 && document.querySelector('.pv-new')?.textContent.startsWith('01_'))
      await page.getByRole('button', { name: '收起', exact: true }).click()
      await click('#run-btn')
      await wait(() => document.querySelector('#confirm-dialog[open]'))
      await page.keyboard.press('Escape')
      await wait(() => !document.querySelector('#confirm-dialog[open]') && document.querySelectorAll('.pv-new').length === 2)
      return '用两个演示文件预览连续编号，在确认框取消改名'
    case 'com.github.eNest.lan-share':
      await click('#pick-btn')
      return '使用模拟授权句柄加入两个演示文件'
    case 'com.github.eNest.jvm':
      await page.locator('.quick-targets button').first().click()
      await page.locator('.trace').first().waitFor({ state: 'visible' })
      return '打开订单服务，查看同一时间段的暂停、阻塞与调用热点'
    case 'com.github.eNest.sysguard':
      // 等待首帧与进程列表渲染：指标卡出现数字且进程表有行
      await wait(() => document.querySelector('.tm-vital-figure') && !document.querySelector('.tm-vital-figure').textContent.includes('—'))
      await wait(() => document.querySelectorAll('.tm-table tbody tr').length > 2)
      await fill('.tm-search input', 'Code')
      await wait(() => document.querySelector('.tm-table tbody')?.textContent.includes('Code'))
      await fill('.tm-search input', '')
      await wait(() => document.querySelectorAll('.tm-table tbody tr').length > 2)
      return '在演示采样帧中搜索进程，再清空筛选恢复进程分组'
    case 'com.github.eNest.sticky-notes':
      await click('[data-id="demo-note-1"]')
      return '打开隔离存储中的演示笔记'
    case 'com.github.eNest.todos':
      await click('[data-id="demo-task-1"] .task-title')
      return '打开演示任务，展示优先级与子任务'
    case 'com.github.eNest.anything':
      await fill('#query', 'md')
      await wait(() => document.querySelectorAll('#list .row').length >= 2)
      await page.locator('#list .row').nth(1).click()
      return '在演示索引中搜索并选中一条结果，展示命中高亮与预览'
    case 'com.github.eNest.codex-pets':
      await wait(() => document.querySelectorAll('.cp-card').length >= 3)
      await page.locator('[aria-label^="放大预览"]').first().click()
      await wait(() => document.querySelector('.cp-pet-preview[open] .cp-preview-stage'))
      await page.keyboard.press('Escape')
      await wait(() => !document.querySelector('.cp-pet-preview'))
      await fill('#g-q', '像素')
      await page.locator('#g-search button[type=submit]').click()
      await wait(() => document.querySelector('#foot-status')?.textContent === '1 只宠物' && document.querySelectorAll('#g-grid .cp-card').length === 1)
      await fill('#g-q', '')
      await page.locator('#g-search button[type=submit]').click()
      await wait(() => document.querySelectorAll('.cp-card').length >= 3)
      return '放大预览后用退出键返回，搜索并恢复三只演示宠物'
    case 'com.github.eNest.drawboard':
      await wait(() => {
        if (window.__drawboardDemo && !window.__drawboardSeeded) {
          window.__drawboardSeeded = true
          window.__drawboardDemo()
        }
        return window.__drawboardSeeded
      })
      // 状态栏不再显示对象数，草稿列表里的「N 项」是唯一能在 DOM 上核对的对象计数。
      await page.getByRole('button', { name: '草稿列表', exact: true }).first().click()
      await wait(() => {
        const meta = document.querySelector('.db-aside .db-draft.active .db-draft-meta')?.textContent || ''
        return /\d+ 项/.test(meta) && !/(^|\s)0 项/.test(meta)
      })
      await page.getByRole('button', { name: '收起', exact: true }).first().click()
      return '画出示例墨迹、手绘图形与手写体文字'
    case 'com.github.eNest.env-vars':
      await wait(() => document.querySelectorAll('.table-body .row').length >= 8)
      await fill('#query', 'JAVA')
      await wait(() => document.querySelectorAll('.table-body .row').length >= 1 && document.querySelectorAll('.table-body .row').length < 8)
      await page.locator('.table-body .row').first().click()
      return '搜索过滤环境变量并展开一条详情'
    case 'com.github.eNest.dev-env':
      await wait(() => document.querySelectorAll('.env-row').length >= 5)
      await page.locator('.env-row').nth(2).click()
      return '探测到多个开发环境，选中一个展示详情页签'
    case 'com.github.eNest.password-book':
      await wait(() => document.querySelectorAll('.pb-list .pb-row').length >= 5)
      await page.locator('.pb-row').first().click()
      await wait(() => Boolean(document.querySelector('.pb-drawer')))
      return '打开密码本演示条目，展示掩码密码与详情面板'
    case 'com.github.eNest.color-cards':
      await wait(() => document.querySelectorAll('.cc-card').length >= 4)
      await page.locator('.cc-nav-item', { hasText: '经典配色' }).click()
      await page.locator('.cc-card').first().click()
      // 点卡片只选中，检查器面板要按「检查器」按钮才展开。
      await click('.cc-inspect-toggle')
      await wait(() => /No\./.test(document.querySelector('.cc-detail.is-open')?.textContent || '') &&
        document.querySelectorAll('.cc-detail.is-open .cc-swatch').length >= 4)
      return '切到经典配色，选中一张卡并打开检查器，右栏显示四个色值、和谐色与对比度'
    case 'com.github.eNest.hosts-manager':
      await page.getByRole('option', { name: '测试环境' }).click()
      await wait(() => document.querySelector('.hm-title')?.textContent === '测试环境')
      return '左侧列出环境，打开测试环境查看它的 hosts 内容'
    case 'com.github.eNest.skill-manager': {
      // 侧栏平时收在左边缘外。把指针移进左边缘的唤出区展开，不走 [ 快捷键：
      // 那要键盘事件到达页面，在无头环境的部分平台上不可靠。
      // 按钮的可访问名里带角标数字（如「5 已安装」），不能精确匹配。
      await page.mouse.move(1, 400)
      await page.mouse.move(4, 402, { steps: 4 })
      await page.getByRole('button', { name: /已安装$/ }).click()
      await wait(() => document.querySelectorAll('.sm-row').length >= 5)
      await page.locator('.sm-row').first().click()
      await wait(() => document.querySelectorAll('.sm-col [data-b]').length >= 4)
      return '打开已安装的 product-skills，原文译文左右对照'
    }
    default:
      return '真实初始界面；如有外部服务数据，仅使用隔离模拟数据'
  }
}
