import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { withPhone } from './host.mjs'

/** 独立移动端页面从同一 Profile 读取手机布局，桌面缩窄和真正的手机应使用不同偏好。 */
async function checkPhone(page) {
  await withPhone(page, async phone => {
    const bar = phone.locator('[data-session-info]:visible')
    await bar.locator('[data-info=project]').waitFor()
    assert.equal(await bar.locator('[data-info=directory]').innerText(), 'Alpha')
    await bar.locator('[data-info=project]').tap()
    await phone.getByRole('searchbox', { name: 'Search project sessions' }).waitFor()
    if (process.env.SCREENSHOTS) await phone.screenshot({ path: resolve('.runtime/phone.png') })
    assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  })
}

/** 真实表单、指针及键盘操作。切换预览设备时，桌面上的信息栏继续使用桌面布局。 */
export async function checkCustomize(page) {
  const bar = page.locator('[data-session-info]:visible')
  const current = bar.locator('[data-info=currentSession]')
  assert.equal(await current.getAttribute('data-icon-only'), 'true')
  assert.match(await current.getAttribute('aria-label'), /Current session .*Testing Alpha/)
  // 右键空白处仍然进入布局设置，按钮自己的右键则只弹出原生菜单。
  await bar.click({ button: 'right' })
  const menu = name => page.getByRole('menuitem', { name, exact: true })
  const dialog = page.getByRole('dialog', { name: 'Customize session bar' })
  const tab = name => dialog.getByRole('tab', { name, exact: true })
  const zone = key => dialog.locator('[data-session-zone="' + key + '"]')
  const item = id => '[data-session-item="' + id + '"]'
  const handle = id => dialog.locator(item(id) + ' [data-session-handle]:enabled')
  const options = id => dialog.locator(item(id) + ' [data-session-options]')
  const reset = dialog.getByRole('button', { name: 'Reset to default' })
  await tab('Desktop').waitFor()
  await zone('right').locator(item('currentSession')).waitFor()
  await options('currentSession').click()
  await menu('Icon and text').click()
  await current.getByText('Testing Alpha', { exact: true }).waitFor()
  await dialog.getByRole('button', { name: 'Close', exact: true }).click()
  // DSH 自动生成的标题很短，显式改名以覆盖长标题更新和截断。
  await current.click()
  await page.getByRole('menuitem', { name: /^Rename/ }).click()
  const title = page.getByRole('textbox', { name: 'Session name', exact: true })
  const longName = 'Testing Alpha 跨工作区会话导航和菜单操作'
  await title.fill(longName)
  await title.press('Enter')
  await current.getByText(longName, { exact: true }).waitFor()
  const desktop = page.viewportSize()
  await page.setViewportSize({ ...desktop, width: 430 })
  await bar.locator('[data-info=branch]').waitFor({ state: 'hidden' })
  assert.ok(await current.evaluate(el => {
    const text = el.lastElementChild
    return text.scrollWidth > text.clientWidth && getComputedStyle(text).textOverflow === 'ellipsis'
      && el.getAttribute('aria-label').endsWith(text.textContent)
  }), '长标题应截断显示，按钮仍提供完整名称')
  assert.ok(await bar.evaluate(el => el.scrollWidth <= el.clientWidth))
  await page.setViewportSize(desktop)
  await bar.locator('[data-info=more]').click()
  await menu('Customize session bar').click()
  await options('currentSession').click()
  await menu('Move to more').click()
  await zone('more').locator(item('currentSession')).waitFor()
  await dialog.getByRole('button', { name: 'Close', exact: true }).click()
  await bar.locator('[data-info=more]').click()
  await page.getByRole('menuitem', { name: /Current session .*Testing Alpha/ }).click()
  await menu('Pin session').waitFor()
  await page.keyboard.press('Escape')
  await menu('Pin session').waitFor({ state: 'hidden' })
  await bar.locator('[data-info=more]').click()
  await menu('Customize session bar').click()
  await handle('previous').dragTo(handle('agent'), { targetPosition: { x: 10, y: 5 } })
  await zone('left').locator(item('previous') + ' + ' + item('agent')).waitFor()
  await handle('previous').press('ArrowUp')
  await zone('left').locator(item('previous') + ' + ' + item('newSession')).waitFor()
  assert.ok(await bar.locator('[data-info=previous]').isDisabled(), '固定的后退按钮在首个会话中保留位置')
  await zone('more').locator(item('forward')).waitFor()
  await options('directory').click()
  await menu('Icon only').click()
  const icon = bar.locator('[data-info=directory][data-icon-only]')
  await icon.waitFor()

  await tab('Mobile').click()
  await zone('more').locator(item('previous')).waitFor()
  await options('project').click()
  await menu('Move to right').click()
  await zone('right').locator(item('project')).waitFor()
  assert.equal(await icon.count(), 1)
  assert.equal(await bar.locator('[data-info=project]').count(), 0)
  if (page.context().browser().browserType().name() === 'chromium') await checkPhone(page)

  await tab('Desktop').click()
  await zone('left').locator(item('previous')).waitFor()
  await zone('more').locator(item('project')).waitFor()
  await reset.click()
  await zone('more').locator(item('previous')).waitFor()
  await bar.locator('[data-info=currentSession][data-icon-only]').waitFor()
  await bar.locator('[data-info=directory]:not([data-icon-only])').waitFor()
  await tab('Mobile').click()
  await zone('right').locator(item('project')).waitFor()
  await reset.click()
  await zone('more').locator(item('project')).waitFor()
  await dialog.getByRole('button', { name: 'Close', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
}
