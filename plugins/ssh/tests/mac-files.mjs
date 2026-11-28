import assert from 'node:assert/strict'
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export async function verifyMacFiles({temp,app,surface,poll,session,input,text,key,enter,click,ready,command,log,capture}) {
  const directory=join(await realpath(temp),'工作文件 #100%'), name='note one.txt', filename=join(directory,name), editor='.wb-editor-pane.open'
  await mkdir(directory);await writeFile(filename,'原文\n');await writeFile(join(directory,'image.bin'),Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aOUcAAAAASUVORK5CYII=','base64'))
  const wav=Buffer.alloc(44+8000,128);wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);wav.writeUInt32LE(8000,28);wav.writeUInt16LE(1,32);wav.writeUInt16LE(8,34);wav.write('data',36);wav.writeUInt32LE(8000,40);await writeFile(join(directory,'sound.wav'),wav)
  await writeFile(join(directory,'clip.webm'),Buffer.from('GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwH/////////EU2bdKtNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHLTbuMU6uEElTDZ1OsggEY7AEAAAAAAABoAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmpSrXsYMPQkBNgIxMYXZmNjEuNy4xMDBXQYxMYXZmNjEuNy4xMDAWVK5ryK4BAAAAAAAAP9eBAXPFiKZUSiFJ+EgEnIEAIrWcg3VuZIiBAIaFVl9WUDmDgQEj44OEO5rKAOCQsIEQuoEQmoECVbCEVbmBARJUw2fbc3OfY8CAZ8iZRaOHRU5DT0RFUkSHjExhdmY2MS43LjEwMHNztmPAi2PFiKZUSiFJ+EgEZ8ilRaOHRU5DT0RFUkSHmExhdmM2MS4xOS4xMDEgbGlidnB4LXZwOR9DtnWl54EAo6CBAACAgkmDQgAA8AD2ADgkHBhKAAAwYAAAEL///UiMAA==','base64'))
  await app.evaluate(({dialog},folder)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[folder]})},directory)
  const mouse=async(selector,count=1,button='left')=>{
    const coords=await surface(`(()=>{const node=document.querySelector(${JSON.stringify(selector)});node.scrollIntoView({block:'nearest'});const box=node.getBoundingClientRect();return {x:box.x+box.width/2,y:box.y+box.height/2}})()`)
    for(let index=1;index<=count;index++)for(const type of ['mousePressed','mouseReleased'])await input('Input.dispatchMouseEvent',{...coords,type,button,clickCount:index})
  }
  const row=name=>`[data-local-name=${JSON.stringify(name)}]`, back=()=>click('[data-back-files]'), inEditor=()=>surface(`!!document.activeElement.closest('${editor}')`)
  const resize=width=>app.evaluate(({BaseWindow},width)=>{const win=BaseWindow.getAllWindows().find(win=>win.contentView.children.some(child=>child.webContents?.getURL().includes('/out/renderer/index.html'))||win.webContents?.getURL().includes('/out/renderer/index.html'));win.setSize(width,win.getSize()[1])},width)
  const layout=()=>surface(`({width:document.querySelector('#app').clientWidth,overlay:document.querySelector('#app').dataset.rightOverlay,inline:document.querySelector('#app').dataset.rightOpen,columns:${session}.term.getSize().cols})`)
  await resize(1380);await poll('wide viewport',layout,v=>v.width>1010)
  await click('[data-navigation=files]');await click('[data-choose-root]');await poll('authorized file listing',()=>surface(`!!document.querySelector(${JSON.stringify(row(name))})`))
  await mouse(row(name),2);await poll('double-click focuses editor',inEditor)
  assert.ok(await surface(`(()=>{const terminal=${session}.term.el.getBoundingClientRect(),pane=document.querySelector('${editor}').getBoundingClientRect();return terminal.width>150 && pane.width>150 && terminal.right<=pane.left+2})()`))
  const wide=await layout();assert.ok(wide.columns>=80);await capture('wide-files');await resize(880);const narrow=await poll('narrow drawer preserves terminal width',layout,v=>v.overlay==='true'&&v.columns>=80);await capture('narrow-files');await resize(1380);await poll('restored dock',layout,v=>v.inline==='true'&&v.columns>=80)
  await text('保存 ');await key('s','KeyS',83,4);await poll('saved from editor',()=>readFile(filename,'utf8'),value=>value.includes('保存'))
  await text('草稿');await writeFile(filename,'外部修改\n');await key('s','KeyS',83,4);await poll('conflict remains visible',()=>surface(`document.querySelector('${editor} .wb-editor-message')?.textContent`),value=>value?.includes('已被修改'))
  assert.equal(await readFile(filename,'utf8'),'外部修改\n');await back();assert.match(await surface("document.querySelector('.wb-resume-files').textContent"),/未保存/)
  await click('.wb-resume-files');await click('[data-reload]');await click('#confirm-ok');await poll('reloaded current version',()=>surface(`document.querySelector('${editor} .wb-editor-message')?.textContent`),value=>value==='已重新加载');await back()
  await mouse(row(name));await key(' ','Space',32);await poll('space opens read only',()=>surface("document.querySelector('.wb-text-preview')?.textContent"),value=>value==='外部修改\n');await back()
  for(const [file,check] of [['image.bin','img.naturalWidth===1'],['sound.wav','audio.readyState>=1 && audio.duration===1'],['clip.webm','video.readyState>=1 && video.videoWidth===16']]) {
    const type=check.split('.')[0];await mouse(row(file),2);await poll(`decoded ${file}`,()=>surface(`(()=>{const ${type}=document.querySelector('${editor} ${type}');return !!${type} && ${check}})()`)); await capture('preview-'+type)
    const url=await surface(`document.querySelector('${editor} ${type}').src`);await back();assert.ok(await surface(`fetch(${JSON.stringify(url)}).then(()=>false,()=>true)`))
  }
  await mouse(row(name),1,'right');await poll('positioned file menu',()=>surface(`(()=>{const menu=document.querySelector('#ctx-menu.show'),rect=menu?.getBoundingClientRect();return !!rect&&getComputedStyle(menu).position==='fixed'&&rect.top>=0&&rect.bottom<=innerHeight})()`));await key('Escape','Escape',27)
  assert.equal(await surface('document.activeElement.dataset.localName'),name)
  const localId=await surface(`${session}.tabId`);await surface(`window.SshWorkbenchBridge.setActiveTab([...window.SshWorkbenchBridge.sessions.keys()].find(id=>id!==${JSON.stringify(localId)}))`)
  await poll('workspace authorization isolated per tab',()=>surface(`!document.querySelector('[data-local-name]') && !!document.querySelector('[data-choose-root]')`));await surface(`window.SshWorkbenchBridge.setActiveTab(${JSON.stringify(localId)})`);await poll('files restored in source session',()=>surface(`!!document.querySelector('[data-local-name]')`))
  await click('.wb-focus-terminal');await poll('terminal focus layout',layout,v=>v.inline==='false'&&v.columns>wide.columns);await click('.wb-focus-terminal');await poll('focus layout restored',layout,v=>v.inline==='true')
  await surface(`window.dispatchEvent(new CustomEvent('ssh-terminal-command',{detail:'terminal'}))`);await ready()
  await command(`cat '${filename}'`);assert.match(await log(),/^外部修改$/m)
  await surface(`${session}.term.focus()`);await text(`vim '${filename}'`);await key('O','KeyO',79,12);await poll('one-time command opens editor',inEditor);assert.ok(await surface(`${session}.draft.active`));await back();await surface(`${session}.draft.focus()`);await key('Escape','Escape',27)
  await click('[data-navigation=settings]');await click('[data-section=terminal]');await click('[name=openFileCommands]');await click('.wb-settings-form button[type=submit]');await click('[data-back]')
  await command(`cd '${directory}'`);await poll('literal CWD in prompt',()=>surface(`${session}.term.readCommand()?.cwd`),value=>value===directory)
  const before=await ready();await surface(`${session}.term.focus()`);await text(`cat '${name}'`);await enter();await poll('optional cat stays out of PTY',()=>surface(`({preview:document.querySelector('.wb-text-preview')?.textContent,editing:${session}.draft.active,phase:${session}.draft.phase,line:${session}.draft.text,enabled:window.SshStore.state.ui.openFileCommands})`),state=>state.preview==='外部修改\n'&&!state.editing);assert.equal(await surface(`${session}.term.readCommand().promptId`),before.id)
  await back();await surface(`window.dispatchEvent(new CustomEvent('ssh-terminal-command',{detail:'terminal'}))`);await command(`cat '${filename}' | wc -c`);assert.match(await log(),/^\s*13$/m)
  console.log(`Mac file sidebar: ${wide.width}px / ${wide.columns} terminal columns docked, ${narrow.width}px / ${narrow.columns} columns with drawer; double-click, focus mode, scoped handles, save/conflict, readonly cat, literal vim shortcut, pipe and PNG/WAV/WebM verified`)
}
