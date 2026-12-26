/** 托盘和主界面共用任务格式。只有主界面在读取成功后备份和迁移旧清单。 */
export const KEY = 'todos_v2'
export const uid = () => globalThis.crypto.randomUUID()
// order 为可选字段：旧数据没有 order 时走默认排序，完全向后兼容
export const normalize = (t) => ({
  id: typeof t.id === 'string' ? t.id : uid(),
  text: String(t.text || '').slice(0, 500),
  done: !!t.done,
  pinned: !!t.pinned,
  createdAt: Number(t.createdAt) || Date.now(),
  updatedAt: Number(t.updatedAt) || Date.now(),
  due: /^\d{4}-\d{2}-\d{2}$/.test(t.due) ? t.due : '',
  priority: ['normal', 'high', 'low'].includes(t.priority) ? t.priority : 'normal',
  list: String(t.list || '收件箱'),
  tags: Array.isArray(t.tags) ? t.tags.map(String) : [],
  note: String(t.note || ''),
  subtasks: Array.isArray(t.subtasks)
    ? t.subtasks.filter((s) => s && typeof s.text === 'string').map((s) => ({ text: s.text, done: !!s.done }))
    : [],
  archived: !!t.archived,
  order: Number.isFinite(t.order) ? t.order : null,
})

export async function readTodos(load) {
  const data = await load(KEY)
  if (data) {
    if (data.version !== 2 || !Array.isArray(data.tasks)) throw Error('待办数据格式异常，未覆盖原数据')
    const tasks = data.tasks.map(normalize)
    const lists = [...new Set(['收件箱', ...(data.lists || []), ...tasks.map((task) => task.list)])]
    return { tasks, lists }
  }
  const legacy = (await load('todos_v1')) ?? []
  if (!Array.isArray(legacy)) throw Error('旧待办数据格式异常')
  const tasks = legacy.filter((task) => task && typeof task.text === 'string').map(normalize)
  return { tasks, lists: ['收件箱'], legacy }
}
