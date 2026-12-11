import {
  type GenerationArtifact,
  type GenerationQueryService,
  type GenerationRun,
  generationArtifactOrigin,
} from '@hoodmagic/generation-core'
import type {
  AssetItem,
  CanvasGenerationArtifact,
  CanvasGenerationNode,
  WorkflowDocument,
  WorkflowEdge,
  WorkflowOutputCandidate,
  WorkflowOutputSelection,
} from '@hoodmagic/video-core'
import { isWorkflowFrameMode, resolveCanvasInputBinding, resolveEditableCanvasPrompt, workflowExecutionInputEdges } from '@hoodmagic/video-core'

import { compilerArtifact, compilerSelection } from '../GenerationGraphSubmissionProjection'
import { type CanvasGenerationDiagnostic, canvasGenerationDiagnostic } from './CanvasGenerationDiagnostics'
import type { CanvasUploadedAssetArtifactNormalization } from './CanvasUploadedAssetArtifactMetadata'

export type CanvasGenerationBindingState = Readonly<{
  selections: Readonly<Record<string, WorkflowOutputSelection | undefined>>
  candidates: Readonly<Record<string, readonly WorkflowOutputCandidate[]>>
  artifacts: Readonly<Record<string, CanvasGenerationArtifact>>
  diagnostics: readonly CanvasGenerationDiagnostic[]
}>

export type CanvasGenerationBindingResolverDependencies = Readonly<{
  resolveTextArtifact?: (artifact: GenerationArtifact) => Promise<string | undefined>
  queries: Pick<GenerationQueryService, 'getRun' | 'getArtifacts' | 'getSelection'> & Partial<Pick<GenerationQueryService, 'listNodeRuns'>>
  resolveStaticAssetContentIdentity?: (assetId: string) => Promise<string | undefined>
  /** Main-only callback: resolver supplies the verified Artifact and AssetItem, while persistence remains outside it. */
  normalizeUploadedArtifact?: (
    artifact: GenerationArtifact,
    asset: AssetItem | undefined,
  ) => Promise<CanvasUploadedAssetArtifactNormalization>
  getAsset?: (assetId: string) => Promise<AssetItem>
}>

const generationNodeTypes = new Set(['text_generation', 'image_generation', 'audio_generation', 'video_generation'])
const generationNode = (workflow: WorkflowDocument, nodeId: string): CanvasGenerationNode | undefined => {
  const node = workflow.nodes.find((candidate) => candidate.id === nodeId)
  return node && generationNodeTypes.has(node.type) ? (node as CanvasGenerationNode) : undefined
}

const candidateStatus = (run: GenerationRun): WorkflowOutputCandidate['status'] => {
  if (run.status === 'accepted' || run.status === 'preparing' || run.status === 'prepared') return 'preparing'
  if (run.status === 'submission_unknown') return 'unknown'
  if (run.status === 'finalizing') return 'running'
  return run.status
}

const resolvable = (artifact: GenerationArtifact): boolean => {
  if (artifact.availability !== 'available') return false
  if (artifact.locator.kind === 'inline_text') return Boolean(artifact.locator.text.trim())
  if (artifact.locator.kind === 'controlled_local' || artifact.locator.kind === 'remote_reference') {
    return Boolean(artifact.locator.url?.trim())
  }
  return Boolean(artifact.remoteAssetLinks?.some((link) => link.status === 'ready' && link.publicUrl?.trim()))
}

const matchesCurrentSourceAsset = (source: CanvasGenerationNode, artifact: GenerationArtifact): boolean => {
  if (generationArtifactOrigin(artifact) !== 'uploaded_asset') return true
  const assetId = artifact.metadata.assetId
  const sourceAssetId =
    source.type === 'image_generation' || source.type === 'video_generation' || source.type === 'audio_generation'
      ? source.data.sourceAsset?.assetId
      : undefined
  return typeof assetId === 'string' && assetId.trim().length > 0 && sourceAssetId === assetId
}

const candidateFor = (run: GenerationRun, artifact: GenerationArtifact): WorkflowOutputCandidate => ({
  runId: run.id,
  artifactId: artifact.id,
  contentIdentity: artifact.contentIdentity,
  status: candidateStatus(run),
  acceptedAt: run.acceptedAt,
  submissionSequence: run.submissionSequence,
  outputIndex: artifact.outputIndex,
  role: artifact.role,
  isPrimary: artifact.isPrimary,
  resolvable: resolvable(artifact),
})

const asDiagnostic = (edge: WorkflowEdge, code: CanvasGenerationDiagnostic['code'], message: string) =>
  canvasGenerationDiagnostic({
    code,
    message,
    nodeId: edge.targetNodeId,
    portId: edge.targetHandle,
    path: `edges.${edge.id}.binding`,
    edgeId: edge.id,
  })

/**
 * Resolves only the target node's direct generated-input edges. It never
 * selects historical output automatically: follow_active and pinned identify one exact
 * source run/artifact. A bounded history read only distinguishes an empty input
 * from an input whose prior output has not been selected.
 */
export class CanvasGenerationBindingResolver {
  constructor(private readonly dependencies: CanvasGenerationBindingResolverDependencies) {}

  async resolve(workflow: WorkflowDocument, target: CanvasGenerationNode): Promise<CanvasGenerationBindingState> {
    const selections: Record<string, WorkflowOutputSelection | undefined> = {}
    const candidates: Record<string, readonly WorkflowOutputCandidate[]> = {}
    const artifacts: Record<string, CanvasGenerationArtifact> = {}
    const diagnostics: CanvasGenerationDiagnostic[] = []
    let effectiveEdges: WorkflowEdge[]
    try {
      effectiveEdges = workflowExecutionInputEdges(workflow, target.id).filter(edge => edge.targetHandle !== 'shotInput')
    } catch (error) {
      return {
        selections,
        candidates,
        artifacts,
        diagnostics: [
          canvasGenerationDiagnostic({
            code: 'upstream_artifact_invalid',
            message: error instanceof Error ? error.message : 'Invalid frame inputs',
            nodeId: target.id,
            portId: 'referenceImages',
            path: `nodes.${target.id}.data.frameInputs`,
          }),
        ],
      }
    }
    const edges = effectiveEdges.sort((left, right) => left.order - right.order || left.id.localeCompare(right.id))
    const frameEdges = edges.filter((edge) => edge.sourceHandle === 'image')
    if (
      target.type === 'video_generation' &&
      isWorkflowFrameMode(target.data.generationMode) &&
      new Set(frameEdges.map((edge) => edge.sourceNodeId)).size !== frameEdges.length
    )
      return {
        selections,
        candidates,
        artifacts,
        diagnostics: [
          canvasGenerationDiagnostic({
            code: 'upstream_artifact_invalid',
            message: 'First and last frames must come from two different image nodes. Select frames again.',
            nodeId: target.id,
            portId: 'referenceImages',
          }),
        ],
      }
    const sourceIds = new Set(edges.map((edge) => edge.sourceNodeId))

    await Promise.all(
      [...sourceIds].map(async (sourceNodeId) => {
        const sourceEdges = edges.filter((edge) => edge.sourceNodeId === sourceNodeId)
        const resolvedEdges = sourceEdges.map((edge) => ({ edge, resolved: resolveCanvasInputBinding(workflow, edge) }))
        const first = resolvedEdges[0]?.resolved
        if (!first?.ok) {
          for (const { edge, resolved } of resolvedEdges)
            if (!resolved.ok) diagnostics.push(asDiagnostic(edge, 'upstream_artifact_invalid', resolved.message))
          return
        }
        const ownerNodeId = first.sourceNodeId
        const source = workflow.nodes.find((candidate) => candidate.id === ownerNodeId)
        if (
          !source ||
          (!generationNodeTypes.has(source.type) &&
            !resolvedEdges.some(({ resolved }) => resolved.ok && resolved.binding.mode === 'pinned'))
        )
          return
        const needsSelection = resolvedEdges.some(({ resolved }) => resolved.ok && resolved.binding.mode !== 'pinned')
        const selection = needsSelection
          ? await this.dependencies.queries.getSelection(workflow.id, ownerNodeId)
          : undefined
        selections[sourceNodeId] = compilerSelection(selection)
        const exact = new Map<string, { run: GenerationRun; artifact: GenerationArtifact }>()
        let historyRead: ReturnType<GenerationQueryService['listNodeRuns']> | undefined
        for (const { edge, resolved } of resolvedEdges) {
          if (!resolved.ok) {
            diagnostics.push(asDiagnostic(edge, 'upstream_artifact_invalid', resolved.message))
            continue
          }
          const binding = resolved.binding
          if (binding.mode === 'asset') continue
          if (resolveEditableCanvasPrompt(edge, source, resolved, selections[sourceNodeId])) continue
          const identity =
            binding?.mode === 'pinned'
              ? { runId: binding.runId, artifactId: binding.artifactId }
              : selection?.availability === 'available' && selection.runId && selection.artifactId
                ? { runId: selection.runId, artifactId: selection.artifactId }
                : undefined
          if (!identity) {
            historyRead ??= this.dependencies.queries.listNodeRuns?.(workflow.id, ownerNodeId)
            const history = await historyRead
            const hasHistory = Boolean(history?.items.some(run => run.artifactIds.length))
            const sourceAsset = 'sourceAsset' in source.data ? source.data.sourceAsset : undefined
            const hasSelectedIdentity = Boolean(selection?.runId || selection?.artifactId)
            const emptyCode: CanvasGenerationDiagnostic['code'] = source.type === 'text_generation'
              ? source.data.documentText?.trim() || hasHistory ? 'upstream_selection_missing' : 'upstream_text_empty'
              : sourceAsset || hasHistory ? 'upstream_selection_missing' : 'upstream_media_empty'
            diagnostics.push(
              asDiagnostic(
                edge,
                binding?.mode === 'pinned' || hasSelectedIdentity ? 'upstream_artifact_missing' : emptyCode,
                binding?.mode === 'pinned'
                  ? 'The pinned upstream artifact is unavailable.'
                  : 'The upstream node has no available selected output.',
              ),
            )
            continue
          }
          const key = `${identity.runId}\u0000${identity.artifactId}`
          if (exact.has(key)) continue
          const [run, sourceArtifacts] = await Promise.all([
            this.dependencies.queries.getRun(identity.runId),
            this.dependencies.queries.getArtifacts(identity.runId),
          ])
          const artifact = sourceArtifacts.find((candidate) => candidate.id === identity.artifactId)
          if (
            !run ||
            run.workflowId !== workflow.id ||
            run.nodeId !== ownerNodeId ||
            run.status !== 'succeeded' ||
            run.mediaKind !== source.type.replace(/_(generation|asset)$/, '') ||
            !run.artifactIds.includes(identity.artifactId) ||
            !artifact ||
            artifact.workflowId !== workflow.id ||
            artifact.nodeId !== ownerNodeId ||
            artifact.runId !== identity.runId ||
            artifact.mediaKind !== run.mediaKind ||
            artifact.availability !== 'available' ||
            !artifact.contentIdentity.trim() ||
            (binding?.outputRole && artifact.role !== binding.outputRole) ||
            (binding.mode !== 'pinned' &&
              !first.fixedResult &&
              !matchesCurrentSourceAsset(source as CanvasGenerationNode, artifact)) ||
            !resolvable(artifact)
          ) {
            diagnostics.push(
              asDiagnostic(edge, !artifact || artifact.availability === 'missing' ? 'upstream_artifact_missing' : 'upstream_artifact_invalid', 'The selected upstream artifact is stale or invalid.'),
            )
            continue
          }
          let normalizedArtifact = artifact
          if (artifact.origin === 'uploaded_asset' && this.dependencies.normalizeUploadedArtifact) {
            const metadataAssetId = artifact.metadata.assetId
            const assetId = typeof metadataAssetId === 'string' && metadataAssetId.trim() ? metadataAssetId : undefined
            const asset =
              assetId && this.dependencies.getAsset
                ? await this.dependencies.getAsset(assetId).catch(() => undefined)
                : undefined
            normalizedArtifact = (await this.dependencies.normalizeUploadedArtifact(artifact, asset)).artifact
          }
          if (normalizedArtifact.availability !== 'available' || !resolvable(normalizedArtifact)) {
            diagnostics.push(
              asDiagnostic(edge, 'upstream_artifact_invalid', 'The selected upstream artifact is stale or invalid.'),
            )
            continue
          }
          exact.set(key, { run, artifact: normalizedArtifact })
          const text =
            normalizedArtifact.mediaKind === 'text' && normalizedArtifact.locator.kind !== 'inline_text'
              ? await this.dependencies.resolveTextArtifact?.(normalizedArtifact)
              : undefined
          const projected = { ...compilerArtifact(normalizedArtifact), ...(text === undefined ? {} : { text }) }
          artifacts[projected.artifactId] = projected
        }
        candidates[sourceNodeId] = Object.freeze(
          [...exact.values()].map(({ run, artifact }) => candidateFor(run, artifact)),
        )
      }),
    )
    return Object.freeze({
      selections: Object.freeze(selections),
      candidates: Object.freeze(candidates),
      artifacts: Object.freeze(artifacts),
      diagnostics: Object.freeze(diagnostics),
    })
  }

  /** Resolves one Main-owned current image selection without consulting renderer projections. */
  async resolveSelectedImageArtifact(
    workflow: WorkflowDocument,
    nodeId: string,
    verifyOriginal?: (artifact: GenerationArtifact, run: GenerationRun) => Promise<boolean>,
  ): Promise<CanvasGenerationArtifact | undefined> {
    const source = generationNode(workflow, nodeId)
    if (!source || source.type !== 'image_generation') return undefined
    const selection = await this.dependencies.queries.getSelection(workflow.id, nodeId)
    if (selection?.availability !== 'available' || selection.workflowId !== workflow.id || selection.nodeId !== nodeId ||
      !selection.runId || !selection.artifactId) {
      return undefined
    }
    const [run, sourceArtifacts] = await Promise.all([
      this.dependencies.queries.getRun(selection.runId),
      this.dependencies.queries.getArtifacts(selection.runId),
    ])
    const artifact = sourceArtifacts.find((candidate) => candidate.id === selection.artifactId)
    if (
      !run ||
      run.workflowId !== workflow.id ||
      run.nodeId !== nodeId ||
      run.status !== 'succeeded' ||
      run.mediaKind !== 'image' ||
      !run.artifactIds.includes(selection.artifactId) ||
      !artifact ||
      artifact.workflowId !== workflow.id ||
      artifact.nodeId !== nodeId ||
      artifact.runId !== selection.runId ||
      artifact.mediaKind !== 'image' ||
      artifact.availability !== 'available' ||
      !artifact.contentIdentity.trim() ||
      !matchesCurrentSourceAsset(source, artifact) ||
      !resolvable(artifact)
    ) {
      return undefined
    }
    let normalizedArtifact = artifact
    if (artifact.origin === 'uploaded_asset' && this.dependencies.normalizeUploadedArtifact) {
      const metadataAssetId = artifact.metadata.assetId
      const assetId = typeof metadataAssetId === 'string' && metadataAssetId.trim() ? metadataAssetId : undefined
      const asset =
        assetId && this.dependencies.getAsset
          ? await this.dependencies.getAsset(assetId).catch(() => undefined)
          : undefined
      normalizedArtifact = (await this.dependencies.normalizeUploadedArtifact(artifact, asset)).artifact
    }
    if (normalizedArtifact.availability !== 'available' || !resolvable(normalizedArtifact)) return undefined
    if (verifyOriginal) {
      if (!(await verifyOriginal(normalizedArtifact, run))) return undefined
      const current = await this.dependencies.queries.getSelection(workflow.id, nodeId)
      if (current?.availability !== 'available' || current.revision !== selection.revision ||
        current.runId !== selection.runId || current.artifactId !== selection.artifactId) return undefined
    }
    return compilerArtifact(normalizedArtifact)
  }

  resolveSourceNode(workflow: WorkflowDocument, nodeId: string): CanvasGenerationNode | undefined {
    return generationNode(workflow, nodeId)
  }
}
