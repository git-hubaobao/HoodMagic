import {
  resolveWorkflowGroups,
  isWorkflowGroupColor,
  type WorkflowGroupColor,
  sanitizeWorkflowGroupName,
  type CanvasOperation,
  type WorkflowDocument,
} from '@hoodmagic/video-core'
import { useCallback, type RefObject } from 'react'

import type { WorkflowHistory } from '../../../workflow/history'
import { replaceCanvasGroupBatch, type CommitCanvasDocument } from '../application/canvasSemanticOperations'

type UseCanvasGroupNameActionsOptions = Readonly<{
  commitDocument: CommitCanvasDocument
  historyRef: RefObject<WorkflowHistory>
  language: 'en' | 'zh'
  mutationsDisabled: boolean
}>

export type CanvasGroupRenamePreparation =
  | Readonly<{ accepted: false }>
  | Readonly<{ accepted: true; next?: never; operations?: never }>
  | Readonly<{ accepted: true; next: WorkflowDocument; operations: readonly CanvasOperation[] }>

/** Derives one atomic Main command target without mutating the current document. */
export const prepareCanvasGroupRename = (
  current: WorkflowDocument,
  groupId: string,
  requestedName: string,
  language: 'en' | 'zh',
): CanvasGroupRenamePreparation => {
  const name = sanitizeWorkflowGroupName(requestedName)
  const groups = resolveWorkflowGroups(current, language)
  if (!name || !groups.some((group) => group.id === groupId)) return { accepted: false }
  if (groups.every((group) => group.id !== groupId || group.name === name)) return { accepted: true }

  const next: WorkflowDocument = {
    ...current,
    groups: groups.map((group) => (group.id === groupId ? { ...group, name } : group)),
  }
  return { accepted: true, next, operations: replaceCanvasGroupBatch(current, next) }
}

export const prepareCanvasGroupColorChange = (
  current: WorkflowDocument, groupId: string, color: WorkflowGroupColor, language: 'en' | 'zh',
): CanvasGroupRenamePreparation => {
  const groups = resolveWorkflowGroups(current, language)
  const target = groups.find(group => group.id === groupId)
  if (!target || !isWorkflowGroupColor(color)) return { accepted: false }
  if ((target.color ?? 'neutral') === color) return { accepted: true }
  const next = { ...current, groups: groups.map(group => group.id === groupId ? { ...group, color } : group) }
  return { accepted: true, next, operations: replaceCanvasGroupBatch(current, next) }
}

/** Main-backed group-name intents. The Renderer only derives the next document. */
export const useCanvasGroupNameActions = ({
  commitDocument,
  historyRef,
  language,
  mutationsDisabled,
}: UseCanvasGroupNameActionsOptions) => {
  const resolveGroupName = useCallback(
    (groupId: string): string =>
      resolveWorkflowGroups(historyRef.current.present, language).find((group) => group.id === groupId)?.name ??
      groupId,
    [historyRef, language],
  )

  const renameGroup = useCallback(
    (groupId: string, requestedName: string): boolean => {
      if (mutationsDisabled) return false
      const current = historyRef.current.present
      const prepared = prepareCanvasGroupRename(current, groupId, requestedName, language)
      if (!prepared.accepted) return false
      return prepared.next ? commitDocument(prepared.next, prepared.operations) : true
    },
    [commitDocument, historyRef, language, mutationsDisabled],
  )

  const setGroupColor = useCallback((groupId: string, color: WorkflowGroupColor): boolean => {
    if (mutationsDisabled) return false
    const prepared = prepareCanvasGroupColorChange(historyRef.current.present, groupId, color, language)
    return prepared.accepted ? prepared.next ? commitDocument(prepared.next, prepared.operations) : true : false
  }, [commitDocument, historyRef, language, mutationsDisabled])

  return { renameGroup, resolveGroupName, setGroupColor }
}
