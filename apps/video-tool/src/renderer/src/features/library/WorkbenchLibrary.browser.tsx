import { createElement, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import type { LibraryEntry, LibraryFolder, LibraryImportBatch, LibraryListQuery, LibraryMutation, LibraryMutationReceipt, LibraryPage, LibraryPreview, LibraryRuntimeStatus, WorkbenchLibraryApi } from '../../../../shared/workbench/libraryContracts'
import { workspaceLeaveBarrier } from '../../app/WorkspaceLeaveBarrier'
import { WorkbenchLibraryView } from './WorkbenchLibraryView'
import { assertLibraryColumns, assertLibraryNotificationClearance } from './libraryLayoutAssertions'
import { assertAudit, assertWithinViewport, auditBridge, auditButton, clickAudit, escapeAudit, nextPaint, runRendererAudit, setAuditValue, visibleAuditElement, waitForAudit } from '../../../../test-support/rendererAuditClient'
import '../../styles/renderer.css'
import '../../app/app-layout.css'

const local = { kind: 'local' as const }, cloud = { kind: 'cloud' as const, connectionId: 'cloud-one' }
const time = '2026-09-30T10:00:00Z'
const entry = (id: string, kind: LibraryEntry['contentKind'], title: string): LibraryEntry => ({ id, source: { kind: 'managed_file', fileId: `${'1'.repeat(64)}.${kind === 'image' ? 'png' : 'txt'}` }, contentKind: kind, title, availability: 'available', revision: 1, createdAt: time, updatedAt: time, sizeBytes: kind === 'image' ? 2_148_321 : kind === 'video' ? 27_992_118 : kind === 'audio' ? 1_456_322 : 1024, ...(kind === 'image' ? { previewUrl: `hoodmagic-workbench://content/${'1'.repeat(64)}.png`, width: 1600, height: 900 } : {}) })
const deferred = <T,>() => { let resolve!: (value: T) => void; const promise = new Promise<T>((yes) => { resolve = yes }); return { promise, resolve } }
const content = '一份保留原格式的创作笔记。\n\n<script>window.hoodmagicUnexpectedExecution = true</script>\n所有正文都应保持为文字，而不是可执行页面。'

runRendererAudit(async () => {
  document.documentElement.dataset.theme = 'dark'
  const host = document.createElement('div'); host.style.height = '100dvh'; host.style.width = '100%'; document.body.append(host)
  let rows: LibraryPage['items'][number][] = [entry('text-one', 'text', '开场镜头与画面节奏'), entry('image-one', 'image', '雨后的街道 · 参考'), entry('video-one', 'video', '清晨街景 · 视频原件.mov'), entry('audio-one', 'audio', '旁白第一版.wav'), entry('file-one', 'file', '拍摄说明与附件.pdf'), entry('text-two', 'text', '第二份文字素材'), entry('text-three', 'text', '一份很长的中文素材名称，用于验证窄窗口下的省略与完整提示')].map((value) => ({ entry: value, placement: { id: `placement-${value.id}`, entryId: value.id, scope: local, folderId: null, revision: 1 } }))
  let folders: LibraryFolder[] = [{ id: 'folder-one', name: '秋日短片', scope: local, parentId: null, revision: 1, position: 0 }, { id: 'folder-two', name: '第二场 · 巷口', scope: local, parentId: 'folder-one', revision: 1, position: 0 }]
  let status: LibraryRuntimeStatus = { connections: [], interruptedBatchCount: 0, publicationWarnings: 0, searchScope: 'known-library' }, batches: LibraryImportBatch[] = [], revision = 1
  const listeners = new Set<() => void>(), receipts = new Map<string, LibraryMutationReceipt>(), calls: { kind: string; value: unknown }[] = [], checks: string[] = []
  let nativeGate: ReturnType<typeof deferred<LibraryImportBatch>> | undefined, previewGate: ReturnType<typeof deferred<LibraryPreview>> | undefined, failNextText = false, configured = 0
  const emit = () => listeners.forEach((listener) => listener())
  const findRow = (entryId: string, placementId: string) => { const row = rows.find((item) => item.entry.id === entryId && item.placement.id === placementId); assertAudit(row, 'Exact preview placement missing'); return row }
  const mutation = async (input: LibraryMutation): Promise<LibraryMutationReceipt> => {
    calls.push({ kind: 'mutate', value: input })
    const existing = receipts.get(input.operationId); if (existing) return existing
    if (input.type === 'rename_entry') rows = rows.map((row) => row.entry.id === input.entryId ? { ...row, entry: { ...row.entry, title: input.title, revision: row.entry.revision + 1 } } : row)
    else if (input.type === 'set_entry_category') rows = rows.map(row => row.entry.id === input.entryId ? { ...row, entry: { ...row.entry, categories: input.included ? ['portrait'] : [], revision: row.entry.revision + 1 } } : row)
    else if (input.type === 'create_folder') folders = [...folders, { id: input.operationId, name: input.name, parentId: input.parentId, scope: input.scope, position: folders.length, revision: 1 }]
    else if (input.type === 'trash_placements' || input.type === 'restore_placements') rows = rows.map((row) => input.placementIds.includes(row.placement.id) ? { ...row, placement: input.type === 'trash_placements' ? { ...row.placement, deletedAt: time, revision: row.placement.revision + 1 } : { id: row.placement.id, entryId: row.placement.entryId, scope: row.placement.scope, folderId: row.placement.folderId, revision: row.placement.revision + 1 } } : row)
    else if (input.type === 'move_placements') rows = rows.map((row) => input.placementIds.includes(row.placement.id) ? { ...row, placement: { ...row.placement, folderId: input.folderId, revision: row.placement.revision + 1 } } : row)
    const receipt = { operationId: input.operationId, revision: ++revision, changedPlacementIds: 'placementIds' in input ? [...input.placementIds] : [], ...(input.type === 'create_folder' ? { folderId: input.operationId } : {}) }; receipts.set(input.operationId, receipt); emit(); return receipt
  }
  const api: WorkbenchLibraryApi = {
    classifyWorkbenchAsset: async () => { throw new Error('Canvas classification is outside this library fixture') },
    getWorkbenchLibraryStatus: async () => status,
    prepareWorkbenchLibraryAsset: async () => { throw Error('Adoption is outside this library-page fixture.') },
    listWorkbenchLibrary: async (query: LibraryListQuery) => {
      calls.push({ kind: 'query', value: query })
      const scopeRows = rows.filter((row) => row.placement.scope.kind === query.scope.kind && Boolean(row.placement.deletedAt) === Boolean(query.trash))
      const items = scopeRows.filter((row) => (!query.collection || (query.collection === 'outputs' ? row.entry.source.kind === 'creative_text' : row.entry.categories?.includes('portrait'))) && (!query.category || query.category === 'all' || (query.category === 'other' ? ['audio', 'file'].includes(row.entry.contentKind) : row.entry.contentKind === query.category)) && (!query.search || row.entry.title.toLowerCase().includes(query.search.toLowerCase())) && (query.folderId === undefined || row.placement.folderId === query.folderId))
      return { items, folders: folders.filter((folder) => folder.scope.kind === query.scope.kind), total: items.length, revision, scope: query.scope, searchScope: 'known-library' }
    },
    mutateWorkbenchLibrary: mutation,
    getWorkbenchFolderImpact: async (folderId) => ({ folderId, revision: 1, childFolderCount: 0, placementCount: 0, activePlacementCount: 0, fingerprint: 'a'.repeat(64) }),
    inspectLibraryUsage:async()=>{throw new Error('Missing fixture')},
    changeLibraryOriginal:async()=>{throw new Error('Unexpected write')},
    previewWorkbenchLibrary: async (entryId, placementId) => { const row = findRow(entryId, placementId); calls.push({ kind: 'preview', value: { entryId, placementId } }); if (previewGate) { const gate = previewGate; previewGate = undefined; return gate.promise } return { entry: row.entry, kind: row.entry.contentKind, ...(row.entry.contentKind === 'text' ? { text: content, format: 'markdown' } : row.entry.contentKind === 'image' ? { mediaUrl: row.entry.previewUrl! } : { warning: 'download-only' }) } },
    exportWorkbenchLibrary: async (entryId, placementId) => { calls.push({ kind: 'export', value: { entryId, placementId } }); return { cancelled: false } },
    copyWorkbenchLibrary: async () => ({ kind: 'text', value: content }),
    createWorkbenchText: async (request) => {
      calls.push({ kind: 'text', value: request })
      if (failNextText) { failNextText = false; throw Object.assign(new Error('Injected save failure'), { code: 'library_operation_failed' }) }
      const value = entry(request.operationId, 'text', request.title)
      rows = [...rows, { entry: value, placement: { id: `placement-${value.id}`, entryId: value.id, scope: local, folderId: request.folderId, revision: 1 } }]; revision += 1; emit(); return value
    },
    importWorkbenchLibrary: async () => { calls.push({ kind: 'native-import', value: null }); assertAudit(nativeGate, 'Native gate not provided'); return nativeGate.promise },
    importWorkbenchFiles: async (request, files) => { calls.push({ kind: 'files', value: { request, files: files.map((file) => ({ name: file.name, size: file.size })) } }); return undefined },
    listWorkbenchImports: async () => batches,
    cancelWorkbenchImport: async (id) => { calls.push({ kind: 'cancel', value: id }); const batch = batches.find((item) => item.id === id)!; const updated = { ...batch, state: 'cancelled' as const, cancelRequested: true }; batches = [updated]; emit(); return updated },
    retryWorkbenchImport: async (id) => { calls.push({ kind: 'retry', value: id }); const batch = batches.find((item) => item.id === id)!; const updated = { ...batch, state: 'completed' as const, items: batch.items.map((item) => ({ ...item, state: 'succeeded' as const })) }; batches = [updated]; emit(); return updated },
    uploadWorkbenchLibrary: async () => { throw new Error('Unexpected real upload action in UI audit') },
    onWorkbenchLibraryChanged: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
  }
  const root = createRoot(host)
  flushSync(() => root.render(createElement(StrictMode, null, createElement(WorkbenchLibraryView, { api, language: 'zh', onCopy: async (value) => { calls.push({ kind: 'copy', value }) }, onToast: (value) => calls.push({ kind: 'toast', value }), onError: (value) => calls.push({ kind: 'error', value }), onConfigureStorage: () => { configured += 1 }, renderPortrait: (renderLayout) => renderLayout(null, createElement('section', { 'data-portrait-fixture': true }, 'Provider-owned portrait library')) }))))
  await waitForAudit(() => document.querySelectorAll('[data-library-entry]').length === 7, 'initial library')
  assertAudit(document.querySelectorAll('[data-library-tab]').length === 3, 'Exactly three library roots are required')
  assertAudit(listeners.size === 1, 'StrictMode duplicated the library subscription')
  checks.push('three-library-roots', 'strict-mode-single-subscription')
  assertLibraryColumns('local desktop')
  await assertLibraryNotificationClearance()
  checks.push('full-height-library-columns', 'right-toolbar-notification-clearance')
  await auditBridge().capture('library-dark-desktop')

  const audio = document.querySelector<HTMLButtonElement>('[data-library-category="audio"]')!
  await clickAudit(audio)
  await waitForAudit(() => document.querySelectorAll('[data-library-entry]').length === 1, 'Audio category')
  assertAudit(Boolean(document.querySelector('[data-content-kind="audio"]')) && !document.querySelector('[data-content-kind="file"]'), 'Audio must exclude generic files')
  assertAudit(calls.some((call) => call.kind === 'query' && (call.value as LibraryListQuery).category === 'audio'), 'Audio button did not submit the exact audio query')
  checks.push('audio-only-category')
  await clickAudit(document.querySelector<HTMLButtonElement>('[data-library-category="all"]')!)
  await waitForAudit(() => document.querySelectorAll('[data-library-entry]').length === 7, 'all category')

  const textTrigger = document.querySelector<HTMLButtonElement>('[data-library-entry="text-one"] .library-card-preview')!
  textTrigger.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }))
  const cardMenu = await waitForAudit(() => visibleAuditElement<HTMLElement>('.action-menu-popover'), 'context menu')
  assertAudit(cardMenu.getAttribute('aria-label')?.includes(textTrigger.closest('article')!.querySelector('strong')!.textContent!) && !visibleAuditElement('.library-preview-dialog'), 'Context menu lost its card')
  await auditBridge().capture('library-context-menu')
  await escapeAudit()
  await waitForAudit(() => !visibleAuditElement('.action-menu-popover'), 'context menu dismissal')
  await clickAudit(textTrigger)
  const dialog = await waitForAudit(() => visibleAuditElement<HTMLElement>('.library-preview-dialog'), 'text original preview')
  await waitForAudit(() => dialog.querySelector('.library-text-preview')?.textContent?.includes('<script>'), 'safe text content')
  assertAudit(!dialog.querySelector('.library-text-preview script'), 'Text preview executed markup')
  assertWithinViewport(dialog, 'text preview')
  await auditBridge().capture('library-text-preview')
  await clickAudit(auditButton('复制正文', dialog))
  assertAudit(calls.some((call) => call.kind === 'copy' && call.value === content), 'Copy did not use the full original text')
  await escapeAudit(); await waitForAudit(() => !visibleAuditElement('.library-preview-dialog'), 'preview close')
  assertAudit(document.activeElement === textTrigger, 'Preview did not restore the opening button focus')
  checks.push('safe-original-text-preview', 'copy-full-original', 'escape-focus-restoration')

  const slow = deferred<LibraryPreview>(); previewGate = slow
  await clickAudit(textTrigger); await waitForAudit(() => visibleAuditElement('.library-preview-dialog'), 'pending preview')
  await escapeAudit(); slow.resolve({ entry: rows[0]!.entry, kind: 'text', text: 'Late original' }); await nextPaint()
  assertAudit(!visibleAuditElement('.library-preview-dialog'), 'Late preview reopened after close')
  checks.push('closed-preview-stays-closed')

  await clickAudit(document.querySelector<HTMLButtonElement>('[data-library-entry="text-one"] .library-menu-trigger > button')!)
  const menu = await waitForAudit(() => visibleAuditElement<HTMLElement>('.action-menu-popover'), 'item action menu')
  assertWithinViewport(menu, 'item menu')
  await clickAudit(auditButton('重命名', menu))
  const rename = await waitForAudit(() => visibleAuditElement<HTMLElement>('.library-action-dialog'), 'rename dialog')
  await setAuditValue(rename.querySelector('input')!, '开场镜头 · 已整理')
  await clickAudit(auditButton('确认', rename))
  await waitForAudit(() => document.querySelector('[data-library-entry="text-one"] strong')?.textContent === '开场镜头 · 已整理', 'renamed original')
  const renameCall = calls.find((call) => call.kind === 'mutate' && (call.value as LibraryMutation).type === 'rename_entry')!.value as Extract<LibraryMutation, { type: 'rename_entry' }>
  assertAudit(renameCall.entryId === 'text-one' && renameCall.expectedRevision === 1, 'Rename lost captured source revision')
  checks.push('rename-retains-captured-revision')

  const selectedInputs = [...document.querySelectorAll<HTMLInputElement>('.library-card input[type="checkbox"]')]
  await clickAudit(selectedInputs[0]!)
  flushSync(() => selectedInputs[2]!.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))); await nextPaint()
  assertAudit(document.querySelectorAll('.library-card input:checked').length === 3, 'Shift selection used the new rather than previous anchor')
  await clickAudit(auditButton('移入回收站', document.querySelector('.library-selection-bar')!))
  const trashDialog = await waitForAudit(() => visibleAuditElement<HTMLElement>('.library-action-dialog'), 'logical trash confirmation')
  await clickAudit(auditButton('取消', trashDialog))
  assertAudit(rows.every((row) => !row.placement.deletedAt), 'Cancelling confirmation still changed placements')
  checks.push('shift-selection', 'cancelled-trash-is-not-a-mutation')
  await clickAudit(auditButton('取消选择'))

  await clickAudit(auditButton('新建文本'))
  let editor = await waitForAudit(() => visibleAuditElement<HTMLElement>('.library-text-editor'), 'text editor')
  await setAuditValue(editor.querySelector('input')!, '不会丢失的草稿')
  for (const input of editor.querySelectorAll('input,textarea')) { const css = getComputedStyle(input); assertAudit(css.backgroundColor !== getComputedStyle(editor).backgroundColor && css.backgroundColor !== 'rgba(0, 0, 0, 0)' && css.boxShadow === 'none' && css.outlineWidth === '0px', 'Editable library fields need stable borderless surfaces') }
  await setAuditValue(editor.querySelector('textarea')!, 'A successful submission must not erase this draft on failure.\n第二行')
  await auditBridge().capture('library-text-editor-bright-fields')
  failNextText = true
  await clickAudit(auditButton('保存', editor))
  await waitForAudit(() => editor.querySelector('[role="alert"]'), 'failed-save notice')
  assertAudit(editor.querySelector('textarea')!.value.includes('第二行'), 'Failed save lost draft text')
  const leaving = workspaceLeaveBarrier.prepare('window-close').then(() => 'allowed', () => 'blocked')
  await waitForAudit(() => visibleAuditElement('.library-confirm-text'), 'unsaved leave confirmation')
  await clickAudit(auditButton('继续编辑'))
  assertAudit(await leaving === 'blocked', 'Keep editing allowed the window to close')
  await waitForAudit(() => editor.querySelector('textarea'), 'draft restored after declined leave')
  await clickAudit(auditButton('保存', editor))
  await waitForAudit(() => !visibleAuditElement('.library-text-editor'), 'saved editor close')
  const textCalls = calls.filter((call) => call.kind === 'text').map((call) => call.value as { operationId: string; content: string })
  assertAudit(textCalls.length === 2 && textCalls[0]!.operationId === textCalls[1]!.operationId && textCalls[1]!.content.includes('第二行'), 'Retry did not preserve operation identity and complete draft')
  checks.push('failed-text-save-preserves-draft', 'leave-confirmation-blocks-close', 'retry-preserves-operation-identity')

  nativeGate = deferred<LibraryImportBatch>()
  const importButton = auditButton('导入原件', document.querySelector('.library-heading-actions')!)
  flushSync(() => { importButton.click(); importButton.click() })
  await waitForAudit(() => calls.some((call) => call.kind === 'native-import'), 'native picker acceptance')
  assertAudit(calls.filter((call) => call.kind === 'native-import').length === 1, 'Double click opened duplicate native selections')
  const batch: LibraryImportBatch = { id: 'import-fixture', scope: local, folderId: null, state: 'partial', createdAt: time, updatedAt: time, cancelRequested: false, items: [{ id: 'one', name: '完成的原件.jpg', state: 'succeeded', entryId: 'image-one' }, { id: 'two', name: '重新选择的素材.wav', state: 'failed', retryable: true, errorCode: 'source_unavailable' }, { id: 'three', name: '下一批文件.mov', state: 'not_started', retryable: true, reason: 'batch_limit' }] }
  batches = [batch]; nativeGate.resolve(batch)
  let imports = await waitForAudit(() => visibleAuditElement<HTMLElement>('.library-imports-panel'), 'import progress panel')
  await waitForAudit(() => imports.querySelector('[data-batch-id]'), 'durable batch summary')
  await clickAudit(imports.querySelector<HTMLElement>('.library-batch-heading')!)
  assertAudit(imports.querySelectorAll('.library-batch-items li').length === 3, 'Batch progress omitted failed/not-started selections')
  await auditBridge().capture('library-import-progress')
  await escapeAudit()
  assertAudit(!calls.some((call) => call.kind === 'cancel'), 'Closing progress cancelled a batch')
  await clickAudit(auditButton('导入与上传'))
  imports = await waitForAudit(() => visibleAuditElement<HTMLElement>('.library-imports-panel'), 'import progress reopen')
  await clickAudit(auditButton('重试未完成项', imports))
  await waitForAudit(() => imports.textContent?.includes('全部完成'), 'retried batch completion')
  await escapeAudit()
  checks.push('one-native-selection', 'complete-per-item-progress', 'progress-close-does-not-cancel', 'explicit-unfinished-retry')

  await clickAudit(document.querySelector<HTMLButtonElement>('[data-library-tab="cloud"]')!)
  await waitForAudit(() => document.body.textContent?.includes('尚未配置云端存储'), 'missing-cloud setup state')
  assertLibraryColumns('cloud setup')
  await clickAudit(auditButton('导入与上传'))
  await waitForAudit(() => visibleAuditElement('.library-imports-panel'), 'cloud setup import history')
  await escapeAudit()
  await clickAudit(auditButton('配置存储')); assertAudit(configured === 1, 'Cloud setup action was disconnected')
  status = { ...status, connections: [{ id: 'cloud-one', name: '工作室云端', bucket: 'studio-originals', enabled: true, archived: false }, { id: 'cloud-two', name: '归档参考库', bucket: 'archive', enabled: true, archived: false }] }
  rows = [...rows, { entry: entry('cloud-text', 'text', '云端登记的原件'), placement: { id: 'cloud-placement', entryId: 'cloud-text', scope: cloud, folderId: null, revision: 1 } }]
  await clickAudit(auditButton('刷新'))
  await waitForAudit(() => document.querySelector('[data-library-entry="cloud-text"]'), 'known cloud library')
  assertLibraryColumns('cloud directory')
  await assertLibraryNotificationClearance()
  assertAudit(!document.querySelector('[data-library-entry="text-one"]'), 'Local rows leaked into a cloud query')
  const connection = document.querySelector<HTMLButtonElement>('.library-heading-actions button[aria-label="存储连接"]')!
  assertAudit(connection && !document.querySelector('.library-connection-row'), 'Cloud selector must replace the descriptive row in the top-right header')
  const headerActions = connection.closest('.library-heading-actions')!
  assertAudit(connection.closest('.form-select')!.compareDocumentPosition(headerActions.querySelector('.library-imports-toggle')!) & Node.DOCUMENT_POSITION_FOLLOWING, 'Cloud selector must precede import history')
  await setAuditValue(connection, 'cloud-two')
  await waitForAudit(() => calls.some(call => call.kind === 'query' && (call.value as LibraryListQuery).scope.kind === 'cloud' && ((call.value as LibraryListQuery).scope as { connectionId: string }).connectionId === 'cloud-two'), 'second cloud connection')
  await escapeAudit()
  await setAuditValue(connection, 'cloud-one')
  await waitForAudit(() => document.querySelector<HTMLButtonElement>('.library-heading-connection button')?.dataset.value === 'cloud-one', 'restore first cloud connection')
  await escapeAudit()
  assertWithinViewport(headerActions, 'Cloud header connection and actions')
  await auditBridge().capture('library-cloud-compact-header')
  checks.push('cloud-header-connection-switch')
  checks.push('cloud-empty-setup', 'scoped-cloud-query')
  await clickAudit(document.querySelector<HTMLButtonElement>('[data-library-tab="portrait"]')!)
  await waitForAudit(() => calls.some(call => call.kind === 'query' && (call.value as LibraryListQuery).collection === 'portrait') && document.querySelectorAll('[data-library-entry]').length === 0, 'empty offline portrait collection')
  assertAudit(!document.querySelector('.library-toolbar,.library-selection-bar,.library-pagination'), 'Empty library must not offer filters, batch actions or pagination')
  assertLibraryColumns('portrait desktop')
  assertAudit(Boolean(document.querySelector('.library-folder-sidebar')), 'Portrait collection must reuse ordinary library folder management')
  checks.push('portrait-domain-separation')
  await clickAudit(document.querySelector<HTMLButtonElement>('[data-library-tab="local"]')!)
  await waitForAudit(() => document.querySelector('[data-library-entry="text-one"]'), 'local return')

  for (const [zoom, name] of [[1.25, 'library-125-percent'], [1.5, 'library-150-percent']] as const) {
    await auditBridge().viewport({ width: 1060, height: 720, zoom }); await nextPaint()
    assertLibraryColumns(`local ${zoom}`)
    await assertLibraryNotificationClearance()
    assertWithinViewport(document.querySelector('.library-main')!, `library main ${zoom}`)
    assertAudit(document.documentElement.scrollWidth <= window.innerWidth + 1, `Horizontal page overflow at ${zoom}`)
    await auditBridge().capture(name)
    await clickAudit(document.querySelector<HTMLButtonElement>('[data-library-entry="text-one"] .library-menu-trigger > button')!)
    assertWithinViewport(document.querySelector('.action-menu-popover')!, `menu ${zoom}`)
    await escapeAudit()
  }
  await auditBridge().viewport({ width: 720, height: 780, zoom: 1.5 }); await nextPaint()
  assertLibraryColumns('local narrow 480 CSS px')
  await assertLibraryNotificationClearance()
  await clickAudit(auditButton('导入与上传'))
  await waitForAudit(() => visibleAuditElement('.library-imports-panel'), 'narrow import history')
  await escapeAudit()
  await clickAudit(document.querySelector<HTMLButtonElement>('[data-library-tab="cloud"]')!)
  await waitForAudit(() => document.querySelector('[data-library-entry="cloud-text"]'), 'narrow cloud directory')
  assertLibraryColumns('cloud narrow 480 CSS px')
  assertWithinViewport(document.querySelector('.library-heading-connection')!, 'Narrow cloud connection selector')
  await clickAudit(document.querySelector<HTMLButtonElement>('.library-heading-connection button')!)
  assertWithinViewport(document.querySelector('.select-menu-popover')!, 'Narrow cloud connection options')
  await escapeAudit()
  await auditBridge().capture('library-cloud-narrow')
  await clickAudit(document.querySelector<HTMLButtonElement>('[data-library-tab="portrait"]')!)
  await waitForAudit(() => document.querySelectorAll('[data-library-entry]').length === 0, 'narrow portrait collection')
  assertLibraryColumns('portrait narrow 480 CSS px')
  await clickAudit(document.querySelector<HTMLButtonElement>('[data-library-tab="local"]')!)
  await waitForAudit(() => document.querySelector('[data-library-entry="text-one"]'), 'narrow local return')
  checks.push('all-sources-narrow-layout', 'cloud-setup-import-history')
  document.documentElement.dataset.theme = 'light'; await nextPaint()
  assertLibraryColumns('local light narrow 480 CSS px')
  await auditBridge().capture('library-light-150-percent')
  checks.push('125-percent-layout', '150-percent-layout', 'bounded-action-menu', 'light-and-dark-theme')
  root.unmount(); host.remove()
  assertAudit(Number(listeners.size) === 0, 'The library subscription survived unmount')
  checks.push('unmount-cleans-listeners')
  return { checks, mutationCount: calls.filter((call) => call.kind === 'mutate').length, nativeSelections: calls.filter((call) => call.kind === 'native-import').length, textSaveAttempts: textCalls.length }
})
