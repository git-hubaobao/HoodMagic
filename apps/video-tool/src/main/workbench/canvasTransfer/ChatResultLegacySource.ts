import type { VideoToolData } from '@hoodmagic/storage'
import type { WorkflowDocument } from '@hoodmagic/video-core'
import type { ChatResultSource } from '../../../shared/ipc/chatResultCanvasTransfer'
import type { ImportedResultSnapshot } from '../../../shared/workbench/importedResults'
import type { WorkbenchStorePort } from '../WorkbenchStoreContracts'

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

/** Positive provenance only. Ordinary results and imported portable projects are never upgraded. */
export async function resolveLegacyChatResultSource(
  workflow: WorkflowDocument,
  nodeId: string,
  d: { readData(): Promise<VideoToolData>; store: WorkbenchStorePort },
): Promise<ChatResultSource | undefined> {
  const node = workflow.nodes.find((item) => item.id === nodeId)
  if (!node) return undefined
  if (node.type === 'image_result' && 'source' in node.data && node.data.source.kind === 'image_artifact') {
    if (
      !workflow.appliedCanvasCommands?.some(
        (command) => command.commandId.startsWith('canvas-image-') && command.changedNodeIds.includes(nodeId),
      )
    )
      return undefined
    const data = await d.readData()
    const source = node.data.source
    const artifact = data.imageArtifacts.find((item) => item.id === source.artifactId)
    const task = artifact && data.imageTasks.find((item) => item.id === artifact.taskId)
    if (!artifact || task?.request.origin.kind !== 'chat' || !task.result?.artifactIds.includes(artifact.id))
      return undefined
    return {
      kind: 'image_artifact',
      workspaceItemId: task.request.origin.workspaceItemId,
      taskId: task.id,
      artifactId: artifact.id,
    }
  }
  if (node.type !== 'imported_result' || node.data.mediaKind !== 'audio') return undefined
  // The old immutable snapshot alone says "imported", not Chat. Its accepted
  // audio publication operation is the additional positive provenance proof.
  let snapshot: ImportedResultSnapshot | undefined
  let snapshotCursor: string | undefined
  do {
    const snapshots = await d.store.workbench({
      type: 'listImportedSnapshots',
      input: { workflowId: workflow.id, limit: 500, ...(snapshotCursor ? { cursor: snapshotCursor } : {}) },
    })
    snapshot = snapshots.items.find(
      (item) =>
        item.id === node.data.reference.snapshotId &&
        item.sourceNodeId === node.id &&
        item.workflowId === workflow.id &&
        item.mediaKind === 'audio' &&
        item.outputs.some((output) => output.id === node.data.reference.outputId && output.mediaKind === 'audio'),
    )
    snapshotCursor = snapshots.nextCursor
  } while (!snapshot && snapshotCursor)
  if (!snapshot) return undefined
  let cursor: { updatedAt: string; id: string } | undefined
  do {
    const operations = await d.store.workbench({
      type: 'listOperations',
      input: { kinds: ['chat_audio_materialize'], state: 'published', limit: 500, ...(cursor ? { cursor } : {}) },
    })
    const last = operations.at(-1)
    cursor = operations.length === 500 && last ? { updatedAt: last.updatedAt, id: last.id } : undefined
    for (const operation of operations) {
      const intent = operation.privateData
      if (
        !record(intent) ||
        intent.action !== 'canvas' ||
        !record(intent.request) ||
        !record(intent.frozen) ||
        !record(intent.frozen.snapshot)
      )
        continue
      const request = intent.request,
        stored = intent.frozen.snapshot
      if (
        stored.id !== snapshot.id ||
        stored.sourceNodeId !== nodeId ||
        stored.workflowId !== workflow.id ||
        request.targetWorkspaceItemId !== workflow.projectId
      )
        continue
      if (
        typeof request.workspaceItemId !== 'string' ||
        typeof request.messageId !== 'string' ||
        typeof request.runId !== 'string' ||
        typeof request.artifactId !== 'string'
      )
        continue
      return {
        kind: 'generation_artifact',
        workspaceItemId: request.workspaceItemId,
        messageId: request.messageId,
        runId: request.runId,
        artifactId: request.artifactId,
      }
    }
  } while (cursor)
  return undefined
}
