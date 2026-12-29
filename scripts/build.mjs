import { readFile } from 'node:fs/promises'
import { build } from 'esbuild'
import pkg from '../package.json' with { type: 'json' }

// 路径工具随插件打包。React、会话与控件由页面提供，避免加载两份宿主运行时。
const license = await readFile(new URL('./LICENSE', import.meta.resolve('@deepseek-ai/dsh-util-workspace-path/package.json')), 'utf8')
await build({
  absWorkingDir: import.meta.dirname + '/..',
  entryPoints: ['src/client.jsx'],
  outfile: 'dist/client.js',
  bundle: true, platform: 'browser', format: 'cjs', jsx: 'automatic',
  loader: { '.css': 'text' },
  external: pkg.dsh.client.external,
  banner: { js: `/*! @deepseek-ai/dsh-util-workspace-path\n${license}*/\nwindow.__ModuleLoader__.load({ id: ${JSON.stringify(pkg.name)}, factory: require => { const module = { exports: {} };` },
  footer: { js: 'return module.exports; } });' },
})
