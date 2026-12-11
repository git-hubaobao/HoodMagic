import type { WorkflowNode } from './shared/types/workflow'

/** Structural projection shared by V1 history, V2 runtime views and Main admission. */
export type WorkflowMaterialHistory = Readonly<{
  runs?: readonly Readonly<{
    purpose?: string
    status: string
    artifactIds?: readonly string[]
    output?: unknown
  }>[] | undefined
  artifacts?: readonly Readonly<{ origin?: string }>[] | undefined
}>

/** User material conversion only. Restoration and editor auxiliary inputs use separate contracts. */
export const canReplaceWorkflowNodeMaterial = (node: WorkflowNode | undefined, history?: WorkflowMaterialHistory): boolean => {
  if (!node) return false
  if (node.type === 'image_asset' || node.type === 'video_asset' || node.type === 'audio_asset') return true
  if (node.type !== 'image_generation' && node.type !== 'video_generation' && node.type !== 'audio_generation') return false
  // Preserve results even when their original is missing or another version is selected.
  if (node.importedSelection) return false
  if (node.type === 'audio_generation' ? node.data.outputAssetId || node.data.outputUrl
    : node.data.selectedRunId || node.data.selection?.artifactId || node.data.selection?.runId) return false
  if (history?.artifacts?.some(artifact => artifact.origin !== 'uploaded_asset')) return false
  if (history?.runs?.some(run => run.purpose !== 'asset_adoption' &&
    (run.status === 'succeeded' || (run.artifactIds?.length ?? 0) > 0 || run.output !== undefined))) return false
  if (node.type === 'image_generation') return node.data.functionMode !== 'image_editor' && (node.data.functionMode === 'generate' || !node.data.imageEditorSource)
  if (node.type === 'video_generation') return node.data.functionMode !== 'video_editor' && node.data.functionMode !== 'video_extender' && node.data.generationMode !== 'edit' && node.data.generationMode !== 'extend' && (node.data.generationMode !== undefined || !node.data.primarySource)
  return true
}
