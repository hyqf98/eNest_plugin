(() => {
  'use strict'
  function element(tag, className, text) {
    const node = document.createElement(tag)
    if (className) node.className = className
    if (text !== undefined) node.textContent = text
    return node
  }
  function button(text, title, click) {
    const node = element('button', '', text)
    node.type = 'button'; node.title = title; node.setAttribute('aria-label', title); node.onclick = click
    return node
  }
  function select(options, current, change, label) {
    const node = element('select'); node.setAttribute('aria-label', label)
    for (const [value, text] of options) { const opt = element('option', '', text); opt.value = value; node.append(opt) }
    node.value = current; node.onchange = () => change(node.value)
    return node
  }
  function setting(label, note, control) {
    const row = element('div', 'desk-setting'), text = element('div', 'desk-setting-text')
    text.append(element('strong', '', label), element('small', '', note)); row.append(text, control)
    return row
  }
  function rectStyle(node, rect) {
    for (const [key, field] of [['left','x'], ['top','y'], ['width','w'], ['height','h']]) node.style[key] = `${rect[field] * 100}%`
  }
  function defaultRegionRect(area, blocks, controls) {
    const regionWidth = .34, regionHeight = .33, gutter = .018, epsilon = 1e-9
    const bounds = area.getBoundingClientRect(), width = Math.max(1, bounds.width), height = Math.max(1, bounds.height)
    const occupied = blocks.map(block => block.rect)
    const chrome = controls.filter(node => !node.hidden).map(node => {
      const rect = node.getBoundingClientRect()
      return { x: (rect.left - bounds.left) / width, y: (rect.top - bounds.top) / height, w: rect.width / width, h: rect.height / height }
    })
    const edges = [...occupied, ...chrome]
    const positions = (start, end, candidates) => [...new Set([start, ...candidates, end])].filter(value => value >= start && value <= end).sort((first, second) => first - second)
    let fallback, leastOverlap = Infinity
    for (const gap of [gutter, 0]) {
      const xs = positions(gap, 1 - regionWidth - gap, edges.map(rect => rect.x + rect.w + gap))
      const ys = positions(gap, 1 - regionHeight - gap, edges.map(rect => rect.y + rect.h + gap))
      for (const originY of ys) for (const originX of xs) {
        const placement = { x: originX, y: originY, w: regionWidth, h: regionHeight }
        const overlap = rect => Math.max(0, Math.min(originX + regionWidth + gap, rect.x + rect.w) - Math.max(originX - gap, rect.x))
          * Math.max(0, Math.min(originY + regionHeight + gap, rect.y + rect.h) - Math.max(originY - gap, rect.y))
        const score = occupied.reduce((sum, rect) => sum + overlap(rect), 0) + chrome.reduce((sum, rect) => sum + overlap(rect) * 4, 0)
        if (score < epsilon) return placement
        if (!gap && score < leastOverlap && !occupied.some(rect => Math.abs(rect.x - originX) < gutter && Math.abs(rect.y - originY) < gutter)) {
          fallback = placement; leastOverlap = score
        }
      }
    }
    if (fallback) return fallback
    const offset = (occupied.length % 4 + 1) * gutter
    return { x: .16 + offset, y: .23 + offset, w: regionWidth, h: regionHeight }
  }
  window.FreeDesktopSurface = (root, send, native) => {
    root.className = `desk${native ? ' native' : ''}`
    const area = element('main', 'area'), tools = element('div','studio-tools'), dock = element('nav','dock'), empty = element('div','empty'), picker = element('div','picker'), toast = element('div','notice')
    empty.classList.add('pk-empty-state')
    area.setAttribute('aria-label','桌面收纳区域'); dock.setAttribute('aria-label','程序栏'); toast.setAttribute('role','status')
    // 首份布局返回后再决定是否展示空态和程序栏。
    empty.hidden = dock.hidden = picker.hidden = toast.hidden = true
    root.append(area, empty, tools, dock, picker, toast)
    const preferences = element('dialog', 'desk-preferences'), prefsHead = element('header'), prefsTitle = element('h2', '', '自由桌面设置'), prefsBody = element('div', 'desk-preferences-body'), prefsStatus = element('p', 'desk-preferences-status')
    prefsTitle.id = 'desktop-preferences-title'; preferences.setAttribute('aria-labelledby', prefsTitle.id)
    prefsHead.append(prefsTitle, button('完成', '关闭桌面设置', () => preferences.close()))
    prefsStatus.setAttribute('role', 'status')
    preferences.append(prefsHead, prefsBody, prefsStatus); root.append(preferences)
    preferences.addEventListener('close', () => { prefsStatus.textContent = ''; tools.querySelector('.settings-toggle')?.focus() })
    let state, drag, draggedApp, noticeTimer, pickerReturn, pickerFrame, labels={}, blocks=[]
    const drafts=new Map()
    const dispatch = (action, fields = {}) => send({ action, ...fields })
    const scrollPositions = new Map()
    function notice(text) { clearTimeout(noticeTimer); if(preferences.open){prefsStatus.textContent=text;toast.hidden=true;return}toast.textContent = text; toast.hidden = !text; noticeTimer = setTimeout(() => { toast.hidden = true }, 6500) }
    toast.onclick = () => { toast.hidden = true }
    function closePicker() {
      if (picker.contains(document.activeElement)) pickerReturn?.focus({preventScroll:true})
      pickerReturn = undefined; pickerFrame?.remove(); pickerFrame = undefined; picker.hidden = true; picker.replaceChildren()
    }
    function choose(clientX, clientY, options, opener) {
      closePicker(); pickerReturn = opener; picker.hidden = false
      for (const [label, run] of options) picker.append(button(label, label, () => { closePicker(); run() }))
      picker.append(button('取消', '取消', closePicker)); const bounds = root.getBoundingClientRect()
      picker.style.left = `${Math.max(2, Math.min(clientX - bounds.left, bounds.width - picker.offsetWidth - 4))}px`
      picker.style.top = `${Math.max(2, Math.min(clientY - bounds.top, bounds.height - picker.offsetHeight - 4))}px`
      picker.querySelector('button')?.focus()
    }
    function origin(event) {
      const bounds = area.getBoundingClientRect()
      return { x: Math.max(0, Math.min(1, (event.clientX - bounds.left) / Math.max(1,bounds.width))), y: Math.max(0, Math.min(1,(event.clientY - bounds.top) / Math.max(1,bounds.height))) }
    }
    const clamp = (value, min, max) => Math.max(min, Math.min(max, value))
    function adjustRect(mode, from, dx, dy) {
      if (mode === 'move') return {...from,x:clamp(from.x+dx,0,1-from.w),y:clamp(from.y+dy,0,1-from.h)}
      return {...from,w:clamp(from.w+dx,.10,1-from.x),h:clamp(from.h+dy,.09,1-from.y)}
    }
    function gesture(event, mode, block) {
      if (event.button !== 0 || !event.isPrimary || !state || drag) return
      event.preventDefault(); closePicker(); const start = origin(event), frame = element('div','frame')
      area.append(frame); area.setPointerCapture(event.pointerId); area.dataset.gesture = mode
      drag = {mode, block, frame, start, pointerId:event.pointerId, rect: block ? {...block.rect} : { ...start, w:0, h:0 } }; rectStyle(frame,drag.rect)
    }
    area.onpointerdown = event => { if (event.target === area) gesture(event, 'create') }
    function updateGesture(event) {
      if (!drag || drag.pointerId !== event.pointerId) return
      const point = origin(event), {start,mode,block} = drag
      if (mode === 'create') drag.rect = { x: Math.min(start.x,point.x), y: Math.min(start.y,point.y), w: Math.abs(start.x-point.x), h:Math.abs(start.y-point.y) }
      else drag.rect = adjustRect(mode, block.rect, point.x-start.x, point.y-start.y)
      rectStyle(drag.frame,drag.rect)
    }
    area.onpointermove = updateGesture
    function end(event,cancel=false) {
      if (!drag || drag.pointerId !== event.pointerId) return
      if (!cancel) updateGesture(event)
      const {mode,block,rect,frame} = drag; drag = null; frame.remove(); delete area.dataset.gesture; if(area.hasPointerCapture(event.pointerId)) area.releasePointerCapture(event.pointerId)
      if (cancel) return
      if (mode !== 'create') { if (Object.keys(rect).some(key => rect[key] !== block.rect[key])) dispatch('rect',{id:block.id,rect}); return }
      if(rect.w * area.clientWidth < 25 || rect.h * area.clientHeight < 25) return
      if (rect.w < .10 || rect.h < .09) { notice('区域太小，请框选至少工作区宽度的 10% 和高度的 9%。'); return }
      choose(event.clientX,event.clientY,Object.entries(labels).map(([kind,label])=>[label,()=>dispatch('create',{kind,rect})]))
      pickerFrame = frame; area.append(frame)
    }
    area.onpointerup = event => end(event); area.onpointercancel = area.onlostpointercapture = event => end(event,true)
    document.addEventListener('keydown',event=>{ if(event.key==='Escape'){ closePicker(); if(drag) end({pointerId:drag.pointerId},true) } })
    function inStudio(action,fields={}) { if(native) dispatch('workspace',{hint:action,...fields}); else dispatch(action,fields) }
    function menu(node, options) { const bounds = node.getBoundingClientRect(); choose(bounds.left,bounds.bottom+3,options,node) }
    const heading = element('strong')
    const add = button('添加区域','添加区域（也可在空白处拖动）',()=>menu(add,Object.entries(labels).map(([kind,label])=>[label,()=>dispatch('create',{kind,rect:defaultRegionRect(area,blocks,[tools,dock])})])))
    add.className = 'add-region primary'
    const stop = button('退出接管', '退出接管并恢复系统桌面', () => dispatch('stop'))
    const options = button('桌面设置','桌面设置',()=>preferences.showModal())
    options.className = 'settings-toggle'
    function geometryControl(mode, block, title) {
      const control = button(mode === 'move' ? '⠿' : '◢', `${title}（拖动或使用方向键）`)
      control.dataset.control = mode
      control.setAttribute('aria-keyshortcuts','ArrowLeft ArrowRight ArrowUp ArrowDown Shift+ArrowLeft Shift+ArrowRight Shift+ArrowUp Shift+ArrowDown')
      control.onpointerdown = event => gesture(event,mode,block)
      control.onkeydown = event => {
        const offset = {ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[event.key]
        if (!offset || event.isComposing || !area.clientWidth || !area.clientHeight) return
        event.preventDefault()
        const step = event.shiftKey ? 24 : 6
        const rect = adjustRect(mode, block.rect, offset[0]*step/area.clientWidth, offset[1]*step/area.clientHeight)
        if (Object.keys(rect).some(key => rect[key] !== block.rect[key])) dispatch('rect',{id:block.id,rect})
      }
      return control
    }
    function card(block) {
      const node = element('section','card'), content = element('div','card-content'), body = element('div','contents'), footer = element('footer'), controls = element('div','card-controls')
      const title = block.title || labels[block.kind]
      node.dataset.id = block.id; node.dataset.kind = block.kind; node.setAttribute('aria-label',title); rectStyle(node, block.rect)
      if (block.kind !== 'clock') { const heading = element('h2','card-label',title); heading.title = title; content.append(heading) }
      const actions = [['移除这个区域（保留文件）',()=>dispatch('remove',{id:block.id})]]
      const more = button('⋯', `${title}操作`, () => menu(more,actions)); more.dataset.control = 'more'; more.setAttribute('aria-haspopup','true')
      controls.append(geometryControl('move',block,`移动${title}`),geometryControl('resize',block,`调整${title}大小`),more)
      if (block.kind === 'clock') { body.append(element('time','clock'),element('small','date')) }
      else if (block.kind === 'note') {
        const field=element('textarea');field.placeholder='写下待办或灵感…';field.setAttribute('aria-label','便签内容');field.maxLength=8192
        field.value=drafts.get(block.id)?.text??block.text??''
        function flush(){const draft=drafts.get(block.id);if(!draft)return;clearTimeout(draft.timer);delete field.dataset.dirty;if(draft.sent===draft.text)return;draft.sent=draft.text;dispatch('note',{id:block.id,text:draft.text})}
        field.oninput=()=>{const old=drafts.get(block.id);if(old)clearTimeout(old.timer);field.dataset.dirty='1';const draft={text:field.value,sent:old?.sent,timer:setTimeout(flush,450)};drafts.set(block.id,draft)}
        field.onchange=flush;body.append(field)
      }
      else {
        const listing=state.listings?.[block.id], entries=block.kind==='collection' ? block.refs : (listing?.entries || [])
        if (!entries.length) {
          const hint = block.kind === 'collection' ? '拖入或添加文件，仅保存引用'
            : !block.binding ? '尚未绑定目录' : listing?.error || (listing ? '此文件夹为空' : '点击刷新载入文件夹')
          const message = element('small', 'card-empty pk-empty-state is-compact')
          message.append(element('span', '', hint))
          body.append(message)
        }
        for(const entry of entries){ const row=element('div','file-row');row.append(button(`${entry.kind==='directory'?'▸':'·'} ${entry.name}`,`在系统中打开或显示 ${entry.name}`,()=>dispatch('open',{id:block.id,ref:entry.id}))); if(block.kind==='collection') row.append(button('×','移除引用',()=>dispatch('unref',{id:block.id,ref:entry.id})));body.append(row) }
        if(state.compact) body.append(element('small','','大型布局采用精简显示；打开工作区可查看全部。'))
        else if(listing?.truncated) body.append(element('small','','仅显示前 150 项'))
        if(block.kind==='collection'){footer.append(button('＋ 添加引用','选择文件或文件夹作为引用',()=>inStudio('pickFiles',{id:block.id}))); node.ondragover=event=>{if (!native&&event.dataTransfer.types.includes('Files')){event.preventDefault();node.classList.add('drop')}};node.ondragleave=()=>node.classList.remove('drop');node.ondrop=event=>{event.preventDefault();node.classList.remove('drop');if(!native&&event.dataTransfer.files.length) send({action:'drop',id:block.id,files:[...event.dataTransfer.files]})} }
        else if (block.binding) {
          footer.append(button('刷新','刷新文件夹',()=>dispatch('refresh',{id:block.id})))
          actions.unshift(['重新绑定目录',()=>inStudio('bind',{id:block.id})],['移入文件…',()=>inStudio('moveFile',{id:block.id})])
        } else footer.append(button('选择目录','绑定一个授权的目录',()=>inStudio('bind',{id:block.id})))
      }
      content.append(body); if (footer.childElementCount) content.append(footer)
      const toggle = button('⋯', `显示${title}编辑控件`, () => more.focus({preventScroll:true}))
      toggle.className = 'controls-toggle'
      node.append(content,controls,toggle); if(scrollPositions.has(block.id)) requestAnimationFrame(()=>{body.scrollTop=scrollPositions.get(block.id)||0}); return node
    }
    function clockTick(){const now=new Date();for(const clock of area.querySelectorAll('.clock')){clock.textContent=now.toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit'});clock.nextSibling.textContent=now.toLocaleDateString(undefined,{month:'long',day:'numeric',weekday:'long'})}}
    setInterval(clockTick,30000)
    function render(next) {
      if(!next?.layout)return
      if(native){
        const {mode,colors}=next.appearance||{}
        if(mode==='light'||mode==='dark')root.style.colorScheme=mode;else root.style.removeProperty('color-scheme')
        for(const key of ['text','muted','surface','wash','accent','contrast']){
          const value=colors?.[key]
          if(typeof value==='string'&&/^#[\da-f]{6}$/i.test(value))root.style.setProperty(`--desk-theme-${key}`,value)
          else root.style.removeProperty(`--desk-theme-${key}`)
        }
      }
      const active=document.activeElement, editing=area.contains(active)&&active.tagName==='TEXTAREA'?{id:active.closest('.card').dataset.id,text:active.value,start:active.selectionStart,end:active.selectionEnd,dirty:active.dataset.dirty}:null
      const activeControl = area.contains(active) && active.dataset.control ? {id:active.closest('.card').dataset.id,key:active.dataset.control} : null
      const pickerControl = pickerReturn && area.contains(pickerReturn) && pickerReturn.dataset.control ? {id:pickerReturn.closest('.card').dataset.id,key:pickerReturn.dataset.control} : null
      for(const old of area.querySelectorAll('.card')) scrollPositions.set(old.dataset.id,old.querySelector('.contents').scrollTop)
      state=next;labels=Object.fromEntries(next.regions.map(type=>[type.kind,type.title])); const {layout,screen,screens,running}=state, primary=screens.find(item=>item.primary)?.id || screens[0]?.id || 'primary'
      for(const [id,draft] of drafts){const block=layout.blocks.find(entry=>entry.id===id);if(!block||block.text===draft.text){clearTimeout(draft.timer);drafts.delete(id)}}
      const effective=id=>id==='primary'||!screens.some(item=>item.id===id)?primary:id
      const display=screens.find(item=>item.id===screen);for(const side of ['top','bottom','left','right']) root.style.setProperty(`--${side}`,`${native?Math.max(0,Number(display?.insets?.[side])||0):0}px`)
      blocks=layout.blocks.filter(block=>effective(block.screen)===screen); for(const existing of area.querySelectorAll('.card')) existing.remove(); for(const block of blocks) area.append(card(block)); clockTick()
      if(editing){const field=Array.from(area.querySelectorAll('.card')).find(node=>node.dataset.id===editing.id)?.querySelector('textarea');if(field){if(editing.dirty){field.value=editing.text;field.dataset.dirty='1'}field.focus({preventScroll:true});field.setSelectionRange(editing.start,editing.end)}}
      function cardControl({id,key}) { return Array.from(area.querySelectorAll('.card')).find(node=>node.dataset.id===id)?.querySelector(`[data-control="${key}"]`) }
      if (activeControl) cardControl(activeControl)?.focus({preventScroll:true})
      if (pickerControl) pickerReturn = cardControl(pickerControl)
      empty.hidden=!!blocks.length;empty.replaceChildren(element('strong','','在空白处拖出一个区域'),element('small','','放置文件、文件夹、时钟或便签'))
      const focusedSetting = prefsBody.contains(active) ? active.getAttribute('aria-label') : null
      if (!tools.hasChildNodes()) tools.append(heading, add, native ? button('打开工作区','在 eNest 中打开本插件工作区',()=>inStudio('workspace')) : stop, options)
      heading.textContent = native ? '自由桌面' : running ? '自由桌面 · 接管中' : '普通工作区'
      stop.hidden = !running
      const dockSettings=element('section'), deskSettings=element('section')
      dockSettings.append(element('h3','','程序栏'),
        setting('停靠位置','程序栏在屏幕上的停靠边缘。',select([['bottom','底部'],['top','顶部'],['left','左侧'],['right','右侧']],layout.dock.side,side=>dispatch('dockSide',{side}),'程序栏边缘')),
        setting('所在屏幕','可指定显示器或随主屏。',select([['primary','随主屏'],...screens.filter(item=>item.id!=='primary').map(item=>[item.id,item.label]),...(!['primary',...screens.map(item=>item.id)].includes(layout.dock.screen)?[[layout.dock.screen,'原显示器（已断开）']]:[])],layout.dock.screen,value=>dispatch('dockScreen',{value}),'程序栏所在屏幕')),
        setting('启动项','程序或插件只加入当前程序栏。',button('添加…','添加程序或插件',()=>inStudio('pickTarget'))))
      const wallActions=element('div','desk-settings-actions')
      wallActions.append(button('选择图片…','选择壁纸图片',()=>inStudio('pickWallpaper')))
      if(!native)wallActions.append(button('恢复默认','恢复默认壁纸',()=>dispatch('clearWallpaper')))
      deskSettings.append(element('h3','','工作区'),setting('壁纸','设置此桌面工作区的背景。',wallActions))
      if(!native){
        if (!running && state.canTakeDesktop) {
          const start = button('接管系统桌面', '接管系统桌面', () => {
            preferences.close()
            dispatch('start')
          })
          deskSettings.append(setting('系统桌面', '确认后在系统桌面显示当前布局。', start))
        }
        deskSettings.append(setting('原桌面文件区','按需绑定目录，不移动原文件。',button('选择目录…','绑定原桌面目录',()=>dispatch('desktopFolder'))))
        if(screens.length>1)deskSettings.append(setting('编辑显示器','选择管理页正在编辑的屏幕。',select(screens.map(item=>[item.id,item.label]),screen,value=>dispatch('editScreen',{value}),'工作区预览屏幕')))
      }else deskSettings.append(setting('系统桌面','结束接管并恢复系统桌面。',button('退出接管','恢复系统桌面',()=>dispatch('stop'))))
      prefsBody.replaceChildren(dockSettings,deskSettings)
      if(focusedSetting)Array.from(prefsBody.querySelectorAll('[aria-label]')).find(control=>control.getAttribute('aria-label')===focusedSetting)?.focus({preventScroll:true})
      dock.hidden=effective(layout.dock.screen)!==screen;dock.dataset.side=layout.dock.side
      const search = button('搜索', '打开 eNest 搜索', () => dispatch('quick'))
      search.className = 'dock-action'
      dock.replaceChildren(search, element('div', 'divider'))
      for(const entry of layout.dock.targets){const app=button('',entry.title,()=>dispatch('launch',{id:entry.id}));if(/^data:image\/(?:png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(entry.icon||'')){const image=element('img');image.src=entry.icon;image.alt='';app.append(image)}else app.append(element('span','letter',Array.from(entry.title)[0]||'·'));app.draggable=true;app.ondragstart=event=>{draggedApp=entry.id;event.dataTransfer.setData('text/plain','dock-item')};app.ondragover=event=>{if(draggedApp)event.preventDefault()};app.ondrop=event=>{event.preventDefault();if(draggedApp)dispatch('reorder',{id:draggedApp,before:entry.id});draggedApp=null};app.ondragend=()=>{draggedApp=null};app.oncontextmenu=event=>{event.preventDefault();choose(event.clientX,event.clientY,[['移至首位',()=>dispatch('reorder',{id:entry.id,before:layout.dock.targets[0].id})],['从程序栏移除',()=>dispatch('unpin',{id:entry.id})]])};dock.append(app)}
      if (!layout.dock.targets.length) {
        const pin = button('添加启动项', '添加启动项（系统应用或 eNest 插件）', () => inStudio('pickTarget'))
        pin.className = 'dock-action'
        dock.append(pin)
      }
    }
    return {render,notice,focusRegion(id){const item=Array.from(area.querySelectorAll('.card')).find(node=>node.dataset.id===id);item?.querySelector('footer button,textarea,[data-control="move"]')?.focus({preventScroll:true})},wallpaper(data){if(typeof data==='string'&&/^data:image\/(?:png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(data))root.style.setProperty('--wallpaper',`url("${data}")`);else root.style.removeProperty('--wallpaper')}}
  }
})()
