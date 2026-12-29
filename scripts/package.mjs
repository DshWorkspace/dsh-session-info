import { execFileSync } from 'node:child_process'
import { mkdir, readdir, rm, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import pkg from '../package.json' with { type: 'json' }

const directory = resolve('artifacts')
await mkdir(directory, { recursive: true })
const archive = execFileSync(process.execPath, [
  process.env.npm_execpath, 'pack', '--ignore-scripts', '--quiet', '--pack-destination', directory,
], { encoding: 'utf8' }).trim()

// 仅管理当前插件的安装包，保留本次产物和最近三份历史版本。
const pattern = new RegExp('^' + RegExp.escape(pkg.name) + '-[0-9][\\w.+-]*\\.tgz$')
const history = []
for (const file of await readdir(directory, { withFileTypes: true })) {
  if (!file.isFile() || file.name === archive || !pattern.test(file.name)) continue
  const path = join(directory, file.name)
  history.push({ path, time: (await stat(path)).mtimeMs })
}
for (const { path } of history.sort((a, b) => b.time - a.time).slice(3)) await rm(path)
console.log(join(directory, archive))
