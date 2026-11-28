import { spawn } from 'node:child_process'
import type { DriverProcessRuntime } from '@backend/drivers'
import type { QueryResult } from '@backend/contracts/ssh-db'

const source = `
const { DatabaseSync, constants: C } = require('node:sqlite');
let db;
process.once('disconnect', () => process.exit(0));
function wire(v) { if(typeof v==='bigint')return v.toString(); if(v instanceof Uint8Array)return {$binary:Buffer.from(v).toString('base64')}; return v; }
process.on('message', ({id,type,path,readOnly,sql,params,maxRows}) => {
  if(type==='close') {
    try { db?.close(); } finally { process.exit(0); }
  }
  try {
    if(type==='open') {
      if(db)throw new Error('SQLite connection already open');
      db = new DatabaseSync(path, {readOnly,allowExtension:false});
      if(typeof db.setAuthorizer!=='function')throw new Error('SQLite host authorizer is unavailable');
      db.exec('PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY');
      db.setAuthorizer((action,arg1,arg2)=> {
        if(action===C.SQLITE_ATTACH || action===C.SQLITE_DETACH)return C.SQLITE_DENY;
        if(action===C.SQLITE_PRAGMA && ['temp_store_directory','data_store_directory','writable_schema','trusted_schema','temp_store'].includes(String(arg1).toLowerCase()))return C.SQLITE_DENY;
        if(action===C.SQLITE_FUNCTION && ['load_extension','readfile','writefile','eval'].includes(String(arg2 || arg1).toLowerCase()))return C.SQLITE_DENY;
        if(action===C.SQLITE_CREATE_VTABLE && !['fts3','fts4','fts5','rtree','rtree_i32'].includes(String(arg2).toLowerCase()))return C.SQLITE_DENY;
        return C.SQLITE_OK;
      });
      process.send({id});
      return;
    }
    const started=Date.now(), stmt=db.prepare(sql); stmt.setReadBigInts(true); if(stmt.setReturnArrays)stmt.setReturnArrays(true);
    const cols=stmt.columns().map(c=>({name:c.name,dataType:c.type})); let rows=[],affectedRows,truncated=false,bytes=0;
    const bindings=Array.isArray(params)?params:(params?[params]:[]);
    if(cols.length) { for(const row of stmt.iterate(...bindings)) { if(rows.length>=maxRows){truncated=true;break;} const values=Array.isArray(row)?row.map(wire):cols.map(c=>wire(row[c.name]));bytes+=Buffer.byteLength(JSON.stringify(values));if(bytes>6*1024*1024)throw new Error('Result exceeds 6 MiB; narrow the query');rows.push(values); } }
    else {const result=stmt.run(...bindings);affectedRows=Number(result.changes);}
    process.send({id,result:{sql,columns:cols,rows,rowCount:rows.length,affectedRows,truncated,durationMs:Date.now()-started}});
  } catch(error) { process.send({id,error:error.message}); }
});`

export class SqliteConnection {
  readonly ready: Promise<void>
  readonly exited: Promise<void>
  private readonly child: ReturnType<typeof spawn>
  private failure?: Error
  private stopTimer?: ReturnType<typeof setTimeout>
  private sequence = 0
  private readonly pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>()

  constructor(path: string, readOnly: boolean, runtime: DriverProcessRuntime) {
    const env: NodeJS.ProcessEnv = { ELECTRON_RUN_AS_NODE: '1' }
    if (process.platform === 'win32') env.SystemRoot = process.env.SystemRoot
    const child = this.child = spawn(runtime.appExecPath, ['--max-old-space-size=128', '--eval', source], {
      env, stdio: ['ignore', 'ignore', 'ignore', 'ipc'], serialization: 'advanced', windowsHide: true
    })
    this.exited = new Promise(resolve => {
      const finish = () => {
        if (this.stopTimer) clearTimeout(this.stopTimer)
        child.removeListener('exit', finish)
        child.removeListener('close', finish)
        if (!this.failure) this.failure = new Error('SQLite connection closed; reconnect to continue')
        for (const pending of this.pending.values()) pending.reject(this.failure)
        this.pending.clear()
        resolve()
      }
      child.once('exit', finish)
      child.once('close', finish)
    })
    child.on('error', error => { void this.close(error) })
    child.once('disconnect', () => { void this.close() })
    child.on('message', (message: { id: number; error?: string; result?: QueryResult }) => {
      const pending = this.pending.get(message?.id)
      if (!pending || this.failure) return
      this.pending.delete(message.id)
      if (message.error) pending.reject(new Error(message.error)); else pending.resolve(message.result)
    })
    const spawned = new Promise<number>((resolve, reject) => {
      child.once('spawn', () => resolve(child.pid!))
      child.once('error', reject)
    })
    this.ready = spawned.then(async pid => {
      const tracking = runtime.trackProcess(pid)
      void Promise.allSettled([this.exited, tracking]).then(() => runtime.untrackProcess(pid)).catch(() => {})
      await tracking
      await this.request({ type: 'open', path, readOnly })
    })
  }

  private request<T>(message: Record<string, unknown>): Promise<T> {
    if (this.failure) return Promise.reject(this.failure)
    const id = ++this.sequence
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve: value => resolve(value as T), reject })
      try { this.child.send({ ...message, id }, error => { if (error) void this.close(error) }) }
      catch (error) { void this.close(error as Error) }
    })
  }

  async execute(sql: string, params?: unknown[] | Record<string, unknown>, maxRows = 1000): Promise<QueryResult> {
    await this.ready
    return this.request({ type: 'execute', sql, params, maxRows })
  }

  close(error?: Error): Promise<void> {
    if (this.failure) return this.exited
    this.failure = error ?? new Error('SQLite connection closed; reconnect to continue')
    const kill = () => this.child.kill('SIGKILL')
    if (error || this.pending.size || !this.child.connected) kill()
    else {
      this.stopTimer = setTimeout(kill, 75).unref()
      try { this.child.send({ type: 'close' }, sendError => { if (sendError) kill() }) }
      catch { kill() }
    }
    return this.exited
  }
}
