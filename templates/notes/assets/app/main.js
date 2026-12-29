// 页面直接使用 eNest 提供的私有存储。读取成功后才允许编辑，以免覆盖旧便笺。
const api = window.enest
const note = document.querySelector('#note')
const statusText = document.querySelector('#status')
const button = document.querySelector('#save')
let dirty = false
let timer
let saving

function showStatus(message, failed = false) {
  statusText.textContent = message
  statusText.classList.toggle('error', failed)
  button.textContent = failed ? '重试' : '保存'
  button.disabled = !dirty && !failed
}

async function load() {
  showStatus('正在读取…')
  try {
    const text = await api.storage.get('note')
    if (text != null && typeof text !== 'string') throw new Error('便笺格式异常')
    note.value = text ?? ''
    note.disabled = false
    note.focus()
    showStatus('')
  } catch (error) {
    showStatus('读取失败', true)
    console.error(error)
  }
}

function setDirty(value) {
  if (dirty === value) return
  dirty = value
  api.setDirty(value).catch(console.error)
}

// 写入期间仍可编辑。只有当前内容已收到持久提交回执，才清除未保存标记。
async function persist() {
  while (dirty) {
    const value = note.value
    showStatus('正在保存…')
    try {
      await api.storage.commit([{ op: 'set', key: 'note', value }])
    } catch (error) {
      showStatus('保存失败', true)
      throw error
    }
    if (value === note.value) setDirty(false)
  }
  showStatus('已保存')
}

// 自动保存、手动保存、关闭和休眠共用同一次写入，宿主可等待其完成。
function save() {
  clearTimeout(timer)
  if (!dirty) return
  if (!saving) {
    saving = persist().finally(() => { saving = undefined })
  }
  return saving
}

function saveNow() {
  save()?.catch(console.error)
}

if (typeof api?.storage?.commit !== 'function') {
  statusText.textContent = '请在新版 eNest 中打开便笺'
} else {
  note.addEventListener('input', () => {
    setDirty(true)
    showStatus('待保存')
    clearTimeout(timer)
    timer = setTimeout(saveNow, 400)
  })
  note.addEventListener('keydown', event => {
    if (event.isComposing || !(event.metaKey || event.ctrlKey) || event.key !== 's') return
    event.preventDefault()
    saveNow()
  })
  button.addEventListener('click', () => {
    if (note.disabled) load()
    else saveNow()
  })

  const subscriptions = [
    api.onOut(saveNow),
    api.onSaveRequested(save),
    api.onBeforeSuspend(save),
    api.onBeforeClose(save)
  ]
  api.onDestroy(() => {
    clearTimeout(timer)
    for (const unsubscribe of subscriptions) unsubscribe()
  })
  load()
}
