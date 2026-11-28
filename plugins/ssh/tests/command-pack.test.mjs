import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { byteSize, parsePack, slotError, templateParts } from '../src/js/packs/format.js'
import { builtInPacks } from '../src/js/packs/builtins.js'
import { createLibrary } from '../src/js/packs/library.js'
import { indexPack, searchPacks } from '../src/js/packs/search.js'

const example = JSON.parse(await readFile(new URL('../src/js/packs/example.json',import.meta.url),'utf8'))
const mac = {os:'macos',shell:'zsh'}, select = (books,line,target) => searchPacks(books,line,target).map(item => item.fullCommand)
function storage() {
  const values = new Map(), receipts = []
  return { receipts, get:async key => structuredClone(values.get(key)), commit:async operations => { assert.ok(operations.length <= 100 && byteSize(operations) < 8*1024*1024); operations.forEach(op => { assert.ok(op.op === 'remove' || byteSize(op.value) <= 512*1024) }); for (const op of operations) { if (op.op === 'remove') values.delete(op.key); else values.set(op.key,structuredClone(op.value)) } receipts.push(operations) } }
}
test('format rejects invalid declarations, controls, duplicate IDs and unhandled versions',() => {
  const pack = parsePack(example), entry = pack.commands[0]; assert.equal(templateParts(entry.template,entry.placeholders).filter(part => typeof part !== 'string').length,2)
  for (const diff of [{schemaVersion:2},{target:{os:['unix']}},{commands:[entry,entry]},{commands:[{...entry,template:'echo {unknown}'}]},{commands:[{...entry,template:'printf\rhidden'}]},{commands:[{...entry,runAtStartup:true}]}]) assert.throws(()=>parsePack({...pack,...diff}))
  assert.deepEqual(templateParts('echo {{pid}}',[]),['echo {pid}']); assert.ok(slotError({key:'pid',type:'pid',required:true},'-1')); assert.equal(slotError({key:'pid',type:'pid',required:false},''),'')
})
test('target-specific built-ins, mixed matching, pinyin and initials',() => {
  const books = builtInPacks().map(indexPack)
  for (const query of ['杀掉进程','shadiaojincheng','sha diao jin cheng','sdjc','kill 进程','force process']) assert.ok(select(books,query,mac).includes('kill -9 {pid} {xxx}'))
  assert.ok(select(books,'apt',{os:'linux',distro:'ubuntu',shell:'bash'}).length); assert.deepEqual(select(books,'apt',{os:'linux',distro:'fedora',shell:'bash'}),[])
  assert.deepEqual(select(books,'杀掉进程',{os:'windows',shell:'cmd'}),['taskkill /PID {pid} /F']); assert.deepEqual(select(books,'杀掉进程',{os:'windows',shell:'pwsh'}),['Stop-Process -Id {pid}']); assert.deepEqual(select(books,'杀掉进程',null),[])
})
test('one durable mutation for migration, edits, shards, rollback and restoring built-ins',async () => {
  const db = storage(), open = () => createLibrary({storage:db}), legacy = [{command:"echo '{word}'",description:'旧命令'}], library = open(); await library.load(legacy)
  assert.equal(db.receipts.length,1); assert.equal(library.get('user.migrated').commands.length,1)
  const imported = {...example,commands:Array.from({length:4000},(_,index)=>({...example.commands[0],id:`item-${index}`}))}; await library.save(imported); assert.ok(db.receipts.at(-1).length>2)
  await assert.rejects(library.save(imported),/变化/); await library.toggle(imported.id); const second = open(); await second.load(legacy); assert.equal(db.receipts.length,3); assert.equal(second.enabled(imported.id),false); assert.deepEqual(second.get(imported.id),parsePack(imported))
  const previous = second.get('builtin.unix'); await second.save({...previous, name:'修改'},previous); assert.equal(second.modified(previous.id),true); await second.reset(previous.id,second.get(previous.id)); assert.equal(second.get(previous.id).name,previous.name)
  const old = second.get(imported.id), commit = db.commit; db.commit = async () => { throw Error('quota') }; await assert.rejects(second.save({...old,version:'2'},old),/quota/); assert.equal(second.get(old.id),old); db.commit = commit
  await second.reset(old.id,old); assert.ok(db.receipts.at(-1).some(item=>item.op==='remove')); assert.equal(second.get(old.id),undefined)
})
import { commandTokens, syntaxStyle } from '../src/js/commandHighlight.js'

test('syntax ranges preserve shell text and restrict custom palette values',()=>{
  const styles=syntaxStyle({palette:'custom',colors:{command:'url(invalid)',string:'#aabbee'},keywords:['production']},true)
  assert.match(styles.colors.command,/^#[0-9a-f]{6}$/);assert.equal(styles.colors.string,'#aabbee')
  for(const [shell,line,check] of [['cmd','echo %PATH% | find /I production',['command','variable','operator','command','option','keyword']],['pwsh',"Get-Item -Path '文 件' | Select-Object -First 2",['command','option','string','operator','command','option','number']],['bash',"FOO=x printf '%s' $HOME # 中文",['variable','command','string','variable','comment']]]){
    const tokens=commandTokens(line,shell,styles.words);assert.deepEqual(tokens.map(token=>token.kind),check);assert.ok(tokens.every((token,index)=>token.start<token.end && (!index||tokens[index-1].end<=token.start)))
  }
})
