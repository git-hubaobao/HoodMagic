import type { InterfaceLanguage } from '@hoodmagic/storage'
import type { JSX, RefObject } from 'react'
import { getCopy } from '../../i18n'
import { TextInputDialog } from '../TextInputDialog'
import type { WorkspaceSidebarProps, WorkspaceTextDialogRequest } from './WorkspaceSidebarContracts'
import { submitWorkspaceTextDialog } from './workspaceSidebarActions'

type WorkspaceSidebarDialogProps = Readonly<{
  request: WorkspaceTextDialogRequest | undefined
  language: InterfaceLanguage
  openerRef: RefObject<HTMLElement | null>
  onClose: () => void
  onCreateFolder: WorkspaceSidebarProps['onCreateFolder']
  onRenameFolder: WorkspaceSidebarProps['onRenameFolder']
  onRenameItem: WorkspaceSidebarProps['onRenameItem']
}>

export function WorkspaceSidebarDialog({
  request,
  language,
  openerRef,
  onClose,
  onCreateFolder,
  onRenameFolder,
  onRenameItem,
}: WorkspaceSidebarDialogProps): JSX.Element | null {
  if (!request) return null
  const copy = getCopy(language).workspace
  return (
    <TextInputDialog
      cancelLabel={getCopy(language).common.cancel}
      closeLabel={getCopy(language).common.close}
      errorMessage={
        request.kind === 'create-folder'
          ? copy.errors.createFolder
          : request.kind === 'rename-folder'
            ? copy.errors.renameFolder
            : copy.errors.renameItem
      }
      initialValue={request.kind === 'create-folder' ? '' : request.initialValue}
      label={request.kind === 'rename-item' ? copy.taskName : copy.folderName}
      onClose={onClose}
      onSubmit={(value) =>
        submitWorkspaceTextDialog(request, value, {
          onCreateFolder,
          onRenameFolder,
          onRenameItem,
        })
      }
      open
      openerRef={openerRef}
      submitLabel={request.kind === 'create-folder' ? copy.createFolder : getCopy(language).common.save}
      title={
        request.kind === 'create-folder'
          ? copy.newFolder
          : request.kind === 'rename-folder'
            ? copy.renameFolder
            : request.itemKind === 'chat'
              ? copy.renameChat
              : copy.renameCanvas
      }
    />
  )
}
