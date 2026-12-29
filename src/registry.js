/** 注册与注销都按实例生效，同一 ID 重装后，旧插件的清理函数不能撤掉新项。 */
export function createRegistry(builtins, wrapIcon) {
  let items = builtins
  const listeners = new Set()
  function update(next) {
    items = next
    for (const listener of listeners) listener()
  }
  return {
    getSnapshot: () => items,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    register({ id, label, Icon, resolve, observe, run, conditional = false, defaultIconOnly = false, mobileArea }) {
      if (typeof id !== 'string' || !/^.+\/.+$/.test(id) || !label || !Icon) {
        throw new TypeError('A session bar item requires a package/id, label and Icon')
      }
      if (items.some(item => item.id === id)) throw new Error('Duplicate session bar item: ' + id)
      const lifetime = new AbortController()
      const item = {
        id, Icon: wrapIcon(Icon), conditional, defaultIconOnly, defaultArea: 'hidden',
        // 扩展只能建议在移动端菜单中提供入口，不能主动占据常驻位置。
        mobileArea: mobileArea === 'more' ? 'more' : 'hidden',
        label() {
          try {
            const text = typeof label === 'function' ? label() : label
            if (typeof text === 'string' && text) return text
          } catch (error) { console.warn(id, error) }
          return id
        },
        resolve, observe, run, signal: lifetime.signal,
      }
      update([...items, item])
      return () => {
        if (lifetime.signal.aborted) return
        lifetime.abort()
        update(items.filter(value => value !== item))
      }
    },
  }
}

/** 外部项只返回展示数据。读取出错时不影响相邻按钮或编辑器。 */
function read(item, target) {
  if (item.signal.aborted) return null
  try {
    const value = item.resolve ? item.resolve(target) : {}
    if (!value) return null
    const { text, tooltip, disabledReason, active } = value
    return {
      text: typeof text === 'string' ? text : undefined,
      tooltip: typeof tooltip === 'string' ? tooltip : undefined,
      disabledReason: typeof disabledReason === 'string' ? disabledReason : undefined,
      active: active === true,
    }
  } catch (error) {
    console.warn(item.id, error)
    return null
  }
}

/** 一次绑定只服务一个输入框。状态变化独立刷新，注销或换会话时取消订阅和未完成操作。 */
export function observeItems(items, target) {
  let values = new Map()
  let life
  const pending = new Set()
  return {
    getSnapshot: () => values,
    subscribe(listener) {
      const controller = life = new AbortController()
      const initial = new Map()
      for (const item of items) {
        const signal = AbortSignal.any([item.signal, controller.signal])
        if (signal.aborted) continue
        const refresh = () => {
          if (signal.aborted) return
          values = new Map(values).set(item, read(item, target))
          listener()
        }
        try {
          for (const source of item.observe?.(target) ?? []) {
            const stop = source.subscribe(refresh)
            signal.addEventListener('abort', () => {
              try { stop() } catch (error) { console.warn(item.id, error) }
            }, { once: true })
          }
          initial.set(item, read(item, target))
        } catch (error) { console.warn(item.id, error) }
      }
      values = initial
      return () => controller.abort()
    },
    async execute(item, auto) {
      if (!item.run || !values.has(item) || !life || life.signal.aborted || pending.has(item)) return
      const value = read(item, target)
      if (!value || value.disabledReason || (auto && !value.active)) return
      const signal = AbortSignal.any([life.signal, item.signal])
      pending.add(item)
      try {
        await item.run(target, signal)
      } catch (error) {
        if (!signal.aborted) throw error
      } finally {
        pending.delete(item)
      }
    },
  }
}
