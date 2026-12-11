import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

const appRoot = fileURLToPath(new URL('../../', import.meta.url)), projectRoot = resolve(appRoot, '../..'), require = createRequire(import.meta.url)

/** Builds the real isolated renderers beside production Main services, then
 * runs one owned Electron process. It never opens the user's daily profile. */
export async function runNativeRenderAdoptionAudit(): Promise<{ result: Record<string, any>; directory: string }> {
  const temporaryParent = join(projectRoot, 'tmp/native-render-adoption'), outputParent = join(projectRoot, 'output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/native/render-adoption')
  await Promise.all([mkdir(temporaryParent, { recursive: true }), mkdir(outputParent, { recursive: true })])
  // Main dependency resolution follows apps/video-tool/node_modules. The code
  // package stays below that app; durable profile/evidence stay in repo tmp/output.
  const packageParent = join(appRoot, 'tmp/native-render-adoption'); await mkdir(packageParent, { recursive: true })
  const packaged = await mkdtemp(join(packageParent, 'app-')), profile = await mkdtemp(join(temporaryParent, 'profile-')), output = await mkdtemp(join(outputParent, 'run-'))
  let child: ChildProcess | undefined, exited: Promise<void> | undefined, timer: ReturnType<typeof setTimeout> | undefined, logs = ''
  try {
    await writeFile(join(packaged, 'package.json'), '{"type":"module"}', { flag: 'wx' })
    await build({ configFile: false, root: appRoot, publicDir: false, logLevel: 'error', build: { target: 'node24', minify: false, outDir: join(packaged, 'main'), emptyOutDir: true,
      lib: { entry: join(appRoot, 'src/test-support/nativeRenderAdoptionAuditMain.ts'), formats: ['es'], fileName: () => 'index.js' },
      rollupOptions: { external: id => id.startsWith('node:') || !isAbsolute(id) && /^[\w@]/u.test(id) && !id.startsWith('@hoodmagic/') },
    } })
    await build({ configFile: false, root: appRoot, publicDir: false, logLevel: 'error', build: { target: 'node24', minify: false, outDir: join(packaged, 'preload'), emptyOutDir: true, lib: { entry: join(appRoot, 'src/preload/directorRender.ts'), formats: ['cjs'], fileName: () => 'directorRender.cjs' }, rollupOptions: { external: ['electron'] } } })
    await build({ configFile: false, root: join(appRoot, 'src/renderer'), base: './', publicDir: false, logLevel: 'error', build: { minify: false, outDir: join(packaged, 'renderer'), emptyOutDir: true, rollupOptions: { input: join(appRoot, 'src/renderer/director-render.html') } } })
    const configPath = join(packaged, 'configuration.json'), graphicsBackend = process.env.HOODMAGIC_TEST_RENDER_BACKEND ?? (process.platform === 'win32' ? 'd3d11-warp' : 'default')
    if (!['default', 'd3d11-warp'].includes(graphicsBackend)) throw new Error('Unsupported render adoption graphics backend.')
    await writeFile(configPath, JSON.stringify({ token: randomUUID(), profile, output, graphicsBackend }), { flag: 'wx' })
    await writeFile(join(output, 'audit.json'), JSON.stringify({ status: 'Unrun', startedAt: new Date().toISOString(), profile, packageDirectory: packaged, graphicsBackend, boundary: 'Test-owned Electron + production Director/Animation render/service/storage/library/adoption; no models, paid suppliers, cloud upload or full-App UI.' }, null, 2))
    await writeFile(join(packaged, 'main/launch.cjs'), `const {app}=require('electron');const fs=require('node:fs'),path=require('node:path');const config=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));app.setPath('userData',config.profile);app.commandLine.appendSwitch('force-device-scale-factor','1');if(config.graphicsBackend==='d3d11-warp')app.commandLine.appendSwitch('use-angle','d3d11-warp');const fail=error=>{fs.writeFileSync(path.join(config.output,'result.json'),JSON.stringify({status:'Failed',error:String(error?.stack||error)}));app.exit(1)};process.on('uncaughtException',fail);import('./index.js').catch(fail);`, { flag: 'wx' })
    const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE; delete env.ELECTRON_RENDERER_URL
    child = spawn(require('electron') as string, [join(packaged, 'main/launch.cjs'), configPath], { cwd: appRoot, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    child.stdout?.on('data', (bytes: Buffer) => { logs += bytes.toString('utf8') }); child.stderr?.on('data', (bytes: Buffer) => { logs += bytes.toString('utf8') })
    exited = new Promise<void>((yes, no) => { child!.once('error', no); child!.once('close', () => yes()) })
    await Promise.race([exited, new Promise<never>((_yes, no) => { timer = setTimeout(() => no(new Error(`Native render adoption timed out: ${output}`)), 240000) })])
    const report = JSON.parse(await readFile(join(output, 'result.json'), 'utf8')) as Record<string, any>
    if (report.status !== 'Passed' || child.exitCode !== 0) throw new Error(`Native render adoption failed: ${output}\n${report.error ?? 'unknown_failure'}\n${logs.slice(-12000)}`)
    return { result: report, directory: output }
  } catch (error) {
    await writeFile(join(output, 'launcher-failure.json'), JSON.stringify({ status: 'Failed', error: String(error), stack: error instanceof Error ? error.stack : undefined, profile, packageDirectory: packaged }, null, 2))
    throw error
  } finally {
    if (timer) clearTimeout(timer)
    if (child && child.exitCode === null && child.signalCode === null) { child.kill(); await exited?.catch(() => {}) }
    await writeFile(join(output, 'process.log'), logs)
  }
}
