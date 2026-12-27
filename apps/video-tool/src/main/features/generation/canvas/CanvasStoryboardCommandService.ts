import { createHash } from 'node:crypto'
import type { GenerationQueryService } from '@hoodmagic/generation-core'
import {
  type CanvasCommandEnvelope,
  clearStoryboardVideoInput,
  createStoryboardVideosOperations,
  findStoryboardInputEdge,
  sanitizeGenerationInputSnapshot,
  validateWorkflowConnection,
  type WorkflowStoryboardSourceNode,
  type WorkflowVideoGenerationNode,
} from '@hoodmagic/video-core'
import type { StoryboardApi } from '../../../../shared/workbench/storyboardContracts'
import { workbenchFingerprint } from '../../../workbench/SqliteWorkbenchRecords'
import { canvasCommandFingerprint } from '../../../workflows/canvasCommandFingerprint'
import type { WorkflowRepository } from '../../../workflows/workflowRepository'
import type { CanvasStoryboardInputService, CanvasStoryboardWorkspace } from './CanvasStoryboardInputService'
import { withStoryboardBookMutation } from '../../../workbench/storyboard/StoryboardBookMutationGate'
import { StoryboardInputError } from '../../../../shared/workbench/storyboardValidation'
import { nativeDomainPreflight } from '../../../persistence/NativeDomainPreflight'

type Dependencies = Readonly<{
  inputs: CanvasStoryboardInputService
  queries?: Pick<GenerationQueryService, 'listNodeRuns' | 'getRun'>
  workflows: Pick<WorkflowRepository, 'getWorkflow' | 'applyCanvasCommand'>
  resolveCanvasWorkspace(workspaceItemId: string): Promise<CanvasStoryboardWorkspace>
  defaultVideoModelConfigId?(): Promise<string | undefined>
}>
const id = (commandId: string, suffix: string) =>
  'storyboard-' +
  createHash('sha256')
    .update(commandId + '\0' + suffix)
    .digest('hex')
const reject = (code: string, message: string): never => {
  throw Object.assign(Error(message), { code })
}
const identity = (value: string) =>
  typeof value === 'string' &&
  value.trim() === value &&
  value.length > 0 &&
  value.length <= 256 &&
  ![...value].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)
const keys = (request: object, allowed: readonly string[]) => Object.keys(request).every((key) => allowed.includes(key))
/** Publishes into a user-selected real Canvas using its existing journal and identity allocator. */
export class CanvasStoryboardCommandService {
  constructor(private readonly d: Dependencies) {}
  readonly listCanvasStoryboardSnapshots: StoryboardApi['listCanvasStoryboardSnapshots'] = async (request) => {
    if (!keys(request, ['workflowId', 'nodeId']) || !identity(request.workflowId) || !identity(request.nodeId))
      return reject('invalid_request', 'Invalid Canvas shot identity.')
    const workflow = await this.d.workflows.getWorkflow(request.workflowId)
    const node = workflow.nodes.find(
      (item): item is WorkflowVideoGenerationNode => item.id === request.nodeId && item.type === 'video_generation',
    )
    if (!node) return reject('node_not_found', 'The video node is unavailable.')
    if (!this.d.queries) return []
    const candidates: Awaited<ReturnType<StoryboardApi['listCanvasStoryboardSnapshots']>>[number][] = []
    const seen = new Set<string>()
    let cursor: import('@hoodmagic/generation-core').NodeRunCursor | undefined,
      scanned = 0
    do {
      const page = await this.d.queries.listNodeRuns(workflow.id, node.id, cursor)
      for (const summary of page.items) {
        if (++scanned > 100 || candidates.length >= 20) break
        const run = await this.d.queries.getRun(summary.id)
        if (
          !run ||
          run.workflowId !== workflow.id ||
          run.nodeId !== node.id ||
          run.owner?.kind !== 'canvas' ||
          run.mediaKind !== 'video'
        )
          continue
        const graph = sanitizeGenerationInputSnapshot(run.graphSnapshot)
        if (
          !graph?.storyboard ||
          seen.has(graph.storyboard.snapshotId) ||
          !(await this.d.inputs.validateRun(run, graph))
        )
          continue
        if (!(await this.d.inputs.verifySnapshotOriginals(graph.storyboard.snapshotId))) continue
        try {
          await this.d.inputs.prepare(
            { ...workflow, edges: workflow.edges.filter((edge) => edge.targetNodeId !== node.id) },
            {
              ...node,
              data: {
                ...node.data,
                storyboardInput: { overrides: {}, retainedSnapshotId: graph.storyboard.snapshotId },
              },
            },
          )
        } catch {
          continue
        }
        seen.add(graph.storyboard.snapshotId)
        candidates.push({
          snapshotId: graph.storyboard.snapshotId,
          bookId: graph.storyboard.bookId,
          rowId: graph.storyboard.rowId,
          semanticHash: graph.storyboard.semanticHash,
          createdAt: run.acceptedAt,
          promptSummary: graph.prompt.text.slice(0, 300),
        })
      }
      cursor = page.nextCursor
    } while (cursor && scanned < 100 && candidates.length < 20)
    return candidates
  }
  readonly addStoryboardToCanvas: StoryboardApi['addStoryboardToCanvas'] = request => withStoryboardBookMutation(request.bookId,()=>this.addStoryboardToCanvasUnlocked(request))
  private readonly addStoryboardToCanvasUnlocked: StoryboardApi['addStoryboardToCanvas'] = async (request) => {
    if (
      !keys(request, [
        'commandId',
        'bookId',
        'workspaceItemId',
        'expectedGraphRevision',
        'expectedBookRevision',
        'rowIds',
        'createVideoNodes',
      ]) ||
      (request.createVideoNodes !== undefined && typeof request.createVideoNodes !== 'boolean') ||
      !identity(request.commandId) ||
      request.commandId.length > 128 ||
      (request.expectedBookRevision !== undefined && (!Number.isSafeInteger(request.expectedBookRevision) || request.expectedBookRevision < 0)) ||
      !identity(request.bookId) ||
      !identity(request.workspaceItemId) ||
      !Number.isSafeInteger(request.expectedGraphRevision) ||
      request.expectedGraphRevision < 0 ||
      (request.rowIds &&
        (!request.rowIds.length ||
          request.rowIds.length > 500 ||
          request.rowIds.some((row) => !identity(row)) ||
          new Set(request.rowIds).size !== request.rowIds.length))
    )
      reject('invalid_request', 'Invalid storyboard Canvas request.')
    const owner = await this.d.resolveCanvasWorkspace(request.workspaceItemId)
    const workflow = await this.d.workflows.getWorkflow(owner.workflowId)
    if (owner.workspaceItemId !== request.workspaceItemId || workflow.id !== owner.workflowId || workflow.projectId !== owner.workflowOwnerId)
      reject('canvas_owner_mismatch', 'The selected Canvas does not own this workflow.')
    const rows = request.rowIds ?? []
    if (!workflow.appliedCanvasCommands?.some((receipt) => receipt.commandId === request.commandId)) {
      const document = await this.d.inputs.d.runtime.documents.get(request.bookId)
      if (request.expectedBookRevision !== undefined && document.book.revision !== request.expectedBookRevision)
        return reject('storyboard_conflict', 'The source book changed. Refresh the toolbox first.')
      if (
        document.book.deletedAt ||
        rows.some((rowId) => !document.rows.some((row) => row.rowId === rowId && !row.deletedAt))
      )
        reject('storyboard_source_missing', 'Restore the selected storyboard rows first.')
    }
    if (request.createVideoNodes && !rows.length)
      reject('invalid_request', 'Select at least one row for batch video creation.')
    let defaultModel: string | undefined
    if (request.createVideoNodes && this.d.defaultVideoModelConfigId) {
      const operationId = id(request.commandId, 'add-defaults'), fingerprint = workbenchFingerprint(request)
      let operation = await this.d.inputs.d.store.workbench({type:'getOperation',input:{id:operationId}})
      if (!operation) operation = await this.d.inputs.d.store.workbench({type:'beginOperation',input:{id:operationId,kind:'storyboard_canvas_add',fingerprint,state:'prepared',privateData:{modelConfigId:await this.d.defaultVideoModelConfigId()??null},publicResult:null}})
      if (operation.kind!=='storyboard_canvas_add'||operation.fingerprint!==fingerprint) return reject('storyboard_command_conflict','The add command already has a different request.')
      const model=(operation.privateData as {modelConfigId:unknown}).modelConfigId
      if (typeof model==='string') defaultModel=model
    }
    // Deterministic draft payload permits receipt replay even when the source later changes.
    const source: WorkflowStoryboardSourceNode = {
      id: id(request.commandId, 'source'),
      type: 'storyboard_source',
      position: { x: 80, y: 80 },
      data: {
        bookId: request.bookId,
        rowScope: rows.length ? { kind: 'selected', rowIds: [...rows] } : { kind: 'all' },
      },
    }
    const videos = request.createVideoNodes
      ? rows.map((rowId, index) => ({
          rowId,
          edgeId: id(request.commandId, 'edge:' + rowId),
          node: {
            id: id(request.commandId, 'video:' + rowId),
            type: 'video_generation',
            position: { x: 560, y: 80 + index * 360 },
            data: {
              label: 'Storyboard shot',
              prompt: '',
              ...(defaultModel ? { modelConfigId: defaultModel } : {}),
              resolution: '720p',
              ratio: '16:9',
              duration: 5,
              generateAudio: false,
              enableWebSearch: false,
              watermark: false,
              returnLastFrame: false,
              generationMode: 'reference',
            },
          } as WorkflowVideoGenerationNode,
        }))
      : []
    const result = await this.d.workflows.applyCanvasCommand({
      commandId: request.commandId,
      workflowId: workflow.id,
      expectedGraphRevision: request.expectedGraphRevision,
      operations: [
        { type: 'add_nodes', nodes: [source] },
        ...(videos.length ? createStoryboardVideosOperations(source, videos) : []),
      ],
    })
    const permanent = (draft: string) =>
      result.nodeIdentityAssignments?.find((item) => item.draftNodeId === draft)?.permanentNodeId ?? draft
    return {
      workflowId: workflow.id,
      workspaceItemId: owner.workspaceItemId,
      nodeId: permanent(source.id),
      graphRevision: result.graphRevision,
      createdVideoNodeIds: videos.map((row) => permanent(row.node.id)),
    }
  }
  readonly previewCanvasStoryboardInput: StoryboardApi['previewCanvasStoryboardInput'] = async (request) => {
    if (!keys(request, ['workflowId', 'nodeId']) || !identity(request.workflowId) || !identity(request.nodeId))
      return reject('invalid_request', 'Invalid Canvas shot identity.')
    const workflow = await this.d.workflows.getWorkflow(request.workflowId)
    const node = workflow.nodes.find((item) => item.id === request.nodeId)
    if (node?.type !== 'video_generation') return reject('node_not_found', 'The video node is unavailable.')
    const retained = node.data.storyboardInput?.retainedSnapshotId
    if (retained) {
      const record = await this.d.inputs.d.store.workbench({
        type: 'getStoryboardShotSnapshot',
        input: { snapshotId: retained },
      })
      const stored = record?.snapshot as
        | {
            foreignHistory?: boolean
            canvasOwner?: { workflowId: string; nodeId: string }
            compiled?: import('../../../workbench/storyboard/StoryboardShotCompiler').StoryboardCompiledShot
          }
        | undefined
      if (
        !record ||
        stored?.canvasOwner?.workflowId !== workflow.id ||
        stored.canvasOwner.nodeId !== node.id ||
        !stored.compiled ||
        stored.compiled.preview.bookId !== record.bookId ||
        stored.compiled.preview.rowId !== record.rowId
      )
        return reject('snapshot_mismatch', 'The retained recipe does not belong to this Canvas node.')
      const preview = structuredClone(stored.compiled.preview)
      if (stored.foreignHistory) {
        try {
          const prepared = await this.d.inputs.prepare(workflow, node)
          if (!prepared) throw Error('Imported recipe unavailable.')
          return { ...prepared.preview, requiresModelRebind: true }
        } catch (error) {
          const code = error instanceof Error && 'code' in error ? String(error.code) : 'snapshot_mismatch'
          const modelRequired = ['imported_model_rebind_required', 'model_unconfigured'].includes(code)
          return {
            ...preview, requiresModelRebind: true,
            state: modelRequired ? 'unconfigured' : code === 'storyboard_original_unavailable' ? 'missing' : 'incompatible',
            diagnostics: [{
              code, severity: 'error', bookId: record.bookId, rowId: record.rowId,
              message: modelRequired
                ? 'Select a current local model explicitly to revalidate this imported frozen recipe. Its prompt, parameters and originals remain frozen.'
                : code === 'storyboard_original_unavailable'
                  ? 'An original required by the imported recipe is unavailable or changed.'
                  : 'The imported recipe is incompatible with the selected model or inputs. Its frozen content is preserved.',
            }],
          }
        }
      }
      // Historical content stays frozen; readiness is a current, read-only fact.
      try {
        await this.d.inputs.prepare(workflow, node)
      } catch (error) {
        const unavailable = error instanceof Error && 'code' in error && error.code === 'model_unconfigured'
        return {
          ...preview,
          state: unavailable ? 'unconfigured' : 'incompatible',
          diagnostics: [...preview.diagnostics, {
            code: unavailable ? 'model_unconfigured' : 'snapshot_mismatch',
            severity: 'error',
            bookId: record.bookId,
            rowId: record.rowId,
            message: unavailable
              ? 'The retained storyboard model is unavailable or changed.'
              : 'The retained recipe is incompatible with the current model or inputs. Its frozen content is preserved.',
          }],
        }
      }
      if (!await this.d.inputs.verifySnapshotOriginals(retained))
        return {
          ...preview,
          state: 'missing',
          diagnostics: [...preview.diagnostics, {
            code: 'storyboard_original_unavailable',
            severity: 'error',
            bookId: record.bookId,
            rowId: record.rowId,
            message: 'An original required by the retained recipe is unavailable or changed.',
          }],
        }
      return preview
    }
    const edge = findStoryboardInputEdge(workflow, node.id)
    if (edge?.binding?.mode !== 'storyboard_row')
      return reject('storyboard_not_bound', 'No storyboard row is connected.')
    if (!validateWorkflowConnection(workflow, edge).ok)
      return reject('storyboard_input_conflict', 'The shot input conflicts with this graph.')
    const index = this.d.inputs.d.runtime.dependencies
    index?.updateWorkflow(workflow)
    const projectionEpoch = index?.capture(workflow.id, node.id)
    const preview = (await this.d.inputs.compileWorkflowShot(workflow,node,edge.binding.bookId,edge.binding.rowId)).compiled.preview
    index?.project(workflow.id, node.id, projectionEpoch, preview)
    if (preview.configuration.mode === 'edit' || preview.configuration.mode === 'extend')
      return {
        ...preview,
        state: 'incompatible',
        diagnostics: [
          ...preview.diagnostics,
          {
            code: 'storyboard_mode_unsupported',
            severity: 'error',
            bookId: edge.binding.bookId,
            rowId: edge.binding.rowId,
            message: 'Storyboard inputs do not support video edit or extend. Choose another effective mode.',
          },
        ],
      }
    return preview
  }
  readonly detachStoryboardInput: StoryboardApi['detachStoryboardInput'] = async (request) => {
    if (
      !keys(request, ['commandId', 'workflowId', 'nodeId', 'expectedGraphRevision', 'mode', 'snapshotId']) ||
      (request.snapshotId !== undefined && (!identity(request.snapshotId) || request.mode !== 'retain_effective')) ||
      !identity(request.commandId) ||
      request.commandId.length > 128 ||
      !identity(request.workflowId) ||
      !identity(request.nodeId) ||
      !Number.isSafeInteger(request.expectedGraphRevision) ||
      !['restore_local', 'retain_effective'].includes(request.mode)
    )
      reject('invalid_request', 'Invalid shot detachment request.')
    const workflow = await this.d.workflows.getWorkflow(request.workflowId)
    const receipt = workflow.appliedCanvasCommands?.find((item) => item.commandId === request.commandId)
    if (receipt) {
      const current = workflow.nodes.find(
        (item): item is WorkflowVideoGenerationNode => item.id === request.nodeId && item.type === 'video_generation',
      )
      if (
        !current ||
        !receipt.changedNodeIds.includes(request.nodeId) ||
        Boolean(current.data.storyboardInput?.retainedSnapshotId) !== (request.mode === 'retain_effective') ||
        (request.snapshotId !== undefined && current.data.storyboardInput?.retainedSnapshotId !== request.snapshotId)
      )
        reject('command_conflict', 'The command belongs to another target or detachment mode.')
      const replay: CanvasCommandEnvelope = {
        commandId: request.commandId,
        workflowId: workflow.id,
        expectedGraphRevision: request.expectedGraphRevision,
        operations: [
          ...(receipt.changedEdgeIds.length
            ? [{ type: 'disconnect_edges' as const, edgeIds: receipt.changedEdgeIds }]
            : []),
          { type: 'replace_nodes', nodes: [current!] },
        ],
      }
      if (receipt.payloadFingerprint !== canvasCommandFingerprint(replay))
        reject('command_conflict', 'The detached target has changed; this receipt cannot prove the requested payload.')
      const result = await this.d.workflows.applyCanvasCommand(replay)
      return { workflowId: workflow.id, graphRevision: result.graphRevision }
    }
    nativeDomainPreflight('storyboard', () => {
      if (workflow.revision !== request.expectedGraphRevision)
        throw new StoryboardInputError('workflow_revision_conflict', 'The Canvas changed. Refresh before disconnecting.')
    }, '$.expectedGraphRevision')
    const node = workflow.nodes.find(
      (item): item is WorkflowVideoGenerationNode => item.id === request.nodeId && item.type === 'video_generation',
    )
    if (!node) return reject('node_not_found', 'The video node is unavailable.')
    const edge = findStoryboardInputEdge(workflow, node.id)
    if (!edge && !node.data.storyboardInput) reject('storyboard_not_bound', 'No storyboard row is connected.')
    let replacement: WorkflowVideoGenerationNode
    if (request.mode === 'restore_local') {
      const draft = node.data.storyboardInput?.localDraft
      replacement = draft ? { ...node, data: structuredClone(draft) } : clearStoryboardVideoInput(node)
    } else {
      if (
        request.snapshotId &&
        !(await this.listCanvasStoryboardSnapshots({ workflowId: workflow.id, nodeId: node.id })).some(
          (item) => item.snapshotId === request.snapshotId,
        )
      )
        return reject('snapshot_mismatch', 'Select an available accepted snapshot belonging to this exact Canvas node.')
      const prepared = request.snapshotId
        ? await this.d.inputs.prepare(
            { ...workflow, edges: workflow.edges.filter((item) => item.targetNodeId !== node.id) },
            {
              ...node,
              data: {
                ...node.data,
                storyboardInput: {
                  ...node.data.storyboardInput,
                  overrides: {},
                  retainedSnapshotId: request.snapshotId,
                },
              },
            },
          )
        : await this.d.inputs.prepare(workflow, node)
      if (!prepared?.snapshot.storyboard)
        return reject('storyboard_not_ready', 'Only a validated effective recipe can be retained.')
      await prepared.accept()
      replacement = {
        ...prepared.node,
        data: {
          ...prepared.node.data,
          storyboardInput: {
            overrides: {},
            retainedSnapshotId: prepared.snapshot.storyboard.snapshotId,
            ...(node.data.storyboardInput?.localDraft ? { localDraft: node.data.storyboardInput.localDraft } : {}),
          },
        },
      }
    }
    const result = await this.d.workflows.applyCanvasCommand({
      commandId: request.commandId,
      workflowId: workflow.id,
      expectedGraphRevision: request.expectedGraphRevision,
      operations: [
        ...(edge ? [{ type: 'disconnect_edges' as const, edgeIds: request.mode === 'retain_effective' ? workflow.edges.filter(item=>item.targetNodeId===node.id).map(item=>item.id) : [edge.id] }] : []),
        { type: 'replace_nodes', nodes: [replacement] },
      ],
    })
    return { workflowId: workflow.id, graphRevision: result.graphRevision }
  }
}
