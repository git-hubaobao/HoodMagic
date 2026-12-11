import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import { createServer, type ViteDevServer } from 'vite'
import { prepareAuditModule } from '../../test-support/prepareAuditModule'

const entryUrl = 'virtual:fixture'
type Result = { code: string }
type Node = { url: string; importedModules: Set<Node>; transformResult: Result | null }
type Dependency = { id: string; file: string; fileHash: string; browserHash: string; processing?: Promise<void> }
const deferred = () => {
  let resolve!: () => void
  const promise = new Promise<void>((yes) => { resolve = yes })
  return { promise, resolve }
}
const metadata = (generation = 'one', dependencies: Dependency[] = []) => ({
  hash: generation, browserHash: generation, depInfoList: dependencies,
  discovered: Object.fromEntries(dependencies.filter((item) => item.processing).map((item) => [item.id, item])),
})
const fixture = () => {
  const nodes = new Map<string, Node>()
  const node = (url: string) => {
    const value = { url, importedModules: new Set<Node>(), transformResult: null as Result | null }
    nodes.set(url, value)
    return value
  }
  const entry = node(entryUrl)
  const dynamic = node('/src/Fixture.browser.tsx')
  const dependency = node('/deps/react.js')
  entry.importedModules.add(dynamic)
  dynamic.importedModules.add(dependency)
  dependency.importedModules.add(entry) // Cycles must terminate without dropping dynamic edges.
  const optimizer: { metadata: ReturnType<typeof metadata>; scanProcessing?: Promise<void> } = { metadata: metadata() }
  const transform = async (url: string) => {
    const item = nodes.get(url)
    if (!item) return null
    return item.transformResult ??= { code: url === entryUrl ? 'await import("/src/Fixture.browser.tsx")' : 'export {}' }
  }
  const client = {
    depsOptimizer: optimizer,
    transformRequest: vi.fn(transform),
    waitForRequestsIdle: vi.fn(async () => {}),
    moduleGraph: { getModuleByUrl: vi.fn(async (url: string) => nodes.get(url)) },
  }
  const server = { environments: { client } } as unknown as Pick<ViteDevServer, 'environments'>
  return { server, client, optimizer, nodes, entry, dynamic, dependency, transform }
}
const launchAfterPreparation = async (value: ReturnType<typeof fixture>, launch: () => void, deadline = Date.now() + 1000) => {
  const result = await prepareAuditModule(value.server, entryUrl, deadline)
  launch()
  return result
}

describe('test-owned renderer module preparation before Electron launch', () => {
  it('transforms literal dynamic entry graphs and cycles without running fixture code', async () => {
    const value = fixture(), launch = vi.fn()
    const result = await launchAfterPreparation(value, launch)
    expect(result.moduleCount).toBe(3)
    expect(value.client.transformRequest).toHaveBeenCalledWith('/src/Fixture.browser.tsx')
    expect(value.client.transformRequest).toHaveBeenCalledWith('/deps/react.js')
    expect(value.client.waitForRequestsIdle).toHaveBeenCalledTimes(1)
    expect(launch).toHaveBeenCalledTimes(1)
  })

  it('awaits scan and optimizer publication rather than merely the static-crawl promise', async () => {
    const value = fixture(), launch = vi.fn(), scan = deferred(), processing = deferred()
    value.optimizer.scanProcessing = scan.promise
    value.optimizer.metadata = metadata('old', [{ id: 'react', file: '/deps/react.js', fileHash: 'old', browserHash: 'old', processing: processing.promise }])
    const operation = launchAfterPreparation(value, launch)
    await vi.waitFor(() => expect(value.client.waitForRequestsIdle).toHaveBeenCalledTimes(1))
    expect(launch).not.toHaveBeenCalled()
    delete value.optimizer.scanProcessing
    scan.resolve()
    await Promise.resolve()
    expect(launch).not.toHaveBeenCalled()
    value.optimizer.metadata = metadata('published')
    processing.resolve()
    await operation
    expect(launch).toHaveBeenCalledTimes(1)
  })

  it('re-crawls a graph invalidated by a real optimizer generation change', async () => {
    const value = fixture(), launch = vi.fn()
    let changed = false
    value.client.transformRequest.mockImplementation(async (url) => {
      const result = await value.transform(url)
      if (url === value.dynamic.url && !changed) {
        changed = true
        value.optimizer.metadata = metadata('new-generation')
        value.entry.transformResult = null
      }
      return result
    })
    const result = await launchAfterPreparation(value, launch)
    expect(result.optimizationRounds).toBe(1)
    expect(value.client.transformRequest.mock.calls.filter(([url]) => url === entryUrl)).toHaveLength(3)
    expect(launch).toHaveBeenCalledTimes(1)
  })

  it('permits an outdated URL only when a completed new optimizer generation explains it', async () => {
    const value = fixture(), launch = vi.fn()
    let outdated = true
    value.client.transformRequest.mockImplementation(async (url) => {
      if (url === value.dynamic.url && outdated) {
        outdated = false
        value.optimizer.metadata = metadata('replacement')
        value.entry.transformResult = null
        throw Object.assign(new Error('old optimized URL'), { code: 'ERR_OUTDATED_OPTIMIZED_DEP' })
      }
      return value.transform(url)
    })
    expect((await launchAfterPreparation(value, launch)).optimizationRounds).toBe(1)
    expect(launch).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['syntax failure', undefined],
    ['missing optimized file', 'ERR_FILE_NOT_FOUND_IN_OPTIMIZED_DEP_DIR'],
    ['unexplained outdated URL', 'ERR_OUTDATED_OPTIMIZED_DEP'],
  ])('does not launch or silently retry %s', async (message, code) => {
    const value = fixture(), launch = vi.fn()
    value.client.transformRequest.mockImplementation(async (url) => {
      if (url === value.dynamic.url) throw Object.assign(new Error(message), { code })
      return value.transform(url)
    })
    await expect(launchAfterPreparation(value, launch)).rejects.toThrow(message)
    expect(value.client.transformRequest.mock.calls.filter(([url]) => url === value.dynamic.url)).toHaveLength(1)
    expect(launch).not.toHaveBeenCalled()
  })

  it('rejects missing entry/graph data and never launches', async () => {
    const value = fixture(), launch = vi.fn()
    value.client.transformRequest.mockResolvedValue(null)
    await expect(launchAfterPreparation(value, launch)).rejects.toThrow('entry module missing')
    expect(launch).not.toHaveBeenCalled()
  })

  it('rejects invalidation without optimizer progress instead of looping or accepting stale modules', async () => {
    const value = fixture(), launch = vi.fn()
    value.client.transformRequest.mockImplementation(async (url) => {
      const result = await value.transform(url)
      if (url === value.dependency.url) value.entry.transformResult = null
      return result
    })
    await expect(launchAfterPreparation(value, launch)).rejects.toThrow('invalidated without an optimizer generation change')
    expect(launch).not.toHaveBeenCalled()
  })

  it('bounds a pending optimizer and prevents a late completion from launching', async () => {
    const value = fixture(), launch = vi.fn(), processing = deferred()
    value.optimizer.metadata = metadata('old', [{ id: 'react', file: '/deps/react.js', fileHash: 'old', browserHash: 'old', processing: processing.promise }])
    await expect(launchAfterPreparation(value, launch, Date.now() + 25)).rejects.toThrow('Audit preparation timed out')
    value.optimizer.metadata = metadata('late')
    processing.resolve()
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(launch).not.toHaveBeenCalled()
  })

  it('fails an incompatible completed receipt instead of spinning', async () => {
    const value = fixture(), launch = vi.fn()
    value.optimizer.metadata = metadata('stuck', [{ id: 'react', file: '/deps/react.js', fileHash: 'stuck', browserHash: 'stuck', processing: Promise.resolve() }])
    await expect(launchAfterPreparation(value, launch)).rejects.toThrow('completed without publishing')
    expect(launch).not.toHaveBeenCalled()
  })

  it('rejects already expired preparation without beginning transforms', async () => {
    const value = fixture(), launch = vi.fn()
    await expect(launchAfterPreparation(value, launch, Date.now() - 1)).rejects.toThrow('timed out')
    expect(value.client.transformRequest).not.toHaveBeenCalled()
    expect(launch).not.toHaveBeenCalled()
  })


  it.each(['synthetic', 'full-app'] as const)('prepares a real Vite %s dynamic entry without executing it or starting Electron', async (kind) => {
    const appRoot = fileURLToPath(new URL('../../../', import.meta.url))
    const temporaryRoot = join(appRoot, '..', '..', 'tmp', 'renderer-tests')
    await mkdir(temporaryRoot, { recursive: true })
    const temporary = await mkdtemp(join(temporaryRoot, 'prepare-module-contract-'))
    const entry = 'virtual:audit-prepare-contract', browser = 'virtual:audit-prepare-browser'
    const server = await createServer({
      root: appRoot, configFile: false, cacheDir: join(temporary, 'vite-cache'), logLevel: 'silent',
      resolve: { dedupe: ['react', 'react-dom'], alias: [{ find: /^@hoodmagic\/storage$/u, replacement: fileURLToPath(new URL('../../test-support/rendererStorageExports.mjs', import.meta.url)) }] },
      optimizeDeps: { entries: [], include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'] },
      server: { host: '127.0.0.1', port: 0 },
      plugins: [{
        name: 'audit-preparation-contract',
        resolveId: (id) => id === entry || id === browser ? '\0' + id : undefined,
        load: (id) => id === '\0' + entry
          ? 'globalThis.__auditPreparationExecuted = true; await import(' + JSON.stringify(kind === 'full-app' ? '/src/renderer/src/features/library/LibraryFullApp.browser.tsx' : 'virtual:audit-prepare-browser') + ')'
          : id === '\0' + browser
            ? 'import {createElement} from "react"; import {createRoot} from "react-dom/client"; export const fixture = () => [createElement, createRoot]'
            : undefined,
      }],
    })
    try {
      await server.listen()
      const result = await prepareAuditModule(server, '/@id/' + entry, Date.now() + 20_000)
      expect(result.moduleCount).toBeGreaterThan(3)
      expect(Reflect.has(globalThis, '__auditPreparationExecuted')).toBe(false)
      expect(Object.keys(server.environments.client.depsOptimizer!.metadata.discovered)).toEqual([])
      expect(server.environments.client.depsOptimizer!.metadata.depInfoList.every((item) => !item.processing)).toBe(true)
    } finally {
      await server.close()
      await rm(temporary, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
    }
  }, 30_000)

  it('rejects an incompatible metadata shape before launch', async () => {
    const value = fixture(), launch = vi.fn()
    Object.assign(value.optimizer.metadata, { depInfoList: null })
    await expect(launchAfterPreparation(value, launch)).rejects.toThrow('metadata contract changed')
    expect(launch).not.toHaveBeenCalled()
  })

  it('keeps the real runner preparation before spawn and shares the original timeout budget', async () => {
    const source = await readFile(new URL('../../test-support/runElectronRendererAudit.ts', import.meta.url), 'utf8')
    const preparation = source.indexOf('await prepareAuditModule(')
    expect(preparation).toBeGreaterThan(0)
    expect(preparation).toBeLessThan(source.indexOf("child = spawn(require('electron')"))
    expect(source).toContain('Math.max(1, auditDeadline - Date.now())')
    expect(source).toContain('modulePreparation')
  })
})
