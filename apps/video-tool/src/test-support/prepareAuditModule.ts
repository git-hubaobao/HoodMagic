import { version as viteVersion, type ViteDevServer } from 'vite'

type AuditClient = ViteDevServer['environments']['client']
type AuditModule = NonNullable<Awaited<ReturnType<AuditClient['moduleGraph']['getModuleByUrl']>>>

export type AuditModulePreparation = Readonly<{
  moduleCount: number
  optimizationRounds: number
  viteVersion: string
}>

/**
 * Freeze a complete fixture graph before an Electron page/CDP session exists.
 * Vite's public warmupRequest swallows failures and its idle promise covers only
 * the first static crawl. Explicitly transform dynamic graph edges, then await
 * the typed optimizer processing receipts. This adapter is version checked:
 * changed optimizer contracts must fail preparation, never silently skip it.
 */
export async function prepareAuditModule(
  server: Pick<ViteDevServer, 'environments'>,
  entryUrl: string,
  deadline: number,
): Promise<AuditModulePreparation> {
  if (viteVersion !== '7.3.0') throw new Error(`Audit preparation requires reviewed Vite 7.3.0 APIs, received ${viteVersion}`)
  const client = server.environments.client
  const optimizer = client.depsOptimizer
  if (!optimizer || typeof client.transformRequest !== 'function' ||
      typeof client.waitForRequestsIdle !== 'function' || typeof client.moduleGraph?.getModuleByUrl !== 'function') {
    throw new Error('Audit preparation optimizer API unavailable')
  }
  let phase = 'initial transform', stopped = false, timer: ReturnType<typeof setTimeout> | undefined
  const checkDeadline = () => {
    if (stopped || Date.now() >= deadline) throw new Error(`Audit preparation timed out: ${phase}`)
  }
  const checked = async <T>(label: string, operation: () => Promise<T>): Promise<T> => {
    phase = label
    checkDeadline()
    const result = await operation()
    checkDeadline()
    return result
  }
  const metadata = () => {
    const value = optimizer.metadata
    if (!value || !Array.isArray(value.depInfoList) || typeof value.hash !== 'string' ||
        typeof value.browserHash !== 'string' || !value.discovered || typeof value.discovered !== 'object') {
      throw new Error('Audit preparation optimizer metadata contract changed')
    }
    return value
  }
  const pending = (): Promise<unknown>[] => {
    const receipts = [optimizer.scanProcessing, ...metadata().depInfoList.map((dependency) => dependency.processing)]
      .filter((receipt): receipt is Promise<void> => receipt !== undefined)
    if (receipts.some((receipt) => typeof receipt?.then !== 'function')) {
      throw new Error('Audit preparation optimizer processing contract changed')
    }
    return [...new Set(receipts)]
  }
  const fingerprint = () => {
    const value = metadata()
    return JSON.stringify([value.hash, value.browserHash,
      value.depInfoList.map((dependency) => [dependency.id, dependency.file, dependency.fileHash, dependency.browserHash])
        .sort((left, right) => String(left[0]).localeCompare(String(right[0])))])
  }
  const settleOptimization = async () => {
    for (;;) {
      const receipts = pending()
      if (!receipts.length) {
        if (Object.keys(metadata().discovered).length) throw new Error('Audit preparation found untracked optimized dependencies')
        return
      }
      await checked('dependency optimization', () => Promise.all(receipts))
      // Completed receipts must publish new metadata or leave the pending set.
      // Otherwise an incompatible adapter could spin on an already-settled promise.
      const remaining = pending()
      if (remaining.length && remaining.every((receipt) => receipts.includes(receipt))) {
        throw new Error('Audit preparation optimizer completed without publishing its state')
      }
    }
  }
  // HTTP middleware unwraps served virtual IDs before calling transformRequest.
  // Programmatic transforms need that same transport-only conversion.
  const transformUrl = (url: string) => url.startsWith('/@id/') ? url.slice(5).replace('__x00__', '\0') : url
  const transformGraph = async () => {
    const queue = [entryUrl], seen = new Set<AuditModule>()
    const transformed = new Map<AuditModule, Awaited<ReturnType<AuditClient['transformRequest']>>>()
    while (queue.length) {
      const url = transformUrl(queue.shift()!)
      const existing = await checked(`resolve ${url}`, () => client.moduleGraph.getModuleByUrl(url))
      if (existing && seen.has(existing)) continue
      const result = await checked(`transform ${url}`, () => client.transformRequest(url))
      if (!result) throw new Error(`Audit preparation could not transform ${url}`)
      const node = await checked(`graph ${url}`, () => client.moduleGraph.getModuleByUrl(url))
      if (!node || !(node.importedModules instanceof Set)) throw new Error(`Audit preparation module graph missing ${url}`)
      seen.add(node)
      transformed.set(node, result)
      for (const dependency of node.importedModules) queue.push(dependency.url)
    }
    return transformed
  }
  const prepare = async (): Promise<AuditModulePreparation> => {
    const initial = await checked('initial transform', () => client.transformRequest(transformUrl(entryUrl)))
    if (!initial) throw new Error(`Audit preparation entry module missing: ${entryUrl}`)
    await checked('first static import crawl', () => client.waitForRequestsIdle())
    await settleOptimization()
    let optimizationRounds = 0
    for (;;) {
      checkDeadline()
      const before = fingerprint()
      let transformed: Awaited<ReturnType<typeof transformGraph>>
      try {
        transformed = await transformGraph()
      } catch (error) {
        // Only a proven optimizer generation change permits re-crawling an old
        // URL. Missing modules, syntax errors, and unexplained stale URLs fail.
        if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ERR_OUTDATED_OPTIMIZED_DEP')) throw error
        await settleOptimization()
        if (fingerprint() === before) throw error
        optimizationRounds++
        continue
      }
      await settleOptimization()
      if (fingerprint() !== before) {
        optimizationRounds++
        continue
      }
      if ([...transformed].some(([node, result]) => node.transformResult !== result)) {
        throw new Error('Audit preparation graph invalidated without an optimizer generation change')
      }
      checkDeadline()
      return { moduleCount: transformed.size, optimizationRounds, viteVersion }
    }
  }
  try {
    checkDeadline()
    return await Promise.race([
      prepare(),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          stopped = true
          reject(new Error(`Audit preparation timed out: ${phase}`))
        }, Math.max(1, deadline - Date.now()))
      }),
    ])
  } finally {
    stopped = true
    if (timer) clearTimeout(timer)
  }
}
