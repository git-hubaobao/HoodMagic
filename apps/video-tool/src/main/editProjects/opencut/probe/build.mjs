// Run from tmp/f-opencut. Only the locked source tree and SRI-verified packages are inputs.
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { resolve, join } from 'node:path'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
const require = createRequire(import.meta.url)
const { build } = require(require.resolve('esbuild', { paths: [require.resolve('vite')] }))
const here = fileURLToPath(new URL('.', import.meta.url))
if (process.cwd() !== resolve(here, '../../../../../../../tmp/f-opencut')) throw Error('Expected isolated fixture')
const git = (...args) => execFileSync('git', ['-C', 'source', ...args], { encoding: 'utf8' }).trim()
if (git('rev-parse', 'HEAD') !== 'cf5e79e919144200294fb9fed22a222592a0aeea' ||
    git('status', '--porcelain', '-uall', '--', 'apps/web/src', 'apps/web/tsconfig.json', 'apps/web/package.json', 'package.json', 'bun.lock'))
  throw Error('Expected a clean pinned OpenCut Classic source tree')
execFileSync('python', ['-I', join(here, 'packages.py')], { stdio: 'inherit' })
const wasmDir = resolve('node_modules/opencut-wasm')
const bin = readFileSync(join(wasmDir, 'opencut_wasm_bg.wasm'))
// The upstream bundler target expects a synchronous WebAssembly namespace import.
const wasm = { name: 'wasm', setup(b) {
  b.onLoad({ filter: /opencut_wasm_bg\.wasm$/ }, () => ({ loader: 'js', resolveDir: wasmDir, contents: `
    import * as glue from './opencut_wasm_bg.js'
    const module = new WebAssembly.Module(Uint8Array.from(atob('${bin.toString('base64')}'), c => c.charCodeAt(0)))
    export default new WebAssembly.Instance(module, { './opencut_wasm_bg.js': glue }).exports` }))
  b.onLoad({ filter: /opencut_wasm\.js$/ }, args => ({ loader: 'js', resolveDir: wasmDir,
    contents: readFileSync(args.path, 'utf8').replace('import * as wasm', 'import wasm') }))
} }
const result = await build({ metafile: true, stdin: { contents: readFileSync(join(here, 'entry.js'), 'utf8'), resolveDir: process.cwd() },
  bundle: true, format: 'iife', target: 'chrome135', outfile: 'classic.js', plugins: [wasm],
  define: { 'process.env.NODE_ENV': '"production"' }, alias: { '@/core': join(here, 'core.js'), '@': resolve('source/apps/web/src') } })
// Fail before launching Electron if resolution fell back to app dependencies.
for (const key of Object.keys(result.metafile.inputs)) {
  const input = key.replace(/^\(disabled\):/, '')
  if (input !== '<stdin>' && resolve(input) !== join(here, 'core.js') && !input.startsWith('source/apps/web/src/') && !input.startsWith('node_modules/'))
    throw Error(`Unexpected Classic bundle input: ${input}`)
}
