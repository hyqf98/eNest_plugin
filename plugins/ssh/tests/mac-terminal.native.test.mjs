import assert from 'node:assert/strict'
import test from 'node:test'
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir, userInfo } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { setTimeout as delay } from 'node:timers/promises'
import { verifyMacFiles } from './mac-files.mjs'

test('foreground Mac login PTYs, inline command packs and real plugin storage', { skip:process.platform !== 'darwin' || process.env.ENEST_SSH_NATIVE !== '1' || basename(userInfo().shell || '') !== 'zsh',timeout:120000 }, async () => {
  const host = resolve(process.env.ENEST_HOST_ROOT || fileURLToPath(new URL('../../../../',import.meta.url))), require = createRequire(join(host,'package.json'))
  const dist = resolve(process.env.ENEST_SSH_DIST || fileURLToPath(new URL('../dist',import.meta.url)))
  const temp = await mkdtemp(join(tmpdir(),'enest-mac-terminal-')), data = join(temp,'data'), shellDir = join(temp,'zsh'), id = 'com.github.eNest.ssh'
  let app
  try {
    await mkdir(data); await mkdir(shellDir)
    const source = join(temp,'ssh'); await cp(dist,source,{recursive:true}); await cp(new URL('../package.json',import.meta.url),join(source,'package.json')); await cp(join(dist,'assets'),join(source,'public/assets'),{recursive:true}); await cp(join(dist,'backend'),join(source,'dist/backend'),{recursive:true}); await cp(join(dist,'runtime'),join(source,'dist/runtime'),{recursive:true})
    await writeFile(join(shellDir,'.zshrc'), `HISTFILE="$ZDOTDIR/history"; SAVEHIST=100; HISTSIZE=100; PROMPT='本机 %~ %# '; setopt HIST_IGNORE_SPACE\n`)
    await writeFile(join(data,'settings.json'), JSON.stringify({ general:{sessionTabs:[],closeBehavior:'quit',quickLauncher:{enabled:false}},plugins:{ [id]:{permissionGrants:{'backend.node':'allow','fs.read':'allow','fs.write':'allow'}} } }))
    const accountPrompt = process.env.ENEST_SSH_ACCOUNT_PROMPT === '1'
    const env = { ...process.env,ENEST_TEST_DATA_ROOT:data,ENEST_TEST_USER_DATA:join(temp,'user'),...(accountPrompt ? { DISABLE_AUTO_UPDATE:'true' } : { ZDOTDIR:shellDir }) }; for (const key of ['ELECTRON_RUN_AS_NODE','ENEST_REMOTE_DEBUG','ELECTRON_RENDERER_URL']) delete env[key]
    app = await require('playwright-core')._electron.launch({executablePath:require('electron'),args:[host],env,timeout:25000})
    const surface = (code,plugin = true) => app.evaluate(({webContents},{code,plugin,id}) => { const wc = webContents.getAllWebContents().find(view => plugin ? view.getURL().includes(id) : view.getURL().includes('/out/renderer/index.html')); return wc?.executeJavaScript(code) },{code,plugin,id})
    const poll = async (label,read,accept = Boolean) => { let result, error; const deadline = Date.now()+10500; while (Date.now()<deadline) { try { result = await read(); if (accept(result)) return result } catch (caught) { error = caught } await delay(60) } throw Error(`${label}: ${error?.message || JSON.stringify(result)}`) }
    const session = 'window.SshWorkbenchBridge.activeSession()'
    const log = () => surface(`(()=>{const buffer=${session}.term.raw.buffer.active;return Array.from({length:buffer.length},(_,index)=>buffer.getLine(index).translateToString(true)).join('\\n')})()`)
    const ready = () => poll('visible blank prompt',() => surface(`(()=>{const s=window.SshWorkbenchBridge?.activeSession(),prompt=s?.term?.readCommand?.();return {visible:!document.hidden,wb:document.querySelector('#app')?.dataset.workbench,status:s?.status,cmd:prompt?.text,id:prompt?.promptId,output:s?.buffer?.slice(-260).replace(/[a-f0-9]{32}/g,'<marker>'),size:s?.term?.getSize()}})()`),state=>state?.visible&&state.wb==='ready'&&state.status==='connected'&&state.cmd==='')
    const input = async (method,params) => app.evaluate(async ({webContents},{id,method,params}) => { const view = webContents.getAllWebContents().find(wc=>wc.getURL().includes(id)); if (!view.debugger.isAttached()) view.debugger.attach('1.3'); await view.debugger.sendCommand(method,params) },{id,method,params})
    const text = value => input('Input.insertText',{text:value})
    const key = async (value,code,number,modifiers=0) => { for (const type of ['keyDown','keyUp']) await input('Input.dispatchKeyEvent',{type,key:value,code,windowsVirtualKeyCode:number,nativeVirtualKeyCode:number,modifiers}) }
    const enter = () => key('Enter','Enter',13), click = selector => surface(`document.querySelector(${JSON.stringify(selector)}).click()`)
    const row = () => surface("document.querySelector('.ssh-command-option[aria-selected=true] .ssh-command-name')?.textContent")
    const escape = () => key('Escape','Escape',27)
    const capture = async name => {
      if (!process.env.ENEST_SSH_SCREENSHOTS) return
      await surface('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');await delay(35)
      const image = await app.evaluate(async ({webContents},id) => (await webContents.getAllWebContents().find(view=>view.getURL().includes(id)).capturePage()).toPNG().toString('base64'),id)
      await writeFile(join(process.env.ENEST_SSH_SCREENSHOTS,name+'.png'),Buffer.from(image,'base64'))
    }
    const command = async value => {
      const {id:prior} = await ready()
      await surface(`${session}.term.focus()`); await text(value)
      await poll(`inline ${value}`,()=>surface(`${session}.draft.text`),line=>line===value)
      await enter()
      await poll(`completion of ${value}`,()=>surface(`({id:${session}.term.readCommand()?.promptId,editing:${session}.draft.active,phase:${session}.draft.phase,line:${session}.draft.text,focus:document.activeElement?.outerHTML.slice(0,150),menu:document.querySelector('.ssh-command-option')?.textContent})`),state=>state?.id>prior&&!state.editing)
    }
    let sizeChecks=0
    const shellSize = async () => {
      for(let attempt=0;attempt<3;attempt++){
        const before=await surface(`${session}.term.getSize()`),marker=`geometry-${++sizeChecks}`,pattern=new RegExp(`^${marker} (\\d+ \\d+)$`,'m');await command(`printf '${marker} '; stty size`)
        const size=(await poll('fresh stty output',log,value=>pattern.test(value))).match(pattern)[1],grid=await surface(`${session}.term.getSize()`)
        if(before.rows!==grid.rows||before.cols!==grid.cols)continue;assert.equal(size,`${grid.rows} ${grid.cols}`);return size
      }throw Error('Terminal geometry did not settle')
    }
    await poll('shell preload',() => surface('typeof window.enestShell?.loadDevPlugin',false),v => v === 'function')
    await poll('foreground workspace',() => surface("Boolean(document.querySelector('.app-boot.ready'))",false))
    await surface(`window.enestShell.loadDevPlugin(${JSON.stringify(source)},{preview:'source',url:''})`,false)
    await surface(`window.enestShell.openPlugin('${id}',{code:'main'})`,false)
    await app.evaluate(({BaseWindow, app}) => { const win=BaseWindow.getAllWindows().find(win=>win.contentView.children.some(child=>child.webContents?.getURL().includes('/out/renderer/index.html')) || win.webContents?.getURL().includes('/out/renderer/index.html')); if(!win)throw Error('Main workspace unavailable'); win.show(); app.focus({steal:true}); win.focus() })
    await surface(`window.enestShell.activatePlugin('${id}')`,false)
    try { await ready() } catch (error) { throw Error(`${error.message}; ${JSON.stringify(await surface(`({shell:!!window.SshWorkbenchBridge,tabs:document.querySelector('#session-tabs')?.innerText,state:window.SshWorkbenchBridge?.activeSession()?.status,banner:document.querySelector('.term-banner')?.innerText,visible:document.visibilityState})`))}`) }
    if (accountPrompt) {
      const first = await surface(`${session}.sessionId`)
      await click('[data-add-terminal]'); await surface("[...document.querySelectorAll('#ctx-menu button')].find(button=>button.textContent==='新建本机终端').click()")
      await poll('additional account shell',()=>surface(`window.SshWorkbenchBridge.sessions.size===2 && ${session}.sessionId!==${JSON.stringify(first)}`)); await ready()
      await surface(`${session}.term.focus()`); await text('杀掉进程'); await poll('real account prompt candidate',row,value=>value?.startsWith('kill -9')); await enter(); assert.equal(await surface('document.activeElement.dataset.placeholder'),'pid'); await escape()
      console.log('Account startup files: two independent Mac login PTYs; Chinese command lookup and PID caret verified; no command submitted')
      return
    }
    await command('tty'); const first = (await poll('first tty output',log,value=>/\/dev\/ttys\d+/.test(value))).match(/\/dev\/ttys\d+/)[0]
    await click('[data-add-terminal]'); await surface("[...document.querySelectorAll('#ctx-menu button')].find(b=>b.textContent==='新建本机终端').click()")
    await poll('second tab',() => surface('window.SshWorkbenchBridge.sessions.size'),v=>v===2); await command('tty'); const second = (await poll('second tty output',log,value=>/\/dev\/ttys\d+/.test(value))).match(/\/dev\/ttys\d+/)[0]; assert.notEqual(first,second)
    const before = await shellSize()
    await app.evaluate(({BaseWindow}) => { const win = BaseWindow.getAllWindows().find(win=>win.contentView.children.some(child=>child.webContents?.getURL().includes('/out/renderer/index.html')) || win.webContents?.getURL().includes('/out/renderer/index.html')); const [width,height]=win.getSize(); win.setSize(width > 1000 ? 860 : 1150,height+40) }); await delay(300)
    const after = await shellSize(); assert.notEqual(before,after)
    await input('Input.imeSetComposition',{text:'杀掉进程',selectionStart:4,selectionEnd:4}); await text('杀掉进程'); await poll('Chinese candidate',row,value => value?.startsWith('kill -9'))
    await capture('candidates'); await enter(); assert.equal(await surface(`document.activeElement.dataset.placeholder`),'pid'); await capture('slots')
    const activeUnderline = () => surface('getComputedStyle(document.activeElement).boxShadow'), validUnderline = await activeUnderline()
    await enter(); assert.equal(await surface('document.activeElement.dataset.placeholder'),'pid'); assert.equal(await surface('document.activeElement.getAttribute("aria-invalid")'),'true'); assert.notEqual(await activeUnderline(),validUnderline); assert.doesNotMatch(await log(), /杀掉进程|kill -9/)
    await text('2147483647'); await enter(); assert.equal(await surface('document.activeElement.dataset.placeholder'),'xxx'); await enter(); assert.equal(await surface(`${session}.draft.phase`),'review'); await enter(); await poll('explicit danger confirmation',()=>surface('document.querySelector("#confirm-root").classList.contains("show")')); await click('#confirm-cancel'); await escape(); assert.doesNotMatch(await log(),/kill -9/)
    await text('打印两个参数'); await poll('two-slot candidate',row,v=>v?.startsWith('printf')); await enter(); await text('LEFT'); await enter();await key('Enter','Enter',13,8);assert.equal(await surface('document.activeElement.textContent'),'LEFT');await enter(); await text('RIGHT');
    await key('ArrowLeft','ArrowLeft',37);const caret=await surface('getSelection().focusOffset');await surface(`document.activeElement.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:24,clientY:48}))`);await poll('placeholder context menu',()=>surface("document.querySelector('#ctx-menu.show')?.textContent.includes('上一个参数')"));await escape();assert.equal(await surface('getSelection().focusOffset'),caret);await enter(); assert.equal(await surface(`${session}.draft.phase`),'review')
    await key('ArrowLeft','ArrowLeft',37); await text('X'); await key('End','End',35); await enter(); await ready(); assert.equal((await log()).match(/^LEFT RIGHXT$/gm)?.length,1)
    await key('ArrowUp','ArrowUp',38); await poll('native up history',()=>surface(`${session}.term.readCommand()?.text`),line=>line?.includes('RIGHXT'))
    await poll('syntax on native history cells',()=>surface(`(()=>{const term=${session}.term,buffer=term.raw.buffer.active,root=term.el.querySelector('.xterm-rows').children[buffer.baseY+buffer.cursorY-buffer.viewportY];return [...root.querySelectorAll('span')].filter(span=>getComputedStyle(span).color==='rgb(24, 91, 128)').map(span=>span.textContent).join('')})()`),value=>value.includes('printf'))
    await key('ArrowDown','ArrowDown',40); await ready()
    await text('sdjc'); await poll('pinyin candidate',row,v=>v?.startsWith('kill')); await key('Escape','Escape',27); await key('Escape','Escape',27)
    await text('p'); await poll('multiple candidates',() => surface("document.querySelectorAll('.ssh-command-option').length"), n=>n>1); const top = await row(); await key('ArrowDown','ArrowDown',40); assert.notEqual(await row(),top); await key('ArrowUp','ArrowUp',38); assert.equal(await row(),top)
    const within = await surface(`(()=>{const box=document.querySelector('.ssh-command-suggestions').getBoundingClientRect(),pane=${session}.term.el.getBoundingClientRect();return box.top>=pane.top&&box.left>=pane.left&&box.bottom<=pane.bottom+1&&box.right<=pane.right+1})()`); assert.ok(within)
    await key('Escape','Escape',27); await key('Escape','Escape',27)
    const privateRead = `printf '\\033[?1049h'; read -rs answer; printf '\\033[?1049l'`
    await text(privateRead); await enter(); await poll('alternate screen',()=>surface(`${session}.term.raw.buffer.active.type`),type=>type==='alternate')
    await text('probe-private-401'); assert.equal(await surface(`${session}.draft.active`),false); assert.equal(await row(),undefined); await enter(); await ready()
    assert.doesNotMatch(await log(),/probe-private-401/); assert.equal(await surface(`window.SshStore.state.history.some(item=>item.command.includes('probe-private-401'))`),false)
    await verifyMacFiles({temp,app,surface,poll,session,input,text,key,enter,click,ready,command,log,capture})
    const syntaxSettings=async()=>{await click('[data-navigation=settings]');await click('[data-section=highlight]')},saveSyntax=async()=>{await click('.ssh-syntax-settings [type=submit]');await poll('saved syntax settings',()=>surface(`document.querySelector('.ssh-syntax-settings [role=status]')?.textContent`),value=>value?.startsWith('已保存'));await click('[data-back]');await ready();await surface(`${session}.term.focus()`)}
    await syntaxSettings();await surface(`(()=>{const fields=document.querySelector('.ssh-syntax-settings').elements;fields.palette.value='custom';fields.palette.dispatchEvent(new Event('input',{bubbles:true}));fields.command.value='#196d8a';fields.words.value='production';fields.words.dispatchEvent(new Event('input',{bubbles:true}))})()`);await saveSyntax()
    const colored='echo "hi" -n $HOME 42 | cat production # 备注';await text(colored);await poll('syntax spans with natural caret',()=>surface(`({tokens:[...CSS.highlights].filter(([,group])=>group.size>0).length,text:${session}.draft.text,color:getComputedStyle(document.querySelector('.ssh-inline-draft [contenteditable]'),'::highlight(ssh-syntax-command)').color})`),value=>value.tokens===8&&value.text===colored&&value.color==='rgb(25, 109, 138)');await capture('syntax');await escape();if(await surface(`${session}.draft.active`))await escape()
    await syntaxSettings();await click('.ssh-syntax-settings [name=enabled]');await saveSyntax();await text('echo production');assert.equal(await surface(`[...CSS.highlights.values()].some(group=>group.size>0)`),false)
    const draftChrome=await surface(`(()=>{const node=document.activeElement,style=getComputedStyle(node),cursor=node.closest('.term-host')?.querySelector('.xterm-cursor');return {edit:node.isContentEditable,border:style.borderLeftWidth,outline:style.outlineWidth,shadow:style.boxShadow,secondCursor:!!cursor&&getComputedStyle(cursor).visibility!=='hidden'}})()`);assert.deepEqual(draftChrome,{edit:true,border:'0px',outline:'0px',shadow:'none',secondCursor:false})
    await escape();if(await surface(`${session}.draft.active`))await escape();await syntaxSettings();await click('.ssh-syntax-settings [name=enabled]');await saveSyntax()
    const testPack = {format:'enest.ssh.command-pack',schemaVersion:1,id:'user.benchmark',version:'1.0',name:'测试命令包',target:{os:['macos']},commands:Array.from({length:10000},(_,index)=>({id:`sample-${index}`,name:'printf',template:`printf sample-${index}`,aliases:[`probe${index}`],description:{zh:'测试输出',en:'print sample'}}))}
    const json = join(temp,'commands.json'); await writeFile(json,JSON.stringify(testPack))
    await app.evaluate(({dialog},path)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[path]})},json)
    await click('[data-navigation=library]');await surface(`document.querySelector('[data-edit="0"]').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:40,clientY:80}))`);await surface(`[...document.querySelectorAll('#ctx-menu button')].find(button=>button.textContent==='复制为新命令…').click()`);await poll('duplicate template',()=>surface(`document.querySelector('.ssh-packs [name=id]')?.value`),id=>id?.endsWith('-copy'));await click('.ssh-packs [data-cancel]'); await click('[data-import]'); await poll('file handle import preview',()=>surface(`({title:document.querySelector('.ssh-packs h3')?.innerText,hint:document.querySelector('[data-feedback]')?.innerText})`),value=>value.title==='核对导入内容'); await click('[data-apply]')
    const library = 'window.SshWorkbenchBridge.library'
    await poll('committed pack',()=>surface(`window.enest.storage.get('ssh.command-packs.v1').then(c=>c?.entries?.find(p=>p.id==='user.benchmark')?.count)`),count=>count>1)
    await poll('imported selection',()=>surface(`document.querySelector('[data-packs]')?.value`),id=>id==='user.benchmark'); await click('[data-edit="0"]')
    await surface(`(()=>{const form=document.querySelector('.ssh-packs form');form.elements.template.value='printf {word}';form.elements.zh.value='输出测试参数';form.elements.en.value='Print verified argument';form.querySelector('[data-slot-add]').click();form.querySelector('[data-slots] input').value='word';form.requestSubmit()})()`)
    await poll('edited metadata',()=>surface(`${library}.get('user.benchmark').commands[0].placeholders[0]?.key`),v=>v==='word'); await capture('library')
    await click('[data-back]'); await surface(`${session}.term.focus()`); await text('probe31'); await poll('indexed imported pack',row,v=>v?.startsWith('printf sample-')); await escape(); await escape()
    const samples=[]
    for (let index=0;index<40;index++) {
      const query = ['pr','probe','probe'+index,'测试输出','print samp'][index%5]
      await surface(`window.__latency=new Promise((resolve,reject)=>{let start;const timer=setTimeout(()=>{observer.disconnect();reject(Error('No visible option for measured input'))},3000);const observer=new MutationObserver(()=>{if(start===undefined||!document.querySelector('.ssh-command-option'))return;observer.disconnect();requestAnimationFrame(()=>{clearTimeout(timer);const rect=document.querySelector('.ssh-command-option')?.getBoundingClientRect();if(rect?.height>0)resolve(performance.now()-start);else reject(Error('No option layout'))})});observer.observe(document.body,{subtree:true,childList:true});document.addEventListener('beforeinput',()=>{start=performance.now()},{capture:true,once:true})});void 0`)
      await text(query); samples.push(await surface('window.__latency')); await escape(); await escape()
    }
    const p95=samples.sort((left,right)=>left-right)[Math.ceil(samples.length*.95)-1]; assert.ok(p95<=50,`10k input-to-visible P95 ${p95.toFixed(1)} ms`)
    for (const count of [2,1]) { await surface(`void window.SshWorkbenchBridge.closeTab(${session}.tabId)`); await click('#confirm-ok'); await poll('close local terminal',()=>surface('window.SshWorkbenchBridge.sessions.size'),size=>size===count-1) }
    await surface(`window.enestShell.hidePlugins()`,false); await surface(`window.enestShell.activatePlugin('${id}')`,false); assert.equal(await surface('window.SshWorkbenchBridge.sessions.size'),0)
    await surface(`window.enestShell.closePlugin('${id}')`,false); await poll('instance retired',()=>surface('typeof window.SshWorkbenchBridge'),value=>value===undefined); await surface(`window.enestShell.openPlugin('${id}',{code:'main'})`,false); await ready()
    assert.equal(await surface(`${library}.get('user.benchmark').commands.length`),10000); assert.equal(await surface(`${library}.get('user.benchmark').commands[0].description.en`),'Print verified argument')
    assert.equal(await surface('window.SshStore.state.ui.commandHighlight.colors.command'),'#196d8a')
    await poll('focus on reopened terminal',()=>surface(`({focus:document.activeElement.className,visible:document.visibilityState,status:${session}.status})`),value=>value.visible==='visible'&&value.focus.includes('xterm-helper-textarea'))
    await text('输出测试参数'); await poll('persisted command and slot',row,value=>value==='printf {word}')
    await enter(); assert.equal(await surface('document.activeElement.dataset.placeholder'),'word')
    console.log(`Mac login PTYs ${first}, ${second}; stty size ${before} → ${after}; 10000 imported commands, ${samples.length} input-to-visible samples, P95 ${p95.toFixed(1)} ms; file import, editing and instance reopen OK`)
  } finally { if (app) await app.close().catch(()=>app.process().kill()); await rm(temp,{recursive:true,force:true}) }
})
