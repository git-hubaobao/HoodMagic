import { createHash, randomUUID } from 'node:crypto'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { prepareAuditModule } from './prepareAuditModule'

const appRoot = fileURLToPath(new URL('../../', import.meta.url))
const projectRoot = resolve(appRoot, '../..')
const require = createRequire(import.meta.url)
export type ElectronAuditResult<T> = Readonly<{ result: T; directory: string; messages: readonly string[] }>

export function resolveAuditFocusIsolation(options: Readonly<{ graphics?: 'software' | 'warp' | 'warp-offscreen'; focusIsolation?: boolean }>): boolean {
  // Onscreen WARP needs an active page clock even when this isolated fixture
  // does not own the desktop foreground. Native hidden/blur/visibility tests
  // must explicitly opt out; software and offscreen defaults stay unchanged.
  return options.focusIsolation ?? (options.graphics === 'warp')
}

/** Starts one test-owned Electron process and waits for its explicit result, not a guessed delay. */
export async function runElectronRendererAudit<T>(options: Readonly<{ label: string; module: string; mainBridge?: (request: unknown) => Promise<unknown>; mediaFixtures?: Readonly<Record<string, { filePath: string; mimeType: string }>>; width?: number; height?: number; zoom?: 1 | 1.25 | 1.5; timeoutMs?: number; graphics?: 'software' | 'warp' | 'warp-offscreen'; focusIsolation?: boolean; evidenceDirectory?: 'ux-20261216/C' | 'ux-20261216/A' | 'ux-20261216/B' | 'creative-assistant-result-delivery' | 'creative-conversation-2026-11-19/renderer-followup-2026-11-20/electron' | 'creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/frontend' | 'creative-assistant-ux-2026-11-09/execution-ux-2026-11-16' | 'creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/review-controls' | 'creative-assistant-ux-2026-11-09/native-tools-2026-11-12/package-ui' | 'creative-assistant-ux-2026-11-09/feedback-2026-11-12' | 'creative-assistant-feedback-2026-11-10' | 'assistant-environment-2026-11-10' | 'creative-assistant-ux-2026-11-09' | 'creative-harness' | 'generation-interaction-2026-10-29' | 'ui-optimization' | 'visual-unification' | 'borderless' | 'quiet-ui' | 'ui-interaction-2026-10-06/appearance' | 'ui-interaction-2026-10-06/chat' | 'ui-interaction-2026-10-06/frame' | 'storyboard-refinement-2026-10-18' | 'storyboard-details-2026-10-19' | 'node-upload-refinement-2026-10-19' | 'library-storyboard-polish-2026-10-19' | 'library-cell-refinement-2026-10-19' | 'storyboard-cell-isolation-2026-10-19' | 'ui-simplification-2026-10-23' | 'ui-refinement-2026-10-23' | 'ui-refinement-2026-10-23/agent-a' | 'ui-refinement-2026-10-23/agent-b' | 'ui-refinement-2026-10-23/agent-c' }>): Promise<ElectronAuditResult<T>> {
  if (!/^[a-z0-9][a-z0-9-]{0,70}$/u.test(options.label)) throw new Error('Invalid renderer audit label')
  const token = randomUUID()
  const temporaryParent = join(projectRoot, 'tmp', 'renderer-tests')
  const evidenceParent = join(projectRoot, 'output', options.evidenceDirectory ?? 'renderer-audits')
  await Promise.all([mkdir(temporaryParent, { recursive: true }), mkdir(evidenceParent, { recursive: true })])
  const temporary = await mkdtemp(join(temporaryParent, `${options.label}-`)), output = await mkdtemp(join(evidenceParent, `${options.label}-`))
  const profile = join(temporary, 'profile'); await mkdir(profile)
  const moduleId = 'virtual:hoodmagic-owned-renderer-audit.js', resolvedModuleId = `\0${moduleId}`
  const server = await createServer({
    root: appRoot, publicDir: join(appRoot, 'src', 'renderer', 'public'), configFile: false, cacheDir: join(temporary, 'vite-cache'), logLevel: 'error',
    resolve: { dedupe: ['react', 'react-dom'], alias: [{ find: /^@hoodmagic\/storage$/u, replacement: fileURLToPath(new URL('rendererStorageExports.mjs', import.meta.url)) }] },
    // Isolated worktrees may share installed dependencies. Resolve one React before starting a scenario.
    optimizeDeps: { include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'] },
    // A regression run is a fixed snapshot, not a development hot-reload
    // session. Concurrent agents editing unrelated sources must not restart
    // the scenario midway or create duplicate evidence identities.
    server: { host: '127.0.0.1', port: 0, strictPort: false },
    plugins: [{
      name: 'hoodmagic-owned-renderer-audit',
      handleHotUpdate() { return [] },
      resolveId: (id) => id === moduleId ? resolvedModuleId : undefined,
      load: (id) => id === resolvedModuleId ? `const __ownedMainToken = ${JSON.stringify(token)};\n${options.module}` : undefined,
      configureServer(devServer) {
        devServer.middlewares.use(async (request, response, next) => {
          if (request.url === '/__owned-main' && options.mainBridge) {
            if (request.method !== 'POST' || request.headers['x-hoodmagic-test-token'] !== token) { response.statusCode = 403; response.end(); return }
            try {
              let body = ''
              for await (const chunk of request) { body += String(chunk); if (body.length > 1024 * 1024) throw new Error('Fixture request too large') }
              const result = await options.mainBridge(JSON.parse(body))
              response.setHeader('Content-Type','application/json'); response.end(JSON.stringify({ok:true,result}))
            } catch (error) { response.setHeader('Content-Type','application/json'); response.end(JSON.stringify({ok:false,error:error instanceof Error ? error.message + (error.cause instanceof Error ? ': '+error.cause.message : '') : 'Fixture failed'})) }
            return
          }
          if (request.url?.split('?', 1)[0] !== '/__owned-audit') return next()
          try {
            const html = await devServer.transformIndexHtml('/__owned-audit', `<!doctype html><html lang="en"><head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' 'nonce-${token}'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: hoodmagic-workbench: hoodmagic-image:; media-src 'self' blob: hoodmagic-workbench: hoodmagic-media:; connect-src 'self' ws://127.0.0.1:* hoodmagic-workbench: hoodmagic-media:; object-src 'none'; base-uri 'none'; form-action 'none'"/></head><body><script nonce="${token}">const reportFailure = error => window.__hoodmagicAudit?.report({ok:false,error:String(error?.stack || error)});window.addEventListener('error', event => reportFailure(event.error || event.message));window.addEventListener('unhandledrejection', event => reportFailure(event.reason));</script><script type="module" src="/@id/${moduleId}"></script></body></html>`)
            response.statusCode = 200; response.setHeader('Content-Type', 'text/html; charset=utf-8'); response.end(html)
          } catch (error) { next(error as Error) }
        })
      },
    }],
  })
  let child: ChildProcess | undefined, exited: Promise<void> | undefined, stderr = '', stdout = '', timer: ReturnType<typeof setTimeout> | undefined
  try {
    const auditDeadline = Date.now() + (options.timeoutMs ?? 60_000)
    await server.listen()
    const modulePreparation = await prepareAuditModule(server, `/@id/${moduleId}`, auditDeadline)
    const address = server.httpServer!.address()
    if (!address || typeof address === 'string') throw new Error('The audit HTTP server did not expose a port')
    const config = { token, profile, output, mediaFixtures: options.mediaFixtures ?? {}, url: `http://127.0.0.1:${address.port}/__owned-audit`, width: options.width ?? 1180, height: options.height ?? 820, zoom: options.zoom ?? 1, graphics: options.graphics ?? 'software', focusIsolation: resolveAuditFocusIsolation(options) }
    const configPath = join(temporary, 'configuration.json')
    await writeFile(configPath, JSON.stringify(config), { flag: 'wx' })
    await writeFile(join(output, 'audit.json'), JSON.stringify({ label: options.label, startedAt: new Date().toISOString(), viewport: { width: config.width, height: config.height, zoom: config.zoom }, moduleSha256: createHash('sha256').update(options.module).digest('hex'), modulePreparation, graphics: config.graphics, focusIsolation: config.focusIsolation, ownedProfile: relative(projectRoot, profile) }, null, 2), { flag: 'wx' })
    const environment = { ...process.env }
    delete environment.ELECTRON_RUN_AS_NODE
    if (Date.now() >= auditDeadline) throw new Error('Renderer audit preparation exhausted its completion deadline')
    child = spawn(require('electron') as string, [fileURLToPath(new URL('electronRendererAuditMain.cjs', import.meta.url)), configPath], { cwd: appRoot, env: environment, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    child.stdout?.on('data', (bytes: Buffer) => { stdout = (stdout + bytes.toString('utf8')).slice(-24_000) })
    child.stderr?.on('data', (bytes: Buffer) => { stderr = (stderr + bytes.toString('utf8')).slice(-24_000) })
    exited = new Promise<void>((yes, no) => { child!.once('error', no); child!.once('close', () => yes()) })
    const timeout = new Promise<never>((_yes, no) => { timer = setTimeout(() => no(new Error(`Renderer audit did not report completion: ${relative(projectRoot, output)}\n${stderr}`)), Math.max(1, auditDeadline - Date.now())) })
    await Promise.race([exited, timeout])
    const report = JSON.parse(await readFile(join(output, 'result.json'), 'utf8')) as { ok: boolean; result?: T; error?: string; messages?: string[] }
    if (!report.ok || child.exitCode !== 0) throw new Error(`Renderer audit failed: ${relative(projectRoot, output)}\n${report.error ?? 'nonzero process exit'}\n${(report.messages ?? []).join('\n')}`)
    console.info(`[renderer audit] ${relative(projectRoot, output)}`)
    return { result: report.result as T, directory: relative(projectRoot, output), messages: report.messages ?? [] }
  } finally {
    if (timer) clearTimeout(timer)
    if (child && child.exitCode === null && child.signalCode === null) { child.kill(); await exited?.catch(() => {}) }
    await writeFile(join(output, 'process.log'), `${stdout}\n${stderr}`, { flag: 'wx' }).catch(() => {})
    await server.close()
    await rm(temporary, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}
