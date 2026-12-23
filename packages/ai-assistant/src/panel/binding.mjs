/** 助手会话绑定的纯函数：连接、数据库、模式与上下文来源的归一化，不读取 DOM。 */

export function scopeKey(scope) {
  return JSON.stringify([scope?.connectionId || '', scope?.database || '', scope?.schema || ''])
}

export function scopeOfContext(context) {
  const payload = context?.payload
  const object = payload && typeof payload === 'object' ? payload.object : null
  const database = typeof payload?.database === 'string'
    ? payload.database
    : typeof object?.database === 'string' ? object.database : ''
  const schema = typeof payload?.schema === 'string'
    ? payload.schema
    : typeof object?.schema === 'string' ? object.schema : ''
  return {
    connectionId: context?.connectionId || null,
    database,
    schema,
    databaseSpecified: !!database.trim(),
    schemaSpecified: !!schema.trim()
  }
}

export function contextField(context, field) {
  const payload = context?.payload
  const object = payload && typeof payload === 'object' ? payload.object : null
  const value = payload?.[field] ?? object?.[field]
  return typeof value === 'string' ? value : ''
}

export function contextsOfMessage(message) {
  if (Array.isArray(message?.contexts) && message.contexts.length) return message.contexts
  return message?.context ? [message.context] : []
}

export function legacySessionConnection(data, getConnection) {
  if (!data) return null
  if (data.connectionId && getConnection(data.connectionId)) return data.connectionId
  for (let index = (data.messages?.length || 0) - 1; index >= 0; index -= 1) {
    const connectionId = contextsOfMessage(data.messages[index])[0]?.connectionId
    if (connectionId && getConnection(connectionId)) return connectionId
  }
  return null
}

export function legacySessionDetail(data, field) {
  if (typeof data?.[field] === 'string') return data[field]
  for (let index = (data?.messages?.length || 0) - 1; index >= 0; index -= 1) {
    for (const context of contextsOfMessage(data.messages[index])) {
      const value = contextField(context, field)
      if (value) return value
    }
  }
  return ''
}

export function resolveTargetScope(scope, connectionId, currentScope, connection) {
  const connectionIdValue = connectionId || scope?.connectionId || null
  const sameConnection = !!currentScope && currentScope.connectionId === connectionIdValue
  return {
    connectionId: connectionIdValue,
    database: scope?.databaseSpecified
      ? scope.database
      : sameConnection ? currentScope.database : String(scope?.database || connection?.database || ''),
    schema: scope?.schemaSpecified
      ? scope.schema
      : sameConnection ? currentScope.schema : String(scope?.schema || connection?.schema || '')
  }
}

export function scopesDiffer(current, target) {
  if (!current || !target) return false
  return current.connectionId !== target.connectionId
    || (!!target.database && current.database !== target.database)
    || (!!target.schema && current.schema !== target.schema)
}

export function scopeLabel(scope, getConnection) {
  if (!scope?.connectionId) return '未绑定连接'
  const connection = getConnection(scope.connectionId)
  return [
    // 作用域对象的 name 是面板显示用的名字；label 是旧的别名，兼容还在用它的插件
    connection?.name || connection?.driver || connection?.label || scope.connectionId,
    scope.database,
    scope.schema
  ].filter(Boolean).join(' / ')
}
