import { randomUUID } from 'node:crypto'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, symlink, unlink, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

const appRoot = fileURLToPath(new URL('../../', import.meta.url)), projectRoot = resolve(appRoot, '../..')
const require = createRequire(import.meta.url)

/** Builds the actual private renderer and preload into a test-owned package layout,
 * then starts a fresh Electron process with no real application/user profile. */
export async function runDirectorRenderAudit(): Promise<{ result: Record<string, any>; directory: string }> {
  const tempParent = join(projectRoot, 'tmp', 'ux-team', 'C'), outputParent = join(projectRoot, 'output', 'ux-20261216', 'C')
  await Promise.all([mkdir(tempParent, { recursive: true }), mkdir(outputParent, { recursive: true })])
  const temporary = await mkdtemp(join(tempParent, 'render-')), output = await mkdtemp(join(outputParent, 'render-'))
  const modules = join(temporary, 'node_modules')
  await symlink(join(appRoot, 'node_modules'), modules, 'junction')
  let child: ChildProcess | undefined, exited: Promise<void> | undefined, timer: ReturnType<typeof setTimeout> | undefined, logs = ''
  try {
    await writeFile(join(temporary, 'package.json'), '{"type":"module"}', { flag: 'wx' })
    await build({ configFile: false, root: appRoot, publicDir: false, logLevel: 'error', build: { target: 'node24', minify: false, outDir: join(temporary, 'main'), emptyOutDir: true,
      lib: { entry: join(appRoot, 'src/test-support/directorRenderAuditMain.ts'), formats: ['es'], fileName: () => 'index.js' },
      rollupOptions: { external: (id) => id.startsWith('node:') || ['electron', 'sharp', 'music-metadata', 'yazl', 'yauzl'].includes(id) },
    } })
    await build({ configFile: false, root: appRoot, publicDir: false, logLevel: 'error', build: { target: 'node24', minify: false, outDir: join(temporary, 'preload'), emptyOutDir: true,
      lib: { entry: join(appRoot, 'src/preload/directorRender.ts'), formats: ['cjs'], fileName: () => 'directorRender.cjs' }, rollupOptions: { external: ['electron'] },
    } })
    await build({ configFile: false, root: join(appRoot, 'src/renderer'), base: './', publicDir: false, logLevel: 'error', build: { minify: false, outDir: join(temporary, 'renderer'), emptyOutDir: true,
      rollupOptions: { input: join(appRoot, 'src/renderer/director-render.html') },
    } })
    const profile = join(temporary, 'profile'); await mkdir(profile)
    const configPath = join(temporary, 'configuration.json')
    // Windows service sessions do not own the interactive display. Exercise the
    // real D3D11 software rasterizer in CI, not a mocked renderer or an unsafe
    // SwiftShader/sandbox override. Interactive validation may choose "default".
    // Chromium source: ui/gl/gl_switches.cc, kANGLEImplementationD3D11WarpName.
    const graphicsBackend = process.env.HOODMAGIC_TEST_RENDER_BACKEND ?? (process.platform === 'win32' ? 'd3d11-warp' : 'default')
    if (!['default', 'd3d11-warp'].includes(graphicsBackend)) throw new Error('Unsupported director audit graphics backend.')
    await writeFile(configPath, JSON.stringify({ token: randomUUID(), profile, output, graphicsBackend }), { flag: 'wx' })
    await writeFile(join(output, 'audit.json'), JSON.stringify({ startedAt: new Date().toISOString(), ownedProfile: relative(projectRoot, profile), graphicsBackend, purpose: 'Actual WebGL2 frame pipeline and bundled FFmpeg decode; no provider traffic' }, null, 2), { flag: 'wx' })
    const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
    // Catch module-loading errors before Electron can open its default blocking
    // startup dialog.
    await writeFile(join(temporary, 'main/launch.cjs'), `const { app } = require('electron');const fs = require('node:fs');const path = require('node:path');const config = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));app.setPath('userData', config.profile);if (config.graphicsBackend === 'd3d11-warp') app.commandLine.appendSwitch('use-angle', 'd3d11-warp');const fail = error => { fs.writeFileSync(path.join(config.output, 'result.json'), JSON.stringify({ok:false,error:String(error?.stack || error)}));app.exit(1); };process.on('uncaughtException', fail);import('./index.js').catch(fail);`, { flag: 'wx' })
    child = spawn(require('electron') as string, [join(temporary, 'main/launch.cjs'), configPath], { cwd: appRoot, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    child.stdout?.on('data', (bytes: Buffer) => { logs = (logs + bytes.toString('utf8')).slice(-48_000) }); child.stderr?.on('data', (bytes: Buffer) => { logs = (logs + bytes.toString('utf8')).slice(-48_000) })
    exited = new Promise<void>((yes, no) => { child!.once('error', no); child!.once('close', () => yes()) })
    await Promise.race([exited, new Promise<never>((_yes, no) => { timer = setTimeout(() => no(new Error(`The real director render audit did not finish. ${relative(projectRoot, output)}\n${logs}`)), 180_000) })])
    const report = JSON.parse(await readFile(join(output, 'result.json'), 'utf8')) as { ok: boolean; result: Record<string, any>; error?: string }
    if (!report.ok || child.exitCode !== 0) throw new Error(`Director render audit failed: ${relative(projectRoot, output)}\n${report.error ?? 'Unknown failure'}\n${logs}`)
    console.info(`[director render audit] ${relative(projectRoot, output)}`)
    return { result: report.result, directory: relative(projectRoot, output) }
  } finally {
    if (timer) clearTimeout(timer)
    if (child && child.exitCode === null && child.signalCode === null) { child.kill(); await exited?.catch(() => {}) }
    await writeFile(join(output, 'process.log'), logs, { flag: 'wx' }).catch(() => {})
    await unlink(modules)
    await rm(temporary, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}
