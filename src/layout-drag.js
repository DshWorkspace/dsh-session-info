/** 手柄捕获指针后，落点仍按实际指针位置命中。拖动期间只标记插入线，释放时一次提交。 */
export function dragItem(event, commit) {
  if (event.button !== 0 || !event.isPrimary) return
  const handle = event.currentTarget
  const source = handle.closest('[data-session-item]')
  const panel = handle.closest('[data-session-layout]')
  const { pointerId, clientX, clientY } = event
  const lifetime = new AbortController()
  const options = { signal: lifetime.signal }
  let scroll = panel
  while (scroll && !(scroll.scrollHeight > scroll.clientHeight && /auto|scroll/.test(getComputedStyle(scroll).overflowY))) {
    scroll = scroll.parentElement
  }
  let pointer, mark, frame

  function point() {
    const { clientX: x, clientY: y } = pointer
    const zone = document.elementFromPoint(x, y)?.closest('[data-session-zone]')
    if (!zone || !panel.contains(zone)) return
    const before = [...zone.querySelectorAll('[data-session-item]')].find(row => {
      const rect = row.getBoundingClientRect()
      return row !== source && y < rect.y + rect.height / 2
    })
    return { area: zone.dataset.sessionZone, before: before?.dataset.sessionItem, marker: before ?? zone }
  }

  function update() {
    const marker = point()?.marker
    if (mark !== marker) {
      mark?.removeAttribute('data-session-drop')
      mark = marker
      mark?.setAttribute('data-session-drop', '')
    }
    // 插件详情页与弹窗的滚动容器不同，只滚动当前编辑页的最近一层。
    if (!scroll) return
    const { top, bottom } = scroll.getBoundingClientRect()
    const delta = pointer.clientY < top + 24 ? -8 : pointer.clientY > bottom - 24 ? 8 : 0
    const previous = scroll.scrollTop
    if (delta) scroll.scrollTop += delta
    if (previous !== scroll.scrollTop) frame = requestAnimationFrame(update)
  }

  function cancel() {
    if (lifetime.signal.aborted) return
    lifetime.abort()
    cancelAnimationFrame(frame)
    mark?.removeAttribute('data-session-drop')
    source.removeAttribute('data-session-dragging')
    if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId)
  }

  handle.setPointerCapture(pointerId)
  handle.addEventListener('pointermove', e => {
    if (e.pointerId !== pointerId || (!pointer && Math.hypot(e.clientX - clientX, e.clientY - clientY) < 4)) return
    pointer = e
    source.setAttribute('data-session-dragging', '')
    cancelAnimationFrame(frame)
    update()
  }, options)
  handle.addEventListener('pointerup', e => {
    if (e.pointerId !== pointerId) return
    const moved = !!pointer
    pointer = e
    const drop = moved && point()
    cancel()
    if (drop) commit(drop.area, drop.before)
  }, options)
  handle.addEventListener('lostpointercapture', cancel, options)
  window.addEventListener('blur', cancel, options)
  window.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return
    e.preventDefault()
    e.stopPropagation()
    cancel()
  }, { ...options, capture: true })
  return cancel
}
