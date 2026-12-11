import { FormSelect } from '../../components/FormSelect'
import { X } from 'lucide-react'
import { type RefObject, useCallback, useEffect, useId, useRef, useState } from 'react'
import type {
  WorkbenchTemplateFolder,
  WorkbenchTemplateFolderImpact,
  WorkbenchTemplateMutation,
  WorkbenchTemplateSummary,
  WorkbenchTemplatesApi,
} from '../../../../shared/workbench/templates'
import { ModalSurface } from '../../components/ModalSurface'
import type { TemplateQueryController } from './TemplateQueryController'
import {
  templateCopy,
  templateError,
  templateErrorCode,
  templateFolderLabel,
  templateMetadata,
  templateMutationRejected,
} from './templateUi'

export type TemplateAction = Readonly<
  | { key: string; type: 'create_folder'; parentId: string | null }
  | { key: string; type: 'rename_folder' | 'move_folder' | 'delete_folder'; folder: WorkbenchTemplateFolder }
  | { key: string; type: 'move' | 'trash' | 'restore' | 'purge'; templates: readonly WorkbenchTemplateSummary[] }
>
export function TemplateActionDialog({
  action,
  api,
  controller,
  folders,
  language,
  openerRef,
  onClose,
  onViewOperations,
  onApplied,
}: Readonly<{
  action: TemplateAction
  api: WorkbenchTemplatesApi
  controller: TemplateQueryController
  folders: readonly WorkbenchTemplateFolder[]
  language: 'zh' | 'en'
  openerRef?: RefObject<HTMLElement | null>
  onClose(): void
  onViewOperations?(): void
  onApplied?(type: TemplateAction['type']): void
}>) {
  const c = templateCopy(language),
    titleId = useId()
  const [name, setName] = useState('folder' in action ? action.folder.name : '')
  const [parentId, setParentId] = useState<string | null>(
    'folder' in action ? action.folder.parentId : action.type === 'create_folder' ? action.parentId : null,
  )
  const [position, setPosition] = useState('folder' in action ? action.folder.position : 0)
  const [mode, setMode] = useState<'move_to_root' | 'trash_contents'>('move_to_root')
  const [impact, setImpact] = useState<WorkbenchTemplateFolderImpact>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const [completed, setCompleted] = useState(0),
    [frozen, setFrozen] = useState(false)
  const [targets, setTargets] = useState('templates' in action ? action.templates : [])
  const [recovery, setRecovery] = useState<'none' | 'reload' | 'operations' | 'unavailable'>('none')
  const lifecycle = useRef({ live: true, busy: false, generation: 0 })
  const payloads = useRef<readonly WorkbenchTemplateMutation[] | undefined>(undefined)
  const inputRef = useRef<HTMLInputElement>(null)
  const loadImpact = useCallback(async () => {
    if (action.type !== 'delete_folder') return
    const generation = ++lifecycle.current.generation
    try {
      const value = await api.getWorkbenchTemplateFolderImpact(action.folder.id)
      if (lifecycle.current.live && generation === lifecycle.current.generation) setImpact(value)
    } catch (failure) {
      if (lifecycle.current.live && generation === lifecycle.current.generation)
        setError(templateError(failure, language))
    }
  }, [action, api, language])
  useEffect(() => {
    lifecycle.current.live = true
    void loadImpact()
    return () => {
      lifecycle.current.live = false
      ++lifecycle.current.generation
    }
  }, [loadImpact])
  const title =
    action.type === 'create_folder'
      ? c.newFolder
      : action.type === 'rename_folder'
        ? c.rename
        : action.type === 'move_folder'
          ? c.moveFolder
          : action.type === 'delete_folder'
            ? c.deleteFolder
            : action.type === 'trash'
              ? c.removeTitle
              : action.type === 'restore'
                ? c.restore
                : action.type === 'purge'
                  ? c.purgeTitle
                  : c.move
  const descendants = new Set<string>()
  if (action.type === 'move_folder') {
    descendants.add(action.folder.id)
    for (let changed = true; changed; ) {
      changed = false
      for (const folder of folders)
        if (folder.parentId && descendants.has(folder.parentId) && !descendants.has(folder.id)) {
          descendants.add(folder.id)
          changed = true
        }
    }
  }
  const build = (): readonly WorkbenchTemplateMutation[] => {
    const operationId = crypto.randomUUID()
    switch (action.type) {
      case 'create_folder':
        return [{ operationId, type: action.type, name, parentId }]
      case 'rename_folder':
        return [
          { operationId, type: action.type, id: action.folder.id, expectedRevision: action.folder.revision, name },
        ]
      case 'move_folder':
        return [
          {
            operationId,
            type: action.type,
            id: action.folder.id,
            expectedRevision: action.folder.revision,
            parentId,
            position,
          },
        ]
      case 'delete_folder':
        if (!impact) return []
        return [
          {
            operationId,
            type: action.type,
            id: action.folder.id,
            expectedRevision: impact.revision,
            mode,
            confirmedTemplateCount: impact.templateCount,
          },
        ]
      case 'trash':
      case 'restore':
      case 'purge':
        return [
          {
            operationId,
            type: action.type,
            ids: targets.map((item) => item.id),
            expectedRevisions: targets.map((item) => item.revision),
          },
        ]
      case 'move':
        return action.templates.map((item, index) => ({
          operationId: `${operationId}:${index}`,
          type: 'metadata',
          id: item.id,
          expectedRevision: item.revision,
          metadata: { ...templateMetadata(item), folderId: parentId },
        }))
    }
  }
  const submit = async () => {
    if (lifecycle.current.busy || recovery === 'reload' || recovery === 'unavailable') return
    payloads.current ??= build()
    if (!payloads.current.length) return
    lifecycle.current.busy = true
    setBusy(true)
    setError('')
    setFrozen(true)
    let count = 0
    try {
      for (const request of payloads.current) {
        await controller.run(request.operationId, () => api.mutateWorkbenchTemplates(request),
          request.type === 'purge' ? { purgedIds: request.ids } : undefined)
        count++
        if (lifecycle.current.live) setCompleted(count)
      }
      if (lifecycle.current.live) { onApplied?.(action.type); onClose() }
    } catch (failure) {
      if (count === 0 && completed === 0 && templateMutationRejected(failure)) {
        payloads.current = undefined
        if (lifecycle.current.live) setFrozen(false)
      }
      if (lifecycle.current.live) {
        setError(action.type === 'purge' && !templateMutationRejected(failure) ? c.purgeUnknown : templateError(failure, language))
        if (action.type === 'purge' && !payloads.current) {
          const code = templateErrorCode(failure)
          setRecovery(code === 'template_operation_in_progress' ? 'operations' :
            ['template_revision_conflict', 'template_not_in_trash', 'template_missing', 'template_purged', 'operation_conflict'].includes(code) ? 'reload' : 'none')
        }
        if (action.type === 'delete_folder' && !payloads.current) void loadImpact()
      }
    } finally {
      lifecycle.current.busy = false
      if (lifecycle.current.live) setBusy(false)
    }
  }
  const reloadTargets = async () => {
    if (lifecycle.current.busy || action.type !== 'purge') return
    lifecycle.current.busy = true; setBusy(true)
    try {
      const latest = await Promise.all(targets.map(async target => {
        try { return (await api.getWorkbenchTemplate(target.id)).template }
        catch (failure) {
          if (['template_missing', 'template_purged'].includes(templateErrorCode(failure))) return undefined
          throw failure
        }
      }))
      await controller.refresh()
      if (!lifecycle.current.live) return
      const remaining = latest.filter((item): item is WorkbenchTemplateSummary => !!item?.deletedAt)
      setTargets(remaining); payloads.current = undefined; setFrozen(false)
      setRecovery(remaining.length ? 'none' : 'unavailable')
      setError(remaining.length ? '' : c.noTrashTargets)
      // A new explicit confirmation is required; never submit from reconciliation.
    } catch (failure) { if (lifecycle.current.live) setError(templateError(failure, language)) }
    finally { lifecycle.current.busy = false; if (lifecycle.current.live) setBusy(false) }
  }
  const needsName = action.type === 'create_folder' || action.type === 'rename_folder'
  return (
    <ModalSurface
      open
      portal
      labelledBy={titleId}
      initialFocusRef={inputRef}
      {...(openerRef ? { openerRef } : {})}
      onClose={() => {
        if (!lifecycle.current.busy) onClose()
      }}
      backdropClassName="template-modal-backdrop"
      surfaceClassName="template-action-dialog"
    >
      <header className="template-dialog-header">
        <h2 id={titleId}>{title}</h2>
        <button type="button" className="icon-button" aria-label={c.close} disabled={busy} onClick={onClose}>
          <X size={18} />
        </button>
      </header>
      <form
        className="template-action-form"
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        {'templates' in action ? (
          <>
            <p>
              {targets.length} {c.selected}
            </p>
            <p className="template-help">{action.type === 'purge' ? c.purgeHint : c.removeHint}</p>
          </>
        ) : null}
        {needsName ? (
          <label>
            {c.folderName}
            <input
              required
              ref={inputRef}
              maxLength={240}
              readOnly={busy || frozen}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
        ) : null}
        {['create_folder', 'move_folder', 'move'].includes(action.type) ? (
          <label htmlFor={`${titleId}-parent`}>
            {c.parent}
            <FormSelect
              id={`${titleId}-parent`}
              disabled={busy || frozen}
              value={parentId ?? ''}
              onChange={(event) => setParentId(event.target.value || null)}
            >
              <option value="">{action.type === 'move' ? c.root : c.rootFolder}</option>
              {folders
                .filter((folder) => !descendants.has(folder.id))
                .map((folder) => (
                  <option key={folder.id} value={folder.id}>
                    {templateFolderLabel(folder.id, folders)}
                  </option>
                ))}
            </FormSelect>
          </label>
        ) : null}
        {action.type === 'move_folder' ? (
          <label>
            {c.order}
            <input
              type="number"
              min={0}
              max={10000}
              step={1}
              readOnly={busy || frozen}
              value={position}
              onChange={(event) => setPosition(Number(event.target.value))}
            />
          </label>
        ) : null}
        {action.type === 'delete_folder' ? (
          <>
            <p>{action.folder.name}</p>
            {impact ? (
              <p>
                {c.folderImpact}: {impact.templateCount} · {c.folders}: {impact.folderCount}
              </p>
            ) : (
              <p aria-busy="true">{c.loading}</p>
            )}
            <label className="template-checkbox">
              <input
                type="radio"
                name={titleId}
                checked={mode === 'move_to_root'}
                disabled={busy || frozen}
                onChange={() => setMode('move_to_root')}
              />
              {c.folderMoveOut}
            </label>
            <label className="template-checkbox">
              <input
                type="radio"
                name={titleId}
                checked={mode === 'trash_contents'}
                disabled={busy || frozen}
                onChange={() => setMode('trash_contents')}
              />
              {c.folderTrash}
            </label>
          </>
        ) : null}
        {completed ? (
          <output>
            {c.saved}: {completed} / {payloads.current?.length}
          </output>
        ) : null}
        {error ? (
          <p role="alert" className="template-error">
            {error}
          </p>
        ) : null}
        <footer className="template-dialog-footer">
          <button type="button" className="secondary-button" disabled={busy} onClick={onClose}>
            {c.cancel}
          </button>
          {recovery === 'operations' && onViewOperations ? (
            <button type="button" className="secondary-button" disabled={busy} onClick={onViewOperations}>
              {c.viewOperations}
            </button>
          ) : null}
          {recovery === 'reload' ? (
            <button type="button" className="primary-button" disabled={busy} onClick={() => void reloadTargets()}><span className="action-label">
              {c.reloadConfirm}
            </span></button>
          ) : null}
          <button
            className="primary-button"
            type="submit"
            disabled={busy || recovery === 'reload' || recovery === 'unavailable' || (needsName && !name.trim()) || (action.type === 'delete_folder' && !impact)}
          ><span className="action-label">
            {frozen ? c.retrySame : action.type === 'purge' ? c.purge : c.save}
          </span></button>
        </footer>
      </form>
    </ModalSurface>
  )
}
