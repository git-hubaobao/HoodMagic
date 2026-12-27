import type { InterfaceLanguage, VideoFolder, WorkspaceItem } from '@hoodmagic/storage'
import { ArrowRight, Folder, X } from 'lucide-react'
import type { FormEvent, JSX, RefObject } from 'react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { CreateWorkspaceItemRequest } from '../../../../shared/video'

import { getCopy } from '../../i18n'
import { ModalSurface } from '../ModalSurface'
import { SelectMenu } from '../SelectMenu'

const UNGROUPED_FOLDER_VALUE = '__workspace-ungrouped__'

export type NewTaskDraft = Readonly<{
  kind: 'canvas'
  title: string
  folderId?: string
}>

export const createDefaultNewTaskDraft = (
  language: InterfaceLanguage,
  activeItem: WorkspaceItem | undefined,
  folders: readonly VideoFolder[],
): NewTaskDraft => {
  const folderId =
    activeItem?.folderId && folders.some((folder) => folder.id === activeItem.folderId)
      ? activeItem.folderId
      : undefined
  return {
    kind: 'canvas',
    title: getCopy(language).workspace.defaultTaskTitle,
    ...(folderId ? { folderId } : {}),
  }
}

export const createNewTaskRequest = (draft: NewTaskDraft, language: InterfaceLanguage): CreateWorkspaceItemRequest => ({
  kind: 'canvas',
  title: draft.title.trim() || getCopy(language).workspace.defaultTaskTitle,
  ...(draft.folderId ? { folderId: draft.folderId } : {}),
})

export const submitNewTaskDraft = async (
  draft: NewTaskDraft,
  language: InterfaceLanguage,
  onCreate: (request: CreateWorkspaceItemRequest) => Promise<void>,
  onClose: () => void,
): Promise<void> => {
  await onCreate(createNewTaskRequest(draft, language))
  onClose()
}

export type NewTaskDialogProps = Readonly<{
  boardOnly?: boolean
  open: boolean
  language: InterfaceLanguage
  folders: readonly VideoFolder[]
  activeItem?: WorkspaceItem
  onClose: () => void
  onCreate: (request: CreateWorkspaceItemRequest) => Promise<void>
  openerRef?: RefObject<HTMLElement | null>
}>

export const NewTaskDialog = ({
  open,
  boardOnly = false,
  language,
  folders,
  activeItem,
  onClose,
  onCreate,
  openerRef,
}: NewTaskDialogProps): JSX.Element | null => {
  const localizedCopy = getCopy(language)
  const copy = localizedCopy.workspace
  const common = localizedCopy.common
  const dialogTitleId = useId()
  const composingRef = useRef(false)
  const nameInputRef = useRef<HTMLInputElement | null>(null)
  const [draft, setDraft] = useState<NewTaskDraft>(() => createDefaultNewTaskDraft(language, activeItem, folders))
  const [submitting, setSubmitting] = useState(false)
  const folderIdentity = folders.map((folder) => folder.id).join('\u0000')
  const activeFolderId = activeItem?.folderId

  useEffect(() => {
    composingRef.current = false
    if (!open) return
    const folderId =
      activeFolderId && folderIdentity.split('\u0000').includes(activeFolderId) ? activeFolderId : undefined
    setDraft({
      kind: 'canvas',
      title: getCopy(language).workspace.defaultTaskTitle,
      ...(!boardOnly && folderId ? { folderId } : {}),
    })
    setSubmitting(false)
  }, [activeFolderId, boardOnly, folderIdentity, language, open])

  const folderOptions = useMemo(
    () => [
      { value: UNGROUPED_FOLDER_VALUE, label: copy.ungrouped },
      ...folders
        .map((folder, index) => ({ folder, index }))
        .sort((left, right) => left.folder.sortOrder - right.folder.sortOrder || left.index - right.index)
        .map(({ folder }) => ({ value: folder.id, label: folder.name })),
    ],
    [copy.ungrouped, folders],
  )

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    if (submitting || composingRef.current) return
    setSubmitting(true)
    try {
      await submitNewTaskDraft(draft, language, onCreate, onClose)
    } catch {
      // The App owns localized IPC feedback; keep the dialog open for recovery.
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <ModalSurface
      backdropClassName="dialog-backdrop workspace-dialog-backdrop"
      initialFocusRef={nameInputRef}
      labelledBy={dialogTitleId}
      onClose={() => { if (!submitting) onClose() }}
      open={open}
      {...(openerRef ? { openerRef } : {})}
      surfaceClassName="workspace-dialog new-task-dialog"
    >
      <form
        onCompositionStart={() => { composingRef.current = true }}
        onCompositionEnd={() => { composingRef.current = false }}
        onKeyDownCapture={(event) => {
          if ((event.key === 'Enter' || event.key === 'Escape') &&
              (composingRef.current || event.nativeEvent.isComposing || event.keyCode === 229)) {
            event.preventDefault()
            event.stopPropagation()
          }
        }}
        onSubmit={handleSubmit}
      >
        <header className="new-task-dialog-header">
          <div className="new-task-dialog-heading">
            <h2 id={dialogTitleId}>{copy.newTask}</h2>
          </div>
          <button
            aria-label={common.close}
            className="new-task-dialog-close"
            disabled={submitting}
            onClick={onClose}
            type="button"
          >
            <X aria-hidden="true" size={18} />
          </button>
        </header>
        <label className="field workspace-dialog-field">
          <span>{copy.boardName}</span>
          <input
            disabled={submitting}
            onChange={(event) =>
              setDraft((current) => ({
                ...current,
                title: event.target.value,
              }))
            }
            ref={nameInputRef}
            value={draft.title}
          />
        </label>
        {!boardOnly && <>
        <div className="field workspace-dialog-field">
          <span className="workspace-dialog-field-label">
            <Folder aria-hidden="true" size={14} />
            <span>{copy.folderLabel}</span>
          </span>
          <SelectMenu
            ariaLabel={copy.folderLabel}
            disabled={submitting}
            onChange={(value) =>
              setDraft((current) => {
                const { folderId: _folderId, ...withoutFolder } = current
                return value === UNGROUPED_FOLDER_VALUE ? withoutFolder : { ...withoutFolder, folderId: value }
              })
            }
            options={folderOptions}
            value={draft.folderId ?? UNGROUPED_FOLDER_VALUE}
          />
        </div>
        </>}
        <footer>
          <button className="secondary-button" disabled={submitting} onClick={onClose} type="button">
            {common.cancel}
          </button>
          <button className="primary-button compact-primary" disabled={submitting} type="submit"><span className="action-label">
            <span>{copy.create}</span>
            <ArrowRight aria-hidden="true" size={15} />
          </span></button>
        </footer>
      </form>
    </ModalSurface>
  )
}
