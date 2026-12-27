import type { CreativeApi } from '../../../../shared/creative/contracts'
import { ArkPortraitPanel } from './ArkPortraitPanel'
import type { ArkPortraitApi } from '../../../../shared/ipc/arkPortraits'
import { FormSelect } from '../../components/FormSelect'
import { ChevronRight, Cloud, FileText, FolderInput, HardDrive, History, Library, Plus, RefreshCw, Search, Trash2, Upload, UserRound, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type DragEvent, type KeyboardEvent, type ReactNode } from 'react'
import type { LibraryCategory, LibraryFolder, LibraryImportTarget, LibraryListQuery, LibraryMutation, LibraryPreview, WorkbenchLibraryApi } from '../../../../shared/workbench/libraryContracts'
import { LibraryTemplateCopyDialog, type LibraryTemplateCopyApi, type LibraryTemplateCopySeed } from '../templates/LibraryTemplateCopyDialog'
import { workspaceLeaveBarrier } from '../../app/WorkspaceLeaveBarrier'
import { LibraryCard } from './LibraryCard'
import { LibraryFolderTree, LIBRARY_DRAG_TYPE } from './LibraryFolderTree'
import { LibraryImportsPanel } from './LibraryImportsPanel'
import { LibraryMutationDialog, type LibraryAction } from './LibraryMutationDialog'
import { LibraryPreviewDialog } from './LibraryPreviewDialog'
import { LibraryPreviewController, LibraryQueryController } from './LibraryQueryController'
import { LibraryViewPreferenceController, libraryPreferenceQuery, libraryPreferenceQueriesEqual, resolveLibraryPreferenceQuery, type LibraryPreferenceApi } from './LibraryViewPreferences'
import { LibraryTextEditor, type LibraryTextSeed } from './LibraryTextEditor'
import { libraryCopy, libraryError } from './libraryCopy'
import { canMoveFolder, flattenedFolders, folderPath, selectionMutation, type LibraryRow } from './libraryPresentation'
import './library.css'

export type PortraitLibraryLayout = (sidebar: ReactNode, content: ReactNode) => ReactNode
type Props = Readonly<{ templateApi?: LibraryTemplateCopyApi; api: WorkbenchLibraryApi & Partial<CreativeApi> & Partial<ArkPortraitApi> & LibraryPreferenceApi; language: 'zh' | 'en'; onCopy(value: string): Promise<void>; onToast(message: string, eventId?: string, kind?: 'info' | 'success'): void; onError(message: string): void; onConfigureStorage?(): void; renderPortrait?(renderLayout: PortraitLibraryLayout): ReactNode }>
const isEditing = (target: EventTarget | null): boolean => target instanceof Element && Boolean(target.closest('input,textarea,select,[contenteditable="true"],[role="textbox"]'))

export function WorkbenchLibraryView({ api, templateApi, language, onCopy, onToast, onError, onConfigureStorage, renderPortrait: _renderPortrait }: Props) {
  const t = libraryCopy[language]
  const localLabel = api.projectFileWindow ? (language === 'zh' ? '当前工程' : 'This project') : t.local
  const [portraitOpen, setPortraitOpen] = useState(false)
  const [templateSeed, setTemplateSeed] = useState<LibraryTemplateCopySeed>()
  const [preferenceError, setPreferenceError] = useState<unknown>()
  const preferences = useMemo(() => new LibraryViewPreferenceController(api, setPreferenceError), [api])
  const controller = useMemo(() => new LibraryQueryController(api), [api]), preview = useMemo(() => new LibraryPreviewController(api), [api])
  const state = useSyncExternalStore(controller.subscribe, controller.snapshot, controller.snapshot)
  const [kind, setKind] = useState<'local' | 'cloud' | 'portrait'>('local')
  const [cloudPending, setCloudPending] = useState(false)
  const [search, setSearch] = useState(''), [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [action, setAction] = useState<LibraryAction>(), [textSeed, setTextSeed] = useState<LibraryTextSeed>(), [importsOpen, setImportsOpen] = useState(false), [dragActive, setDragActive] = useState(false)
  const opener = useRef<HTMLElement | null>(null), importOpener = useRef<HTMLElement | null>(null), lastSelected = useRef<string | undefined>(undefined)
  const nativeSelection = useRef<Promise<unknown> | undefined>(undefined), alive = useRef(true), navigationGeneration = useRef(0)
  useEffect(() => {
    alive.current = true
    const disconnect = controller.connect()
    void restorePreferences()
    const unregister = workspaceLeaveBarrier.register({ id: 'library-accepted-operations', prepare: async () => { await controller.commandsSettled(); await preferences.flush() } })
    return () => { alive.current = false; unregister(); disconnect(); preview.close() }
  }, [controller, preview, preferences])
  useEffect(() => {
    const timer = setTimeout(() => { const query = controller.snapshot().query; if ((query.search ?? '') !== search) updateQuery({ ...query, search }) }, 180)
    return () => clearTimeout(timer)
  }, [search, controller, kind])
  const rows = state.page?.items ?? [], folders = state.page?.folders ?? [], connections = state.status?.connections ?? []
  const selectedRows = rows.filter((row) => selected.has(row.placement.id))
  useEffect(() => { const visible = new Set(rows.map((row) => row.placement.id)); setSelected((current) => { const next = new Set([...current].filter((id) => visible.has(id))); return next.size === current.size ? current : next }) }, [state.page])
  const selectedConnectionId = state.query.scope.kind === 'cloud' ? state.query.scope.connectionId : undefined
  const cloudConnection = connections.find((item) => item.id === selectedConnectionId)
  const cloudReady = kind !== 'cloud' || state.query.scope.kind === 'cloud'
  const EmptyIcon = state.query.trash ? Trash2 : kind === 'cloud' ? Cloud : kind === 'portrait' ? UserRound : HardDrive
  const canImport = state.query.collection !== 'outputs' && !state.query.trash && cloudReady && (kind !== 'cloud' || Boolean(cloudConnection?.enabled && !cloudConnection.archived))
  const busy = state.pending > 0
  const filtering = Boolean(search || state.query.search || (state.query.category && state.query.category !== 'all'))
  const showFilters = filtering || rows.length > 0
  const clearFilters = () => {
    const { search: _search, cursor: _cursor, ...scope } = state.query
    setSearch('')
    updateQuery({ ...scope, category: 'all' })
  }
  async function restorePreferences() {
    try {
      await preferences.load()
      if (!api.getSettings) return
      await controller.settled()
      if (!alive.current) return
      if (preferences.hasUserIntent) { await preferences.flush(); return }
      const value = preferences.value
      let tab = value.activeTab
      const savedConnection = value.filters.cloud?.connectionId
      if (tab === 'cloud' && !controller.snapshot().status?.connections.some(connection => connection.id === savedConnection)) tab = 'local'
      const requestedQuery = libraryPreferenceQuery(value, tab)
      if (libraryPreferenceQueriesEqual(requestedQuery, controller.snapshot().query)) { setKind(tab); setSearch(requestedQuery.search ?? ''); await preferences.flush(); return }
      const query = await resolveLibraryPreferenceQuery(requestedQuery, api)
      if (!alive.current || value !== preferences.value) return
      setKind(tab); setSearch(query.search ?? ''); controller.setQuery(query)
      if (tab !== value.activeTab || requestedQuery.folderId !== query.folderId) preferences.remember(tab, query)
      await preferences.flush()
    } catch (error) { if (alive.current) setPreferenceError(error) }
  }
  function updateQuery(query: LibraryListQuery, tab = kind) { preview.close(); lastSelected.current = undefined; setSelected(new Set()); preferences.remember(tab, query); controller.setQuery(query) }
  function updateSearch(value: string) { setSearch(value); preferences.remember(kind, { ...controller.snapshot().query, search: value }) }
  useEffect(() => {
    if (!state.loading && state.page && state.query.folderId && !state.page.folders.some(folder => folder.id === state.query.folderId)) {
      const { folderId: _missing, ...query } = state.query
      updateQuery(query)
    }
  }, [state.loading, state.page, state.query.folderId])
  const preferredCloudConnection = (latest: ReturnType<LibraryQueryController['snapshot']>) => {
    const available = latest.status?.connections ?? []
    const previousId = latest.query.scope.kind === 'cloud' ? latest.query.scope.connectionId : preferences.value.filters.cloud?.connectionId
    return available.find((item) => item.id === previousId) || available.find((item) => item.enabled && !item.archived) || available[0]
  }
  async function refreshCloudScope(generation: number) {
    setCloudPending(true)
    await controller.refresh()
    if (!alive.current || generation !== navigationGeneration.current) return
    const connection = preferredCloudConnection(controller.snapshot())
    setCloudPending(false)
    if (connection) updateQuery(libraryPreferenceQuery(preferences.value, 'cloud', connection.id), 'cloud')
  }
  const selectTab = async (next: typeof kind) => {
    if (next === kind) return
    const generation = ++navigationGeneration.current
    await controller.commandsSettled()
    if (!alive.current || generation !== navigationGeneration.current) return
    const latest = controller.snapshot()
    controller.setPaused(false)
    const nextQuery = libraryPreferenceQuery(preferences.value, next)
    preferences.remember(next)
    setKind(next); setSearch(nextQuery.search ?? ''); setSelected(new Set()); setCloudPending(false); preview.close()
    if (next === 'local' || next === 'portrait') updateQuery(nextQuery, next)
    else if (next === 'cloud') {
      const connection = preferredCloudConnection(latest)
      if (connection) updateQuery(libraryPreferenceQuery(preferences.value, next, connection.id), next)
      else if (!latest.status) await refreshCloudScope(generation)
    }
  }
  const rootTitle = kind === 'local' ? state.status?.project?.title ?? localLabel : t[kind]
  const outputs = state.query.collection === 'outputs'
  const outputLabel = language === 'zh' ? '创作成果' : 'Creative outputs'
  const selectOutputs = () => {
    setSearch('')
    updateQuery({ scope: { kind: 'local' }, collection: 'outputs', category: 'all', limit: 60, recursive: true })
  }
  const selectFolder = (folderId: string | null | undefined, trash = false) => {
    const { folderId: _folder, collection, ...query } = state.query
    updateQuery({ ...query, ...(collection === 'portrait' ? { collection } : {}), trash, ...(folderId === undefined ? {} : { folderId }) })
  }
  const capture = () => { opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null }
  const openAction = (next: LibraryAction) => { capture(); setAction(next) }
  const newFolder = (parentId: string | null) => openAction({ id: crypto.randomUUID(), kind: 'create-folder', scope: state.query.scope, parentId })
  const newText = (content = '', initial?: LibraryPreview) => {
    if (!initial) capture()
    setTextSeed({ id: crypto.randomUUID(), title: initial?.entry.title ?? '', content: initial?.text ?? content, format: initial?.format ?? 'plain', folderId: kind === 'local' ? state.query.folderId ?? null : null, ...(initial ? { copiedFromEntryId: initial.entry.id } : {}) })
  }
  const runMutation = (mutation: LibraryMutation) => controller.run(mutation.operationId, () => api.mutateWorkbenchLibrary(mutation))
  const mutateNow = (mutation: LibraryMutation) => { void runMutation(mutation).then(() => onToast(t.changed, undefined, 'success')).catch(() => {}) }
  const restore = (items: readonly LibraryRow[]) => mutateNow({ operationId: crypto.randomUUID(), type: 'restore_placements', ...selectionMutation(items) })
  const upload = (items: readonly LibraryRow[]) => {
    if (!connections.some((item) => item.enabled && !item.archived)) { onError(t.noConnection); onConfigureStorage?.(); return }
    openAction({ id: crypto.randomUUID(), kind: 'upload', rows: items })
  }
  const classify = (row: LibraryRow, included: boolean) => mutateNow({ operationId: crypto.randomUUID(), type: 'set_entry_category', entryId: row.entry.id, expectedRevision: row.entry.revision, category: 'portrait', included })
  const copy = (row: LibraryRow) => { void controller.run(`copy:${row.placement.id}`, async () => { const value = await api.copyWorkbenchLibrary(row.entry.id, row.placement.id); await onCopy(value.value); onToast(t.copied, undefined, 'success') }).catch(() => {}) }
  const exportOriginal = (entryId: string, placementId: string) => controller.run(`export:${placementId}`, async () => { const result = await api.exportWorkbenchLibrary(entryId, placementId); if (!result.cancelled) onToast(t.saved, undefined, 'success'); return result })
  const importTarget = (folderId: string | null = state.query.folderId ?? null): LibraryImportTarget => ({ scope: state.query.scope, folderId, ...(kind === 'portrait' ? { category: 'portrait' as const } : {}) })
  const nativeImport = () => {
    if (nativeSelection.current || !canImport) return
    importOpener.current = document.activeElement as HTMLElement
    const request = { operationId: crypto.randomUUID(), target: importTarget(), source: { kind: 'native_picker' as const } }
    const work = controller.run(request.operationId, () => api.importWorkbenchLibrary(request)).then((batch) => { if (batch && alive.current) setImportsOpen(true) }).catch(() => {}).finally(() => { if (nativeSelection.current === work) nativeSelection.current = undefined })
    nativeSelection.current = work
  }
  const importFiles = (files: readonly File[], target: LibraryImportTarget) => {
    if (!files.length) return
    const operationId = crypto.randomUUID()
    void controller.run(operationId, () => api.importWorkbenchFiles({ operationId, target }, files)).then((batch) => { if (batch && alive.current) setImportsOpen(true) }).catch(() => {})
  }
  const reorder = (folder: LibraryFolder, offset: -1 | 1) => {
    const siblings = flattenedFolders(folders).map((item) => item.folder).filter((item) => item.parentId === folder.parentId)
    const index = siblings.findIndex((item) => item.id === folder.id)
    mutateNow({ operationId: crypto.randomUUID(), type: 'move_folder', folderId: folder.id, expectedRevision: folder.revision, parentId: folder.parentId, position: Math.max(0, Math.min(siblings.length - 1, index + offset)) })
  }
  const drop = (event: DragEvent, folderId: string | null) => {
    event.preventDefault(); event.stopPropagation(); setDragActive(false)
    if (!canImport) return
    const files = [...event.dataTransfer.files]
    if (files.length) { importFiles(files, importTarget(folderId)); return }
    try {
      const value = JSON.parse(event.dataTransfer.getData(LIBRARY_DRAG_TYPE)) as { kind?: string; id?: string; revision?: number; placementIds?: string[] }
      if (value.kind === 'folder') {
        const folder = folders.find((item) => item.id === value.id && item.revision === value.revision)
        if (!folder || !canMoveFolder(folders, folder.id, folderId)) throw new Error('Invalid folder destination')
        mutateNow({ operationId: crypto.randomUUID(), type: 'move_folder', folderId: folder.id, expectedRevision: folder.revision, parentId: folderId, position: folders.filter((item) => item.parentId === folderId).length })
      } else if (value.kind === 'placements' && Array.isArray(value.placementIds)) {
        const items = rows.filter((row) => value.placementIds!.includes(row.placement.id))
        if (items.length !== value.placementIds.length || !items.length) throw new Error('Selection changed')
        mutateNow({ operationId: crypto.randomUUID(), type: 'move_placements', ...selectionMutation(items), folderId })
      }
    } catch { onError(t.mutationFailed) }
  }
  const selectRow = (row: LibraryRow, shift: boolean) => {
    const anchor = lastSelected.current
    setSelected((current) => {
      const next = new Set(current), index = rows.findIndex((item) => item.placement.id === row.placement.id), previous = rows.findIndex((item) => item.placement.id === anchor)
      if (shift && previous >= 0) for (let i = Math.min(previous, index); i <= Math.max(previous, index); i += 1) next.add(rows[i]!.placement.id)
      else if (next.has(row.placement.id)) next.delete(row.placement.id); else next.add(row.placement.id)
      return next
    })
    lastSelected.current = row.placement.id
  }
  const keys = (event: KeyboardEvent<HTMLElement>) => {
    if (!event.currentTarget.contains(event.target as Node) || isEditing(event.target)) return
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') { event.preventDefault(); setSelected(new Set(rows.map((row) => row.placement.id))) }
    else if (event.key === 'Escape') setSelected(new Set())
    else if (event.key === 'Delete' && selectedRows.length && !state.query.trash && !busy) { event.preventDefault(); openAction({ id: crypto.randomUUID(), kind: 'trash', rows: selectedRows }) }
  }
  const path = folderPath(folders, state.query.folderId)
  const noCloud = kind === 'cloud' && !cloudReady
  const activeBatchCount = state.batches.filter((batch) => batch.state === 'running').length
  const importsToggle = <button className="secondary-button library-imports-toggle" type="button" title={t.imports} aria-label={t.imports} onClick={(event) => { importOpener.current = event.currentTarget; setImportsOpen(true) }}><History size={16} aria-hidden="true" /><span>{t.imports}</span>{activeBatchCount ? <strong>{activeBatchCount}</strong> : null}</button>
  const renderLayout = () => <div className="library-layout">
      <div className="library-sidebar">
        <div className="workspace-page-heading library-page-heading"><Library size={20} aria-hidden="true" /><h1>{t.title}</h1></div>
        <nav className="library-scope-tabs" aria-label={t.title}>{(['local', 'cloud', 'portrait'] as const).map((tab) => {
      const Icon = tab === 'local' ? HardDrive : tab === 'cloud' ? Cloud : UserRound
      const label = tab === 'local' ? localLabel : t[tab]
      return <button type="button" key={tab} data-library-tab={tab} title={label} aria-pressed={kind === tab} onClick={() => void selectTab(tab)}><Icon size={17} aria-hidden="true" /><span>{label}</span></button>
    })}
        </nav>
        {!noCloud ? <LibraryFolderTree project={kind === 'local' && state.status?.project ? { title: rootTitle, label: outputLabel, selected: outputs, onOutputs: selectOutputs } : undefined} folders={folders} selected={state.query.folderId} trash={Boolean(state.query.trash)} t={t} disabled={busy || state.loading} onSelect={selectFolder} onNew={newFolder} onRename={(folder) => openAction({ id: crypto.randomUUID(), kind: 'rename-folder', folder })} onMove={(folder) => openAction({ id: crypto.randomUUID(), kind: 'move-folder', folder })} onDelete={(folder) => openAction({ id: crypto.randomUUID(), kind: 'delete-folder', folder })} onReorder={reorder} onDrop={drop} /> : null}

      </div>
      <div className="library-content">
    {noCloud ? <section className="library-main" data-library-cloud-state={cloudPending ? 'loading' : state.status ? 'empty' : 'failed'}><header className="library-topbar library-heading" data-notification-topbar><h2 className="library-scope-title">{t.cloud}</h2>{importsToggle}</header>{cloudPending ? <p className="library-empty" aria-live="polite">{t.preparing}</p> : <div className="library-empty"><Cloud size={42} aria-hidden="true" /><h2>{state.status ? t.noConnection : t.connectionReadFailed}</h2>{state.status ? <p>{t.cloudHint}</p> : null}{state.status && onConfigureStorage ? <button type="button" className="primary-button" onClick={onConfigureStorage}><span className="action-label">{t.configure}</span></button> : null}<button className="secondary-button" type="button" onClick={() => void refreshCloudScope(navigationGeneration.current)}>{t.refresh}</button></div>}</section> :
      <section className={`library-main${dragActive ? ' is-dragging' : ''}`} onDragOver={(event) => { if (canImport && event.dataTransfer.types.includes('Files')) { event.preventDefault(); setDragActive(true) } }} onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragActive(false) }} onDrop={(event) => drop(event, state.query.folderId ?? null)}>
        <header className="library-topbar library-heading" data-notification-topbar><h2 className="library-breadcrumbs"><button type="button" title={rootTitle} onClick={() => selectFolder(undefined)}>{rootTitle}</button>{outputs && <span><ChevronRight size={14} />{outputLabel}</span>}{path.map((folder) => <span key={folder.id}><ChevronRight size={14} /><button type="button" onClick={() => selectFolder(folder.id)}>{folder.name}</button></span>)}{state.query.trash ? <span><ChevronRight size={14} />{t.trash}</span> : state.query.folderId === null ? <span><ChevronRight size={14} />{t.unfiled}</span> : null}</h2><div className="library-heading-actions">{kind === 'cloud' ? <FormSelect className="library-heading-connection" aria-label={t.connection} value={state.query.scope.kind === 'cloud' ? state.query.scope.connectionId : ''} onChange={(event) => { setSearch(''); updateQuery({ scope: { kind: 'cloud', connectionId: event.target.value }, category: 'all', limit: 60, recursive: true }) }}>{connections.map((connection) => <option key={connection.id} value={connection.id}>{connection.name}{connection.archived ? ` · ${t.archived}` : !connection.enabled ? ` · ${t.disabled}` : ''}</option>)}</FormSelect> : null}{kind === 'portrait' && api.arkPortraitOperation ? <><button className="secondary-button" type="button" onClick={() => setPortraitOpen(true)}>{language === 'zh' ? '厂商设置' : 'Provider settings'}</button>{selectedRows.length > 0 && <button className="secondary-button" type="button" disabled={busy} onClick={() => setPortraitOpen(true)}>{language === 'zh' ? '上传至厂商' : 'Upload to provider'}</button>}</> : null}{importsToggle}{kind === 'local' && !outputs && !state.query.trash ? <button type="button" className="secondary-button" onClick={() => newText()}><FileText size={15} />{t.newText}</button> : null}{!outputs && !state.query.trash && <button className="primary-button" type="button" disabled={!canImport || busy} title={!canImport ? t.disabled : t.import} onClick={nativeImport}><span className="action-label"><Upload size={15} />{t.import}</span></button>}</div></header>
        {showFilters && <div className="library-toolbar" data-notification-topbar><nav className="library-category-tabs" aria-label={t.content}>{(['all', 'text', 'image', 'video', 'audio'] as const).map((category) => <button key={category} type="button" data-library-category={category} aria-pressed={state.query.category === category} onClick={() => updateQuery({ ...state.query, category })}><span className="selection-label">{t[category]}</span></button>)}</nav><label className="library-search"><Search size={16} aria-hidden="true" /><input title={kind === 'cloud' ? t.knownSearch : t.localSearch} aria-description={kind === 'cloud' ? t.knownSearch : t.localSearch} aria-label={t.search} placeholder={t.search} maxLength={500} value={search} onChange={(event) => updateSearch(event.target.value)} />{search ? <button type="button" className="icon-button" aria-label={t.clearFilters} onClick={() => updateSearch('')}><X size={14} /></button> : null}</label><button className="icon-button" type="button" disabled={state.loading} aria-label={t.refresh} onClick={() => void controller.refresh()}><RefreshCw size={17} /></button></div>}
        {state.status?.publicationWarnings ? <p className="library-notice" role="status">{t.publicationWarning}</p> : null}
        {state.error || state.actionError || state.backgroundError ? <div className="library-error" role="alert" data-notification-topbar data-library-error-source={state.actionError ? 'operation' : state.error ? state.errorSource : state.backgroundErrorSource}><span>{state.actionError ? libraryError(state.actionError, language) : state.error ? state.errorSource === 'local-directory' ? t.localReadFailed : t.cloudReadFailed : state.backgroundErrorSource === 'refresh' ? t.backgroundReadFailed : state.backgroundErrorSource === 'connections' ? t.connectionReadFailed : t.importStatusFailed}</span><button className="secondary-button" type="button" onClick={() => { controller.dismissError(); void controller.refresh() }}>{t.refresh}</button></div> : null}
        {preferenceError ? <div role="alert">{language === 'zh' ? '筛选状态未保存。当前筛选仍然保留。' : 'Filters were not saved. Your current filters are preserved.'}<button type="button" className="secondary-button" onClick={() => void restorePreferences()}>{language === 'zh' ? '重试' : 'Retry'}</button></div> : null}
        {rows.length > 0 && <div className="library-selection-bar" data-notification-topbar={selectedRows.length > 0 || undefined}><button type="button" className="library-text-button" onClick={() => setSelected(selectedRows.length ? new Set() : new Set(rows.map((row) => row.placement.id)))} disabled={!rows.length}>{selectedRows.length ? t.clearSelection : t.selectPage}</button><span>{selectedRows.length ? `${t.selected} ${selectedRows.length}` : `${state.page?.total ?? '—'} ${t.items}`}</span>{selectedRows.length ? <div>{state.query.trash ? <button type="button" className="secondary-button" disabled={busy} onClick={() => restore(selectedRows)}>{t.restore}</button> : <><button type="button" className="secondary-button" disabled={busy} onClick={() => { for (const row of selectedRows) classify(row, kind !== 'portrait') }}>{kind === 'portrait' ? t.removePortrait : t.addPortrait}</button><button type="button" className="secondary-button" disabled={busy} onClick={() => openAction({ id: crypto.randomUUID(), kind: 'move', rows: selectedRows })}><FolderInput size={14} />{t.move}</button>{kind === 'local' ? <button type="button" className="secondary-button" disabled={busy} onClick={() => upload(selectedRows)}><Cloud size={14} />{t.upload}</button> : null}<button type="button" className="secondary-button" disabled={busy} onClick={() => openAction({ id: crypto.randomUUID(), kind: 'trash', rows: selectedRows })}><Trash2 size={14} />{t.remove}</button></>}</div> : null}</div>}
        <div className="library-items" aria-busy={state.loading}>{rows.length ? <div className="library-grid">{rows.map((row) => <LibraryCard key={row.placement.id} language={language} row={row} selected={selected.has(row.placement.id)} busy={busy} t={t} onSelect={(shift) => selectRow(row, shift)} onPreview={(event) => { opener.current = event.currentTarget; void preview.open(row.entry.id, row.placement.id) }} onRename={() => openAction({ id: crypto.randomUUID(), kind: 'rename-entry', row })} onMove={() => openAction({ id: crypto.randomUUID(), kind: 'move', rows: [row] })} onTrash={() => openAction({ id: crypto.randomUUID(), kind: 'trash', rows: [row] })} onRestore={() => restore([row])} onUpload={() => upload([row])} onCopy={() => copy(row)} onPortrait={() => classify(row, !row.entry.categories?.includes('portrait'))} onExport={() => { void exportOriginal(row.entry.id, row.placement.id).catch(() => {}) }} onDrag={(event) => { const items = selected.has(row.placement.id) ? selectedRows : [row]; event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData(LIBRARY_DRAG_TYPE, JSON.stringify({ kind: 'placements', placementIds: items.map((item) => item.placement.id) })) }} />)}</div> : state.loading ? <p className="library-empty" role="status">{t.preparing}</p> : !state.error ? <div className="library-empty"><EmptyIcon size={38} aria-hidden="true" /><h3>{filtering ? t.noMatches : state.query.trash ? t.trashEmpty : t.emptyTitle}</h3>
          {filtering ? <button className="secondary-button" type="button" onClick={clearFilters}>{t.clearFilters}</button>
            : !state.query.trash ? <p>{kind === 'cloud' ? t.knownSearch : t.emptyHint}</p> : null}
          {!filtering && !state.query.trash && <button type="button" disabled={state.loading} className="secondary-button" onClick={() => void controller.refresh()}><RefreshCw size={16}/>{t.refresh}</button>}
        </div> : null}</div>
        {state.page?.nextCursor ? <footer className="library-pagination"><span>{rows.length} / {state.page.total}</span><button className="secondary-button" type="button" disabled={state.loading} onClick={() => void controller.refresh(true)}>{t.more}</button></footer> : null}
        {dragActive ? <div className="library-drop-overlay"><Upload size={36} /><strong>{t.drop}</strong></div> : null}
      </section>}
      </div>
    </div>
  return <section className="workbench-library" aria-label={t.title} onKeyDown={keys} onPaste={(event) => {
    if (!event.currentTarget.contains(event.target as Node) || isEditing(event.target) || !canImport) return
    const files = [...event.clipboardData.files]
    if (files.length) { event.preventDefault(); importFiles(files, importTarget()) }
    else { const text = event.clipboardData.getData('text/plain'); if (text && kind === 'local') { event.preventDefault(); newText(text) } }
  }}>
    {renderLayout()}
    {portraitOpen && api.arkPortraitOperation ? <ArkPortraitPanel api={api as WorkbenchLibraryApi & ArkPortraitApi} language={language} entries={selectedRows.map(row => ({ id: row.entry.id, title: row.entry.title }))} storage={connections} onClose={() => setPortraitOpen(false)} /> : null}
    <LibraryPreviewDialog controller={preview} api={api} language={language} openerRef={opener} onCopy={onCopy} onEdit={(value) => newText('', value)} onExport={exportOriginal} {...(templateApi ? { onSaveTemplate: (value: LibraryPreview, target: { entryId: string; placementId: string }) => setTemplateSeed({ key: crypto.randomUUID(), ...target, preview: value }) } : {})} />
    {templateApi && templateSeed ? <LibraryTemplateCopyDialog key={templateSeed.key} api={templateApi} seed={templateSeed} language={language} openerRef={opener} onSaved={() => onToast(t.saved, undefined, 'success')} onClose={() => setTemplateSeed(undefined)} /> : null}
    <LibraryImportsPanel open={importsOpen} batches={state.batches} language={language} openerRef={importOpener} onClose={() => setImportsOpen(false)} onCancel={(id) => controller.run(`cancel:${id}`, () => api.cancelWorkbenchImport(id))} onRetry={(id) => controller.run(`retry:${id}`, () => api.retryWorkbenchImport(id))} />
    {textSeed ? <LibraryTextEditor key={textSeed.id} seed={textSeed} api={api} controller={controller} language={language} openerRef={opener} onClose={() => setTextSeed(undefined)} onSaved={() => onToast(t.saved, undefined, 'success')} /> : null}
    {action ? <LibraryMutationDialog key={action.id} action={action} api={api} controller={controller} folders={folders} connections={connections} language={language} openerRef={opener} onClose={() => setAction(undefined)} onDone={(done) => { setSelected(new Set()); onToast(t.changed, undefined, 'success'); if (done.kind === 'delete-folder') selectFolder(undefined); if (done.kind === 'upload') setImportsOpen(true) }} /> : null}
  </section>
}
