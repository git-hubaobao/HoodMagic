// Run with node scripts/verify-production-motion.cjs on Windows.
const { spawnSync } = require('node:child_process')
const { mkdirSync, mkdtempSync, writeFileSync } = require('node:fs')
const { createRequire } = require('node:module')
const { join, resolve } = require('node:path')
const { pathToFileURL } = require('node:url')

const root = resolve(__dirname, '..')
const desktop = join(root, 'apps', 'video-tool')
const localRequire = createRequire(join(desktop, 'package.json'))
const { buildSync } = localRequire('esbuild')
const temp = join(root, 'tmp')
mkdirSync(temp, { recursive: true })
const run = mkdtempSync(join(temp, 'motion-desktop-'))
const main = join(run, 'out', 'main')
const profile = join(run, 'profile')
mkdirSync(profile)
writeFileSync(join(run, 'package.json'), JSON.stringify({ name: 'motion-verification', main: 'out/main/verify.cjs' }))
buildSync({
  entryPoints: [join(desktop, 'src/main/animation/remotion/TitleComposition.tsx')],
  platform: 'browser', bundle: true, format: 'iife', jsx: 'automatic', minify: true,
  define: { 'process.env.NODE_ENV': '"production"' }, legalComments: 'inline', outfile: join(main, 'remotion-title.js'),
})
const manifest = localRequire('./package.json')
const external = Object.keys({ ...manifest.dependencies, ...manifest.devDependencies }).filter(name => !name.startsWith('@hoodmagic/'))
buildSync({
  entryPoints:[join(__dirname, 'verify-production-motion.ts')], platform:'node', format:'cjs', target:'node24',
  bundle:true, external, outfile:join(main, 'verify.cjs'), nodePaths:[join(desktop,'node_modules')],
  banner:{js:`module.paths.unshift(${JSON.stringify(join(desktop,'node_modules'))}); process.on('uncaughtException', e => { console.error(e); require('electron').app.exit(1) })`},
  define:{ 'import.meta.url':JSON.stringify(pathToFileURL(join(desktop, 'out/main/verify.cjs')).href) },
})
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
const result = spawnSync(localRequire('electron'), [run, '--user-data-dir=' + profile, '--disable-background-networking',...(process.argv.includes('--scene-only')?['--scene-only']:[])], {
  env, cwd:root, stdio:'inherit', windowsHide:true, timeout:300_000,
})
if (result.error) throw result.error
process.exitCode = result.status ?? 1
