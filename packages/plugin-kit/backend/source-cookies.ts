/** 阅读器按来源隔离登录状态。卸载和普通保存走同一队列，迟到的请求只持有已失效的旧会话。 */
type Cookie = { name: string; value: string; domain: string }
type Jar = Record<string, Cookie[]>
type HostRequest = (method: string, params: Record<string, unknown>) => Promise<unknown>

export class SourceCookies {
  private readonly jars = new Map<string, Jar>()
  private loading?: Promise<void>
  private writes = Promise.resolve()

  constructor(private readonly host: HostRequest) {}

  load(): Promise<void> {
    this.loading ??= this.host('storage.get', { key: 'cookies.jar' }).then(stored => {
      if (!stored || typeof stored !== 'object') return
      for (const [source, jar] of Object.entries(stored)) {
        if (jar && typeof jar === 'object') this.jars.set(source, jar)
      }
    }).catch(error => { this.loading = undefined; throw error })
    return this.loading
  }

  /** 只有已加载的源能创建会话。普通网络回包不会新建已卸载的来源。 */
  open(source: string) {
    if (!this.jars.has(source)) this.jars.set(source, {})
  }

  get(source: string, origin: string): Cookie[] {
    return this.jars.get(source)?.[origin]?.map(cookie => ({ ...cookie })) ?? []
  }

  async set(source: string, origin: string, cookies: Cookie[]) {
    const jar = this.jars.get(source)
    if (!jar) return
    if (cookies.length) jar[origin] = cookies
    else delete jar[origin]
    await this.enqueue(async () => {
      await this.host('storage.set', { key: 'cookies.jar', value: Object.fromEntries(this.jars) })
    })
  }

  request(source: string | undefined, url: string) {
    if (!source) return
    const jar = this.jars.get(source)
    if (!jar) return
    const origin = new URL(url).origin
    return {
      header: this.get(source, origin).map(cookie => cookie.name + '=' + cookie.value).join('; '),
      receive: (headers: Headers) => {
        const raw = headers.getSetCookie?.() ?? []
        if (!raw.length || this.jars.get(source) !== jar) return
        const list = this.get(source, origin)
        for (const line of raw) {
          const [pair] = line.split(';')
          const index = pair.indexOf('=')
          if (index <= 0) continue
          const name = pair.slice(0, index).trim()
          const value = pair.slice(index + 1).trim()
          const existing = list.find(cookie => cookie.name === name)
          if (existing) existing.value = value
          else list.push({ name, value, domain: origin })
        }
        void this.set(source, origin, list).catch(() => {})
      }
    }
  }

  async remove<T>(source: string, commit: (remaining: Record<string, Jar>) => Promise<T>) {
    await this.load()
    return this.enqueue(async () => {
      const prior = this.jars.get(source)
      this.jars.delete(source)
      try { return await commit(Object.fromEntries(this.jars)) }
      catch (error) {
        if (prior) this.jars.set(source, prior)
        throw error
      }
    })
  }

  private enqueue<T>(operation: () => Promise<T>) {
    const write = this.writes.then(operation)
    this.writes = write.then(() => {}, () => {})
    return write
  }
}
