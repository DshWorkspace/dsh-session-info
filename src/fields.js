// 仅供未编辑过的桌面/移动端布局继承旧版开关。
export const fields = ['directory', 'newSession', 'agent', 'branch']
export const areas = ['left', 'right', 'more', 'hidden']

/** 保存的顺序包含已停用的插件。展示时再与可用项取交集，编辑其他项不会抹掉它的位置。 */
export function resolveLayout(saved, legacy, items) {
  let rows
  if (saved) {
    try { rows = JSON.parse(saved) } catch { /* 无法读取时按未定制处理。 */ }
  }
  const result = new Map()
  const customized = Array.isArray(rows)
  if (customized) {
    for (const row of rows) {
      if (typeof row?.id !== 'string' || !areas.includes(row.area) || result.has(row.id)) continue
      const { id, area, iconOnly, auto, restoreArea } = row
      const item = { id, area, iconOnly: !!iconOnly, auto: !!auto }
      if (area === 'hidden' && areas.includes(restoreArea) && restoreArea !== 'hidden') item.restoreArea = restoreArea
      result.set(id, item)
    }
  }
  for (const { id, defaultArea, defaultIconOnly, conditional } of items) {
    if (result.has(id)) continue
    const hide = !customized && fields.includes(id) && legacy?.[id] === false
    result.set(id, {
      id, area: hide ? 'hidden' : defaultArea ?? 'hidden', iconOnly: !!defaultIconOnly, auto: !!conditional,
    })
  }
  return [...result.values()]
}

/** before 指定同一区域的下一项；省略即移至区尾。开关只改可见性，保留原来的相对顺序。 */
export function moveItem(rows, id, area, before, keepOrder = false) {
  const index = rows.findIndex(row => row.id === id)
  const row = rows[index]
  if (before === id || !row) return rows
  if (row.area === area && rows.slice(index + 1).find(value => value.area === area)?.id === before) return rows
  const item = { ...row, area }
  if (area !== 'hidden') delete item.restoreArea
  else if (row.area !== 'hidden') item.restoreArea = row.area
  const next = [...rows]
  if (keepOrder) {
    next[index] = item
    return next
  }
  next.splice(index, 1)
  const target = before === undefined
    ? next.length
    : next.findIndex(value => value.area === area && value.id === before)
  if (target < 0) return rows
  next.splice(target, 0, item)
  return next
}
