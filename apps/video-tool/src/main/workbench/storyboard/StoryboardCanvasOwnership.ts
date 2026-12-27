import { sameGenerationOwner, type GenerationRun } from '@hoodmagic/generation-core'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'
import type { StoryboardCanvasBinding, StoryboardGenerationRecord } from './StoryboardStoreContracts'

export type StoryboardCanvasJournal = {
  canvasPending?: boolean
  canvasBinding?: StoryboardCanvasBinding
  canvasRunFingerprint?: string
}

export function canvasRunFingerprint(run: Pick<GenerationRun, 'inputSnapshot' | 'configurationSnapshot' | 'graphSnapshot'>) {
  return workbenchFingerprint({ input: run.inputSnapshot, configuration: run.configurationSnapshot, graph: run.graphSnapshot })
}

export function matchesCanvasRun(record: StoryboardGenerationRecord, run: GenerationRun): boolean {
  const frozen = record.frozenInput as StoryboardCanvasJournal & { mediaKind: string }
  const binding = frozen.canvasBinding
  return !!binding && !!run.graphSnapshot && run.owner?.kind === 'canvas' && record.view.runId === run.id &&
    record.view.commandId === run.commandId && record.executionScopeId === run.workflowId && run.mediaKind === frozen.mediaKind &&
    binding.nodeId === run.nodeId && binding.workflowId === run.workflowId && binding.workflowRevision === run.expectedNodeRevision &&
    sameGenerationOwner(run.owner, { kind: 'canvas', workspaceItemId: binding.workspaceItemId, workflowId: binding.workflowId, nodeId: binding.nodeId }) &&
    frozen.canvasRunFingerprint === canvasRunFingerprint(run)
}
