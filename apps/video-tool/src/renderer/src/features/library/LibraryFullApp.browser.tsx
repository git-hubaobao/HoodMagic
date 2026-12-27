import { createElement as h, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from '../../App'
import { createDefaultVideoToolSettings, type PatchUserPreferencesRequest, type UserPreferenceReceipt } from '@hoodmagic/storage'
import type { LibraryEntry, LibraryPage, LibraryPreview, LibraryListQuery, LibraryMutation } from '../../../../shared/workbench/libraryContracts'
import { auditBridge, assertAudit as check, waitForAudit as wait, visibleAuditElement as visible, auditButton as button, nextPaint as paint, runRendererAudit, assertWithinViewport } from '../../../../test-support/rendererAuditClient'
import { assertLibraryColumns, assertLibraryNotificationClearance } from './libraryLayoutAssertions'
import '../../styles/renderer.css'
import '@xyflow/react/dist/style.css'

const settings = createDefaultVideoToolSettings()
const session = { projects: [], conversations: [], folders: [], workspaceItems: [] }
const deferred = () => { let reject!: (error: Error) => void; const promise = new Promise<never>((_, no) => { reject = no }); return { promise, reject } }
const time = '2026-09-30T00:00:00Z'
const entries: LibraryEntry[] = [
  { id: 'decode-failure', title: 'Decode failure original', source: { kind: 'managed_file', fileId: `${'a'.repeat(64)}.png` }, contentKind: 'image', availability: 'available', previewState: 'failed', revision: 1, createdAt: time, updatedAt: time },
  { id: 'missing', title: 'Confirmed missing original', source: { kind: 'managed_file', fileId: `${'b'.repeat(64)}.png` }, contentKind: 'image', availability: 'missing', previewState: 'missing', revision: 1, createdAt: time, updatedAt: time },
  { id: 'unsupported', title: 'Opaque file original', source: { kind: 'managed_file', fileId: `${'c'.repeat(64)}.bin` }, contentKind: 'file', availability: 'available', previewState: 'unsupported', revision: 1, createdAt: time, updatedAt: time },
]
let page: LibraryPage = { items: entries.map((entry) => ({ entry, placement: { id: `p-${entry.id}`, entryId: entry.id, scope: { kind: 'local' }, revision: 1, folderId: null } })), folders: [], revision: 1, scope: { kind: 'local' }, total: entries.length, searchScope: 'known-library' }
let listFailure = false, importsFailure = false, pendingList: ReturnType<typeof deferred> | undefined
let portraitFailure = true, pendingGroups: ReturnType<typeof deferred> | undefined, pendingPortrait: ReturnType<typeof deferred> | undefined
const portraitCalls: string[] = []
let exports = 0
const groupCalls: string[] = [], listeners = new Set<() => void>()
const api = new Proxy({
  projectFileWindow: false,
  getSettings: async () => structuredClone(settings),
  saveSettings: async (next: typeof settings) => { Object.assign(settings, next); return { ...settings } },
  patchUserPreferences: async (request: PatchUserPreferencesRequest): Promise<UserPreferenceReceipt> => {
    Object.assign(settings, request.patch)
    const { appearanceTheme, interfaceLanguage } = settings
    return { operationId: request.operationId, revision: request.sequence, preferences: { appearanceTheme, interfaceLanguage, ...request.patch } }
  },
  getSessionState: async () => session,
  listProviderRuntimeCatalog: async () => ({ schemaVersion: 1, models: [], retiredModels: [], defaults: {} }),
  listAssets: async (query: { libraryKind: string }) => {
    if (query.libraryKind === 'virtual_human') {
      if (pendingPortrait) return pendingPortrait.promise
      if (portraitFailure) throw new Error('fixture portrait list failure')
    }
    return { items: [], rejectedItems: [], pageNumber: 1, pageSize: 60, totalCount: 0 }
  },
  listAssetGroups: async (kind: string) => {
    groupCalls.push(kind)
    if (kind === 'virtual_human') {
      if (pendingGroups) return pendingGroups.promise
      if (portraitFailure) throw new Error('fixture portrait groups failure')
    }
    return { groups: [], cache: { source: 'persistent', fetchedAt: time, contractVersion: 'fixture', offlineSnapshot: false } }
  },
  getWorkbenchLibraryStatus: async () => ({ connections: [], interruptedBatchCount: 0, publicationWarnings: 0, searchScope: 'known-library' }),
  listWorkbenchLibrary: async (query: LibraryListQuery) => { if (pendingList) return pendingList.promise; if (listFailure) { listFailure = false; throw new Error('fixture directory failure') }; const items = page.items.filter(row => !query.collection || (query.collection === 'outputs' ? row.entry.source.kind === 'creative_text' : row.entry.categories?.includes('portrait'))); return { ...page, items, total: items.length } },
  mutateWorkbenchLibrary: async (input: LibraryMutation) => { if (input.type === 'set_entry_category') page = { ...page, revision: page.revision + 1, items: page.items.map(row => row.entry.id === input.entryId ? { ...row, entry: { ...row.entry, revision: row.entry.revision + 1, categories: input.included ? ['portrait'] : [] } } : row) }; listeners.forEach(listener => listener()); return { operationId: input.operationId, revision: page.revision, changedPlacementIds: [] } },
  arkPortraitOperation: async (input: { operation: string }) => { portraitCalls.push(input.operation); if (pendingPortrait) return pendingPortrait.promise; if (portraitFailure) throw { code: 'ark_portrait_permission_denied' }; return { snapshot: { connections: [], groups: [], registrations: [], models: [] } } },
  listWorkbenchImports: async () => { if (importsFailure) { importsFailure = false; throw new Error('fixture import status failure') }; return [] },
  onWorkbenchLibraryChanged: (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener) },
  previewWorkbenchLibrary: async (id: string): Promise<LibraryPreview> => {
    const entry = entries.find((value) => value.id === id)!
    return { entry, kind: entry.contentKind, ...(id === 'missing' ? { warning: 'missing-content' as const } : id === 'decode-failure' ? { mediaUrl: `hoodmagic-workbench://content/${'a'.repeat(64)}.png` } : { warning: 'download-only' as const }) }
  },
  exportWorkbenchLibrary: async () => { exports += 1; return { cancelled: false } },
}, {
  get(target, key) {
    if (key in target) return target[key as keyof typeof target]
    if (typeof key === 'string' && key.startsWith('on')) return () => () => {}
    if (typeof key === 'string' && key.startsWith('list')) return async () => []
    return async () => { throw new Error(`Unimplemented fixture operation: ${String(key)}`) }
  },
})
Object.assign(window, { videoTool: api })
const host = document.createElement('div'); host.id = 'root'; document.body.append(host)
createRoot(host).render(h(StrictMode, null, h(App)))

async function realClick(element: HTMLElement) {
  element.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  await paint()
  const r = element.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2
  check(r.width > 0 && r.height > 0 && x >= 0 && y >= 0 && x < innerWidth && y < innerHeight, 'Click outside viewport')
  check(element.contains(document.elementFromPoint(x, y)), `Occluded actual click: ${element.textContent}`)
  for (const type of ['mouseMove', 'mouseDown', 'mouseUp'] as const) await auditBridge().input({ type, x: x * auditZoom, y: y * auditZoom, ...(type === 'mouseMove' ? {} : { button: 'left' as const }) })
  await paint()
}
const options = new URLSearchParams(location.hash.slice(1))
const auditZoom = Number(options.get('zoom') ?? 1) as 1 | 1.25 | 1.5
const language = options.get('language') === 'en' ? 'en' : 'zh', theme = options.get('theme') === 'light' ? 'light' : 'dark'
const text = language === 'en' ? { assets: 'Assets', board: 'Canvas', refresh: 'Refresh', close: 'Close', export: 'Export original', available: 'Preview unavailable; original available', missing: 'Original missing', unsupported: 'Thumbnail preview unsupported' } : { assets: '素材库', board: '画板', refresh: '刷新', close: '关闭', export: '导出原件', available: '预览不可用，原件可用', missing: '原件缺失', unsupported: '暂不支持缩略预览' }

async function openGeneralSettings() {
  await realClick(button('设置', visible('.app-navigation-rail')))
  const modal = await wait(() => visible('.settings-modal'), 'settings dialog')
  if (!visible('.settings-content', modal)) {
    await realClick(button('通用', modal))
  }
  await wait(() => visible('.general-settings-fields', modal), 'General settings')
  return modal
}

runRendererAudit(async () => {
  await wait(() => visible('.app-shell .app-workspace > .workspace-content') && !visible('.loading-pane'), 'full application ready')
  const contentSize = { width: Number(options.get('width') ?? innerWidth), height: Number(options.get('height') ?? innerHeight), zoom: auditZoom }
  await auditBridge().viewport(contentSize); await paint()
  check(Math.abs(innerWidth - contentSize.width / auditZoom) <= 1, 'Actual CSS viewport does not reflect requested zoom')
  check(visible('.sidebar') && visible('.workspace .view-stage'), 'Full shell missing')
  check(!groupCalls.some((kind) => !['local', 'public_url'].includes(kind)), 'Startup requested remote/all groups')
  if (theme === 'light') {
    const settings = await openGeneralSettings()
    await realClick(button('选择界面主题', settings))
    await realClick(button('浅色', visible('.select-menu-list') ?? document))
    await realClick(button('关闭', settings))
    await wait(() => !visible('.settings-modal'), 'General settings closed')
  }
  if (language === 'en') {
    const settings = await openGeneralSettings()
    await realClick(button('选择界面语言', settings))
    await realClick(button('English', visible('.select-menu-list') ?? document))
    await wait(() => button('Assets'), 'English app')
    if (visible('.settings-modal')) {
      await realClick(button('Close', settings))
      await wait(() => !visible('.settings-modal'), 'General settings closed')
    }
  }
  const checks = ['startup-catalog-is-local']
  check(document.documentElement.dataset.theme === theme && document.documentElement.lang.startsWith(language), 'Requested language or theme not applied')
  check(!visible('.error-toast'), 'App settings failed before entering the library')
  await realClick(button(text.assets, document.querySelector('.nav-list')!))
  await wait(() => document.querySelectorAll('[data-library-entry]').length === 3, 'real library in shell')
  check(button(language === 'zh' ? '本地' : 'Local', document.querySelector('.library-sidebar')!).dataset.libraryTab === 'local', 'Expected the main window local library')
  assertLibraryColumns('full AppShell local')
  await assertLibraryNotificationClearance()
  checks.push('full-height-library-columns', 'right-toolbar-notification-clearance')
  check(document.querySelector('[data-library-entry="decode-failure"]')!.textContent?.includes(text.available), 'Decode error lost original availability')
  check(document.querySelector('[data-library-entry="missing"]')!.textContent?.includes(text.missing), 'Confirmed missing original unclear')
  const unsupported = document.querySelector<HTMLElement>('[data-library-entry="unsupported"]')!
  check(unsupported.dataset.contentKind === 'file' && unsupported.dataset.previewState === 'unsupported'
    && unsupported.querySelector('[data-asset-metadata]')?.textContent === (language === 'zh' ? '文件·本地·bin' : 'File·Local·bin'), 'Unsupported original lost its registered file type or format')
  check(unsupported.querySelector('.library-card-preview')?.getAttribute('title') === text.unsupported
    && !unsupported.querySelector('[data-asset-status]'), 'Unsupported preview help must remain available without a false failure row')
  checks.push('unsupported-original-metadata-and-preview-help')
  const checkbox = document.querySelector<HTMLInputElement>('.library-select-checkbox input')!
  const box = checkbox.getBoundingClientRect()
  check(box.width >= 12 && box.width <= 20 && box.height >= 12 && box.height <= 20, 'Checkbox polluted by text input sizing')
  await realClick(checkbox); check(checkbox.checked, 'Checkbox actual click missed')
  const before = document.querySelector('.workspace')!.getBoundingClientRect().toJSON()
  const opener = document.querySelector<HTMLButtonElement>('[data-library-entry="decode-failure"] .library-card-preview')!
  await realClick(opener)
  const dialog = await wait(() => visible<HTMLElement>('.library-preview-dialog'), 'preview dialog')
  await wait(() => dialog.textContent?.includes(text.available), 'accurate failure warning')
  check(!dialog.querySelector('.library-preview-image'), 'Browser media onError did not enter the distinct preview-failure state')
  assertWithinViewport(dialog, 'library preview')
  check(JSON.stringify(before) === JSON.stringify(document.querySelector('.workspace')!.getBoundingClientRect().toJSON()), 'Preview moved background shell')
  await realClick(button(text.export, dialog))
  check(exports === 1, 'Available original export was blocked by failed preview')
  await realClick(button(text.close, dialog))
  await wait(() => document.activeElement === opener, 'preview focus restored')
  checks.push('original-preview-separation', 'real-checkbox-click', 'preview-bounds-focus-export')
  await auditBridge().capture('library-states-full-app')

  listFailure = true
  await realClick(button(text.refresh, document.querySelector('.library-toolbar')!))
  const directoryError = await wait(() => visible<HTMLElement>('[data-library-error-source="local-directory"]'), 'scoped directory error')
  check(!visible('.error-toast'), 'Local error leaked to global notification')
  await realClick(button(text.refresh, directoryError))
  await wait(() => !visible('.library-error'), 'directory retry')
  importsFailure = true; listeners.forEach((listener) => { listener() })
  await wait(() => visible('[data-library-error-source="imports"]'), 'separate background import error')
  check(document.querySelectorAll('[data-library-entry]').length === 3, 'Background status error erased readable catalog')
  await realClick(button(text.refresh, document.querySelector('.library-error')!))
  await wait(() => !visible('.library-error'), 'background retry')
  const slowList = deferred(); pendingList = slowList
  await realClick(button(text.refresh, document.querySelector('.library-toolbar')!))
  await realClick(button(text.board, document.querySelector('.nav-list')!))
  await wait(() => !visible('.workbench-library'), 'leave during catalog request')
  slowList.reject(new Error('late list failure')); pendingList = undefined
  await paint()
  check(!visible('.library-error') && !visible('.error-toast'), 'Late directory failure leaked across pages')
  checks.push('local-error-real-retry', 'background-error-retains-catalog', 'late-catalog-error-dropped')

  await realClick(button(text.assets, document.querySelector('.nav-list')!))
  await wait(() => document.querySelector('[data-library-entry="decode-failure"]'), 'local category entry')
  await realClick(document.querySelector<HTMLButtonElement>('[data-library-entry="decode-failure"] .library-menu-trigger > button')!)
  await realClick(button(language === 'zh' ? '加入人像分类' : 'Add to portraits', visible('.action-menu-popover')!))
  await realClick(document.querySelector<HTMLButtonElement>('[data-library-tab="portrait"]')!)
  await wait(() => document.querySelectorAll('[data-library-entry]').length === 1, 'offline portrait collection')
  assertLibraryColumns('full AppShell portrait')
  check(portraitCalls.length === 0, 'Local classification unexpectedly called provider')
  await realClick(button(language === 'zh' ? '厂商设置' : 'Provider settings', document.querySelector('.library-heading-actions')!))
  let panel = await wait(() => visible<HTMLElement>('.ark-portrait-panel'), 'official settings')
  await wait(() => panel.querySelector('[role="alert"]'), 'permission error in official panel')
  check(!visible('.error-toast'), 'Official errors leaked globally')
  assertWithinViewport(panel, 'portrait settings')
  await auditBridge().capture('portrait-local-and-official-settings-full-app')
  portraitFailure = false
  await realClick(button(language === 'zh' ? '刷新列表' : 'Refresh list', panel))
  await wait(() => !panel.querySelector('[role="alert"]'), 'official retry')
  await realClick(button(text.close, panel))
  const slowPortrait = deferred(); pendingPortrait = slowPortrait
  await realClick(button(language === 'zh' ? '厂商设置' : 'Provider settings', document.querySelector('.library-heading-actions')!))
  panel = await wait(() => visible<HTMLElement>('.ark-portrait-panel'), 'slow official settings')
  await realClick(button(text.close, panel))
  slowPortrait.reject(new Error('late official read')); pendingPortrait = undefined
  await paint()
  check(!visible('.error-toast') && !visible('.ark-portrait-panel'), 'Late official error reopened panel')
  await realClick(document.querySelector<HTMLButtonElement>('[data-library-entry="decode-failure"] .library-menu-trigger > button')!)
  await realClick(button(language === 'zh' ? '移出人像分类' : 'Remove from portraits', visible('.action-menu-popover')!))
  await wait(() => document.querySelectorAll('[data-library-entry]').length === 0, 'remove category')
  await realClick(document.querySelector<HTMLButtonElement>('[data-library-tab="local"]')!)
  await wait(() => document.querySelectorAll('[data-library-entry]').length === 3, 'originals retained')
  check(portraitCalls.length > 0 && portraitCalls.every(operation => operation === 'list'), 'Portrait settings must only read the list')
  checks.push('portrait-source-real-retry', 'late-portrait-errors-dropped', 'offline-portrait-add-remove-no-upload')
  return { checks, viewport: [innerWidth, innerHeight], contentSize, language, theme, paidRequests: 0, exports }
})
