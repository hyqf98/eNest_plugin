/** 登录凭据交给宿主密钥库。私钥只保留本次文件选择的句柄，使用后即释放。 */
import { useState } from 'react'
import type { Profile, Target } from './shared/contracts'
import { Button, Choice, Icon, Input, Modal, Tool } from './controls'
import { api, call, errorText, type Workbench } from './useWorkbench'
import { simple } from './format'
import { LaunchTool } from './Startup'

function sameAccount(saved: Profile | undefined, value: Profile) {
  return saved?.key === value.key && saved.username === value.username.trim() &&
    saved.host === value.host.trim() && saved.port === value.port
}

export function Login({ work, profile, close }: { work: Workbench; profile?: Profile; close: () => void }) {
  const [entry, set] = useState<Profile>(
    profile || {
      id: crypto.randomUUID(),
      host: '',
      port: 22,
      username: '',
      key: false,
      name: '',
      group: '',
      note: '',
    },
  )
  const [saved, remember] = useState(profile)
  const [retry, markRetry] = useState(false)
  const [secret, change] = useState(''),
    [error, warn] = useState(''),
    [saving, save] = useState(false)
  const reusable = sameAccount(saved, entry)
  const retryOnly = retry && reusable && !secret && saved?.name === entry.name &&
    saved.group === entry.group && saved.note === entry.note
  const field = (
    key: 'name' | 'host' | 'username' | 'group' | 'note',
    label: string,
    placeholder = '',
    required = false,
  ) => (
    <label>
      {label}
      <Input
        value={entry[key]}
        required={required}
        maxLength={180}
        placeholder={placeholder}
        onChange={(e) => set({ ...entry, [key]: e.target.value })}
      />
    </label>
  )
  async function submit() {
    if (saving) return
    save(true)
    warn('')
    let created: string | undefined,
      handle: string | undefined,
      committed = false
    try {
      const config = {
        ...entry,
        name: entry.name.trim() || entry.host.trim(),
        host: entry.host.trim(),
        username: entry.username.trim(),
      }
      if (!config.host || !config.username) throw new Error('请填写服务器地址和账号。')
      config.secretRef = reusable ? saved?.secretRef : undefined
      if (!config.key && !secret && !config.secretRef) throw new Error('请为这个账号填写登录密码。')
      if (config.key) {
        const files = await api.localFiles.pick({ kind: 'file' })
        if (!files?.length) return
        handle = files[0].id
      }
      if (secret) {
        created = (await api.vault.set('jvm.' + crypto.randomUUID(), secret)).secretRef
        config.secretRef = created
      }
      if (!retryOnly) {
        await work.saveProfiles([...work.profiles.filter((p) => p.id !== entry.id), config])
        committed = true
        remember(config)
        set(config)
        change('')
        markRetry(true)
        if (saved?.secretRef && config.secretRef !== saved.secretRef)
          await api.vault.remove(saved.secretRef).catch(work.fail)
      }
      if (work.list[config.id]) await work.disconnect(config.id)
      const connected = await work.refresh(config.id, () => call('connect', config, handle), (e) => warn(errorText(e)))
      if (connected) close()
    } catch (e) {
      warn(errorText(e))
    } finally {
      if (created && !committed) await api.vault.remove(created).catch(work.fail)
      if (handle) await api.localFiles.release([handle]).catch(work.fail)
      save(false)
    }
  }
  return (
    <Modal
      title={saved ? '服务器连接' : '连接服务器'}
      close={() => {
        if (!saving) close()
      }}
    >
      <form className="login-form"
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <fieldset disabled={saving}>
          {field('name', '连接名称', '例如 测试环境')}
          <div className="host-fields">
            {field('host', '服务器地址', '主机名或地址', true)}
            <label>
              端口
              <Input
                type="number"
                required
                min={1}
                max={65535}
                value={entry.port || ''}
                onChange={(e) => set({ ...entry, port: +e.target.value })}
              />
            </label>
          </div>
          <div className="host-fields">
            {field('username', '登录账号', '启动 Java 的账号', true)}
            <label>
              验证方式
              <Choice
                value={entry.key ? '私钥' : '密码'}
                options={['密码', '私钥']}
                change={(v) => {
                  set({ ...entry, key: v === '私钥' })
                  change('')
                }}
                label="验证方式"
              />
            </label>
          </div>
          <label>
            {entry.key ? '私钥口令（可选）' : '密码'}
            <Input
              type="password"
              autoComplete="off"
              value={secret}
              onChange={(e) => change(e.target.value)}
              placeholder={reusable && saved?.secretRef ? '留空沿用当前账号保存的凭据' : '保存至 eNest 密钥库'}
            />
          </label>
          <details>
            <summary>分组和备注</summary>
            {field('group', '分组')}
            {field('note', '备注')}
          </details>
        </fieldset>
        <div className="login-actions">
          {error && (
            <p className="danger" role="alert">
              {error}
            </p>
          )}
          {retry && !saving && <small>连接资料已保存。{entry.key && '重试时请重新选择私钥。'}</small>}
          <div className="bar">
            {saved && reusable ? (
              <Button
                disabled={saving}
                onClick={() =>
                  void call('forget', saved.host.toLowerCase() + ':' + saved.port).catch((e) =>
                    warn(errorText(e)),
                  )
                }
              >
                重置服务器指纹
              </Button>
            ) : (
              <small>通过加密连接查找应用和容器</small>
            )}
            <Button type="submit" disabled={saving} variant="primary">
              {saving ? '正在连接…' : retryOnly ? '重试连接' : entry.key ? '选择私钥并连接' : '保存并连接'}
            </Button>
          </div>
        </div>
      </form>
    </Modal>
  )
}
export function Sidebar({
  work,
  login,
  choose,
  open,
}: {
  work: Workbench
  login: (profile?: Profile) => void
  choose: (target: Target) => void
  open: () => void
}) {
  const [q, query] = useState(''),
    [fold, collapse] = useState<string[]>([])
  const [remove, confirm] = useState<Profile>()
  const [disconnect, askDisconnect] = useState<Profile>()
  const current = work.session?.target
  function section(id: string, title: string, profile?: Profile) {
    const source = work.list[id]
    const targets = (source?.targets || []).filter((t) =>
      [t.name, t.pid, title, t.container].join(' ').toLowerCase().includes(q.toLowerCase()),
    )
    if (source && q && !targets.length) return null
    return (
      <div key={id} className="source">
        <div className="bar">
          <Button
            className="source-title"
            disabled={work.busy}
            title={profile?.note || title}
            onClick={() =>
              source
                ? collapse(fold.includes(id) ? fold.filter((x) => x !== id) : [...fold, id])
                : profile
                  ? login(profile)
                  : void work.refresh('local')
            }
          >
            <Icon name={profile ? 'terminal' : 'monitor'} />
            <span className="clip">{title}</span>
            {source && <Icon name={fold.includes(id) ? 'chevronRight' : 'chevronDown'} size={13} />}
          </Button>
          <div className="inline tools">
            {source && (profile || work.session) && (
              <Button size="sm" disabled={work.busy} onClick={() => void work.refresh(id)}>
                {profile ? '刷新' : '刷新本机'}
              </Button>
            )}
            {profile && (
              <>
                <Tool icon="edit" title="连接设置" disabled={work.busy} onClick={() => login(profile)} />
                {source ? (
                  <Tool
                    icon="close"
                    title="断开服务器"
                    disabled={work.busy}
                    onClick={() => askDisconnect(profile)}
                  />
                ) : (
                  <Tool icon="trash" title="删除连接" disabled={work.busy} onClick={() => confirm(profile)} />
                )}
              </>
            )}
          </div>
        </div>
        {!fold.includes(id) && (
          <>
            {targets.map((t) => {
              const selected =
                current?.source === id &&
                current?.pid === t.pid &&
                current?.container === t.container &&
                current?.started === t.started
              return (
                <Button
                  key={t.id}
                  disabled={work.busy}
                  className={'target ' + (selected ? 'selected' : '')}
                  onClick={() => choose(t)}
                  title={t.name + ' · ' + (t.owner || '')}
                >
                  <i />
                  <span className="shrink">
                    <b className="clip">{t.name.endsWith('.jar') ? t.name : simple(t.name)}</b>
                    <small className="clip">
                      {t.container ? 'Docker · ' + t.container : '进程 ' + t.pid}
                      {t.version ? ' · Java ' + t.version : ''}
                    </small>
                  </span>
                </Button>
              )
            })}
            {source?.notes.map((n, i) => (
              <small className="source-note" key={i}>
                {n}
              </small>
            ))}
            {!source && profile && (
              <Button
                className="link connect-link"
                disabled={work.busy}
                onClick={() => login(profile)}
              >
                连接服务器
              </Button>
            )}
          </>
        )}
      </div>
    )
  }
  return (
    <aside className="sidebar">
      <label className="search">
        <Icon name="search" />
        <Input type="search" placeholder="搜索应用或进程号" value={q} onChange={(e) => query(e.target.value)} />
      </label>
      <div className="sources">
        {section('local', '本机')}
        {[...new Set(work.profiles.map((p) => p.group))].map((group) => (
          <div key={group}>
            <small className="group-label">{group || '服务器'}</small>
            {work.profiles.filter((p) => p.group === group).map((p) => section(p.id, p.name, p))}
          </div>
        ))}
      </div>
      <div className="side-foot">
        {work.session && <Button disabled={work.busy} onClick={() => login()}>连接服务器</Button>}
        <LaunchTool />
        {work.session && <Button disabled={work.busy} onClick={open}>导入诊断文件</Button>}
      </div>
      {disconnect && (
        <Modal title="断开服务器" close={() => askDisconnect(undefined)}>
          <p>断开「{disconnect.name}」的连接？{current?.source === disconnect.id && '当前分析和采样结果将被清空。'}</p>
          <div className="bar">
            <Button onClick={() => askDisconnect(undefined)}>返回</Button>
            <Button variant="danger" disabled={work.busy} onClick={() => {
              void work.disconnect(disconnect.id).catch(work.fail)
              askDisconnect(undefined)
            }}>断开服务器</Button>
          </div>
        </Modal>
      )}
      {remove && (
        <Modal title="删除连接" close={() => confirm(undefined)}>
          <p>删除「{remove.name}」的登录资料和保存的凭据？</p>
          <div className="bar">
            <Button onClick={() => confirm(undefined)}>取消</Button>
            <Button
              variant="danger"
              onClick={() => {
                void work.remove(remove).catch(work.fail)
                confirm(undefined)
              }}
            >
              删除连接
            </Button>
          </div>
        </Modal>
      )}
    </aside>
  )
}
