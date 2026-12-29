import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { branchRoute } from '../src/branch.js'

function reader(lookup) {
  const route = branchRoute({ typert: { lookups: new Map([['workspaceFileScope', { resolve: lookup }]]) } })
  return async (sessionId, extras = {}) => {
    const url = new URL(route.path, 'http://localhost')
    url.search = new URLSearchParams({ sessionId, ...extras })
    const response = await route.fetch(new Request(url))
    assert.equal(response.headers.get('Cache-Control'), 'no-store')
    return response.json()
  }
}

const local = rootDir => ({ host: { kind: 'local' }, rootDir })

async function directory(t) {
  const runtime = resolve(import.meta.dirname, '../.runtime')
  await mkdir(runtime, { recursive: true })
  const cwd = await mkdtemp(join(runtime, '分支 test-'))
  t.after(() => rm(cwd, { recursive: true, force: true }))
  return cwd
}

test('只按 Host 解析的目录读取分支，支持无提交、子目录、关联工作树及分离 HEAD', async t => {
  const cwd = await directory(t)
  const git = (...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim()
  git('init', '-q', '-b', 'main')
  const subdir = join(cwd, '代码')
  const tree = join(cwd, 'secondary')
  await mkdir(subdir)
  const scopes = {
    native: { roots: [local(subdir)] },
    'codex:thread': { workspaceRoot: tree },
    'acp:agent:one:two': { roots: [local(tree)] },
  }
  const read = reader(id => scopes[id])
  assert.deepEqual(await read('native'), { cwd: subdir, branch: 'main' })
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgSign=false',
    'commit', '--allow-empty', '-qm', 'init')
  git('worktree', 'add', '-q', '-b', 'feat/测试', tree)
  git('tag', 'feat/测试')
  assert.deepEqual(await read('codex:thread'), { cwd: tree, branch: 'feat/测试' })
  assert.deepEqual(await read('native', { cwd: tree }), { cwd: subdir, branch: 'main' })
  git('-C', tree, 'switch', '-q', '--detach')
  assert.deepEqual(await read('acp:agent:one:two'), { cwd: tree, branch: git('rev-parse', '--short', 'HEAD') })
})

test('空标识和网页草稿不会进入可接受自选目录的文件查询', async () => {
  const ids = []
  const read = reader(id => ids.push(id))
  const draft = 'web-new-01234567-1234-4123-8123-0123456789ab:/project'
  for (const id of ['', draft, 'codex:' + draft]) assert.equal(await read(id), null)
  assert.deepEqual(ids, [])
})

test('不把远程、多个根或无法访问的会话按本地仓库显示', async t => {
  const cwd = await directory(t)
  execFileSync('git', ['init', '-q', '-b', 'main', cwd])
  const scopes = {
    remote: { roots: [{ host: { kind: 'exec-host' }, rootDir: cwd }], workspaceRoot: cwd },
    ambiguous: { roots: [local(cwd), local(join(cwd, 'other'))] },
    missing: { workspaceRoot: join(cwd, 'missing') },
    relative: { workspaceRoot: '.' },
  }
  const read = reader(id => scopes[id])
  for (const id of [...Object.keys(scopes), 'unknown']) assert.equal(await read(id), null)
  assert.equal(await reader(async () => { throw new Error('denied') })('private'), null)
})

test('普通目录不显示分支', async t => {
  const cwd = await directory(t)
  // 夹具位于插件仓库内，限制 Git 的上溯范围以模拟无仓库的工作目录。
  const previous = process.env.GIT_CEILING_DIRECTORIES
  process.env.GIT_CEILING_DIRECTORIES = resolve(cwd, '..')
  t.after(() => {
    if (previous === undefined) delete process.env.GIT_CEILING_DIRECTORIES
    else process.env.GIT_CEILING_DIRECTORIES = previous
  })
  assert.equal(await reader(() => ({ roots: [local(cwd)] }))('plain'), null)
})
