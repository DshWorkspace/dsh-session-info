import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, symlink, writeFile } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import { createInterface } from 'node:readline'
import pkg from '../package.json' with { type: 'json' }

/** 在同一隔离 Profile 中开启独立触屏页面，复用原页的登录与上次会话。 */
export async function withPhone(page, check) {
  const phone = await page.context().browser().newPage({
    locale: 'en-US', hasTouch: true, viewport: { width: 390, height: 760 },
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36',
    storageState: await page.context().storageState(), permissions: ['clipboard-read', 'clipboard-write'],
  })
  try {
    phone.setDefaultTimeout(10000)
    const origin = new URL(page.url()).origin
    await phone.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
    await phone.goto(page.url())
    await check(phone)
  } finally {
    await phone.close()
  }
}

/** 用独立的本地 Profile 启动 DSH。links 供需要自定义 patch 的可选插件使用。 */
export async function openHost(home, { plugins = {}, links = {}, env = {} } = {}) {
  const profile = join(home, 'profiles', 'web')
  const bundles = { ...plugins, [pkg.name]: process.env.SESSION_INFO_DIR || dirname(import.meta.dirname) }
  const dependencies = {}
  await mkdir(join(profile, 'node_modules'), { recursive: true })
  for (const [name, dir] of Object.entries({ ...links, ...bundles })) {
    const target = join(profile, 'node_modules', name)
    await mkdir(dirname(target), { recursive: true })
    await symlink(dir, target, 'dir')
    dependencies[name] = 'link:' + relative(profile, dir)
  }
  await writeFile(join(profile, 'package.json'), JSON.stringify({
    name: 'session-info-test', private: true, dependencies,
    dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', ...Object.keys(bundles)] } },
  }))
  const host = spawn(process.env.DSH_BIN || 'dsh', ['web', '--no-open', '--host', '127.0.0.1', '--port', '0'], {
    cwd: home,
    env: {
      ...process.env, HOME: home, DSH_HOME: home, TMPDIR: home, XDG_CACHE_HOME: join(home, 'cache'),
      CODEX_HOME: join(home, 'codex'), DSH_CODEX_SOCKET: join(home, 'unused.sock'),
      DEEPSEEK_API_KEY: 'test', DEEPSEEK_BASE_URL: 'http://127.0.0.1:1',
      GIT_CEILING_DIRECTORIES: dirname(home), ...env,
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  const exited = once(host, 'close')
  async function close() {
    if (host.exitCode === null) host.kill()
    await exited
  }
  try {
    for await (const line of createInterface({ input: host.stdout, signal: AbortSignal.timeout(30000) })) {
      if (line.startsWith('dsh web: ')) return { url: new URL(line.slice(9).trim()), close }
    }
    throw new Error('DSH Web 未输出启动地址')
  } catch (error) {
    await close()
    throw error
  }
}
