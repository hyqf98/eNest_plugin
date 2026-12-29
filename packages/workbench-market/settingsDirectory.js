import { createDialog } from '@enest/plugin-kit/workbench'
import { driverIdentity } from './driverIdentity.js'

export function extensionViews(descriptor, expectedType = 'view') {
  const views = descriptor?.views
  if (!views || typeof views !== 'object') return []
  return Object.entries(views).flatMap(([key, view]) => {
    const id = Array.isArray(views) ? view?.id : key
    const type = view?.type ?? 'view'
    return type === expectedType && typeof id === 'string' && /^[\w-]+$/.test(id) && typeof view?.title === 'string' && view.title.trim()
      ? [{ id, title: view.title, type, actions: view.actions }] : []
  })
}

function destinationLabel(name, title) {
  const text = title.trim()
  if (text === name) return '设置'
  const suffix = text.startsWith(name) ? text.slice(name.length) : ''
  return /^[\s:：·–—-]/u.test(suffix) ? suffix.replace(/^[\s:：·–—-]+/u, '') || '设置' : text
}

function settingsEntries(driver) {
  const views = extensionViews(driver, 'settings')
  if (views.length) return views.map(view => ({ view, label: destinationLabel(driver.label, view.title) }))
  const fields = driver?.settings
  if (!Array.isArray(fields) || !fields.length) return []
  const label = fields.length === 1 && fields[0]?.label
  return [{ label: typeof label === 'string' && label.trim() ? label : '参数设置' }]
}

export const hasDriverSettings = driver => settingsEntries(driver).length > 0

function makeDriverMark(driver) {
  const { letters, ink } = driverIdentity(driver.id ?? driver.kind, driver.label)
  const mark = document.createElement('span')
  mark.className = 'wd-driver-mark'
  mark.textContent = letters
  mark.dataset.ink = ink
  mark.setAttribute('aria-hidden', 'true')
  return mark
}

function driverTitle(driver) {
  const title = document.createElement('strong')
  title.className = 'wd-settings-name'
  title.textContent = driver.label
  return title
}

export function renderDriverSettingsList(root, drivers, onOpen, emptyText = '暂无可配置的驱动') {
  const list = document.createElement('ul')
  list.className = 'wd-settings-list'
  list.setAttribute('aria-label', '可配置的驱动')
  for (const driver of drivers) {
    const entries = settingsEntries(driver)
    if (!entries.length) continue
    const group = document.createElement('li')
    group.className = 'wd-driver-entry'
    const grouped = entries.length > 1
    if (grouped) {
      const heading = document.createElement('div')
      heading.className = 'wd-settings-heading'
      heading.append(makeDriverMark(driver), driverTitle(driver))
      group.append(heading)
    }
    for (const entry of entries) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'wd-settings-link'
      button.dataset.driverSettings = driver.id ?? driver.kind
      button.dataset.driverSettingsView = entry.view?.id ?? ''
      button.setAttribute('aria-haspopup', 'dialog')
      const copy = document.createElement('span'), destination = document.createElement('span')
      copy.className = 'wd-settings-copy'
      destination.className = 'wd-settings-destination'; destination.textContent = entry.label
      if (grouped) button.setAttribute('aria-label', `${driver.label}：${entry.label}`)
      else { button.append(makeDriverMark(driver)); copy.append(driverTitle(driver)) }
      copy.append(destination)
      button.append(copy)
      button.addEventListener('click', () => onOpen(driver, entry.view?.id))
      group.append(button)
    }
    list.append(group)
  }
  if (list.childElementCount) {
    root.replaceChildren(list)
    return
  }
  const empty = document.createElement('p')
  empty.className = 'pk-empty-state is-compact'
  empty.setAttribute('role', 'status')
  empty.textContent = emptyText
  root.replaceChildren(empty)
}

export async function selectDriverSetting(driver, viewId) {
  const entries = settingsEntries(driver)
  if (viewId !== undefined) return entries.find(entry => entry.view?.id === viewId)
  if (entries.length <= 1) return entries[0]
  return new Promise(resolve => {
    let selected
    const sheet = createDialog({ title: `${driver.label} 设置`, className: 'wd-settings-picker', onClose: () => resolve(selected) })
    renderDriverSettingsList(sheet.body, [driver], (_driver, id) => { selected = entries.find(entry => entry.view?.id === id); sheet.close() })
    sheet.body.querySelector('button')?.focus({ preventScroll: true })
  })
}
