import { canReplaceWorkflowNodeMaterial } from '@hoodmagic/video-core'

import type { GenerationArtifact, GenerationRun, GenerationSelection } from '@hoodmagic/generation-core'
import type {
  AssetItem,
  CanvasCommandEnvelope,
  WorkflowDocument,
  WorkflowEmbeddedAsset,
  WorkflowNode,
  WorkflowNodeRun,
} from '@hoodmagic/video-core'
import { StaleWorkflowRevisionError } from '../../../workflows/workflowRepositoryErrors'
import type { AudioAssetAdoptionMaterializer } from '../audio/AudioAssetAdoptionMaterializer'
import type { GenerationRuntimeHost } from '../GenerationRuntimeHost'
import type { CanvasAssetDetachmentResult, DetachCanvasAssetCommand } from './CanvasAssetDetachment'
import { detachCanvasAsset } from './CanvasAssetDetachment'
import { CanvasAssetIntegrityError } from './CanvasAssetIntegrityError'
import type { CanvasAssetIntegrityResolver } from './CanvasAssetIntegrityResolver'
import { type CanvasAssetVerifiedFactsStore, isVerifiedCanvasContentHash } from './CanvasAssetVerifiedFacts'
import { uploadedAssetArtifactMetadataFor } from './CanvasUploadedAssetArtifactMetadata'

export type BindAndAdoptCanvasAssetCommand = Readonly<{
  commandId: string
  workflowId: string
  nodeId: string
  expectedWorkflowRevision: number
  assetId: string
  expectedExistingAssetId?: string
}>

export type CanvasAssetAdoptionResult = Readonly<{
  workflow: WorkflowDocument
  run: GenerationRun
  artifact: GenerationArtifact
  selection: GenerationSelection
  adoptedCandidateIsActive: boolean
}>

export type { CanvasAssetDetachmentResult, DetachCanvasAssetCommand } from './CanvasAssetDetachment'

export type CanvasAssetBindingErrorCode =
  | 'asset_not_found'
  | 'asset_type_mismatch'
  | 'asset_content_unreadable'
  | 'asset_identity_invalid'
  | 'asset_identity_unavailable'
  | 'asset_metadata_unavailable'
  | 'workflow_revision_conflict'
  | 'selection_revision_conflict'
  | 'node_not_found'
  | 'asset_binding_conflict'
  | 'asset_not_bound'
  | 'asset_detach_failed'

export class CanvasAssetBindingError extends Error {
  constructor(readonly code: CanvasAssetBindingErrorCode) {
    super(code)
    this.name = 'CanvasAssetBindingError'
  }
}

type AssetMutationPort = Readonly<{
  getAsset: (assetId: string) => Promise<AssetItem>
}> &
  CanvasAssetVerifiedFactsStore

export type CanvasAssetAdoptionWorkflowPort = Readonly<{
  getWorkflow: (workflowId: string) => Promise<WorkflowDocument>
  applyCanvasCommand: (
    command: CanvasCommandEnvelope,
    publication?: Readonly<{ notify: boolean; preparePublication?: () => Promise<void> }>,
  ) => Promise<Readonly<{ workflow: WorkflowDocument; duplicate: boolean }>>
  listRuns?: (workflowId: string) => Promise<readonly WorkflowNodeRun[]>
}>

export type CanvasAssetAdoptionPort = Readonly<{
  assets: AssetMutationPort
  assetIntegrityResolver: Pick<CanvasAssetIntegrityResolver, 'resolveAndPersist'>
  audioAssetAdoptionMaterializer?: AudioAssetAdoptionMaterializer
  generationHost: GenerationRuntimeHost
  workflows: CanvasAssetAdoptionWorkflowPort
}>

type AdoptableMediaKind = 'image' | 'video' | 'audio'

const assetMediaKind = (asset: AssetItem): AdoptableMediaKind =>
  asset.assetType === 'Image' ? 'image' : asset.assetType === 'Video' ? 'video' : 'audio'

const nodeMediaKind = (node: WorkflowNode | undefined): AdoptableMediaKind | undefined =>
  node?.type === 'image_generation'
    ? 'image'
    : node?.type === 'video_generation'
      ? 'video'
      : node?.type === 'audio_generation'
        ? 'audio'
        : undefined

type ReferenceAssetNode = Extract<WorkflowNode, { type: 'image_asset' | 'video_asset' | 'audio_asset' }>
const isReferenceAssetNode = (node: WorkflowNode | undefined): node is ReferenceAssetNode =>
  node?.type === 'image_asset' || node?.type === 'video_asset' || node?.type === 'audio_asset'

const sourceAssetId = (node: WorkflowNode | undefined): string | undefined => {
  if (node?.type === 'image_generation' || node?.type === 'video_generation' || node?.type === 'audio_generation') {
    return node.data.sourceAsset?.assetId
  }
  return undefined
}

const typed = (code: CanvasAssetBindingErrorCode): CanvasAssetBindingError => new CanvasAssetBindingError(code)

const embeddedAsset = (asset: AssetItem, assetUrl = asset.assetUrl): WorkflowEmbeddedAsset =>
  Object.freeze({
    assetId: asset.id,
    assetUrl,
    name: asset.name,
    status: asset.status,
    ...(asset.width ?? asset.videoInputMediaFacts?.width ? { width: (asset.width ?? asset.videoInputMediaFacts?.width)! } : {}),
    ...(asset.height ?? asset.videoInputMediaFacts?.height ? { height: (asset.height ?? asset.videoInputMediaFacts?.height)! } : {}),
    namespace: 'hoodmagic',
  })

const replaceSourceAsset = (node: WorkflowNode, asset: AssetItem, assetUrl?: string): WorkflowNode => {
  const sourceAsset = embeddedAsset(asset, assetUrl)
  if (node.type === 'image_generation') {
    const {
      selectedRunId: _runId,
      selectedOutputId: _outputId,
      selection: _selection,
      stale: _stale,
      ...data
    } = node.data
    return { ...node, data: { ...data, sourceAsset } }
  }
  if (node.type === 'video_generation') {
    const { selectedRunId: _runId, selection: _selection, stale: _stale, ...data } = node.data
    return { ...node, data: { ...data, generationMode: 'reference', sourceAsset } }
  }
  if (node.type === 'audio_generation') {
    const { outputAssetId: _outputAssetId, outputUrl: _outputUrl, ...data } = node.data
    return { ...node, data: { ...data, sourceAsset } }
  }
  throw typed('node_not_found')
}

const adoptionLocatorFor = (
  asset: AssetItem,
): Extract<GenerationArtifact['locator'], { kind: 'controlled_local' | 'remote_reference' }> => {
  const locator = asset.assetUrl?.trim()
  if (!locator) throw typed('asset_identity_invalid')
  if (asset.sourceType === 'local_file') return Object.freeze({ kind: 'controlled_local' as const, url: locator })
  try {
    const parsed = new URL(locator)
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash) {
      throw typed('asset_identity_invalid')
    }
  } catch (error) {
    if (error instanceof CanvasAssetBindingError) throw error
    throw typed('asset_identity_invalid')
  }
  return Object.freeze({ kind: 'remote_reference' as const, url: locator })
}

const adoptionLocatorForBoundAsset = async (
  asset: AssetItem,
  audioAssetAdoptionMaterializer: AudioAssetAdoptionMaterializer | undefined,
): Promise<Extract<GenerationArtifact['locator'], { kind: 'controlled_local' | 'remote_reference' }>> => {
  if (asset.assetType !== 'Audio' || asset.sourceType !== 'remote') return adoptionLocatorFor(asset)
  if (!audioAssetAdoptionMaterializer) throw typed('asset_content_unreadable')
  try {
    const materialized = await audioAssetAdoptionMaterializer.materialize(asset)
    return Object.freeze({ kind: 'controlled_local' as const, url: materialized.url })
  } catch {
    throw typed('asset_content_unreadable')
  }
}

const embeddedAudioAssetUrl = (asset: AssetItem): string => `hoodmagic-media://asset/${encodeURIComponent(asset.id)}`

const bindingFingerprint = (kind: 'reference' | 'adoption', command: BindAndAdoptCanvasAssetCommand): string =>
  JSON.stringify([kind, command.workflowId, command.nodeId, command.assetId, command.expectedWorkflowRevision, command.expectedExistingAssetId])

const unknownBindingOutcome = (cause?: unknown) => Object.assign(
  new Error('Canvas asset binding receipt could not be verified. Read the existing node and selection before taking another action.', { cause }),
  { code: 'canvas_asset_binding_outcome_unknown' },
)

const detachmentFingerprint = (command: DetachCanvasAssetCommand): string =>
  `canvas-detach-asset:${command.workflowId}:${command.nodeId}:${command.expectedAssetId}:${command.expectedWorkflowRevision}`

const isMatchingBinding = (workflow: WorkflowDocument, command: BindAndAdoptCanvasAssetCommand): boolean => {
  const node = workflow.nodes.find((candidate) => candidate.id === command.nodeId)
  return workflow.id === command.workflowId && workflow.revision === command.expectedWorkflowRevision + 1 &&
    nodeMediaKind(node) !== undefined && sourceAssetId(node) === command.assetId
}

/**
 * Main-owned Canvas binding use case. Renderer contributes only identities.
 * A successful result is published only after sourceAsset and the durable
 * uploaded_asset Run/Artifact/Selection agree. Failure to observe a receipt
 * after the graph write is ambiguous; never roll back a possibly committed adoption.
 */
export class CanvasAssetAdoptionService {
  private readonly claims = new Map<string, string>()
  private readonly inFlight = new Map<string, Promise<CanvasAssetAdoptionResult>>()
  private readonly completed = new Map<string, CanvasAssetAdoptionResult>()
  private readonly referenceInFlight = new Map<string, Promise<Readonly<{ workflow: WorkflowDocument }>>>()
  private readonly completedReferences = new Map<string, Readonly<{ workflow: WorkflowDocument }>>()
  private readonly detachmentInFlight = new Map<string, Promise<CanvasAssetDetachmentResult>>()
  private readonly completedDetachments = new Map<string, CanvasAssetDetachmentResult>()

  constructor(private readonly dependencies: CanvasAssetAdoptionPort) {}

  /** UI binding shares identity admission; reference inputs are not generated outputs. */
  async bindAsset(command: BindAndAdoptCanvasAssetCommand): Promise<Readonly<{ workflow: WorkflowDocument }>> {
    const fingerprint = bindingFingerprint('reference', command)
    const assertClaim = (): void => {
      const previous = this.claims.get(command.commandId)
      if (previous && previous !== fingerprint) throw typed('asset_binding_conflict')
    }
    assertClaim()
    const completed = this.completedReferences.get(command.commandId)
    if (completed) return completed
    const pending = this.referenceInFlight.get(command.commandId)
    if (pending) return pending
    const workflow = await this.dependencies.workflows.getWorkflow(command.workflowId).catch(() => {
      throw typed('node_not_found')
    })
    const node = workflow.nodes.find((candidate) => candidate.id === command.nodeId)
    if (!node || (!isReferenceAssetNode(node) && !nodeMediaKind(node))) throw typed('node_not_found')
    await this.assertReplaceable(command, node)
    // Recheck after the read: another request may have claimed this command meanwhile.
    assertClaim()
    const existing = this.referenceInFlight.get(command.commandId)
    if (existing) return existing
    const settled = this.completedReferences.get(command.commandId)
    if (settled) return settled
    this.claims.set(command.commandId, fingerprint)
    const operation = this.bindReferenceAsset(command, workflow, node)
      .then((result) => {
        this.completedReferences.set(command.commandId, result)
        return result
      })
      .finally(() => this.referenceInFlight.delete(command.commandId))
    this.referenceInFlight.set(command.commandId, operation)
    return operation
  }

  bindAndAdopt(command: BindAndAdoptCanvasAssetCommand): Promise<CanvasAssetAdoptionResult> {
    const fingerprint = bindingFingerprint('adoption', command)
    const previous = this.claims.get(command.commandId)
    if (previous && previous !== fingerprint) return Promise.reject(typed('asset_binding_conflict'))
    const completed = this.completed.get(command.commandId)
    if (completed) return Promise.resolve(completed)
    const existing = this.inFlight.get(command.commandId)
    if (existing) return existing
    this.claims.set(command.commandId, fingerprint)
    const operation = this.bindAndAdoptInternal(command)
      .then((result) => {
        this.completed.set(command.commandId, result)
        return result
      })
      .finally(() => this.inFlight.delete(command.commandId))
    this.inFlight.set(command.commandId, operation)
    return operation
  }

  detach(command: DetachCanvasAssetCommand): Promise<CanvasAssetDetachmentResult> {
    const fingerprint = detachmentFingerprint(command)
    const previous = this.claims.get(command.commandId)
    if (previous && previous !== fingerprint) return Promise.reject(typed('asset_binding_conflict'))
    const completed = this.completedDetachments.get(command.commandId)
    if (completed) return Promise.resolve(completed)
    const existing = this.detachmentInFlight.get(command.commandId)
    if (existing) return existing
    this.claims.set(command.commandId, fingerprint)
    const operation = this.detachInternal(command)
      .then((result) => {
        this.completedDetachments.set(command.commandId, result)
        return result
      })
      .finally(() => this.detachmentInFlight.delete(command.commandId))
    this.detachmentInFlight.set(command.commandId, operation)
    return operation
  }

  private async bindAndAdoptInternal(command: BindAndAdoptCanvasAssetCommand): Promise<CanvasAssetAdoptionResult> {
    let workflow: WorkflowDocument
    try {
      workflow = await this.dependencies.workflows.getWorkflow(command.workflowId)
    } catch {
      throw typed('node_not_found')
    }
    if (workflow.revision !== command.expectedWorkflowRevision) throw typed('workflow_revision_conflict')
    const currentNode = workflow.nodes.find((candidate) => candidate.id === command.nodeId)
    const mediaKind = nodeMediaKind(currentNode)
    if (!currentNode || !mediaKind) throw typed('node_not_found')
    await this.assertReplaceable(command, currentNode)
    const existingAssetId = sourceAssetId(currentNode)
    if (command.expectedExistingAssetId !== undefined && existingAssetId !== command.expectedExistingAssetId) {
      throw typed('asset_binding_conflict')
    }

    const asset = await this.resolveBindingAsset(command, mediaKind)
    const locator = await adoptionLocatorForBoundAsset(asset, this.dependencies.audioAssetAdoptionMaterializer)
    const metadata = (() => {
      try {
        return uploadedAssetArtifactMetadataFor(asset, asset.contentHash)
      } catch {
        throw typed('asset_metadata_unavailable')
      }
    })()

    await this.verifyCommitTarget(command)
    const sourceNode = replaceSourceAsset(
      currentNode,
      asset,
      asset.assetType === 'Audio' && asset.sourceType === 'remote' ? embeddedAudioAssetUrl(asset) : undefined,
    )
    let boundWorkflow: WorkflowDocument
    try {
      const persisted = await this.dependencies.workflows.applyCanvasCommand({
        commandId: command.commandId,
        workflowId: command.workflowId,
        expectedGraphRevision: command.expectedWorkflowRevision,
        operations: [{ type: 'replace_nodes', nodes: [sourceNode] }],
      }, { notify: true, preparePublication: () => this.assertReplaceable(command, currentNode) })
      boundWorkflow = persisted.workflow
      if (persisted.duplicate || !isMatchingBinding(boundWorkflow, command)) throw unknownBindingOutcome()
    } catch (error) {
      if (error instanceof StaleWorkflowRevisionError) throw typed('workflow_revision_conflict')
      if (error instanceof CanvasAssetBindingError) throw error
      throw unknownBindingOutcome(error)
    }

    const contentIdentity = `sha256:${asset.contentHash}`
    let adoption: Pick<CanvasAssetAdoptionResult, 'run' | 'artifact' | 'selection'>
    try {
      adoption = await this.dependencies.generationHost.adoptCanvasAsset({
        commandId: command.commandId,
        workflowId: command.workflowId,
        nodeId: command.nodeId,
        expectedWorkflowRevision: boundWorkflow.revision,
        assetId: asset.id,
        mediaKind,
        contentIdentity,
        locator,
        metadata,
      })
    } catch (error) {
      // The host notifies listeners after committing the run, artifact and selection.
      throw unknownBindingOutcome(error)
    }
    const { run, artifact, selection } = adoption ?? {}
    const ownsTarget = (value: { workflowId: string; nodeId: string }) =>
      value.workflowId === command.workflowId && value.nodeId === command.nodeId
    if (!run || !artifact || !selection || !ownsTarget(run) || !ownsTarget(artifact) || !ownsTarget(selection) ||
      !run.id || !selection.id || run.commandId !== command.commandId || run.expectedNodeRevision !== boundWorkflow.revision ||
      run.purpose !== 'asset_adoption' || run.status !== 'succeeded' || run.mediaKind !== mediaKind ||
      run.inputSnapshot?.assetId !== asset.id || run.inputSnapshot?.contentIdentity !== contentIdentity ||
      !artifact.id || !run.artifactIds?.includes(artifact.id) || artifact.runId !== run.id || artifact.mediaKind !== mediaKind ||
      artifact.role !== 'uploaded_asset' || artifact.origin !== 'uploaded_asset' || artifact.availability !== 'available' ||
      artifact.contentIdentity !== contentIdentity || artifact.metadata?.assetId !== asset.id || artifact.metadata?.contentHash !== asset.contentHash) {
      throw unknownBindingOutcome()
    }
    // Existing pins and missing selections are deliberately preserved by the native reducer.
    const adoptedCandidateIsActive = selection.availability === 'available' &&
      selection.runId === run.id && selection.artifactId === artifact.id
    return Object.freeze({ workflow: boundWorkflow, run, artifact, selection, adoptedCandidateIsActive })
  }

  private async bindReferenceAsset(
    command: BindAndAdoptCanvasAssetCommand,
    workflow: WorkflowDocument,
    node: WorkflowNode,
  ): Promise<Readonly<{ workflow: WorkflowDocument }>> {
    if (workflow.revision !== command.expectedWorkflowRevision) throw typed('workflow_revision_conflict')
    if (command.expectedExistingAssetId !== undefined && (isReferenceAssetNode(node) ? node.data.assetId : sourceAssetId(node)) !== command.expectedExistingAssetId) {
      throw typed('asset_binding_conflict')
    }
    const mediaKind = node.type === 'image_asset' ? 'image' : node.type === 'video_asset' ? 'video' : node.type === 'audio_asset' ? 'audio' : nodeMediaKind(node)!
    const asset = await this.resolveBindingAsset(command, mediaKind)
    await this.verifyCommitTarget(command)
    // Only Main-resolved identity/display fields enter the saved reference node.
    // No uploaded_asset Run/Artifact/Selection is created for an input node.
    const replacement: ReferenceAssetNode = {
      id: node.id, position: node.position, ...(node.groupId ? { groupId: node.groupId } : {}),
      type: mediaKind === 'image' ? 'image_asset' : mediaKind === 'video' ? 'video_asset' : 'audio_asset',
      data: { ...embeddedAsset(asset), name: isReferenceAssetNode(node) ? (node.data.placeholder ? asset.name : node.data.name) : ('label' in node.data ? node.data.label : asset.name) },
      ...(isReferenceAssetNode(node) ? (node.materialOrigin ? { materialOrigin: node.materialOrigin } : {}) : { materialOrigin: { node: structuredClone(node) as Extract<WorkflowNode, {type: 'image_generation'|'video_generation'|'audio_generation'}>, incomingEdges: structuredClone(workflow.edges.filter(edge => edge.targetNodeId === node.id)) } }),
    }
    try {
      const persisted = await this.dependencies.workflows.applyCanvasCommand({
        commandId: command.commandId,
        workflowId: command.workflowId,
        expectedGraphRevision: command.expectedWorkflowRevision,
        operations: [
          { type: 'replace_nodes', nodes: [replacement] },
          ...workflow.edges.some(edge => edge.targetNodeId === node.id)
            ? [{ type: 'disconnect_edges' as const, edgeIds: workflow.edges.filter(edge => edge.targetNodeId === node.id).map(edge => edge.id) }]
            : [],
        ],
      }, { notify: true, preparePublication: () => this.assertReplaceable(command, node) })
      const accepted = persisted.workflow.nodes.find((candidate) => candidate.id === command.nodeId)
      if (persisted.duplicate || persisted.workflow.id !== command.workflowId || persisted.workflow.revision !== command.expectedWorkflowRevision + 1 ||
        !isReferenceAssetNode(accepted) || accepted.type !== replacement.type || accepted.data.assetId !== command.assetId) {
        throw unknownBindingOutcome()
      }
      return Object.freeze({ workflow: persisted.workflow })
    } catch (error) {
      if (error instanceof StaleWorkflowRevisionError) throw typed('workflow_revision_conflict')
      if (error instanceof CanvasAssetBindingError) throw error
      throw unknownBindingOutcome(error)
    }
  }

  private async verifyCommitTarget(command: BindAndAdoptCanvasAssetCommand): Promise<void> {
    const current = await this.dependencies.workflows.getWorkflow(command.workflowId)
    if (current.revision !== command.expectedWorkflowRevision) throw typed('workflow_revision_conflict')
    const node = current.nodes.find(candidate => candidate.id === command.nodeId)
    if (!node) throw typed('node_not_found')
    await this.assertReplaceable(command, node)
  }

  private async assertReplaceable(command: BindAndAdoptCanvasAssetCommand, node: WorkflowNode): Promise<void> {
    if (!canReplaceWorkflowNodeMaterial(node)) throw typed('asset_binding_conflict')
    if (isReferenceAssetNode(node)) return
    const legacy = await this.dependencies.workflows.listRuns?.(command.workflowId)
    if (!canReplaceWorkflowNodeMaterial(node, { runs: legacy?.filter(run => run.nodeId === node.id) }))
      throw typed('asset_binding_conflict')
    const queries = this.dependencies.generationHost.queries
    let page = await queries?.listNodeRuns?.(command.workflowId, command.nodeId)
    while (page) {
      if (
        !canReplaceWorkflowNodeMaterial(node, { runs: page.items }) ||
        page.items.some(run => !['succeeded', 'failed', 'cancelled', 'interrupted', 'expired'].includes(run.status))
      ) throw typed('asset_binding_conflict')
      if (!page.nextCursor) break
      page = await queries.listNodeRuns(command.workflowId, command.nodeId, page.nextCursor)
    }
  }

  private async resolveBindingAsset(
    command: BindAndAdoptCanvasAssetCommand,
    mediaKind: AdoptableMediaKind,
  ): Promise<AssetItem & { contentHash: string }> {
    let asset: AssetItem
    try {
      asset = await this.dependencies.assets.getAsset(command.assetId)
    } catch {
      throw typed('asset_not_found')
    }
    if (asset.id !== command.assetId || asset.status !== 'Active') throw typed('asset_not_found')
    if (assetMediaKind(asset) !== mediaKind) throw typed('asset_type_mismatch')

    try {
      const resolved = await this.dependencies.assetIntegrityResolver.resolveAndPersist(asset)
      if (
        (isVerifiedCanvasContentHash(asset.contentHash) && asset.contentHash !== resolved.contentHash) ||
        resolved.id !== asset.id
      ) {
        throw typed('asset_identity_invalid')
      }
      asset = resolved
    } catch (error) {
      if (error instanceof CanvasAssetBindingError) throw error
      if (error instanceof CanvasAssetIntegrityError) throw typed(error.code)
      throw typed('asset_identity_unavailable')
    }
    if (
      asset.id !== command.assetId ||
      asset.status !== 'Active' ||
      assetMediaKind(asset) !== mediaKind ||
      !isVerifiedCanvasContentHash(asset.contentHash)
    ) {
      throw typed('asset_identity_invalid')
    }
    return asset as AssetItem & { contentHash: string }
  }

  private detachInternal(command: DetachCanvasAssetCommand): Promise<CanvasAssetDetachmentResult> {
    return detachCanvasAsset(this.dependencies, command, typed)
  }
}

/** Builds the trusted Main adapter; Renderer locators and preview fallbacks never enter this path. */
export const createMainCanvasAssetAdoptionPort = (dependencies: CanvasAssetAdoptionPort): CanvasAssetAdoptionPort =>
  Object.freeze(dependencies)

/** Shared Main-only factory for both IPC binding and creation-time adoption. */
export const createMainCanvasAssetAdoptionService = (
  dependencies: CanvasAssetAdoptionPort,
): CanvasAssetAdoptionService => new CanvasAssetAdoptionService(createMainCanvasAssetAdoptionPort(dependencies))
