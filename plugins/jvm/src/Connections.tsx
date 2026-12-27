/** 登录凭据交给宿主密钥库。私钥只保留本次文件选择的句柄，使用后即释放。 */
import { useState } from 'react'
import type { Profile, Target } from './shared/contracts'
import { Button, Choice, Icon, Input, Modal, Tool } from './controls'
import { api, call, errorText, type Workbench } from './useWorkbench'
import { simple } from './format'
import { LaunchTool } from './Startup'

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
  const [secret, change] = useState(''),
    [error, warn] = useState(''),
    [saving, save] = useState(false)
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
      const same =
        profile?.key === config.key &&
        profile?.username === config.username &&
        profile?.host === config.host &&
        profile?.port === config.port
      config.secretRef = same ? profile?.secretRef : undefined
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
      await work.saveProfiles([...work.profiles.filter((p) => p.id !== entry.id), config])
      committed = true
      if (profile?.secretRef && config.secretRef !== profile.secretRef)
        await api.vault.remove(profile.secretRef).catch(work.fail)
      if (work.list[config.id]) await work.disconnect(config.id)
      close()
      await work.refresh(config.id, () => call('connect', config, handle))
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
      title={profile ? '服务器连接' : '添加服务器'}
      close={() => {
        if (!saving) close()
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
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
            placeholder={profile?.secretRef ? '留空沿用当前账号保存的凭据' : '保存至 eNest 密钥库'}
          />
        </label>
        <details>
          <summary>分组和备注</summary>
          {field('group', '分组')}
          {field('note', '备注')}
        </details>
        {error && (
          <p className="danger" role="alert">
            {error}
          </p>
        )}
        <div className="bar">
          {profile ? (
            <Button
              disabled={saving}
              onClick={() =>
                void call('forget', profile.host.toLowerCase() + ':' + profile.port).catch((e) =>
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
            {entry.key ? '选择私钥并连接' : '保存并连接'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
export function Sidebar({
  work,
  login,
  choose,
}: {
  work: Workbench
  login: (profile?: Profile) => void
  choose: (target: Target) => void
}) {
  const [q, query] = useState(''),
    [fold, collapse] = useState<string[]>([])
  const [remove, confirm] = useState<Profile>()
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
            {source && (
              <Tool
                icon="refresh"
                title="刷新应用列表"
                disabled={work.busy}
                onClick={() => void work.refresh(id)}
              />
            )}
            {profile && (
              <>
                <Tool icon="edit" title="连接设置" disabled={work.busy} onClick={() => login(profile)} />
                {source ? (
                  <Tool
                    icon="close"
                    title="断开服务器"
                    disabled={work.busy}
                    onClick={() => void work.disconnect(id).catch(work.fail)}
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
                onClick={() =>
                  profile.key || !profile.secretRef
                    ? login(profile)
                    : void work.refresh(id, () => call('connect', profile))
                }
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
        {!work.profiles.length && (
          <Button className="add-server" disabled={work.busy} onClick={() => login()}>
            <Icon name="plus" />
            添加服务器
          </Button>
        )}
      </div>
      <div className="side-foot">
        {!!work.profiles.length && (
          <Button disabled={work.busy} onClick={() => login()}>
            <Icon name="plus" />
            添加服务器
          </Button>
        )}
        <LaunchTool />
        <Button disabled={work.busy} onClick={() => void work.run('import')}>
          <Icon name="folderOpen" />
          导入诊断文件
        </Button>
      </div>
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
