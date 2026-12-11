import type { StoryboardCellAddress, StoryboardReferenceRole } from '../workbench/storyboardContracts'
export type AnimationAdoptionTarget =
  | Readonly<{ kind: 'canvas'; workspaceItemId: string; expectedGraphRevision: number; x?: number; y?: number }>
  | Readonly<{ kind: 'chat'; workspaceItemId: string }>
  | Readonly<{ kind: 'storyboard'; target: StoryboardCellAddress; expectedValueRevision: number; role: StoryboardReferenceRole; slotId?: string }>
export type AnimationAdoptionRequest = Readonly<{ operationId: string; renderId: string; target: AnimationAdoptionTarget }>
export type AnimationAdoptionReceipt = Readonly<{ operationId: string; renderId: string; animationId: string; sourceRevision: number; contentId: string; entryId: string; targetKind: AnimationAdoptionTarget['kind']; workspaceItemId?: string; nodeId?: string; graphRevision?: number; historyId?: string; cellId?: string; valueRevision?: number; sequence?: number }>
