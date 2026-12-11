import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { GenerationArtifact, GenerationSelection } from '@hoodmagic/generation-core'
import type { VideoToolData } from '@hoodmagic/storage'
import type { AssetItem, CanvasCommandEnvelope, CanvasCommandResult, WorkflowDocument, WorkflowEdge, WorkflowImportedResultRef, WorkflowImportedSelection, WorkflowNode } from '@hoodmagic/video-core'
import type { ImportedResultOutput, ImportedResultPreview, ImportedResultSnapshot, ImportedResultSummary } from '../../../shared/workbench/importedResults'
import { libraryIdentity, libraryRecord, libraryRevision, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import { ManagedContentStore, managedContentUrl, MAX_WORKBENCH_TEXT_BYTES } from '../library/ManagedContentStore'
import type { WorkbenchStorePort } from '../WorkbenchStoreContracts'
import { workflowExecutionInputEdges } from '@hoodmagic/video-core'

export type ImportedCanvasResultDependencies = Readonly<{
  store: WorkbenchStorePort; managed: ManagedContentStore
  readData(): Promise<VideoToolData>
  getWorkflow(workflowId: string): Promise<WorkflowDocument>
  getProjection(workflowId: string): Promise<{ selections: readonly GenerationSelection[]; artifacts: readonly GenerationArtifact[] }>
  applyCommand(command: CanvasCommandEnvelope): Promise<CanvasCommandResult>
}>
type ResolvedImportedOutput = Readonly<{ snapshot: ImportedResultSnapshot; output: ImportedResultOutput; text?: string; asset?: AssetItem; filePath: string }>
const missing = (code: string, message: string): never => { throw new WorkbenchInputError(code, message) }
const isGeneration = (node: WorkflowNode): boolean => ['text_generation', 'image_generation', 'video_generation', 'audio_generation'].includes(node.type)
const proxyId = (edgeId: string, reference: WorkflowImportedResultRef) => `imported-input-${createHash('sha256').update(JSON.stringify([edgeId, reference])).digest('hex').slice(0, 40)}`

/** Historical content is exposed only after both its SQL publication and live workspace ownership exist. */
export class ImportedCanvasResultService {
  constructor(private readonly dependencies: ImportedCanvasResultDependencies) {}

  async list(workflowId: string): Promise<readonly ImportedResultSummary[]> {
    await this.ownedWorkflow(libraryIdentity(workflowId))
    const snapshots = await this.snapshots(workflowId)
    return snapshots.map(({ outputs, ...snapshot }) => ({ ...snapshot, outputs: outputs.map(({ content: _content, ...output }) => output) }))
  }
  async preview(workflowId: string, reference: WorkflowImportedResultRef): Promise<ImportedResultPreview> {
    const workflow = await this.ownedWorkflow(libraryIdentity(workflowId))
    const { snapshot, output } = await this.output(workflow, reference)
    const base = { reference: { snapshotId: snapshot.id, outputId: output.id }, name: output.name, mediaKind: output.mediaKind, sourceLabel: snapshot.sourceSummary.label }
    if (output.content.kind === 'missing') return { ...base, availability: 'missing' }
    try {
      const resolved = await this.resolveOutput(workflow, reference, false)
      const content = output.content
      return { ...base, availability: 'available', mimeType: content.mimeType, sizeBytes: content.sizeBytes,
        ...(content.width === undefined ? {} : { width: content.width }), ...(content.height === undefined ? {} : { height: content.height }), ...(content.durationMs === undefined ? {} : { durationMs: content.durationMs }),
        ...(resolved.text === undefined ? { mediaUrl: managedContentUrl(content.contentId) } : { text: resolved.text }),
      }
    } catch (error) {
      if (error instanceof WorkbenchInputError || (error as NodeJS.ErrnoException)?.code === 'ENOENT') return { ...base, availability: 'missing' }
      throw error
    }
  }
  async select(input: { operationId: string; workflowId: string; nodeId: string; expectedRevision: number; selection: WorkflowImportedSelection | null }): Promise<WorkflowDocument> {
    if (!libraryRecord(input)) return missing('invalid_imported_selection', 'Choose an imported output or the current generation output.')
    const workflow = await this.ownedWorkflow(libraryIdentity(input.workflowId)), nodeId = libraryIdentity(input.nodeId)
    const node = workflow.nodes.find((item) => item.id === nodeId)
    if (!node || !isGeneration(node)) return missing('imported_selection_target_missing', 'The originating generation node no longer exists.')
    const expectedRevision = libraryRevision(input.expectedRevision)
    const commandId = libraryIdentity(input.operationId)
    let selection: WorkflowImportedSelection | undefined
    if (input.selection !== null) {
      if (!libraryRecord(input.selection) || !['fallback', 'pinned'].includes(String(input.selection.mode)) || Object.keys(input.selection).some((key) => !['snapshotId', 'outputId', 'mode'].includes(key))) return missing('invalid_imported_selection', 'The imported selection is invalid.')
      const { snapshot, output } = await this.output(workflow, input.selection)
      if (snapshot.sourceNodeId !== node.id || output.mediaKind !== node.type.replace('_generation', '')) return missing('imported_selection_owner_mismatch', 'Select an imported output belonging to this generation node.')
      selection = { snapshotId: snapshot.id, outputId: output.id, mode: input.selection.mode }
    }
    const { importedSelection: _previous, ...base } = node as WorkflowNode & { importedSelection?: WorkflowImportedSelection }
    const replacement = { ...base, ...(selection ? { importedSelection: selection } : {}) } as WorkflowNode
    return (await this.dependencies.applyCommand({ commandId, workflowId: workflow.id, expectedGraphRevision: expectedRevision, operations: [{ type: 'replace_nodes', nodes: [replacement] }] })).workflow
  }

  /**
   * Compiles a read-only input projection. The persisted generation nodes, editing
   * instructions, source selection and history are never replaced by this graph.
   */
  async executionWorkflow(workflow: WorkflowDocument, targetNodeId?: string): Promise<WorkflowDocument> {
    if (!workflow.nodes.some((node) => node.type === 'imported_result' || ('importedSelection' in node && node.importedSelection) || (node.type === 'video_generation' && node.data.frameInputs?.slots.some(slot => slot.source.kind === 'imported'))) && !workflow.edges.some((edge) => edge.binding?.mode === 'imported')) return workflow
    await this.assertOwner(workflow)
    if (targetNodeId !== undefined && !workflow.nodes.some((node) => node.id === targetNodeId && isGeneration(node))) return missing('generation_node_missing', 'The generation target no longer exists.')
    const projection = await this.dependencies.getProjection(workflow.id)
    const hasNativeSelection = (nodeId: string): boolean => {
      const selected = projection.selections.find((selection) => selection.nodeId === nodeId)
      // An explicit but missing local selection must remain missing, not silently use older history.
      return Boolean(selected?.artifactId)
    }
    const nodes = [...workflow.nodes], replacements = new Map<string, WorkflowEdge>()
    const cache = new Map<string, Promise<ResolvedImportedOutput>>()
    for (const edge of targetNodeId === undefined ? workflow.edges : workflowExecutionInputEdges(workflow, targetNodeId)) {
      if (targetNodeId !== undefined && edge.targetNodeId !== targetNodeId) continue
      const source = workflow.nodes.find((node) => node.id === edge.sourceNodeId)
      if (!source) continue
      const selected = 'importedSelection' in source ? source.importedSelection : undefined
      const reference: WorkflowImportedResultRef | undefined = edge.binding?.mode === 'imported'
        ? { snapshotId: edge.binding.snapshotId, outputId: edge.binding.outputId }
        : source.type === 'imported_result' ? source.data.reference
          : edge.binding?.mode !== 'pinned' && selected && (selected.mode === 'pinned' || !hasNativeSelection(source.id)) ? selected : undefined
      if (!reference) continue
      const key = JSON.stringify([reference.snapshotId, reference.outputId])
      let promise = cache.get(key)
      if (!promise) { promise = this.resolveOutput(workflow, reference, true); cache.set(key, promise) }
      const resolved = await promise
      if (source.type !== 'imported_result' && resolved.snapshot.sourceNodeId !== source.id) return missing('imported_input_owner_mismatch', 'An imported edge must retain its actual originating generation node.')
      if (source.type === 'imported_result' && (source.data.reference.snapshotId !== resolved.snapshot.id || source.data.reference.outputId !== resolved.output.id)) return missing('imported_input_owner_mismatch', 'The imported result node and its edge refer to different historical outputs.')
      if (edge.sourceHandle !== resolved.output.mediaKind) return missing('imported_input_kind_mismatch', 'The imported output kind does not match the connected input.')
      const id = proxyId(edge.id, reference)
      if (nodes.some((node) => node.id === id)) return missing('imported_input_identity_conflict', 'The generated input projection conflicts with an existing Canvas node.')
      const position = { ...source.position }
      let projected: WorkflowNode
      if (resolved.output.mediaKind === 'text') projected = { id, type: 'prompt', position, data: { label: resolved.output.name, text: resolved.text! } }
      else {
        const asset = resolved.asset!
        projected = { id, type: `${resolved.output.mediaKind}_asset`, position, data: { assetId: asset.id, assetUrl: asset.assetUrl, name: asset.name, status: asset.status, namespace: 'public' } } as WorkflowNode
      }
      nodes.push(projected)
      const { binding: _binding, ...base } = edge
      replacements.set(edge.id, { ...base, sourceNodeId: id })
    }
    if (!replacements.size) return workflow
    return { ...workflow, nodes: nodes.map(node => {
      if (node.type !== 'video_generation' || !node.data.frameInputs || (targetNodeId !== undefined && node.id !== targetNodeId)) return node
      return { ...node, data: { ...node.data, frameInputs: { ...node.data.frameInputs, slots: node.data.frameInputs.slots.map(slot => {
        const edge = replacements.get(slot.edgeId)
        const proxy = edge && nodes.find(node => node.id === edge.sourceNodeId)
        return edge && proxy?.type === 'image_asset' ? { ...slot, sourceNodeId: proxy.id, source: { kind: 'asset' as const, assetId: proxy.data.assetId } } : slot
      }) } } }
    }), edges: workflow.edges.map((edge) => replacements.get(edge.id) ?? edge) }
  }
  async frameIdentity(workflow: WorkflowDocument, reference: WorkflowImportedResultRef, sourceNodeId: string, mediaKind: 'image' | 'video' | 'audio' | 'text' = 'image', includePrepared = false): Promise<string | undefined> {
    await this.assertOwner(workflow)
    const resolved = await this.resolveOutput(workflow, reference, false, includePrepared)
    const node = workflow.nodes.find(node => node.id === sourceNodeId)
    if (resolved.output.mediaKind !== mediaKind || resolved.output.content.kind !== 'managed' ||
        (node?.type === `${mediaKind}_generation` || node?.type === `${mediaKind}_asset` ? resolved.snapshot.sourceNodeId !== sourceNodeId :
          node?.type !== 'imported_result' || node.data.reference.snapshotId !== reference.snapshotId || node.data.reference.outputId !== reference.outputId)) return undefined
    return `sha256:${resolved.output.content.sha256}`
  }

  async original(workflowId: string, reference: WorkflowImportedResultRef): Promise<ResolvedImportedOutput> {
    return this.resolveOutput(await this.ownedWorkflow(workflowId), reference, false)
  }
  /** Main's locked graph candidate retains ordinary publication visibility. */
  async originalFromWorkflow(workflow: WorkflowDocument, reference: WorkflowImportedResultRef, includePrepared = false): Promise<ResolvedImportedOutput> {
    await this.assertOwner(workflow)
    return this.resolveOutput(workflow, reference, false, includePrepared)
  }
  /** Only a trusted Main graph publication passes its already verified candidate. */
  async preparedOriginal(workflow: WorkflowDocument, reference: WorkflowImportedResultRef): Promise<ResolvedImportedOutput> {
    return this.originalFromWorkflow(workflow, reference, true)
  }
  private async resolveOutput(workflow: WorkflowDocument, reference: WorkflowImportedResultRef, requireAsset: boolean, includePrepared = false): Promise<ResolvedImportedOutput> {
    const { snapshot, output } = await this.output(workflow, reference, includePrepared)
    if (output.content.kind === 'missing') return missing('imported_content_missing', `The imported original is unavailable: ${output.content.label}`)
    const expected = output.content, resolved = await this.dependencies.managed.resolve(expected.contentId)
    if (resolved.content.sha256 !== expected.sha256 || resolved.content.mimeType !== expected.mimeType || resolved.content.sizeBytes !== expected.sizeBytes || resolved.content.contentKind !== output.mediaKind) return missing('imported_content_mismatch', 'The imported original no longer matches its verified identity.')
    if (output.mediaKind === 'text') {
      if (resolved.content.sizeBytes > MAX_WORKBENCH_TEXT_BYTES) return missing('imported_text_limit', 'The imported text exceeds the supported display/input size.')
      const bytes = await readFile(resolved.filePath), text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
      if (bytes.length !== expected.sizeBytes || createHash('sha256').update(bytes).digest('hex') !== expected.sha256 || text.includes('\u0000')) return missing('imported_content_mismatch', 'The imported text failed its final identity check.')
      return { snapshot, output, text, filePath: resolved.filePath }
    }
    const asset = expected.assetId ? (await this.dependencies.readData()).assetCache.items.find((item) => item.id === expected.assetId) : undefined
    if (requireAsset && (!asset || !asset.localFilePath || asset.status !== 'Active' || asset.assetType.toLowerCase() !== output.mediaKind || asset.contentHash !== expected.sha256 || asset.sizeBytes !== expected.sizeBytes)) return missing('imported_input_unavailable', 'The imported original is not available as a verified generation reference.')
    return { snapshot, output, filePath: resolved.filePath, ...(asset ? { asset } : {}) }
  }
  private async output(workflow: WorkflowDocument, reference: WorkflowImportedResultRef, includePrepared = false): Promise<{ snapshot: ImportedResultSnapshot; output: ImportedResultOutput }> {
    if (!libraryRecord(reference)) return missing('invalid_imported_reference', 'Select a valid imported result.')
    const snapshot = await this.dependencies.store.workbench({ type: 'getImportedSnapshot', input: { snapshotId: libraryIdentity(reference.snapshotId), workflowId: workflow.id, ...(includePrepared ? { includePrepared: true } : {}) } })
    const owner = await this.assertOwner(workflow)
    if (!snapshot || snapshot.workspaceItemId !== owner.id) return missing('imported_snapshot_missing', 'This historical output is not published in the selected Canvas.')
    const output = snapshot.outputs.find((item) => item.id === libraryIdentity(reference.outputId))
    if (!output) return missing('imported_output_missing', 'The requested historical output is missing from its snapshot.')
    return { snapshot, output }
  }
  private async snapshots(workflowId: string): Promise<ImportedResultSnapshot[]> {
    const result: ImportedResultSnapshot[] = []; let cursor: string | undefined
    do {
      const page = await this.dependencies.store.workbench({ type: 'listImportedSnapshots', input: { workflowId, limit: 200, ...(cursor ? { cursor } : {}) } })
      result.push(...page.items); cursor = page.nextCursor
      if (result.length > 10_000) return missing('imported_snapshot_limit', 'The imported result catalogue exceeds the supported Canvas limit.')
    } while (cursor)
    return result
  }
  private async ownedWorkflow(workflowId: string): Promise<WorkflowDocument> { const workflow = await this.dependencies.getWorkflow(libraryIdentity(workflowId)); await this.assertOwner(workflow); return workflow }
  private async assertOwner(workflow: WorkflowDocument) {
    const data = await this.dependencies.readData()
    const owners = data.workspaceItems.filter((item) => item.kind === 'canvas' && item.workflowOwnerId === workflow.projectId)
    if (owners.length !== 1) return missing('imported_owner_unavailable', 'The imported Canvas has no unique live workspace owner. No history or content was exposed.')
    return owners[0]!
  }
}
