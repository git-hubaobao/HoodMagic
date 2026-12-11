import type { GenerationArtifact, GenerationRun, GenerationSelection } from '@hoodmagic/generation-core'
import {
  type AssetItem,
  type EditSequenceSource,
  type EditSequenceOutputRef,
  sanitizeWorkflowFrameInputs,
  type WorkflowDocument,
  type WorkflowNode,
  type WorkflowEdge,
  type WorkflowImportedResultRef,
  type WorkflowFrameInput,
  type WorkflowVideoGenerationNode,
  workflowFrameInputEdge,
} from '@hoodmagic/video-core'
import { sourceJsonValueEqual } from '@hoodmagic/video-core/src/workflowGraph'

export type CanvasFrameInputValidationDependencies = Readonly<{
  resolveArchivedSequenceOutput?(workflow: WorkflowDocument, source: EditSequenceSource): Promise<EditSequenceSource | undefined>
  resolveSequenceOutput?(workflow: WorkflowDocument, nodeId: string, ref: EditSequenceOutputRef, requireCurrent: boolean): Promise<EditSequenceSource | undefined>
  resolveSequenceSource?(workflow: WorkflowDocument, sourceNodeId: string): Promise<EditSequenceSource | undefined>
  resolveCanvasWorkspaceItemId?(workflowOwnerId: string): Promise<string | undefined>
  validateStoryboardReference?(workflow: WorkflowDocument, edge: WorkflowEdge): Promise<void>
  getPublishedImportReferences?(workflowId: string): Promise<readonly PreparedCanvasImportReferences[]>
  validateTargetReferences?(workflow: WorkflowDocument, targetNodeIds: readonly string[], recovery?: CanvasReferenceRecoveryScope): Promise<void>
  getRun(runId: string): Promise<GenerationRun | undefined>
  getSelection?(workflowId: string, nodeId: string): Promise<GenerationSelection | undefined>
  getArtifacts(runId: string): Promise<readonly GenerationArtifact[]>
  getAsset(assetId: string): Promise<AssetItem | undefined>
  verifyAssetIdentity(workflowId: string, assetId: string): Promise<string | undefined>
  verifyArtifactIdentity(artifact: GenerationArtifact): Promise<string | undefined>
  resolveImported?(
    workflow: WorkflowDocument,
    source: Extract<WorkflowFrameInput['source'], { kind: 'imported' }>,
    sourceNodeId: string,
    mediaKind?: 'image' | 'video' | 'audio' | 'text',
    includePrepared?: boolean,
  ): Promise<string | undefined>
}>

/** Only the Main publisher constructs this from the verified package and identity map. */
export type PreparedCanvasImportReferences = Readonly<{
  nodes: readonly WorkflowNode[]
  edges: readonly WorkflowEdge[]
  missingAssetIds: readonly string[]
  missingOutputs: readonly (WorkflowImportedResultRef & { sourceNodeId: string; mediaKind: 'image' | 'video' | 'audio' | 'text' })[]
}>
export type CanvasReferenceRecoveryScope = Readonly<{
  missingEdgeIds: readonly string[]
  missingAssetIds: readonly string[]
  includePrepared: boolean
}>
const preparedEdgeIdentity = ({ order: _order, ...edge }: WorkflowEdge) => edge
export const ownsPreparedImportEdge = (workflow: WorkflowDocument, edge: WorkflowEdge, prepared?: PreparedCanvasImportReferences): boolean =>
  Boolean(prepared?.edges.some(item => sourceJsonValueEqual(preparedEdgeIdentity(item), preparedEdgeIdentity(edge))) &&
    [edge.sourceNodeId, edge.targetNodeId].every(id => {
      const imported = prepared?.nodes.find(node => node.id === id)
      const current = workflow.nodes.find(node => node.id === id)
      // Main assigns immutable node IDs. Layout, names, model choices and drafts
      // are editable; they do not change this exact edge's original ownership.
      return (!imported && !current) || Boolean(imported && current && imported.type === current.type)
    }))
export const ownsPreparedMissingOutput = (
  workflow: WorkflowDocument, sourceNodeId: string, reference: WorkflowImportedResultRef,
  mediaKind: 'image' | 'video' | 'audio' | 'text', prepared: PreparedCanvasImportReferences,
): boolean => {
  const output = prepared.missingOutputs.find(output => output.snapshotId === reference.snapshotId && output.outputId === reference.outputId && output.mediaKind === mediaKind)
  const source = workflow.nodes.find(node => node.id === sourceNodeId)
  if (!output || !source) return false
  if (source.type === 'imported_result') return source.data.reference.snapshotId === reference.snapshotId && source.data.reference.outputId === reference.outputId
  return (source.type === `${mediaKind}_generation` || source.type === `${mediaKind}_asset`) && output.sourceNodeId === sourceNodeId
}

const identity = (value: unknown): value is string => typeof value === 'string' && /^sha256:[a-f0-9]{64}$/u.test(value)
const sameChoice = (a: WorkflowFrameInput, b: WorkflowFrameInput) =>
  sourceJsonValueEqual({ ...a, contentIdentity: undefined }, { ...b, contentIdentity: undefined })

/** Called inside the serialized graph write; no pre-validation/write race. */
export async function validateCanvasFrameInputChanges(
  current: WorkflowDocument,
  next: WorkflowDocument,
  dependencies?: CanvasFrameInputValidationDependencies,
  prepared?: PreparedCanvasImportReferences,
): Promise<WorkflowDocument> {
  let published: readonly PreparedCanvasImportReferences[] | undefined
  const nodes = []
  for (const node of next.nodes) {
    if (node.type !== 'video_generation') {
      nodes.push(node)
      continue
    }
    const previous = current.nodes.find(
      (item): item is WorkflowVideoGenerationNode => item.id === node.id && item.type === 'video_generation',
    )
    const normalize = async (
      data: WorkflowVideoGenerationNode['data'],
      before?: WorkflowVideoGenerationNode['data'],
      path = 'data',
    ): Promise<WorkflowVideoGenerationNode['data']> => {
      let rejectedSlot: WorkflowFrameInput | undefined
      try {
      if (sourceJsonValueEqual(data.frameInputs, before?.frameInputs)) return data
      // Removing the new contract would silently fall back to all candidate edges.
      if (!data.frameInputs && before?.frameInputs)
        throw new Error('Clear frame slots explicitly; do not remove the frame input contract.')
      if (!data.frameInputs) return data
      if (!prepared && !published) published = await dependencies?.getPublishedImportReferences?.(next.id) ?? []
      const archivedOwner = (prepared ? [prepared] : published ?? []).flatMap(record => record.nodes).find(item => item.id === node.id && item.type === 'video_generation')
      if (archivedOwner?.type === 'video_generation') {
        const archivedDrafts = [archivedOwner.data, ...Object.values(archivedOwner.data.videoOperationDrafts ?? {})]
        if (archivedDrafts.some(draft => sourceJsonValueEqual(draft.frameInputs, data.frameInputs))) return data
      }
      const parsed = sanitizeWorkflowFrameInputs(data.frameInputs)
      if (!parsed) throw new Error('Invalid frame selection.')
      if (new Set(parsed.slots.map((slot) => slot.sourceNodeId)).size !== parsed.slots.length) {
        rejectedSlot = parsed.slots[1]
        throw new Error('First and last frames must come from two different image nodes.')
      }
      const slots: WorkflowFrameInput[] = []
      for (const slot of parsed.slots) {
        rejectedSlot = slot
        const old = before?.frameInputs?.slots.find((item) => item.role === slot.role && sameChoice(item, slot))
        // Unchanged invalid sources stay readable/removable and recover through undo.
        if (old && old.contentIdentity && (!slot.contentIdentity || slot.contentIdentity === old.contentIdentity)) {
          slots.push(old)
          continue
        }
        workflowFrameInputEdge(next, node, slot, 0)
        const edge = next.edges.find(edge => edge.id === slot.edgeId)!
        if (!prepared && !published) published = await dependencies?.getPublishedImportReferences?.(next.id) ?? []
        const evidence = prepared ? [prepared] : published ?? []
        const scopedMissing = evidence.some(record => ownsPreparedImportEdge(next, edge, record) && (
          slot.source.kind === 'asset' ? record.missingAssetIds.includes(slot.source.assetId) :
            slot.source.kind === 'imported' ? ownsPreparedMissingOutput(next, slot.sourceNodeId, slot.source, 'image', record) : false))
        // Restore a declared missing original as an editable draft. Runtime
        // generation still resolves and verifies every input before execution.
        if (scopedMissing) { slots.push(slot); continue }
        if (!dependencies) throw new Error('Main frame source validation is unavailable.')
        let verified: string | undefined
        if (slot.source.kind === 'asset') {
          const asset = await dependencies.getAsset(slot.source.assetId)
          if (
            !asset ||
            asset.id !== slot.source.assetId ||
            asset.status !== 'Active' ||
            asset.assetType !== 'Image' ||
            asset.originalAvailability === 'missing'
          )
            throw new Error('The selected frame asset is unavailable or not an image.')
          verified = await dependencies.verifyAssetIdentity(next.id, slot.source.assetId)
        } else if (slot.source.kind === 'generation_artifact') {
          const [run, artifacts] = await Promise.all([
            dependencies.getRun(slot.source.runId),
            dependencies.getArtifacts(slot.source.runId),
          ])
          const artifactId = slot.source.artifactId
          const artifact = artifacts.find((item) => item.id === artifactId)
          if (
            !run ||
            run.id !== slot.source.runId ||
            run.workflowId !== next.id ||
            run.nodeId !== slot.sourceNodeId ||
            run.mediaKind !== 'image' ||
            run.status !== 'succeeded' ||
            !run.artifactIds.includes(artifactId) ||
            !artifact ||
            artifact.workflowId !== next.id ||
            artifact.nodeId !== slot.sourceNodeId ||
            artifact.runId !== run.id ||
            artifact.mediaKind !== 'image' ||
            artifact.availability !== 'available' ||
            (typeof artifact.metadata.mimeType === 'string' && !artifact.metadata.mimeType.startsWith('image/')) ||
            artifact.locator.kind === 'inline_text' ||
            !identity(artifact.contentIdentity) ||
            (artifact.metadata.contentHash ?? artifact.metadata.sha256) !== artifact.contentIdentity.slice(7)
          )
            throw new Error('The selected frame run/artifact is unavailable or belongs to another source.')
          verified = await dependencies.verifyArtifactIdentity(artifact)
          if (verified !== artifact.contentIdentity)
            throw new Error('The selected frame original no longer matches its fixed artifact identity.')
        } else verified = await dependencies.resolveImported?.(next, slot.source, slot.sourceNodeId, 'image', Boolean(prepared && ownsPreparedImportEdge(next, edge, prepared)))
        if (!identity(verified) || (slot.contentIdentity && slot.contentIdentity !== verified))
          throw new Error('The selected frame content could not be verified.')
        slots.push({ ...slot, contentIdentity: verified })
      }
      return { ...data, frameInputs: { version: 1, slots } }
      } catch (cause) {
        throw Object.assign(new Error(cause instanceof Error ? cause.message : 'The frame selection could not be accepted.', {cause}), {
          code: 'canvas_frame_dependency_invalid', stage: 'frame_validation', committed: false, nodeId: node.id,
          ...(rejectedSlot ? {edgeId: rejectedSlot.edgeId} : {}),
          field: `nodes.${node.id}.${path}.frameInputs${rejectedSlot ? `.slots.${rejectedSlot.role}` : ''}`,
        })
      }
    }
    const data = await normalize(node.data, previous?.data)
    const drafts = data.videoOperationDrafts
    if (drafts) {
      const normalized: NonNullable<typeof drafts> = {}
      for (const mode of ['normal', 'edit', 'extend'] as const)
        if (drafts[mode]) normalized[mode] = await normalize(drafts[mode]!, previous?.data.videoOperationDrafts?.[mode], `data.videoOperationDrafts.${mode}`)
      nodes.push({ ...node, data: { ...data, videoOperationDrafts: normalized } })
    } else nodes.push({ ...node, data })
  }
  return { ...next, nodes }
}
