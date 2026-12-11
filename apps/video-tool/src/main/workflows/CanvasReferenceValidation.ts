import { ownsRetainedLegacyPick } from '../media/windows/CanvasLegacyPickBinding'
import type { WorkflowDocument } from '@hoodmagic/video-core'
import { isWorkflowSequenceTrackTargetHandle, resolveCanvasInputBinding, sanitizeWorkflowNodeValue } from '@hoodmagic/video-core'
import { ownsPreparedImportEdge, ownsPreparedMissingOutput, type CanvasFrameInputValidationDependencies, type PreparedCanvasImportReferences } from './CanvasFrameInputValidation'
import { retainedCanvasAssetReference, type CanvasRetainedAssetReference } from './CanvasRetainedAssetReferences'

const normalizeIdentity = (value: string, kind: string) =>
  kind === 'text' && /^[a-f0-9]{64}$/.test(value) ? `sha256:${value}` : value

const canonical = (value: unknown): value is string => typeof value === 'string' && /^sha256:[a-f0-9]{64}$/.test(value)

/** Both pointer-created and picker-created edges enter this serialized Main boundary. */
export async function validateCanvasReferenceChanges(
  current: WorkflowDocument,
  next: WorkflowDocument,
  dependencies?: CanvasFrameInputValidationDependencies,
  prepared?: PreparedCanvasImportReferences,
  /** Loaded only by Main persistence from previously accepted graph edges. */
  retainedReferences?: readonly CanvasRetainedAssetReference[],
): Promise<void> {
  if (!dependencies) return // Repository-only/offline callers have no media runtime; production always injects it.
  for (const old of current.edges.filter(edge=>edge.targetHandle==='shotInput'&&!next.edges.some(item=>item.id===edge.id))) {
    const target=next.nodes.find(node=>node.id===old.targetNodeId)
    // Removing the document source is not a request to replace the target recipe.
    // It leaves a missing, non-executable input; history and the recovery hint survive.
    const removedSource = current.nodes.some(node => node.id === old.sourceNodeId && node.type === 'storyboard_source') && !next.nodes.some(node => node.id === old.sourceNodeId)
    if (removedSource) continue
    if (target?.type==='video_generation' && target.data.storyboardInput && !target.data.storyboardInput.retainedSnapshotId && !next.edges.some(edge=>edge.targetNodeId===target.id&&edge.targetHandle==='shotInput'))
      throw Object.assign(Error('Choose restore local draft or retain effective recipe in the shot composer before disconnecting.'),{code:'canvas_reference_invalid',stage:'reference_validation',nodeId:target.id,edgeId:old.id,field:`edges.${old.id}.binding`,committed:false})
  }
  const changedTargets = new Set<string>()
  const missingEdgeIds = new Set<string>()
  const missingAssetIds = new Set<string>(prepared?.missingAssetIds ?? [])
  let published: readonly PreparedCanvasImportReferences[] | undefined
  for (const edge of next.edges) {
    // Main's graph validator owns local media topology; none of these inputs are generation references.
    if (edge.targetHandle === 'sequenceMedia' || edge.targetHandle === 'localMedia' || isWorkflowSequenceTrackTargetHandle(edge.targetHandle)) continue
    const previous = current.edges.find((item) => item.id === edge.id)
    if (previous && JSON.stringify(previous) === JSON.stringify(edge)) continue
    try {
      const source = next.nodes.find((node) => node.id === edge.sourceNodeId)
      const binding = edge.binding
      if (!prepared && !published) published = await dependencies.getPublishedImportReferences?.(next.id) ?? []
      const evidence = (prepared ? [prepared] : published ?? []).find(record => ownsPreparedImportEdge(next, edge, record))
      if (evidence && (!source || source.type === 'compatibility' || !next.nodes.some(node => node.id === edge.targetNodeId && node.type !== 'compatibility'))) {
        // This exact edge comes from a Main-verified archive (or its undo record).
        // Availability is checked by generation; preserving it must work offline.
        missingEdgeIds.add(edge.id)
        continue
      }
      if (!source || edge.sourceNodeId === edge.targetNodeId) throw Error('The selected reference source is invalid.')
      if (source.type === 'storyboard_source' || binding?.mode === 'storyboard_row' || edge.targetHandle === 'shotInput') {
        if (!dependencies.validateStoryboardReference) throw Error('Storyboard reference validation is unavailable.')
        await dependencies.validateStoryboardReference(next, edge)
        continue
      }
      if (edge.sourceHandle !== 'text' && edge.sourceHandle !== 'image' && edge.sourceHandle !== 'video' && edge.sourceHandle !== 'audio') throw Error('Unknown reference port.')
      if (source.type === 'prompt') continue
      if (['image_asset', 'video_asset', 'audio_asset'].includes(source.type) && 'placeholder' in source.data && source.data.placeholder === true) {
        const validated = sanitizeWorkflowNodeValue(source)
        if (!('node' in validated) || ('importedSelection' in source && source.importedSelection) ||
          (binding && (binding.mode !== 'follow_active' || binding.sourceNodeId !== source.id)))
          throw Error('An empty upload slot cannot supply a fixed original.')
        // A native empty upload slot is editable topology, never an asset or
        // artifact permission. Generation still rejects the missing original.
        missingEdgeIds.add(edge.id)
        continue
      }
      if (!evidence && edge.sourceHandle !== 'text') changedTargets.add(edge.targetNodeId)
      const nativeSelection =
        binding?.mode === 'pinned' ? undefined : await dependencies.getSelection?.(next.id, source.id)
      const selected = 'importedSelection' in source ? source.importedSelection : undefined
      const imported =
        binding?.mode === 'imported'
          ? binding
          : source.type === 'imported_result'
            ? source.data.reference
            : binding?.mode !== 'pinned' && selected && (selected.mode === 'pinned' || !nativeSelection?.artifactId)
              ? selected
              : undefined
      if (imported) {
        if (evidence?.missingOutputs.some(output => output.snapshotId === imported.snapshotId && output.outputId === imported.outputId)) {
          if (!ownsPreparedMissingOutput(next, source.id, imported, edge.sourceHandle, evidence)) throw Error('The missing imported reference belongs to another source or media kind.')
          missingEdgeIds.add(edge.id)
          continue
        }
        const verified = await dependencies.resolveImported?.(
          next,
          { kind: 'imported', snapshotId: imported.snapshotId, outputId: imported.outputId },
          source.id,
          edge.sourceHandle,
          Boolean(prepared && evidence),
        )
        if (!canonical(verified))
          throw Error('The imported reference original is unavailable or belongs to another source.')
        continue
      }
      if (binding?.mode === 'asset' || (source.type.endsWith('_asset') && binding?.mode !== 'pinned')) {
        const assetId =
          binding?.mode === 'asset' ? binding.assetId : 'assetId' in source.data ? source.data.assetId : undefined
        if (!assetId) throw Error('The selected asset identity is missing.')
        // A new exact binding must have been selected from this source. Existing
        // unchanged bindings survive replacement and keep their original version.
        const asset = await dependencies.getAsset(assetId)
        const retainsPreviousIdentity =
          previous?.sourceNodeId === source.id &&
          previous.binding?.mode === 'asset' &&
          previous.binding.assetId === assetId
        const inheritsCommittedIdentity = current.edges.some(existing => existing.sourceNodeId === source.id && existing.binding?.mode === 'asset' && existing.binding.sourceNodeId === source.id && existing.binding.assetId === assetId && existing.sourceHandle === edge.sourceHandle)
        const retainedLegacyImageSource = source.type === 'image_generation' && source.data.sourceAsset?.assetId === assetId
        const retainedPortableIdentity = binding?.mode === 'asset' && Boolean(evidence)
        const retainedAcceptedIdentity = retainedCanvasAssetReference(next, edge, retainedReferences)
        const ownsLegacyPick = async () => {
          const workspaceItemId = dependencies.resolveCanvasWorkspaceItemId
            ? await dependencies.resolveCanvasWorkspaceItemId(next.projectId)
            : next.projectId
          return Boolean(workspaceItemId && asset && ownsRetainedLegacyPick(next, source, asset, workspaceItemId))
        }
        if (
          !retainsPreviousIdentity && !inheritsCommittedIdentity && !retainedLegacyImageSource && !retainedPortableIdentity && !retainedAcceptedIdentity &&
          (!('assetId' in source.data) || source.data.assetId !== assetId) &&
          (!asset || !(await ownsLegacyPick()))
        )
          throw Error('The selected asset does not belong to its source node.')
        if (retainedPortableIdentity && evidence?.missingAssetIds.includes(assetId)) {
          missingEdgeIds.add(edge.id)
          missingAssetIds.add(assetId)
          continue
        }
        if (
          !asset ||
          asset.id !== assetId ||
          asset.status !== 'Active' ||
          asset.originalAvailability === 'missing' ||
          asset.assetType.toLowerCase() !== edge.sourceHandle
        )
          throw Error('The selected asset original is unavailable or has the wrong media type.')
        const verified = await dependencies.verifyAssetIdentity(next.id, assetId)
        if (!canonical(verified))
          throw Error('The selected asset original is unavailable or has the wrong media type.')
        if (retainedAcceptedIdentity && verified !== retainedAcceptedIdentity.contentIdentity)
          throw Error('The selected asset original no longer matches its accepted fixed identity.')
        continue
      }
      const resolved = resolveCanvasInputBinding(next, edge)
      if (!resolved.ok) throw Error(resolved.message)
      // A topology edge is a recoverable intent; execution resolves its current selection.
      if (resolved.binding.mode === 'follow_active') continue
      const exact = resolved.binding.mode === 'pinned' ? resolved.binding : nativeSelection
      if (!exact?.runId || !exact.artifactId) throw Error('The selected node has no available output.')
      const [run, artifacts] = await Promise.all([
        dependencies.getRun(exact.runId),
        dependencies.getArtifacts(exact.runId),
      ])
      const artifact = artifacts.find((item) => item.id === exact.artifactId)
      if (
        !run ||
        run.workflowId !== next.id ||
        run.nodeId !== resolved.sourceNodeId ||
        run.status !== 'succeeded' ||
        run.mediaKind !== edge.sourceHandle ||
        !run.artifactIds.includes(exact.artifactId) ||
        !artifact ||
        artifact.workflowId !== next.id ||
        artifact.nodeId !== resolved.sourceNodeId ||
        artifact.runId !== run.id ||
        artifact.mediaKind !== edge.sourceHandle ||
        (resolved.binding.mode === 'pinned' && resolved.binding.outputRole !== undefined && artifact.role !== resolved.binding.outputRole) ||
        artifact.availability !== 'available' ||
        !canonical(normalizeIdentity(artifact.contentIdentity, artifact.mediaKind))
      )
        throw Error('The selected run/artifact is unavailable or belongs to another source.')
      const verified = await dependencies.verifyArtifactIdentity(artifact)
      if (
        verified !== normalizeIdentity(artifact.contentIdentity, artifact.mediaKind) ||
        (resolved.binding.mode === 'pinned' &&
          resolved.binding.contentIdentity &&
          resolved.binding.contentIdentity !== verified)
      )
        throw Error('The selected original does not match its fixed content identity.')
    } catch (cause) {
      throw Object.assign(
        new Error(cause instanceof Error ? cause.message : 'The reference could not be accepted.', { cause }),
        {
          code: 'canvas_reference_invalid',
          stage: 'reference_validation',
          nodeId: edge.targetNodeId,
          edgeId: edge.id,
          field: `edges.${edge.id}.binding`,
          committed: false,
        },
      )
    }
  }
  if (changedTargets.size) {
    try {
      await dependencies.validateTargetReferences?.(next, [...changedTargets], {
        missingEdgeIds: [...missingEdgeIds], missingAssetIds: [...missingAssetIds], includePrepared: Boolean(prepared),
      })
    } catch (cause) {
      const rejection = cause as { code?: unknown; nodeId?: unknown; edgeId?: unknown }
      if (rejection?.code === 'canvas_reference_invalid' && typeof rejection.nodeId === 'string' && !rejection.edgeId) {
        const changed = next.edges.filter(edge => edge.targetNodeId === rejection.nodeId && edge.sourceHandle !== 'text' && !current.edges.some(previous => JSON.stringify(previous) === JSON.stringify(edge)))
        // Only identify the rejected operation when it is unambiguous. Never
        // choose an arbitrary healthy edge from a multi-input transaction.
        if (changed.length === 1) {
          const edge = changed[0]!
          throw Object.assign(new Error(cause instanceof Error ? cause.message : 'The model cannot accept this reference.', {cause}), {
            code: 'canvas_reference_invalid', stage: 'reference_validation', nodeId: edge.targetNodeId,
            edgeId: edge.id, field: `edges.${edge.id}.binding`, committed: false,
          })
        }
      }
      throw cause
    }
  }
}
