/**
 * providerSettings.mjs — AI 供应商设置区块（即插即用）：列表 / 添加 / 编辑 / 删除 / 设为默认 / 拉取模型。
 * 业务插件在自己的设置页里留一个容器，调 mountProviderSettings(root, { requestDialog }) 即可；
 * 存储与密钥经 models.mjs 走 createAiAssistant({ namespace }) 指定的命名空间，这里不额外传。
 * 弹窗是本模块自建的原生 <dialog>，样式只用 --dbai-* 变量（providers.css）。
 */

import { pluginErrorMessage } from '@enest/plugin-kit/plugin-error-message'
import { listProviders, saveProvider, removeProvider, setDefaultProvider, fetchModels, normalizeBaseUrl } from './models.mjs'
import { svgIcon } from './panel/icons.mjs'

const esc = (text) => String(text ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;')

/* ── HTML 拼装：只收展示数据，事件与异步都在下面的控制器里 ── */

const TRASH_ICON = '<svg class="nav-icon" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h12M8 6V4.5A1.5 1.5 0 0 1 9.5 3h1A1.5 1.5 0 0 1 12 4.5V6M6 6l.7 10a1.5 1.5 0 0 0 1.5 1.4h3.6a1.5 1.5 0 0 0 1.5-1.4L14 6"/></svg>'

function rowMarkup(provider) {
  const meta = [provider.model, normalizeBaseUrl(provider.baseUrl), provider.secretRef ? '已存密钥' : '无密钥'].filter(Boolean).join(' · ')
  return `
    <li class="dbai-provider-row" data-provider="${esc(provider.id)}">
      <div class="dbai-provider-copy">
        <strong>${esc(provider.name)}</strong>${provider.isDefault ? ' <span class="dbai-provider-default">默认</span>' : ''}
        <small>${esc(meta)}</small>
      </div>
      <div class="dbai-provider-actions">
        ${provider.isDefault ? '' : `<button type="button" class="dbai-provider-btn" data-act="default" data-id="${esc(provider.id)}">设为默认</button>`}
        <button type="button" class="dbai-provider-btn dbai-provider-icon" data-act="edit" data-id="${esc(provider.id)}" title="编辑" aria-label="编辑${esc(provider.name)}">${svgIcon('edit')}</button>
        <button type="button" class="dbai-provider-btn dbai-provider-icon dbai-provider-danger" data-act="remove" data-id="${esc(provider.id)}" title="删除" aria-label="删除${esc(provider.name)}">${TRASH_ICON}</button>
      </div>
    </li>`
}

function listMarkup(providers) {
  return `
    <div class="dbai-provider-head">
      <h2 class="dbai-provider-title">AI 助手 · 模型供应商</h2>
      <button type="button" class="dbai-provider-btn dbai-provider-primary" data-act="add">添加供应商</button>
    </div>
    <p class="dbai-provider-help">接口需兼容 OpenAI Chat Completions。服务地址缺少协议或版本路径时默认补全 HTTPS 和 /v1；API Key 只存本机凭据库，由宿主注入鉴权。</p>
    ${providers.length
      ? `<ul class="dbai-provider-list">${providers.map(rowMarkup).join('')}</ul>`
      : '<p class="dbai-provider-empty pk-empty-state is-compact">尚未添加可供助手使用的模型供应商。</p>'}
    <p class="dbai-provider-status" data-role="status" role="status" aria-live="polite"></p>`
}

function formMarkup(provider) {
  return `
    <div class="dbai-provider-form">
      <label class="dbai-provider-field"><span>名称</span><input data-k="name" autocomplete="off" value="${esc(provider.name || '')}"></label>
      <label class="dbai-provider-field"><span>服务地址</span><input data-k="baseUrl" inputmode="url" autocomplete="off" spellcheck="false" placeholder="https://api.example.com/v1" value="${esc(provider.baseUrl || '')}"></label>
      <div class="dbai-provider-field"><label for="dbai-provider-model">模型</label><div class="dbai-provider-model"><input id="dbai-provider-model" data-k="model" list="dbai-provider-models" autocomplete="off" spellcheck="false" value="${esc(provider.model || '')}"><button type="button" class="dbai-provider-btn" data-act="fetch">拉取模型列表</button></div><datalist id="dbai-provider-models"></datalist></div>
      <label class="dbai-provider-field"><span>API Key</span><input data-k="secret" type="password" autocomplete="new-password"${provider.secretRef ? ' placeholder="已保存，留空保留"' : ''}></label>
      <label class="dbai-provider-check"><input data-k="isDefault" type="checkbox" ${provider.isDefault !== false ? 'checked' : ''}>设为默认供应商</label>
    </div>
    <p class="dbai-provider-hint" data-role="hint" role="status"></p>
    <div class="dbai-provider-footer"><button type="button" class="dbai-provider-btn" data-act="cancel">取消</button><button type="button" class="dbai-provider-btn dbai-provider-primary" data-act="save">保存</button></div>`
}

/* ── 列表区块 ── */

/**
 * 把供应商列表渲染进 root 并绑定增删改、设默认、拉模型。
 * @param {HTMLElement} root 容器；重复调用会先清空再渲染，切换设置分区时可直接复用
 * @param {object} options
 * @param {(args: { title: string, message: string, confirmLabel: string }) => Promise<boolean>} options.requestDialog
 *   插件给出的确认框，目前只在删除供应商时调用；返回 false 就不删
 * @param {(text: string) => void} [options.notify] 操作结果提示（「供应商已保存」）；不给就只刷列表
 * @returns {Promise<{ refresh: () => Promise<void>, destroy: () => void }>}
 */
export async function mountProviderSettings(root, { requestDialog, notify } = {}) {
  root.classList.add('dbai-provider-settings')
  let disposed = false
  let dialog = null

  /** 重画列表；焦点尽量留在原来那一行（编辑后那一行还在）或「添加」按钮上 */
  async function refresh() {
    const providers = await listProviders()
    if (disposed || !root.isConnected) return
    const active = document.activeElement
    const previousRow = root.contains(active) ? active.closest('[data-provider]') : null
    const restore = previousRow || (root.contains(active) && active.matches('[data-act=add]') ? active : null)
    const previousId = previousRow?.dataset.provider
    root.innerHTML = listMarkup(providers)
    if (!restore) return
    const target = (previousId && root.querySelector(`[data-act=edit][data-id="${CSS.escape(previousId)}"]`)) || root.querySelector('[data-act=add]')
    target?.focus({ preventScroll: true })
  }

  function setStatus(text, kind = '') {
    const node = root.querySelector('[data-role=status]')
    if (!node) return
    node.textContent = text || ''
    node.dataset.state = kind
  }

  /* 列表上所有按钮的统一入口：按 data-act 分发 */
  root.onclick = async (event) => {
    const button = event.target.closest('button[data-act]')
    if (!button || !root.contains(button)) return
    const id = button.dataset.id
    try {
      if (button.dataset.act === 'add') openForm()
      else if (button.dataset.act === 'edit') openForm((await listProviders()).find((item) => item.id === id))
      else if (button.dataset.act === 'default') { await setDefaultProvider(id); await refresh(); notify?.('已设为默认供应商') }
      else if (button.dataset.act === 'remove') {
        const provider = (await listProviders()).find((item) => item.id === id)
        const name = provider?.name || provider?.model || '未命名'
        if (requestDialog && !await requestDialog({ title: '删除 AI 供应商', message: `将删除供应商“${name}”及其密钥引用。历史会话和消息不会被删除。`, confirmLabel: '删除' })) return
        await removeProvider(id)
        await refresh()
      }
    } catch (error) {
      setStatus(pluginErrorMessage(error, '无法更新供应商设置，请稍后重试。'), 'error')
    }
  }

  /* ── 添加 / 编辑表单：原生 <dialog>，showModal 自带顶层与焦点圈 ── */

  function openForm(provider = {}) {
    if (dialog) dialog.close()
    const opener = document.activeElement
    dialog = document.createElement('dialog')
    dialog.className = 'dbai-provider-dialog'
    dialog.setAttribute('aria-label', provider.id ? '编辑供应商' : '添加供应商')
    dialog.innerHTML = `
      <header class="dbai-provider-dialog-head"><strong>${provider.id ? '编辑供应商' : '添加供应商'}</strong><button type="button" class="dbai-provider-btn dbai-provider-icon" data-act="close" aria-label="关闭">×</button></header>
      <div class="dbai-provider-dialog-body">${formMarkup(provider)}</div>`
    document.body.append(dialog)
    // 弹窗内的按键不冒泡到插件的全局快捷键 / 终端
    dialog.addEventListener('keydown', (event) => event.stopPropagation())
    const opened = dialog
    dialog.addEventListener('close', () => {
      opened.remove()
      if (dialog !== opened) return
      dialog = null
      // 焦点还给打开它的那个按钮；列表已重画、那个按钮没了，就退到「添加供应商」
      if (opener?.isConnected && root.contains(opener)) opener.focus({ preventScroll: true })
      else root.querySelector('[data-act=add]')?.focus({ preventScroll: true })
    })

    const body = dialog.querySelector('.dbai-provider-dialog-body')
    const hint = body.querySelector('[data-role=hint]')
    const get = (key) => body.querySelector(`[data-k=${key}]`)
    // 拉取模型沿用已存密钥：编辑时改了地址也能带鉴权去拉；保存时 secretRef 由 saveProvider 按 id 自己接上
    const draft = () => ({
      id: provider.id,
      name: get('name').value.trim(),
      baseUrl: get('baseUrl').value.trim(),
      model: get('model').value.trim(),
      secret: get('secret').value,
      secretRef: provider.secretRef || '',
      isDefault: get('isDefault').checked
    })

    opened.querySelector('[data-act=close]').onclick = () => opened.close()
    body.querySelector('[data-act=cancel]').onclick = () => opened.close()
    body.querySelector('[data-act=fetch]').onclick = async (event) => {
      const button = event.currentTarget
      button.disabled = true
      const loading = document.createElement('span')
      loading.className = 'pk-loading-state is-compact'
      loading.textContent = '正在拉取模型…'
      hint.replaceChildren(loading)
      try {
        const models = await fetchModels(draft())
        body.querySelector('#dbai-provider-models').innerHTML = models.map((model) => `<option value="${esc(model)}"></option>`).join('')
        hint.textContent = models.length ? `拉取到 ${models.length} 个模型，输入框可选择` : '网关未返回模型列表'
      } catch (error) {
        hint.textContent = pluginErrorMessage(error, '无法拉取模型列表，请检查服务地址和密钥。')
      } finally {
        button.disabled = false
      }
    }
    body.querySelector('[data-act=save]').onclick = async (event) => {
      const button = event.currentTarget
      button.disabled = true
      try {
        await saveProvider(draft())
        opened.close()
        notify?.('供应商已保存')
        await refresh()
      } catch (error) {
        hint.textContent = pluginErrorMessage(error, '无法保存供应商，请检查填写的内容。')
        button.disabled = false
      }
    }
    dialog.showModal()
    get('name').focus()
  }

  await refresh()
  return {
    refresh,
    /** 设置页销毁时调用：关掉还开着的表单，之后的异步刷新不再碰 DOM */
    destroy() {
      disposed = true
      root.onclick = null
      dialog?.close()
    }
  }
}
