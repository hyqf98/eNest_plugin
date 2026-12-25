/** Exercise actual offline UI before photographing the rendered result. */
export async function runMarketScenario(page, id) {
  const fill = (selector, value) => page.locator(selector).fill(value)
  const click = selector => page.locator(selector).click()
  const wait = predicate => page.waitForFunction(predicate, undefined, { timeout: 8000 })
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
  switch (fullId) {
    case 'com.github.eNest.calculator':
      await fill('#expr', '(1280 + 720) * 0.85'); await page.locator('#expr').press('Enter')
      await fill('#expr', 'sqrt(144) * 32'); await page.locator('#expr').press('Enter')
      await fill('#expr', '256 * 1.25')
      await wait(() => document.querySelector('#result').textContent.includes('320'))
      return '输入三组算式，显示即时结果与计算历史'
    case 'com.github.eNest.codec':
      await fill('#input', 'eNest — 让常用工具回到工作流里。\nBuild once. Work anywhere.')
      await click('#run'); await wait(() => document.querySelector('#output').value.length > 20)
      return '执行 Base64 编码并显示结果'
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
      // #mask 所在工具条要等有生成结果才显示（hidden={!genOnly || !values.length}），
      // 所以必须先填数量并生成，再检查掩码状态。
      await fill('#count', '4'); await click('#generate')
      await wait(() => !document.querySelector('#copy-all').disabled)
      // 按钮没有 aria-pressed，按文案判断：默认已掩码（文案为「显示内容」），
      // 只有已经是「隐藏内容」（即当前在显示明文）时才需要点一下切回掩码。
      if ((await page.locator('#mask').innerText()).trim() === '隐藏内容') await click('#mask')
      return '在本地生成四条演示密码，仅显示掩码'
    case 'com.github.eNest.regex':
      await fill('#pattern', '(\\d{4})-(\\d{2})-(\\d{2})')
      await fill('#samples', '发布日期：2026-10-13\n文档更新：2026-10-15\n下一版本：2026-11-02')
      await fill('#replacement', '$1 年 $2 月 $3 日')
      await wait(() => document.querySelector('#match-list').children.length >= 3)
      return '匹配三个日期并展示捕获组与替换结果'
    case 'com.github.eNest.screen-assistant': {
      await page.locator('.sa-stage').waitFor({ state: 'visible' })
      return '展示全宽捕获台、最近媒体与录制选项'
    }
    case 'com.github.eNest.batch-rename':
    case 'com.github.eNest.lan-share':
      await click('#pick-btn')
      return '使用模拟授权句柄加入两个演示文件'
    case 'com.github.eNest.sysguard':
      // 等待首帧与进程列表渲染：指标卡出现数字且进程表有行
      await wait(() => document.querySelector('.tm-vital-figure') && !document.querySelector('.tm-vital-figure').textContent.includes('—'))
      await wait(() => document.querySelectorAll('.tm-table tbody tr').length > 2)
      return '读取演示采样帧，显示指标卡、进程分组与进程表'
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
      await fill('#g-q', '像素')
      await page.locator('#g-search button[type=submit]').click()
      await wait(() => document.querySelector('#g-count').textContent.includes('1'))
      await fill('#g-q', '')
      await page.locator('#g-search button[type=submit]').click()
      await wait(() => document.querySelectorAll('.cp-card').length >= 3)
      return '隔离演示数据画廊：搜索过滤后恢复三只演示宠物'
    case 'com.github.eNest.drawboard':
      await wait(() => {
        if (window.__drawboardDemo && !window.__drawboardSeeded) {
          window.__drawboardSeeded = true
          window.__drawboardDemo()
        }
        const status = document.querySelector('.db-status')?.textContent || ''
        return window.__drawboardSeeded && /\d+ 项/.test(status) && !/(^|\s)0 项/.test(status)
      })
      return '画出示例墨迹、手绘图形与手写体文字'
    case 'com.github.eNest.env-vars':
      await wait(() => document.querySelectorAll('.table-body .row').length >= 8)
      await fill('#query', 'JAVA')
      await wait(() => document.querySelectorAll('.table-body .row').length >= 1 && document.querySelectorAll('.table-body .row').length < 8)
      await page.locator('.table-body .row').first().click()
      return '搜索过滤环境变量并展开一条详情'
    case 'com.github.eNest.dev-env':
      await wait(() => document.querySelectorAll('.env-list .env-row, .env-row').length >= 5)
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
      await wait(() => /No\./.test(document.querySelector('.cc-detail')?.textContent || ''))
      await page.locator('.cc-card').first().click()
      await wait(() => document.querySelectorAll('.cc-swatch').length >= 4)
      return '切到经典配色，选中一张卡，右栏显示四个色值、和谐色与对比度'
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
