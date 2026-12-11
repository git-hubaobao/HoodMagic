import type {
  WorkflowDocument,
  WorkflowFrameInput,
  WorkflowFrameRole,
  WorkflowVideoGenerationNode,
} from '@hoodmagic/video-core'
import { isWorkflowFrameMode, resolveArtifactPreview, workflowFrameOriginal } from '@hoodmagic/video-core'
import type { ImportedResultPreview, ImportedResultSummary } from '../../../../../shared/workbench/importedResults'
import { canvasNodeDisplayLabel } from '../../../workflow/canvasNodeDisplayLabel'
import { resolveGenerationImageArtifactPreview } from '../../../workflow/imageGenerationState'
import type { ComposerInput, ComposerInputContext } from './canvasNodeComposerInputs'

export type CanvasFrameChoice = Readonly<{
  selection: WorkflowFrameInput
  label: string
  version: string
  originalAvailability: 'available' | 'missing' | 'unknown'
  previewUrl?: string
  previewStatus?: 'loading' | 'failed'
  unavailable?: string
}>
export type CanvasFrameCandidate = Readonly<{
  nodeId: string
  label: string
  choices: readonly CanvasFrameChoice[]
  cover?: CanvasFrameChoice
  unavailable?: string
}>
export type CanvasFrameImportedPreviews = ReadonlyMap<string, ImportedResultPreview>
export type CanvasFramePreviewStates = ReadonlyMap<string, 'loading' | 'failed'>
export const canvasFrameImportedPreviewKey = (snapshotId: string, outputId: string): string =>
  JSON.stringify([snapshotId, outputId])
export const canvasFrameSourceKey = (source: WorkflowFrameInput['source']): string =>
  source.kind === 'asset'
    ? JSON.stringify(['asset', source.assetId])
    : source.kind === 'generation_artifact'
      ? JSON.stringify(['generation_artifact', source.runId, source.artifactId])
      : JSON.stringify(['imported', source.snapshotId, source.outputId])
export const canvasFrameChoiceKey = (selection: WorkflowFrameInput): string =>
  JSON.stringify([selection.edgeId, selection.sourceNodeId, canvasFrameSourceKey(selection.source)])
const preview = (url: string | undefined): string | undefined => {
  if (!url) return undefined
  const resolved = resolveArtifactPreview({ localUrl: url, remoteUrl: url })
  return resolved.kind === 'url' ? resolved.url : undefined
}

/** Compatibility projection only; never automatically persisted or used for new nodes. */
export function legacyCanvasFrameSelections(
  workflow: WorkflowDocument,
  node: WorkflowVideoGenerationNode,
  context: ComposerInputContext = {},
): readonly WorkflowFrameInput[] {
  if (node.data.frameInputs || !isWorkflowFrameMode(node.data.generationMode)) return []
  const edges = workflow.edges
    .filter((edge) => edge.targetNodeId === node.id && edge.targetHandle === 'referenceImages')
    .sort((a, b) => a.order - b.order)
  const roles: WorkflowFrameRole[] =
    node.data.generationMode === 'first_frame'
      ? ['first_frame']
      : node.data.generationMode === 'last_frame'
        ? ['last_frame']
        : ['first_frame', 'last_frame']
  if (edges.length !== roles.length || edges.some((edge, i) => edge.order !== i)) return []
  if (
    edges.some((edge) => edge.inputRole) &&
    roles.some((role) => edges.filter((edge) => edge.inputRole === role).length !== 1)
  )
    return []
  return edges.flatMap((edge, i): WorkflowFrameInput[] => {
    const source = workflow.nodes.find((node) => node.id === edge.sourceNodeId)
    const role = edge.inputRole ?? roles[i]
    if (!role) return []
    const base = { role, edgeId: edge.id, sourceNodeId: edge.sourceNodeId }
    if (source?.type === 'image_asset') return [{ ...base, source: { kind: 'asset', assetId: source.data.assetId } }]
    if (edge.binding?.mode === 'imported')
      return [
        { ...base, source: { kind: 'imported', snapshotId: edge.binding.snapshotId, outputId: edge.binding.outputId } },
      ]
    if (source?.type !== 'image_generation') return []
    const selected =
      edge.binding?.mode === 'pinned' ? edge.binding : context.imageGenerationViews?.get(source.id)?.selection
    return selected?.runId && selected.artifactId
      ? [{ ...base, source: { kind: 'generation_artifact', runId: selected.runId, artifactId: selected.artifactId } }]
      : []
  })
}

/** Candidate browsing never changes the source node's active selection. */
export function canvasFrameCandidates(
  workflow: WorkflowDocument,
  nodeId: string,
  role: WorkflowFrameRole,
  chinese: boolean,
  context: ComposerInputContext = {},
  imported: readonly ImportedResultSummary[] = [],
  importedPreviews: CanvasFrameImportedPreviews = new Map(),
  previewStates: CanvasFramePreviewStates = new Map(),
): readonly CanvasFrameCandidate[] {
  const seen = new Set<string>()
  return workflow.edges
    .filter(
      (edge) =>
        edge.targetNodeId === nodeId && edge.sourceHandle === 'image' && edge.targetHandle === 'referenceImages',
    )
    .filter((edge) => {
      if (seen.has(edge.sourceNodeId)) return false
      seen.add(edge.sourceNodeId)
      return true
    })
    .flatMap((edge) => {
      const source = workflow.nodes.find((node) => node.id === edge.sourceNodeId)
      if (
        !source ||
        !(
          source.type === 'image_generation' ||
          source.type === 'image_asset' ||
          (source.type === 'imported_result' && source.data.mediaKind === 'image')
        )
      )
        return []
      const label = canvasNodeDisplayLabel(source, chinese ? 'zh' : 'en')
      const choices: CanvasFrameChoice[] = []
      const common = { role, edgeId: edge.id, sourceNodeId: source.id }
      const original = workflowFrameOriginal(source)
      if (original) {
        const live = context.assets?.find((asset) => asset.id === original.assetId)
        const url = preview(original.previewUrl ?? live?.url ?? original.publicUrl ?? original.assetUrl)
        const missing =
          original.status !== 'Active' ||
          ('placeholder' in original && original.placeholder === true) ||
          (live && live.status !== 'Active') ||
          live?.originalAvailability === 'missing'
        choices.push({
          selection: { ...common, source: { kind: 'asset', assetId: original.assetId } },
          label,
          version: chinese ? '图片素材' : 'Image asset',
          originalAvailability: missing ? 'missing' : 'available',
          ...(url ? { previewUrl: url } : {}),
          ...(missing ? { unavailable: chinese ? '原件不可用' : 'Original unavailable' } : {}),
        })
      }
      if (source.type === 'image_generation') {
        const view = context.imageGenerationViews?.get(source.id)
        const runs = [...(view?.runs ?? [])].sort(
          (a, b) => a.submissionSequence - b.submissionSequence || a.id.localeCompare(b.id),
        )
        const artifacts = [...(view?.artifacts ?? [])].sort(
          (a, b) =>
            runs.findIndex((run) => run.id === a.runId) - runs.findIndex((run) => run.id === b.runId) ||
            a.outputIndex - b.outputIndex ||
            a.id.localeCompare(b.id),
        )
        for (const artifact of artifacts) {
          const run = runs.find((run) => run.id === artifact.runId)
          if (!run || run.status !== 'succeeded' || artifact.mediaKind !== 'image' || artifact.nodeId !== source.id)
            continue
          const locator = resolveGenerationImageArtifactPreview(artifact)
          const url = locator.kind === 'url' ? preview(locator.url) : undefined
          choices.push({
            selection: { ...common, source: { kind: 'generation_artifact', runId: run.id, artifactId: artifact.id } },
            label,
            version: `V${runs.indexOf(run) + 1} · ${artifact.outputIndex + 1}`,
            originalAvailability: artifact.availability === 'available' ? 'available' : 'missing',
            ...(url ? { previewUrl: url } : {}),
            ...(artifact.availability !== 'available'
              ? { unavailable: chinese ? '原件不可用' : 'Original unavailable' }
              : {}),
          })
        }
      }
      for (const [index, snapshot] of imported
        .filter(
          (snapshot) =>
            snapshot.mediaKind === 'image' &&
            (snapshot.sourceNodeId === source.id ||
              (source.type === 'imported_result' && source.data.reference.snapshotId === snapshot.id)),
        )
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
        .entries()) {
        for (const output of [...snapshot.outputs].sort((a, b) => a.index - b.index || a.id.localeCompare(b.id))) {
          if (
            output.mediaKind !== 'image' ||
            (source.type === 'imported_result' && source.data.reference.outputId !== output.id)
          )
            continue
          const projected = importedPreviews.get(canvasFrameImportedPreviewKey(snapshot.id, output.id))
          const previewStatus = previewStates.get(canvasFrameImportedPreviewKey(snapshot.id, output.id))
          const url = preview(projected?.mediaUrl)
          choices.push({
            selection: { ...common, source: { kind: 'imported', snapshotId: snapshot.id, outputId: output.id } },
            label,
            version: `${chinese ? '导入' : 'Imported'} V${index + 1} · ${output.index + 1}`,
            originalAvailability: projected?.availability ?? 'unknown',
            ...(url ? { previewUrl: url } : {}),
            ...(!projected || previewStatus ? { previewStatus: previewStatus ?? 'loading' } : {}),
            ...(projected?.availability === 'missing'
              ? { unavailable: chinese ? '原件不可用' : 'Original unavailable' }
              : {}),
          })
        }
      }
      const generationSelection =
        source.type === 'image_generation'
          ? (context.imageGenerationViews?.get(source.id)?.selection ?? source.data.selection)
          : undefined
      const importedSelection =
        source.type === 'imported_result'
          ? source.data.reference
          : source.importedSelection && (source.importedSelection.mode === 'pinned' || !generationSelection?.artifactId)
            ? source.importedSelection
            : undefined
      const current = choices.find((choice) => {
        if (choice.originalAvailability !== 'available') return false
        const selected = choice.selection.source
        if (importedSelection)
          return (
            selected.kind === 'imported' &&
            selected.snapshotId === importedSelection.snapshotId &&
            selected.outputId === importedSelection.outputId
          )
        return (
          selected.kind === 'generation_artifact' &&
          generationSelection?.availability === 'available' &&
          selected.runId === generationSelection?.runId &&
          selected.artifactId === generationSelection?.artifactId
        )
      })
      const cover = current ?? choices.find((choice) => choice.originalAvailability === 'available') ?? choices[0]
      return [
        {
          nodeId: source.id,
          label,
          choices,
          ...(cover ? { cover } : {}),
          ...(!choices.length ? { unavailable: chinese ? '尚无可用图片版本' : 'No available image versions' } : {}),
        },
      ]
    })
}

export function selectedCanvasFrameInputs(
  workflow: WorkflowDocument,
  node: WorkflowVideoGenerationNode,
  chinese: boolean,
  context: ComposerInputContext = {},
  imported?: readonly ImportedResultSummary[],
  importedPreviews: CanvasFrameImportedPreviews = new Map(),
  previewStates: CanvasFramePreviewStates = new Map(),
): readonly ComposerInput[] {
  if (!isWorkflowFrameMode(node.data.generationMode)) return []
  const activeRoles =
    node.data.generationMode === 'first_frame'
      ? ['first_frame']
      : node.data.generationMode === 'last_frame'
        ? ['last_frame']
        : ['first_frame', 'last_frame']
  return (node.data.frameInputs?.slots ?? legacyCanvasFrameSelections(workflow, node, context))
    .filter((slot) => activeRoles.includes(slot.role))
    .map((slot) => {
      const source = workflow.nodes.find((node) => node.id === slot.sourceNodeId)
      const role = slot.role === 'first_frame' ? (chinese ? '首帧' : 'First frame') : chinese ? '尾帧' : 'Last frame'
      const choices = canvasFrameCandidates(
        workflow,
        node.id,
        slot.role,
        chinese,
        context,
        imported,
        importedPreviews,
        previewStates,
      ).flatMap((candidate) => candidate.choices)
      const choice = choices.find((choice) => canvasFrameChoiceKey(choice.selection) === canvasFrameChoiceKey(slot))
      const edge = workflow.edges.find(
        (edge) => edge.id === slot.edgeId && edge.sourceNodeId === slot.sourceNodeId && edge.targetNodeId === node.id,
      )
      const identity =
        slot.source.kind === 'asset'
          ? `asset:${slot.source.assetId}`
          : slot.source.kind === 'generation_artifact'
            ? `artifact:${slot.source.runId}:${slot.source.artifactId}`
            : `imported:${slot.source.snapshotId}:${slot.source.outputId}`
      return {
        id: slot.edgeId,
        kind: 'Image',
        label: source
          ? `${canvasNodeDisplayLabel(source, chinese ? 'zh' : 'en')}${choice ? ` · ${choice.version}` : ''}`
          : chinese
            ? '已删除的图片来源'
            : 'Deleted image source',
        mode: slot.source.kind === 'imported' ? 'imported' : 'pinned',
        identity,
        role,
        ...(choice?.previewUrl && edge && source ? { previewUrl: choice.previewUrl } : {}),
        ...(!edge || !source
          ? { unavailable: chinese ? '来源已断开，请重新连接或选择' : 'Source disconnected; reconnect or select again' }
          : choice?.unavailable
            ? { unavailable: choice.unavailable }
            : !choice && (slot.source.kind !== 'imported' || imported !== undefined)
              ? { unavailable: chinese ? '固定版本不可用' : 'Pinned version unavailable' }
              : {}),
      }
    })
}
