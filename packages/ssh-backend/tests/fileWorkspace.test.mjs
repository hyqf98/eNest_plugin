import assert from 'node:assert/strict'
import test from 'node:test'
import { generateKeyPairSync } from 'node:crypto'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { link, lstat, mkdir, mkdtemp, open, readFile, readdir, realpath, rm, symlink, unlink, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { Duplex } from 'node:stream'
import { setTimeout as delay } from 'node:timers/promises'
import ssh2 from 'ssh2'
import ts from 'typescript'
import { fileIntent } from '../../../plugins/ssh/src/js/fileIntent.js'

const require=createRequire(import.meta.url)
function source(name,mocks={}) {
  const code=readFileSync(new URL(`../src/${name}.ts`,import.meta.url),'utf8'), module={exports:{}}
  new Function('require','exports','module',ts.transpileModule(code,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(key=>mocks[key]??require(key),module.exports,module)
  return module.exports
}
const preview=source('filePreview')
function transportPair() {
  const pair=[]
  for(const other of [1,0])pair.push(new Duplex({read(){},write(chunk,encoding,done){const data=Buffer.from(chunk);setImmediate(()=>{if(!pair[other].destroyed)pair[other].push(data);done()})},final(done){setImmediate(()=>{if(!pair[other].destroyed)pair[other].push(null);done()})}}))
  return pair
}

test('sidebar command recognition only consumes a literal POSIX file',()=>{
  assert.deepEqual(fileIntent("vim '中 文.txt'",'/workspace','zsh'),{path:'/workspace/中 文.txt',readOnly:false})
  assert.deepEqual(fileIntent('cat -- /tmp/a\\ b','', 'bash'),{path:'/tmp/a b',readOnly:true})
  for(const cmd of ['cat a|less','cat a b','vim -R a','cat $HOME/file','less *.txt','cat $(pwd)','cat x;pwd','cat /tmp/','cat "bad','vim','cat <<EOF','cat file\nls'])assert.equal(fileIntent(cmd,'/workspace','bash'),null,cmd)
  assert.equal(fileIntent('cat file','','bash'),null);assert.equal(fileIntent('cat file','/workspace','pwsh'),null)
  const stamp={size:3,mtime:0};assert.equal(preview.previewDescriptor('spoof.png',Buffer.from([1,0,2]),stamp).kind,'unsupported');assert.equal(preview.previewDescriptor('unsafe.svg',Buffer.from('<svg onload="alert(1)"></svg>'),stamp).kind,'text')
})

function fileChannel(channel,root) {
  const handles=new Map();let sequence=0
  const pathOf=path=>{const target=resolve(root,'.'+path);if(target!==root&&!target.startsWith(root+sep))throw Error('Outside fixture');return target}
  const attrs=stat=>({mode:stat.mode,size:stat.size,mtime:Math.floor(stat.mtimeMs/1000),atime:Math.floor(stat.atimeMs/1000),uid:stat.uid,gid:stat.gid})
  const bind=(event,handler)=>channel.on(event,(id,...args)=>{Promise.resolve().then(()=>handler(id,...args)).catch(error=>channel.status(id,error.code==='ENOENT'?2:4,error.message))})
  const grant=(id,value)=>{const handle=String(++sequence);handles.set(handle,value);channel.handle(id,Buffer.from(handle))}
  bind('LSTAT',async(id,path)=>channel.attrs(id,attrs(await lstat(pathOf(path)))))
  bind('OPEN',async(id,path,flags,attributes)=>grant(id,{file:await open(pathOf(path),ssh2.utils.sftp.flagsToString(flags),attributes.mode||0o600)}))
  bind('CLOSE',async(id,handle)=>{const item=handles.get(handle.toString());await item?.file?.close();handles.delete(handle.toString());channel.status(id,0)})
  bind('FSTAT',async(id,handle)=>channel.attrs(id,attrs(await handles.get(handle.toString()).file.stat())))
  bind('READ',async(id,handle,offset,length)=>{const data=Buffer.alloc(length),{bytesRead}=await handles.get(handle.toString()).file.read(data,0,length,offset);if(bytesRead)channel.data(id,data.subarray(0,bytesRead));else channel.status(id,1)})
  bind('WRITE',async(id,handle,offset,data)=>{await handles.get(handle.toString()).file.write(data,0,data.length,offset);channel.status(id,0)})
  bind('OPENDIR',async(id,path)=>grant(id,{dir:pathOf(path),names:await readdir(pathOf(path))}))
  bind('READDIR',async(id,handle)=>{const item=handles.get(handle.toString()),names=item.names.splice(0);if(!names.length)return channel.status(id,1);channel.name(id,await Promise.all(names.map(async filename=>({filename,longname:filename,attrs:attrs(await lstat(join(item.dir,filename)))}))))})
  bind('MKDIR',async(id,path)=>{await mkdir(pathOf(path));channel.status(id,0)})
  bind('REMOVE',async(id,path)=>{await unlink(pathOf(path));channel.status(id,0)})
  bind('RENAME',async(id,from,to)=>{await link(pathOf(from),pathOf(to));await unlink(pathOf(from));channel.status(id,0)})
}

test('file and folder transfers, conflicts and multi-chunk previews over an in-memory SFTP channel',{timeout:18000},async t=>{
  const temp=await realpath(await mkdtemp(join(tmpdir(),'enest-file-workspace-'))),remote=join(temp,'remote'),input=join(temp,'资料'),output=join(temp,'output')
  const [clientStream,serverStream]=transportPair(),client=new ssh2.Client(),hostKey=generateKeyPairSync('rsa',{modulusLength:2048}).privateKey.export({type:'pkcs1',format:'pem'})
  const transport=new ssh2.Server({hostKeys:[hostKey],debug:message=>{if(process.env.SSH_FIXTURE_DEBUG)t.diagnostic(message)}},peer=>{peer.on('authentication',auth=>auth.accept()).on('ready',()=>peer.on('session',accept=>accept().on('sftp',acceptSftp=>fileChannel(acceptSftp(),remote))));peer.on('error',error=>t.diagnostic(error.message))})
  t.after(async()=>{client.end();clientStream.destroy();serverStream.destroy();await rm(temp,{recursive:true,force:true})})
  await mkdir(remote);await mkdir(join(input,'子 目录','空'),{recursive:true});await mkdir(output)
  const relative='子 目录/内容.txt',bytes=Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),Buffer.alloc(500000,43)])
  await writeFile(join(input,relative),'\uFEFF中文内容\n');await writeFile(join(input,'image.bin'),bytes)
  const connected=once(client,'ready');transport.injectSocket(serverStream);client.connect({sock:clientStream,username:'fixture',readyTimeout:3000});await connected
  const sftp=await new Promise((done,fail)=>client.sftp((error,value)=>error?fail(error):done(value))),session={sessionId:'test',status:'connected',cleanup:new Set()}
  const local=new Map([['input',input],['output',output],['file',join(input,relative)]])
  const files=source('sshFiles',{'./filePreview':preview,'./sshSessionManager':{getSftp:async()=>sftp,requireOwnedSshSession:(owner,id)=>{assert.equal(owner,'ssh');assert.equal(id,'test');return session}},'./hostBridge':{acquirePluginActivity:()=>()=>{},resolveLocalFileHandle:async(_,id)=>{assert.ok(local.has(id));return local.get(id)}}})
  const transfer=async(action,request)=>{const task=await files.startTransfer('ssh',{action,sessionId:'test',...request});for(let tries=0;tries<350;tries++){const result=files.listTransfers('ssh').find(item=>item.id===task.id);if(['completed','failed','cancelled'].includes(result.status))return result;await delay(12)}throw Error('Transfer did not finish')}
  const successful=async(action,request)=>{const task=await transfer(action,request);assert.equal(task.status,'completed',task.error);return task}
  await successful('transfer.upload',{localHandleId:'input',destination:'/资料'});await successful('transfer.upload',{localHandleId:'file',destination:'/single.txt'})
  assert.equal((await lstat(join(remote,'资料/子 目录/空'))).isDirectory(),true)
  const path='/资料/image.bin',info=await files.previewRemoteFile('ssh','test',{action:'files.preview',path});assert.equal(info.mime,'image/png')
  const parts=[];for(let offset=0;offset<info.size;){const data=Buffer.from(await files.previewRemoteFile('ssh','test',{action:'files.previewChunk',path,offset,stamp:info}),'base64');assert.ok(data.length<=preview.RANGE_BYTES);parts.push(data);offset+=data.length}assert.equal(parts.length,2);assert.deepEqual(Buffer.concat(parts),bytes)
  assert.equal((await files.readRemoteFile('ssh','test','/single.txt')).content,'\uFEFF中文内容\n');await assert.rejects(files.writeRemoteFile('ssh','test',{path:'/single.txt',content:'new',expectedHash:'stale'}),/已被修改/)
  await successful('transfer.download',{path:'/资料',localHandleId:'output'});await successful('transfer.download',{path:'/single.txt',localHandleId:'output'})
  assert.deepEqual(await readFile(join(output,'资料/image.bin')),bytes);assert.deepEqual(await readdir(join(output,'资料/子 目录/空')),[]);assert.deepEqual(await readFile(join(output,'single.txt')),await readFile(join(input,relative)))
  await writeFile(join(output,'single.txt'),'keep');assert.equal((await transfer('transfer.download',{path:'/single.txt',localHandleId:'output'})).status,'failed');assert.equal(await readFile(join(output,'single.txt'),'utf8'),'keep')
  await writeFile(join(remote,'资料/image.bin'),'changed');await assert.rejects(files.previewRemoteFile('ssh','test',{action:'files.previewChunk',path,offset:0,stamp:info}),/已变化/)
  await symlink(join(input,relative),join(remote,'link'));assert.equal((await transfer('transfer.download',{path:'/link',localHandleId:'output'})).status,'failed');assert.equal(session.cleanup.size,0)
})
