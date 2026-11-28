import { expect, test } from '@playwright/test'
import { sshFixture } from './ssh-fixture.js'

test('remote file interactions keep the selected row and bind both transfer pickers to the SSH session',async({page})=>{
  await page.addInitScript(()=>{
    function install(host){
      if(!host)return host
      host.backend={call:async(method,args)=>{
        if(method==='ssh.connect')return {sessionId:'file-fixture',target:{os:'linux',distro:'ubuntu',shell:'bash'}}
        if(method==='ssh.workbench'){
          const [request]=args;window.__calls.push(['rpc',request]);if(request.action==='files.preview')return {kind:'text',mime:'text/plain',size:7,mtime:0};if(request.action==='files.read')return {content:'fixture',hash:'version'};if(request.action.startsWith('transfer.'))return request.action==='transfer.list'?[]:{id:'transfer'};return host.ssh.workbench(request)
        }
        if(method==='ssh.sftp.list'){const path=args[0].path;return path==='.'?[{name:'folder',type:'dir',size:0},{name:'readme.txt',type:'file',size:7}]:[{name:'nested.txt',type:'file',size:7}]}
        return ['ssh.listSessions','ssh.monitor.list','ssh.monitor.sync'].includes(method)?[]:true
      }}
      host.localFiles.pick=async options=>{window.__calls.push(['picker',options]);return [{id:'local-handle',kind:options.kind,name:options.kind==='directory'?'chosen-dir':'chosen.txt'}]};return host
    }
    let value=install(window.enest);Object.defineProperty(window,'enest',{configurable:true,get:()=>value,set:host=>{value=install(host)}})
  })
  await sshFixture(page);await page.evaluate(async()=>{const bridge=window.SshWorkbenchBridge;await bridge.connectProfile(bridge.store.findProfile('dev'))});await expect.poll(()=>page.evaluate(()=>window.SshWorkbenchBridge.activeSession()?.sessionId)).toBe('file-fixture')
  const files=page.locator('.wb-remote-explorer'),row=files.locator('[data-path="./readme.txt"]'),dir=files.locator('[data-path="./folder"]'),pane=page.locator('.wb-editor-pane.open'),menu=page.locator('#ctx-menu.show')
  const show=async()=>{await page.locator('[data-navigation=files]').click();await expect(files).toBeVisible()}
  await show();await row.click();await expect(row).toHaveAttribute('aria-selected','true');await row.dblclick();await expect(pane.locator('strong')).toHaveText('文本编辑');await pane.locator('[data-back-files]').click();await row.focus();await page.keyboard.press('Space');await expect(pane.locator('pre')).toHaveText('fixture');await pane.locator('[data-back-files]').click()
  await dir.dblclick();await expect(files.locator('[data-path="./folder/nested.txt"]')).toBeVisible();await files.locator('[data-act=back]').click();await expect(row).toBeVisible()
  for(const [action,kind,name] of [['upload','file','chosen.txt'],['upload-folder','directory','chosen-dir']]){await files.locator(`[data-act="${action}"]`).click();await expect.poll(()=>page.evaluate(()=>window.__calls.filter(([name])=>name==='picker').at(-1)?.[1])).toEqual({kind,access:'read',multiple:true});await expect.poll(()=>page.evaluate(()=>window.__calls.filter(([name,value])=>name==='rpc'&&value.action==='transfer.upload').at(-1)?.[1].destination)).toBe('./'+name);await show()}
  await dir.click({button:'right'});await expect(menu).toBeVisible();await menu.getByText('下载整个文件夹…',{exact:true}).click();await expect.poll(()=>page.evaluate(()=>window.__calls.find(([name,value])=>name==='rpc'&&value.action==='transfer.download')?.[1])).toMatchObject({sessionId:'file-fixture',path:'./folder',localHandleId:'local-handle'})
  await page.evaluate(()=>window.__mode('quick'));await page.setViewportSize({width:670,height:420});await show();await row.dblclick();await expect(pane).toBeVisible();await expect(pane.locator('.wb-preview-terminal')).toBeVisible();await pane.locator('.wb-preview-terminal').click();await expect(page.locator('#app')).toHaveAttribute('data-view','terminal');await expect(files).not.toBeVisible()
})
