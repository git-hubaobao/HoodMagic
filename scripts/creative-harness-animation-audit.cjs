'use strict'
const path = require('node:path'), fs = require('node:fs'), cp = require('node:child_process'), { createRequire } = require('node:module')
const root = path.resolve(__dirname, '..'), application = path.join(root, 'apps/video-tool'), appRequire = createRequire(path.join(application, 'package.json'))
async function main() {
  const temporary = path.join(root, 'tmp/creative-harness-animation-audit'), output = path.join(root, 'output/creative-harness/animation')
  fs.mkdirSync(temporary, { recursive: true }); fs.mkdirSync(output, { recursive: true })
  const esbuild = createRequire(appRequire.resolve('electron-vite/package.json'))('esbuild')
  await esbuild.build({ entryPoints: [path.join(__dirname, 'creative-harness-animation-audit.ts')], outfile: path.join(temporary, 'audit.cjs'), bundle: true, platform: 'node', format: 'cjs', define: { 'import.meta.url': JSON.stringify(path.join(application, 'src/main/index.ts')) }, plugins: [{ name: 'local-audit-dependencies', setup(build) { build.onResolve({ filter: /^[^./]|^@/ }, args => { if (path.isAbsolute(args.path) || args.path.startsWith('@hoodmagic/')) return; if (args.path === 'electron' || args.path.startsWith('node:')) return { path: args.path, external: true }; return { path: appRequire.resolve(args.path), external: true } }) } }], logLevel: 'warning' })
  const env = { ...process.env, NODE_PATH: path.join(application, 'node_modules') }; delete env.ELECTRON_RUN_AS_NODE; delete env.ELECTRON_RENDERER_URL
  const child = cp.spawn(appRequire('electron'), [path.join(temporary, 'audit.cjs'), '--audit-root=' + root], { cwd: root, env, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  const log = fs.createWriteStream(path.join(output, 'electron-audit.log'))
  child.stdout.on('data', (data) => { process.stdout.write(data); log.write(data) }); child.stderr.on('data', (data) => { process.stderr.write(data); log.write(data) })
  const timer = setTimeout(() => { child.kill() }, 180000)
  const code = await new Promise((resolve, reject) => { child.once('error', reject); child.once('close', resolve) }); clearTimeout(timer); await new Promise((resolve) => log.end(resolve)); process.exitCode = code ?? 1
}
main().catch((error) => { console.error(error); process.exitCode = 1 })
