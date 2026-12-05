/**
 * comparison.js — 只读比较：只读查询判定（Quick / 比较页用）与两侧表结构差异（字段 / 索引 / 外键）。
 */


export function isReadQuery(sql) {
  const clean = String(sql).replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '').trim()
  return /^(SELECT|SHOW|DESCRIBE|DESC|EXPLAIN)\b/i.test(clean) && !/\b(INTO\s+(?:OUTFILE|DUMPFILE)|FOR\s+UPDATE)\b/i.test(clean) && !/;\s*\S/.test(clean)
}

export function structureDiff(left, right) {
  const fields = (detail) => {
    const objects = new Map()
    for (const column of detail.columns || []) objects.set(`column:${column.name}`, { kind: 'column', name: column.name, type: column.dataType || column.type, nullable: column.nullable, default: column.defaultValue ?? column.default, primaryKey: !!(column.pk || column.primaryKey) })
    for (const index of detail.indexes || []) objects.set(`index:${index.name}`, { kind: 'index', name: index.name, columns: index.columns, unique: !!index.unique })
    for (const key of detail.foreignKeys || []) objects.set(`foreign-key:${key.name}`, { kind: 'foreign-key', name: key.name, columns: key.columns, referencedSchema: key.referencedSchema, referencedTable: key.referencedTable || key.targetTable, referencedColumns: key.referencedColumns, onDelete: key.onDelete, onUpdate: key.onUpdate })
    return objects
  }
  const l = fields(left), r = fields(right)
  return [...new Set([...l.keys(), ...r.keys()])].map((key) => ({ key, left: l.get(key), right: r.get(key), status: !l.has(key) ? 'right-only' : !r.has(key) ? 'left-only' : JSON.stringify(l.get(key)) === JSON.stringify(r.get(key)) ? 'equal' : 'different' }))
}
