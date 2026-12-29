import assert from 'node:assert/strict'
import { resolve } from 'node:path'

/** 独立移动端页面从同一 Profile 读取手机布局，桌面缩窄和真正的手机应使用不同偏好。 */
async function checkPhone(page) {
  const phone = await page.context().browser().newPage({
    locale: 'en-US', hasTouch: true, viewport: { width: 390, height: 760 },
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36',
    storageState: await page.context().storageState(),
  })
  try {
    phone.setDefaultTimeout(10000)
    const origin = new URL(page.url()).origin
    await phone.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
    await phone.goto(page.url())
    const bar = phone.locator('[data-session-info]:visible')
    await bar.locator('[data-info=project]').waitFor()
    assert.equal(await bar.locator('[data-info=directory]').innerText(), 'Alpha')
    await bar.locator('[data-info=project]').tap()
    await phone.getByRole('searchbox', { name: 'Search project sessions' }).waitFor()
    if (process.env.SCREENSHOTS) await phone.screenshot({ path: resolve('.runtime/phone.png') })
    assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  } finally {
    await phone.close()
  }
}

/** 真实表单、指针及键盘操作。切换预览设备时，桌面上的信息栏继续使用桌面布局。 */
export async function checkCustomize(page) {
  const bar = page.locator('[data-session-info]:visible')
  await bar.locator('[data-info=more]').click()
  const menu = name => page.getByRole('menuitem', { name, exact: true })
  await menu('Customize session bar').click()
  const dialog = page.getByRole('dialog', { name: 'Customize session bar' })
  const tab = name => dialog.getByRole('tab', { name, exact: true })
  const zone = key => dialog.locator('[data-session-zone="' + key + '"]')
  const item = id => '[data-session-item="' + id + '"]'
  const handle = id => dialog.locator(item(id) + ' [data-session-handle]:enabled')
  const options = id => dialog.locator(item(id) + ' [data-session-options]')
  const reset = dialog.getByRole('button', { name: 'Reset to default' })
  await tab('Desktop').waitFor()
  await handle('previous').dragTo(handle('agent'), { targetPosition: { x: 10, y: 5 } })
  await zone('left').locator(item('previous') + ' + ' + item('agent')).waitFor()
  await handle('previous').press('ArrowUp')
  await zone('left').locator(item('previous') + ' + ' + item('newSession')).waitFor()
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
  await bar.locator('[data-info=directory]:not([data-icon-only])').waitFor()
  await tab('Mobile').click()
  await zone('right').locator(item('project')).waitFor()
  await reset.click()
  await zone('more').locator(item('project')).waitFor()
  await dialog.getByRole('button', { name: 'Close', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
}
