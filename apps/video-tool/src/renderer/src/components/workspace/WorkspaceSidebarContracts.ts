import type { InterfaceLanguage } from '@hoodmagic/storage'
import type { CreativeSnapshot } from '../../../../shared/creative/contracts'
import type { VideoToolSessionState } from '../../../../shared/video'

export type WorkspaceTextDialogRequest =
  | Readonly<{ kind: 'create-folder' }>
  | Readonly<{ kind: 'rename-folder'; folderId: string; initialValue: string }>
  | Readonly<{
      kind: 'rename-item'
      itemId: string
      itemKind: 'chat' | 'canvas'
      initialValue: string
    }>

export type WorkspaceProjectContext = Readonly<{
  snapshot?: CreativeSnapshot | undefined
  state: 'loading' | 'error' | 'ready'
  onRefresh(): Promise<void>
  onOpenProject(projectId: string): void
  onMove(workspaceItemId: string, expectedRevision: number, projectId?: string): Promise<void>
}>

export type WorkspaceSidebarProps = Readonly<{
  session: VideoToolSessionState
  language: InterfaceLanguage
  projectContext?: WorkspaceProjectContext | undefined
  onCreateFolder: (name: string) => Promise<void>
  onRenameFolder: (folderId: string, name: string) => Promise<void>
  onDeleteFolder: (folderId: string) => Promise<void>
  onSelectItem: (itemId: string) => Promise<void>
  onOpenChatTextRecords?: (itemId: string, opener: HTMLElement | null) => void
  onRenameItem: (itemId: string, title: string) => Promise<void>
  onMoveItem: (itemId: string, folderId?: string) => Promise<VideoToolSessionState>
  onDeleteItem: (itemId: string) => Promise<void>
  onSessionChange: (session: VideoToolSessionState) => void
  onMoveError: (error: unknown) => void
}>
