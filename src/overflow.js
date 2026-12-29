// 留给每个项目的最小可读宽度。实际文字由 flex 截断，足够宽时仍按内容铺开。
function minimum(item) {
  if (item.iconOnly) return 28
  if (item.id === 'directory') return 116
  if (item.id === 'agent') return 78
  if (item.id === 'running') return 80
  return 58
}

/** 靠近两端的项目优先保留。溢出只改变本次渲染，不回写用户布局。 */
export function fitItems(items, width) {
  const left = items.filter(item => item.area === 'left')
  const right = items.filter(item => item.area === 'right')
  const more = items.filter(item => item.area === 'more')
  const order = [...left, ...right.slice().reverse()]
  const priority = item => item.id === 'directory' ? 3 : item.id === 'running' && item.active ? 2 : item.id === 'newSession' ? 1 : 0
  let remaining = width - 28
  const retained = new Set()
  for (const item of order.sort((a, b) => priority(b) - priority(a))) {
    const space = minimum(item) + 2
    if (space <= remaining || (item.id === 'directory' && remaining >= 30)) {
      retained.add(item)
      remaining -= space
    }
  }
  const shown = item => retained.has(item)
  return {
    left: left.filter(shown),
    right: right.filter(shown),
    more: [...left, ...right].filter(item => !shown(item)).concat(more),
  }
}
