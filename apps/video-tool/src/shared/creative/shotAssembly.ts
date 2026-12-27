import type { CanvasPlanScope } from './canvasPlan'

/** Only identities, never paths. Main re-checks every adopted original. */
export type ShotOriginal = Readonly<{ adoptionId: string; contentId: string }>
export type ShotCandidate = ShotOriginal & Readonly<{ nodeId: string; label: string }>
export type ShotEdit = Readonly<{ nodeId: string; editProjectId: string; label: string; revision: number }>
export type ShotCandidateList = Readonly<{
  boardId: string; workflowRevision: number
  titles: readonly ShotCandidate[]; videos: readonly ShotCandidate[]; edits: readonly ShotEdit[]
}>
export type ShotAssemblyRequest = Readonly<{
  operationId: string; editProjectId: string; expectedRevision: number
  title: ShotOriginal; shots: readonly [ShotOriginal, ShotOriginal | Readonly<{ gapMs: number }>, ShotOriginal]
}>
export type ShotAssemblyFill = Readonly<{ operationId: string; assembly: ShotAssemblyRequest; second: ShotOriginal }>
export type ShotAssemblyCommand = ShotAssemblyRequest | ShotAssemblyFill
export type ShotRequest = CanvasPlanScope & { type: 'shotAssembly' } & (
  | { action: 'list' }
  | { action: 'assemble' | 'undo'; command: ShotAssemblyCommand }
)
export type ShotReceipt = Readonly<{
  operationId: string; editProjectId: string; resultingRevision: number; current: boolean; duplicate: boolean
}>
