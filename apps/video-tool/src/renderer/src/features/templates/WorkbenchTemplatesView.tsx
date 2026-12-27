import { FileText, Layers, LayoutTemplate, PanelsTopLeft, Plus, Search, Star, Upload, X } from 'lucide-react'
import { type RefObject, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { CreativeApi } from '../../../../shared/creative/contracts'
import type { PortableProjectApi } from '../../../../shared/workbench/portableProject'
import type {
  CanvasSequenceSlotBinding,
  WorkbenchTemplateDetail,
  WorkbenchTemplateMutation,
  WorkbenchTemplateQuery,
  WorkbenchTemplateSummary,
  WorkbenchTemplatesApi,
} from '../../../../shared/workbench/templates'
import { CanvasComposerModalScope, ModalSurface } from '../../components/ModalSurface'
import { SelectMenu } from '../../components/SelectMenu'
import { cardMenuEvents, LibraryMenu } from '../library/LibraryMenu'
import { ProjectTemplates } from './ProjectTemplates'
import { type TemplateAction, TemplateActionDialog } from './TemplateActionDialog'
import { TemplateEditorDialog, type TemplateEditorSeed, type TemplateEditorValue } from './TemplateEditorDialog'
import { TemplateFolderSidebar } from './TemplateFolderSidebar'
import { CanvasTemplatePreviewImage } from './CanvasTemplatePreviewImage'
import { TemplateOperationsDialog } from './TemplateOperationsDialog'
import { TemplatePreviewDialog } from './TemplatePreviewDialog'
import type { SequenceTemplateLibrary } from './SequenceTemplateSlots'
import { TemplateDetailController, TemplateQueryController } from './TemplateQueryController'
import type { CapturedTemplateTextTarget } from './TemplateTextTarget'
import { TemplateTransferDialog, type TemplateTransferSeed } from './TemplateTransferDialog'
import { type TemplateTransferOptions, TemplateTransferOptionsDialog } from './TemplateTransferOptionsDialog'
import { templateCopy, templateError, templateMetadata, templateMutationRejected } from './templateUi'
import '../library/library.css'
import './templates.css'

type Editor = Readonly<{
  seed: TemplateEditorSeed
  template?: WorkbenchTemplateSummary
  kind: 'prompt' | 'metadata'
}>
type TransferConfiguration = Readonly<
  { kind: 'import'; folderId: string | null } | { kind: 'export'; templateId: string; version: number }
>
export type WorkbenchTemplatesViewProps = Readonly<{
  api: WorkbenchTemplatesApi & PortableProjectApi & Partial<SequenceTemplateLibrary & CreativeApi>
  language: 'zh' | 'en'
  mode?: 'page' | 'picker'
  target?: CapturedTemplateTextTarget
  openerRef?: RefObject<HTMLElement | null>
  onClose?(): void
  onPublished?(): Promise<void>
  onOpenCanvas?(workspaceItemId: string): Promise<void>
}>

function supportsProjects(api: Partial<CreativeApi>): api is CreativeApi {
  return typeof api.creative === 'function'
}

export function WorkbenchTemplatesView({
  api,
  language,
  mode = 'page',
  target,
  openerRef,
  onClose,
  onPublished,
  onOpenCanvas,
}: WorkbenchTemplatesViewProps) {
  const c = templateCopy(language),
    titleId = useId(),
    picker = mode === 'picker'
  const [showProjects, setShowProjects] = useState(false)
  const projectApi = !picker && supportsProjects(api) ? api : undefined
  const projects = showProjects && projectApi
  const controller = useMemo(() => new TemplateQueryController(api), [api])
  const details = useMemo(() => new TemplateDetailController(api), [api])
  const sequenceLibrary = useMemo(() => typeof api.listWorkbenchLibrary === 'function' && typeof api.prepareWorkbenchLibraryAsset === 'function'
    ? { listWorkbenchLibrary: api.listWorkbenchLibrary, prepareWorkbenchLibraryAsset: api.prepareWorkbenchLibraryAsset }
    : undefined, [api])
  const state = useSyncExternalStore(controller.subscribe, controller.snapshot, controller.snapshot)
  const detailState = useSyncExternalStore(details.subscribe, details.snapshot, details.snapshot)
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [editor, setEditor] = useState<Editor>(),
    [action, setAction] = useState<TemplateAction>()
  const [transfer, setTransfer] = useState<TemplateTransferSeed>(),
    [operations, setOperations] = useState(false)
  const [transferOptions, setTransferOptions] = useState<TemplateTransferOptions>({
    format: 'zip',
    includeExamples: true,
  })
  const [configureTransfer, setConfigureTransfer] = useState<TransferConfiguration>()
  const [notice, setNotice] = useState(''),
    [actionError, setActionError] = useState('')
  const searchRef = useRef<HTMLInputElement>(null),
    actionOpener = useRef<HTMLElement | null>(null),
    previewOpener = useRef<HTMLElement | null>(null)
  const life = useRef({ live: true, query: 0 })
  const favoriteCommands = useRef(new Map<string, WorkbenchTemplateMutation>())
  const editingIntent = useRef(0)
  const canvasBusy = useRef(false)
  const draftRequest = useRef<{ operationId: string; title: string; folderId: string | null } | undefined>(undefined)
  const [openingCanvas, setOpeningCanvas] = useState(false)
  const [kindSort, setKindSort] = useState<Record<'prompt' | 'canvas', 'updated' | 'title'>>({
    prompt: 'updated',
    canvas: 'updated',
  })
  const listRef = useRef<HTMLDivElement>(null)
  const kindMemory = useRef<Record<'prompt' | 'canvas', { query: WorkbenchTemplateQuery; scroll: number }>>({
    prompt: { query: { kind: 'prompt', recursive: true, limit: 60 }, scroll: 0 },
    canvas: { query: { kind: 'canvas', recursive: true, limit: 60 }, scroll: 0 },
  })
  const restoreScroll = useRef<number | undefined>(undefined)
  useEffect(() => {
    if (!projects && !state.loading && state.page && restoreScroll.current !== undefined && listRef.current) {
      listRef.current.scrollTop = restoreScroll.current
      restoreScroll.current = undefined
    }
  }, [state.loading, state.page, projects])
  useEffect(() => {
    life.current.live = true
    const off = controller.connect()
    return () => {
      life.current.live = false
      ++life.current.query
      ++editingIntent.current
      off()
      details.close()
    }
  }, [controller, details])
  useEffect(() => {
    if (!state.page) return
    const visible = new Set(state.page.items.map((item) => item.id))
    setSelected((old) => {
      const next = new Set([...old].filter((id) => visible.has(id)))
      return next.size === old.size ? old : next
    })
  }, [state.page])
  const captureOpener = () => {
    actionOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
  }
  const setQuery = (query: WorkbenchTemplateQuery) => {
    ++life.current.query
    ++editingIntent.current
    setSelected(new Set())
    setActionError('')
    setNotice('')
    details.close()
    const kind = state.query.kind ?? 'prompt'
    if (!projects) kindMemory.current[kind] = { query: state.query, scroll: listRef.current?.scrollTop ?? 0 }
    if (query.kind !== kind) restoreScroll.current = kindMemory.current[query.kind ?? 'prompt'].scroll
    else restoreScroll.current = 0
    controller.setQuery(query)
  }
  const saved = () => {
    setNotice(c.saved)
    void controller.refresh()
  }
  const actionFor = (type: 'trash' | 'restore' | 'move' | 'purge', templates: readonly WorkbenchTemplateSummary[]) => {
    if (!templates.length) return
    captureOpener()
    setAction({ key: crypto.randomUUID(), type, templates: templates.map((item) => ({ ...item })) })
  }
  const startTransfer = (seed: TemplateTransferSeed) => {
    captureOpener()
    setOperations(false)
    setTransfer(seed)
  }
  const showEditor = async (template?: WorkbenchTemplateSummary, copy = false) => {
    captureOpener()
    const intent = ++editingIntent.current
    if (!template) {
      if (state.query.kind === 'canvas') {
        if (canvasBusy.current || !onOpenCanvas) return
        canvasBusy.current = true
        setOpeningCanvas(true)
        try {
          draftRequest.current ??= { operationId: crypto.randomUUID(), title: c.newTitle, folderId: state.query.folderId ?? null }
          const context = await api.createCanvasTemplateDraft(draftRequest.current)
          await onPublished?.()
          if (life.current.live && intent === editingIntent.current) await onOpenCanvas(context.workspaceItemId)
          draftRequest.current = undefined
        } catch (failure) {
          if (life.current.live && intent === editingIntent.current) setActionError(templateError(failure, language))
        } finally {
          canvasBusy.current = false
          if (life.current.live) setOpeningCanvas(false)
        }
        return
      }
      const kind = 'prompt'
      setEditor({
        kind,
        seed: {
          key: crypto.randomUUID(),
          title: c.create,
          metadata: templateMetadata(undefined, state.query.folderId ?? null),
          ...(kind === 'prompt' ? { prompt: '' } : {}),
        },
      })
      return
    }
    try {
      const detail = await api.getWorkbenchTemplate(template.id)
      if (!life.current.live || intent !== editingIntent.current) return
      setEditor({
        kind: detail.template.kind === 'prompt' ? 'prompt' : 'metadata',
        ...(copy ? {} : { template: detail.template }),
        seed: {
          key: crypto.randomUUID(),
          title: copy ? c.duplicate : c.edit,
          metadata: {
            ...templateMetadata(detail.template),
            ...(copy ? { title: `${detail.template.title} · ${c.copyName}`, favorite: false } : {}),
          },
          ...(detail.prompt === undefined ? {} : { prompt: detail.prompt }),
          copied: copy,
        },
      })
    } catch (failure) {
      if (life.current.live && intent === editingIntent.current) setActionError(templateError(failure, language))
    }
  }
  const saveEditor = async (value: TemplateEditorValue) => {
    if (!editor) return
    const frozen = editor
    const queryGeneration = life.current.query
    {
      if (frozen.kind === 'metadata' && !frozen.template) throw new Error('No captured template to edit')
      const request: WorkbenchTemplateMutation =
        frozen.kind === 'prompt'
          ? {
              type: 'save_prompt',
              operationId: value.operationId,
              metadata: value.metadata,
              prompt: value.prompt ?? '',
              ...(frozen.template && !value.asCopy
                ? { id: frozen.template.id, expectedRevision: frozen.template.revision }
                : {}),
            }
          : {
              type: 'metadata',
              operationId: value.operationId,
              id: frozen.template?.id ?? '',
              expectedRevision: frozen.template?.revision ?? 0,
              metadata: value.metadata,
            }
      await controller.run(value.operationId, () => api.mutateWorkbenchTemplates(request))
    }
    if (life.current.live && queryGeneration === life.current.query) {
      saved()
      if (frozen.template) void details.open(frozen.template.id)
    }
  }
  const favorite = async (template: WorkbenchTemplateSummary) => {
    const query = life.current.query
    let request = favoriteCommands.current.get(template.id)
    if (!request) {
      request = {
        operationId: crypto.randomUUID(),
        type: 'metadata',
        id: template.id,
        expectedRevision: template.revision,
        metadata: { ...templateMetadata(template), favorite: !template.favorite },
      }
      favoriteCommands.current.set(template.id, request)
    }
    const accepted = request
    try {
      await controller.run(`favorite:${template.id}`, () => api.mutateWorkbenchTemplates(accepted))
      if (favoriteCommands.current.get(template.id) === accepted) favoriteCommands.current.delete(template.id)
    } catch (failure) {
      if (templateMutationRejected(failure) && favoriteCommands.current.get(template.id) === accepted)
        favoriteCommands.current.delete(template.id)
      if (life.current.live && query === life.current.query) setActionError(templateError(failure, language))
    }
  }
  const exportPrompts = (templates: readonly WorkbenchTemplateSummary[]) => {
    if (!templates.length) return
    const operationId = crypto.randomUUID()
    startTransfer({
      operationId,
      title: c.export,
      resume: {
        kind: 'prompt_export',
        request: {
          operationId,
          templateIds: templates.map((item) => item.id),
          name: templates.length === 1 ? (templates[0]?.title ?? c.prompts) : c.prompts,
        },
      },
    })
  }
  const importTemplates = () => {
    if (state.query.kind === 'canvas') {
      captureOpener()
      setConfigureTransfer({ kind: 'import', folderId: state.query.folderId ?? null })
      return
    }
    const operationId = crypto.randomUUID()
    startTransfer({ operationId, title: c.importPrompt, resume: { kind: 'prompt_import' } })
  }
  const confirmTransfer = (options: TemplateTransferOptions) => {
    const config = configureTransfer
    if (!config) return
    const operationId = crypto.randomUUID()
    setTransferOptions(options)
    setConfigureTransfer(undefined)
    // Keep the originating button rather than the soon-to-be-unmounted confirm button.
    setTransfer(
      config.kind === 'import'
        ? {
            operationId,
            title: c.importCanvas,
            resume: {
              kind: 'canvas_import',
              request: { operationId, ...options, folderId: config.folderId },
            },
          }
        : {
            operationId,
            title: c.export,
            resume: {
              kind: 'canvas_export',
              request: {
                operationId,
                templateId: config.templateId,
                version: config.version,
                format: options.format,
              },
            },
          },
    )
  }
  const instance = (detail: WorkbenchTemplateDetail, slotBindings?: readonly CanvasSequenceSlotBinding[]) => {
    if (!detail.canvas || !onOpenCanvas) return
    const operationId = crypto.randomUUID()
    startTransfer({
      operationId,
      title: c.newCanvas,
      resume: {
        kind: 'canvas_instance',
        request: {
          operationId,
          templateId: detail.template.id,
          version: detail.canvas.version,
          title: detail.template.title,
          ...(slotBindings ? { slotBindings } : {}),
        },
      },
    })
  }
  const openEditor = async (detail: WorkbenchTemplateDetail) => {
    if (!detail.canvas || !onOpenCanvas || canvasBusy.current) return
    canvasBusy.current = true
    setOpeningCanvas(true)
    const query = life.current.query
    try {
      const context = await api.openCanvasTemplateEditor({
        operationId: crypto.randomUUID(),
        templateId: detail.template.id,
        version: detail.canvas.version,
        title: detail.template.title,
      })
      await onPublished?.()
      if (life.current.live && query === life.current.query) await onOpenCanvas(context.workspaceItemId)
    } catch (failure) {
      if (life.current.live && query === life.current.query) setActionError(templateError(failure, language))
    } finally {
      canvasBusy.current = false
      if (life.current.live) setOpeningCanvas(false)
    }
  }
  const exportCanvas = (detail: WorkbenchTemplateDetail) => {
    if (!detail.canvas) return
    captureOpener()
    setConfigureTransfer({ kind: 'export', templateId: detail.template.id, version: detail.canvas.version })
  }
  const copyPrompt = async (detail: WorkbenchTemplateDetail) => {
    if (detail.prompt === undefined) return
    const query = life.current.query,
      id = detail.template.id
    try {
      await navigator.clipboard.writeText(detail.prompt)
      if (life.current.live && query === life.current.query && details.snapshot().detail?.template.id === id)
        setNotice(c.copied)
    } catch (failure) {
      if (life.current.live && query === life.current.query) setActionError(templateError(failure, language))
    }
  }
  const apply = (detail: WorkbenchTemplateDetail, how: 'insert' | 'replace') => {
    if (!target || detail.prompt === undefined) return
    try {
      target.apply(detail.prompt, how)
      onClose?.()
    } catch (failure) {
      setActionError(templateError(failure, language))
    }
  }
  const close = () => {
    if (!editor && !action && !transfer && !operations && !configureTransfer && !detailState.target) onClose?.()
  }
  const closePreview = () => {
    if (!editor && !action && !transfer && !configureTransfer) {
      details.close()
      setActionError('')
      setNotice('')
    }
  }
  const kind = state.query.kind ?? 'prompt'
  const items = useMemo(() => {
    const loaded = state.page?.items ?? []
    if (picker) return loaded
    return [...loaded].sort((a, b) =>
      kindSort[kind] === 'title'
        ? a.title.localeCompare(b.title, language)
        : b.updatedAt.localeCompare(a.updatedAt),
    )
  }, [state.page, picker, kindSort, kind, language])
  const selectedItems = items.filter((item) => selected.has(item.id))
  const folders = (
    <TemplateFolderSidebar
      folders={state.page?.folders ?? []}
      query={state.query}
      language={language}
      onQuery={setQuery}
      readOnly={picker}
      onCreate={(parentId) => {
        captureOpener()
        setAction({ key: crypto.randomUUID(), type: 'create_folder', parentId })
      }}
      onFolderAction={(folder, type) => {
        captureOpener()
        setAction({ key: crypto.randomUUID(), type, folder })
      }}
    />
  )
  const filtering = Boolean(state.query.search || state.query.tag || state.query.favorite)
  const showFilters = items.length > 0 || filtering || (picker && (!state.page || state.loading))
  const clearFilters = () => {
    const { search: _search, tag: _tag, favorite: _favorite, cursor: _cursor, ...scope } = state.query
    setQuery(scope)
  }
  const filters = showFilters && (
    <div className="templates-filter-bar">
      <div className="templates-search">
        <Search size={15} />
        <input
          ref={searchRef}
          data-focus-surface="content"
          aria-label={c.search}
          aria-description={c.scope}
          title={c.scope}
          placeholder={c.search}
          value={state.query.search ?? ''}
          maxLength={500}
          onChange={(event) => setQuery({ ...state.query, search: event.target.value })}
        />
      </div>
      <label className="template-tag-filter">
        {c.tag}
        <input
          data-focus-surface="content"
          value={state.query.tag ?? ''}
          aria-label={c.tag}
          maxLength={120}
          onChange={(event) => setQuery({ ...state.query, tag: event.target.value })}
        />
      </label>
    </div>
  )
  const content = (
    <div
      className="workbench-templates"
      data-template-mode={mode}
      data-canvas-composer-portal={picker ? 'true' : undefined}
    >
      {picker ? (
        <header className="templates-header">
          <h1 id={titleId}>{c.title}</h1>
          <div className="templates-actions">
            <button type="button" className="icon-button templates-picker-close" aria-label={c.close} onClick={close}>
              <X size={18} />
            </button>
          </div>
        </header>
      ) : null}
      <div className="templates-body">
        {picker ? folders : (
          <aside className="templates-navigation" aria-labelledby={titleId}>
            <div className="templates-navigation-heading">
              <div className="workspace-page-heading templates-heading">
                <LayoutTemplate size={20} aria-hidden="true" />
                <h1 id={titleId}>{c.title}</h1>
              </div>
              <nav className="templates-tabs library-scope-tabs" aria-label={c.title}>
                <button
                  type="button"
                  aria-pressed={!projects && state.query.kind === 'prompt'}
                  onClick={() => {
                    setShowProjects(false)
                    if (state.query.kind !== 'prompt') setQuery(kindMemory.current.prompt.query)
                  }}
                >
                  <FileText size={17} aria-hidden="true" />
                  <span className="selection-label">{c.prompts}</span>
                </button>
                <button
                  type="button"
                  aria-pressed={!projects && state.query.kind === 'canvas'}
                  onClick={() => {
                    setShowProjects(false)
                    if (state.query.kind !== 'canvas') setQuery(kindMemory.current.canvas.query)
                  }}
                >
                  <PanelsTopLeft size={17} aria-hidden="true" />
                  <span className="selection-label">{c.canvases}</span>
                </button>
                {projectApi && (
                  <button
                    className="project-templates-tab"
                    type="button"
                    aria-pressed={!!projects}
                    disabled={openingCanvas}
                    onClick={() => {
                      if (projects) return
                      ++life.current.query
                      ++editingIntent.current
                      details.close()
                      const scroll = listRef.current?.scrollTop ?? 0
                      kindMemory.current[kind] = { query: state.query, scroll }
                      restoreScroll.current = scroll
                      setShowProjects(true)
                    }}
                  >
                    <Layers size={17} aria-hidden="true" />
                    <span className="selection-label">{language === 'zh' ? '整套模板' : 'Project templates'}</span>
                  </button>
                )}
              </nav>
            </div>
            {!projects && folders}
          </aside>
        )}
        {projects ? <ProjectTemplates api={projects} language={language} /> : (
        <section className="templates-main">
          {picker ? filters : (
            <header className="templates-header">
              {filters}
              {items.length > 1 && <SelectMenu
                className="templates-sort"
                appearance="text"
                menuSize="compact"
                ariaLabel={c.sortLoaded}
                title={c.sortLoaded}
                value={kindSort[kind]}
                options={[
                  { value: 'updated', label: c.recentlyUpdated },
                  { value: 'title', label: c.byName },
                ]}
                onChange={(value) => {
                  if (value !== 'updated' && value !== 'title') return
                  setKindSort((previous) => ({ ...previous, [kind]: value }))
                  if (listRef.current) listRef.current.scrollTop = 0
                }}
              />}
              <div className="templates-actions">
                <button
                  className="secondary-button"
                  type="button"
                  onClick={() => {
                    captureOpener()
                    setOperations(true)
                  }}
                >
                  {c.transfers}
                </button>
                <button className="secondary-button" type="button" onClick={importTemplates}>
                  <Upload size={14} />
                  {c.import}
                </button>
                <button
                  className="primary-button templates-create"
                  type="button"
                  disabled={openingCanvas}
                  onClick={() => void showEditor()}
                >
                  <span className="action-label">
                    <Plus size={14} />
                    {c.create}
                  </span>
                </button>
              </div>
            </header>
          )}
          {state.error ? (
            <div className="template-error" role="alert">
              <span>{state.purgeRefreshFailed ? c.purgeRefreshFailed : c.readFailed}</span>
              <button type="button" className="secondary-button" onClick={() => void controller.refresh()}>
                {c.retry}
              </button>
            </div>
          ) : null}
          {actionError ? (
            <div className="template-error" role="alert">
              <span>{actionError}</span>
              <button type="button" className="icon-button" aria-label={c.close} onClick={() => setActionError('')}>
                <X size={14} />
              </button>
            </div>
          ) : null}
          {notice ? <output className="template-notice">{notice}</output> : null}
          {!picker && items.length > 0 ? (
            <div className="templates-selection">
              <label>
                <input
                  type="checkbox"
                  aria-label={c.select}
                  checked={items.length > 0 && items.every((item) => selected.has(item.id))}
                  disabled={!items.length || state.loading}
                  onChange={(event) =>
                    setSelected(event.target.checked ? new Set(items.map((item) => item.id)) : new Set())
                  }
                />{' '}
                {selectedItems.length ? `${selectedItems.length} ${c.selected}` : (language === 'zh' ? '选择当前页' : 'Select page')}
              </label>
              {selectedItems.length ? (
                <div className="templates-actions">
                  {state.query.trash ? (
                    <>
                      <button
                        className="secondary-button"
                        type="button"
                        onClick={() => actionFor('restore', selectedItems)}
                      >
                        {c.restore}
                      </button>
                      <button
                        className="secondary-button"
                        type="button"
                        onClick={() => actionFor('purge', selectedItems)}
                      >
                        {c.purge}
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        className="secondary-button"
                        type="button"
                        onClick={() => actionFor('move', selectedItems)}
                      >
                        {c.move}
                      </button>
                      <button
                        className="secondary-button"
                        type="button"
                        onClick={() => actionFor('trash', selectedItems)}
                      >
                        {c.remove}
                      </button>
                      {state.query.kind === 'prompt' ? (
                        <button className="secondary-button" type="button" onClick={() => exportPrompts(selectedItems)}>
                          {c.export}
                        </button>
                      ) : null}
                    </>
                  )}
                </div>
              ) : null}
            </div>
          ) : null}
          <div ref={listRef} className="template-list" aria-busy={state.loading}>
            {items.map((item) => (
              <article
                {...cardMenuEvents}
                key={item.id}
                className="template-card"
                data-kind={item.kind}
                aria-current={detailState.target?.id === item.id}
                data-template-id={item.id}
              >
                {!picker ? (
                  <label className="template-card-choice">
                    <input
                      type="checkbox"
                      aria-label={`${c.select} ${item.title}`}
                      checked={selected.has(item.id)}
                      onChange={(event) =>
                        setSelected((old) => {
                          const next = new Set(old)
                          if (event.target.checked) next.add(item.id)
                          else next.delete(item.id)
                          return next
                        })
                      }
                    />
                  </label>
                ) : null}
                <button
                  type="button"
                  className="template-card-content"
                  aria-haspopup="dialog"
                  onClick={(event) => {
                    previewOpener.current = event.currentTarget
                    setActionError('')
                    setNotice('')
                    void details.open(item.id)
                  }}
                >
                  {item.kind === 'canvas' ? <CanvasTemplatePreviewImage preview={item.preview} language={language} /> : null}
                  <span className="template-card-title">
                    {item.kind === 'canvas' ? (
                      <LayoutTemplate size={17} aria-hidden="true" />
                    ) : (
                      <FileText size={17} aria-hidden="true" />
                    )}
                    <strong>{item.title}</strong>
                  </span>
                  {item.kind === 'prompt' ? (
                    <p>{item.previewText}</p>
                  ) : (
                    <small>
                      {c.version} {item.version} · {item.nodeCount ?? 0} {c.nodes} · {item.outputCount ?? 0} {c.outputs}{' '}
                      · {item.requiredSlotCount ?? 0} {c.slots}
                    </small>
                  )}
                  {item.kind === 'canvas' && (item.requiredSlotCount ?? 0) > 0 ? <small className="template-card-gap">{language === 'zh' ? `${item.requiredSlotCount} 项素材或配置待补齐` : `${item.requiredSlotCount} items need attention`}</small> : null}
                  <small className="template-card-tags">{item.tags.slice(0, 3).join(' · ') || item.description}</small>
                </button>
                {!picker && !state.query.trash ? (
                  <div className="template-card-tools">
                    <button
                      type="button"
                      className="icon-button"
                      aria-pressed={item.favorite}
                      aria-label={`${item.favorite ? c.unFavorite : c.favorite} ${item.title}`}
                      onClick={() => void favorite(item)}
                    >
                      <Star size={15} fill={item.favorite ? 'currentColor' : 'none'} />
                    </button>
                    <LibraryMenu
                      label={`${c.edit} ${item.title}`}
                      actions={[
                        { key: 'edit', label: c.edit, run: () => void showEditor(item) },
                        ...(item.kind === 'prompt'
                          ? [{ key: 'copy', label: c.duplicate, run: () => void showEditor(item, true) }]
                          : []),
                        { key: 'move', label: c.move, run: () => actionFor('move', [item]) },
                        { key: 'trash', label: c.remove, danger: true, run: () => actionFor('trash', [item]) },
                      ]}
                    />
                  </div>
                ) : !picker && state.query.trash ? (
                  <div className="template-card-tools">
                    <LibraryMenu
                      label={`${c.edit} ${item.title}`}
                      actions={[
                        { key: 'restore', label: c.restore, run: () => actionFor('restore', [item]) },
                        { key: 'purge', label: c.purge, danger: true, run: () => actionFor('purge', [item]) },
                      ]}
                    />
                  </div>
                ) : null}
              </article>
            ))}
            {!items.length && !state.error ? (
              <div className="templates-empty">
                {state.query.kind === 'canvas' ? <LayoutTemplate size={32} /> : <FileText size={32} />}
                <h2>
                  {state.loading
                    ? c.loading
                    : filtering ? c.noMatches
                      : state.query.trash ? (language === 'zh' ? '回收站为空' : 'Trash is empty') : c.empty}
                </h2>
                {!state.loading && (filtering ? (
                  <button type="button" className="secondary-button" onClick={clearFilters}>{c.clear}</button>
                ) : !state.query.trash && <p>{c.emptyHint}</p>)}
              </div>
            ) : null}
          </div>
          {state.page?.nextCursor && <footer className="templates-pagination">
            <span>
              {items.length} / {state.page?.total ?? 0} {c.page}
            </span>
            {state.page?.nextCursor ? (
              <button
                className="secondary-button"
                type="button"
                disabled={state.loading}
                onClick={() => void controller.refresh(true)}
              >
                {c.loadMore}
              </button>
            ) : null}
          </footer>}
        </section>
        )}
      </div>
    </div>
  )
  return (
    <CanvasComposerModalScope enabled={picker}>
      {picker ? (
        <ModalSurface
          open
          portal
          labelledBy={titleId}
          initialFocusRef={searchRef}
          {...(openerRef ? { openerRef } : {})}
          onClose={close}
          backdropClassName="template-modal-backdrop"
          surfaceClassName="template-picker-dialog"
          dismissOnBackdrop
        >
          {content}
        </ModalSurface>
      ) : (
        content
      )}
      {detailState.target ? (
        <TemplatePreviewDialog
          state={detailState}
          language={language}
          openerRef={previewOpener}
          {...(target ? { targetLabel: target.label } : {})}
          error={actionError}
          notice={notice}
          readOnly={picker}
          canOpenCanvas={Boolean(onOpenCanvas)}
          {...(sequenceLibrary ? { sequenceLibrary } : {})}
          onClose={closePreview}
          onRetry={() => {
            const chosen = details.snapshot().target
            if (chosen) void details.open(chosen.id, chosen.version)
          }}
          onVersion={(version) => {
            const chosen = details.snapshot().target
            if (chosen) void details.open(chosen.id, version)
          }}
          onCopy={(detail) => void copyPrompt(detail)}
          onApply={apply}
          onInstance={instance}
          onExport={(detail) => (detail.canvas ? exportCanvas(detail) : exportPrompts([detail.template]))}
          onEdit={(template, copy) => void showEditor(template, copy)}
          onTrash={(template) => actionFor('trash', [template])}
          onRestore={(template) => actionFor('restore', [template])}
          onPurge={(template) => actionFor('purge', [template])}
          onOpenEditor={(detail) => void openEditor(detail)}
        />
      ) : null}
      {configureTransfer ? (
        <TemplateTransferOptionsDialog
          language={language}
          kind={configureTransfer.kind}
          title={configureTransfer.kind === 'import' ? c.importCanvas : c.export}
          initial={transferOptions}
          openerRef={actionOpener}
          onConfirm={confirmTransfer}
          onClose={() => setConfigureTransfer(undefined)}
        />
      ) : null}
      {editor ? (
        <TemplateEditorDialog
          key={editor.seed.key}
          seed={editor.seed}
          folders={state.page?.folders ?? []}
          language={language}
          openerRef={actionOpener}
          onSave={saveEditor}
          onClose={() => setEditor(undefined)}
        />
      ) : null}
      {action ? (
        <TemplateActionDialog
          key={action.key}
          action={action}
          api={api}
          controller={controller}
          folders={state.page?.folders ?? []}
          language={language}
          openerRef={actionOpener}
          onViewOperations={() => {
            setAction(undefined)
            details.close()
            setOperations(true)
            void controller.refresh()
          }}
          onApplied={(type) => {
            if (type === 'purge') {
              details.close()
              setNotice(c.purged)
            }
          }}
          onClose={() => {
            setAction(undefined)
            setSelected(new Set())
            details.close()
          }}
        />
      ) : null}
      {operations ? (
        <TemplateOperationsDialog
          operations={state.operations}
          language={language}
          openerRef={actionOpener}
          onSelect={(operation) => startTransfer(operation)}
          onClose={() => setOperations(false)}
        />
      ) : null}
      {transfer ? (
        <TemplateTransferDialog
          key={transfer.operationId}
          seed={transfer}
          api={api}
          language={language}
          openerRef={actionOpener}
          onChanged={() => void controller.refresh()}
          onPublished={onPublished ?? (async () => {})}
          onOpenCanvas={
            onOpenCanvas ??
            (async () => {
              throw new Error('No Canvas navigation target')
            })
          }
          onClose={() => {
            setTransfer(undefined)
            void controller.refresh()
          }}
        />
      ) : null}
    </CanvasComposerModalScope>
  )
}
