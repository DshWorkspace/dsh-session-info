// 在独立的 DSH 插件生命周期中注册一项动态信息和一个快捷操作，不导入被测插件。
window.__ModuleLoader__.load({
  id: 'session-info-fixture',
  factory(require) {
    const { IconClockOutlineRegular: Icon } = require('@deepseek-ai/dsh-client-ui-primitives')
    return {
      apply(ctx) {
        const events = new Set()
        const fixture = {
          calls: [],
          count: 1,
          listeners: () => events.size,
          update(count) {
            fixture.count = count
            for (const notify of events) notify()
          },
        }
        window.sessionBarFixture = fixture
        ctx.effect(() => () => { delete window.sessionBarFixture })
        ctx.inject(['contextMenus'], scope => scope.effect(() => scope.contextMenus.register({
          id: 'session-info-fixture.workspace', target: 'workspace', order: 50,
          resolve(workspace) {
            return [{ id: 'inspect', label: 'Fixture workspace', run() { fixture.workspace = workspace } }]
          },
        })))
        ctx.inject(['dshSessionBar'], scope => scope.effect(() => {
          const { register } = scope.dshSessionBar
          const status = {
            id: 'session-info-fixture/count', label: 'Fixture count', Icon, conditional: true,
            resolve: () => ({ text: 'Cases ' + fixture.count, active: fixture.count > 0 }),
            observe: () => [{ subscribe(notify) { events.add(notify); return () => events.delete(notify) } }],
          }
          const action = {
            id: 'session-info-fixture/open', label: 'Fixture action', Icon,
            run(target) { fixture.calls.push({ ...target }) },
          }
          const stop = register(status)
          const remove = register(action)
          try { register(status) } catch { fixture.duplicateRejected = true }
          return () => { stop(); remove() }
        }))
      },
    }
  },
})
