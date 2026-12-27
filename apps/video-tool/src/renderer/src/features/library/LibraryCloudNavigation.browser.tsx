import { createElement, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import type { LibraryListQuery, LibraryPage, LibraryRuntimeStatus, WorkbenchLibraryApi } from '../../../../shared/workbench/libraryContracts'
import { assertAudit, auditBridge, auditButton, clickAudit, nextPaint, runRendererAudit, waitForAudit } from '../../../../test-support/rendererAuditClient'
import { WorkbenchLibraryView } from './WorkbenchLibraryView'
import { createDefaultVideoToolSettings } from '@hoodmagic/storage'
import type { LibraryPreferenceApi } from './LibraryViewPreferences'
import '../../styles/renderer.css'
import '../../app/app-layout.css'

const deferred = <T,>() => {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
const time = '2026-10-19T00:00:00Z'
const runtime: LibraryRuntimeStatus = { connections: [{ id: 'cloud-one', name: 'Registered cloud', bucket: 'fixture', enabled: true, archived: false }], interruptedBatchCount: 0, publicationWarnings: 0, searchScope: 'known-library' }
const page = (query: LibraryListQuery): LibraryPage => {
  const id = `${query.scope.kind}-fixture`
  const entry = { id, title: id, source: { kind: 'managed_file' as const, fileId: `${'a'.repeat(64)}.txt` }, contentKind: 'text' as const, availability: 'available' as const, revision: 1, createdAt: time, updatedAt: time }
  return { items: [{ entry, placement: { id: `p-${id}`, entryId: id, scope: query.scope, folderId: null, revision: 1 } }], folders: [], total: 1, revision: 1, scope: query.scope, searchScope: 'known-library' }
}

runRendererAudit(async () => {
  const checks: string[] = []
  async function scenario(mode: 'resolve-cloud' | 'return-local' | 'retry-failure') {
    const host = document.createElement('div')
    host.style.height = '100dvh'
    document.body.append(host)
    const root = createRoot(host)
    const firstStatus = deferred<LibraryRuntimeStatus>()
    let statusGate: typeof firstStatus | undefined = firstStatus
    const queries: LibraryListQuery[] = []
    let writes = 0
    const unexpectedWrite = async () => { writes += 1; throw new Error('Unexpected write during cloud navigation') }
    const api: WorkbenchLibraryApi & LibraryPreferenceApi = {
      getSettings: async () => createDefaultVideoToolSettings(),
      patchUserPreferences: async request => ({ operationId: request.operationId, revision: request.sequence, preferences: { ...createDefaultVideoToolSettings(), ...request.patch } }),
      classifyWorkbenchAsset: async () => { throw new Error('Canvas classification is outside this library fixture') },
    getWorkbenchLibraryStatus: async () => statusGate ? statusGate.promise : runtime,
      prepareWorkbenchLibraryAsset: unexpectedWrite,
      listWorkbenchLibrary: async (query) => { queries.push(query); return page(query) },
      listWorkbenchImports: async () => [],
      onWorkbenchLibraryChanged: () => () => {},
      mutateWorkbenchLibrary: unexpectedWrite,
      getWorkbenchFolderImpact: unexpectedWrite,
      inspectLibraryUsage:async()=>{throw new Error('Missing fixture')},
    changeLibraryOriginal:async()=>{throw new Error('Unexpected write')},
    previewWorkbenchLibrary: unexpectedWrite,
      exportWorkbenchLibrary: unexpectedWrite,
      copyWorkbenchLibrary: unexpectedWrite,
      createWorkbenchText: unexpectedWrite,
      importWorkbenchLibrary: unexpectedWrite,
      importWorkbenchFiles: unexpectedWrite,
      cancelWorkbenchImport: unexpectedWrite,
      retryWorkbenchImport: unexpectedWrite,
      uploadWorkbenchLibrary: unexpectedWrite,
    }
    flushSync(() => root.render(createElement(StrictMode, null, createElement(WorkbenchLibraryView, {
      api, language: 'zh', onCopy: async () => {}, onToast: () => {}, onError: () => {},
      renderPortrait: (renderLayout) => renderLayout(null, null),
    }))))
    await waitForAudit(() => queries.length > 0, 'first catalog request')
    const tab = (kind: string) => {
      const element = host.querySelector<HTMLButtonElement>(`[data-library-tab="${kind}"]`)
      assertAudit(element, `Missing ${kind} source tab`)
      return element
    }
    await clickAudit(tab('cloud'))
    await waitForAudit(() => host.querySelector('[data-library-cloud-state="loading"]'), 'cloud awaits its first runtime status')
    assertAudit(!host.textContent?.includes('尚未配置云端存储'), 'Unknown runtime status was presented as no cloud configuration')
    assertAudit(!host.querySelector('[data-library-entry="local-fixture"]'), 'Pending cloud navigation exposed local rows')
    await clickAudit(tab('cloud'))
    if (mode === 'return-local') {
      await clickAudit(tab('local'))
      await waitForAudit(() => tab('local').getAttribute('aria-pressed') === 'true', 'return to local before runtime status')
    }
    if (mode === 'retry-failure') {
      firstStatus.reject(new Error('First runtime status failed'))
      await waitForAudit(() => host.querySelector('[data-library-cloud-state="failed"]'), 'runtime read failure')
      assertAudit(!host.textContent?.includes('尚未配置云端存储'), 'Runtime read failure was presented as no cloud configuration')
      statusGate = undefined
      await clickAudit(auditButton('刷新', host))
    } else {
      statusGate = undefined
      firstStatus.resolve(runtime)
    }
    if (mode === 'return-local') {
      await waitForAudit(() => host.querySelector('[data-library-entry="local-fixture"]'), 'local result after late runtime status')
      await nextPaint()
      assertAudit(tab('local').getAttribute('aria-pressed') === 'true' && !host.querySelector('[data-library-entry="cloud-fixture"]'), 'Late cloud status changed a newer local navigation')
      assertAudit(!queries.some((query) => query.scope.kind === 'cloud'), 'Late cloud navigation submitted a stale scoped request')
      checks.push('late-cloud-status-keeps-newer-local-navigation')
    } else {
      await waitForAudit(() => host.querySelector('[data-library-entry="cloud-fixture"]'), 'automatic cloud query after runtime status')
      assertAudit(queries.some((query) => query.scope.kind === 'cloud' && query.scope.connectionId === 'cloud-one'), 'Registered cloud connection was never assigned to the query')
      assertAudit(!host.querySelector('[data-library-entry="local-fixture"]') && !host.querySelector('[data-library-cloud-state]'), 'Cloud selection retained the setup or local view')
      if (mode === 'resolve-cloud') {
        await auditBridge().capture('cloud-initial-status-race-resolved')
        checks.push('first-cloud-status-automatically-selects-scope')
      } else checks.push('cloud-status-failure-has-real-retry')
    }
    assertAudit(writes === 0, 'Cloud navigation performed a write')
    root.unmount()
    host.remove()
    await nextPaint()
  }
  await scenario('resolve-cloud')
  await scenario('return-local')
  await scenario('retry-failure')
  return { checks }
})
