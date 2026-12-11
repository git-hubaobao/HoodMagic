import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import {
  assertCanvasNodeIdentityAssignments,
  type CanvasCommandEnvelope,
  type CanvasNodeIdentityAssignment,
  normalizeWorkflowGenerationNodeLabel,
  remapCanvasOperationNodeIdentities,
  type WorkflowDocument,
  type WorkflowNode,
} from '@hoodmagic/video-core'

import { atomicWriteJson } from '../persistence/atomicJson'
import { type CanvasNodeIdentityFamily, CanvasNodeIdentityLedger } from './CanvasNodeIdentityLedger'

type WorkflowRunIdentityReader = (workflowId: string) => Promise<readonly string[]>

const ledgerPathFor = (workflowsDirectory: string, workflowId: string): string =>
  join(workflowsDirectory, `${encodeURIComponent(workflowId)}.node-identities.json`)

const familyForNode = (node: WorkflowNode): CanvasNodeIdentityFamily => {
  if (node.type === 'text_generation') return 'text'
  if (node.type.startsWith('image_')) return 'image'
  if (node.type.startsWith('video_')) return 'video'
  if (node.type.startsWith('audio_')) return 'audio'
  return 'node'
}

type LabelledGenerationNode = Extract<
  WorkflowNode,
  { type: 'text_generation' | 'image_generation' | 'video_generation' | 'audio_generation' }
>

const isLabelledGenerationNode = (node: WorkflowNode): node is LabelledGenerationNode =>
  node.type === 'text_generation' ||
  node.type === 'image_generation' ||
  node.type === 'video_generation' ||
  node.type === 'audio_generation'

const normalizeGenerationNodeLabel = (node: WorkflowNode, assignedId: string): WorkflowNode => {
  if (!isLabelledGenerationNode(node)) return { ...node, id: assignedId }
  const normalized = normalizeWorkflowGenerationNodeLabel({
    nodeType: node.type,
    nodeId: node.id,
    label: node.data.label,
    labelMode: node.data.labelMode,
  })
  if (!normalized) {
    throw new Error(`Canvas generation node label mode is invalid: ${node.id}`)
  }
  return {
    ...node,
    id: assignedId,
    data: { ...node.data, ...normalized },
  } as WorkflowNode
}

const readReservations = async (path: string, workflowId: string): Promise<readonly string[]> => {
  if (!existsSync(path)) return []
  try {
    const parsed: unknown = JSON.parse(await readFile(path, 'utf8'))
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return []
    const record = parsed as Record<string, unknown>
    if (record.workflowId !== workflowId || !Array.isArray(record.reservedNodeIds)) return []
    return record.reservedNodeIds.filter((id): id is string => typeof id === 'string' && Boolean(id.trim()))
  } catch {
    // A malformed optional sidecar must never permit reuse: the current graph
    // and historical runs are still reserved before allocating an identity.
    return []
  }
}

export type MainAssignedCanvasCommand = Readonly<{
  command: CanvasCommandEnvelope
  nodeIdentityAssignments: readonly CanvasNodeIdentityAssignment[]
  persistReservation: () => Promise<void>
}>

/**
 * Allocates all newly added Canvas node identities while the workflow command
 * lock is held. Existing graph IDs, historical run owners, and every earlier
 * sidecar reservation remain permanently unavailable. An explicit restore is
 * a history operation, not a new creation: it can revive only a previously
 * reserved identity and therefore preserves audit ownership across delete,
 * undo, restart, and a failed graph write.
 */
export const assignMainCanvasNodeIdentities = async (
  command: CanvasCommandEnvelope,
  current: WorkflowDocument,
  dependencies: Readonly<{
    workflowsDirectory: string
    listHistoricalNodeIds: WorkflowRunIdentityReader
    preparedImportNodeIds?: readonly string[]
  }>,
): Promise<MainAssignedCanvasCommand> => {
  const path = ledgerPathFor(dependencies.workflowsDirectory, command.workflowId)
  const ledger = new CanvasNodeIdentityLedger(command.workflowId)
  for (const node of current.nodes) ledger.reserveExisting(node.id)
  for (const nodeId of await dependencies.listHistoricalNodeIds(command.workflowId)) ledger.reserveExisting(nodeId)
  for (const nodeId of await readReservations(path, command.workflowId)) ledger.reserveExisting(nodeId)
  // Only the Main project publisher supplies this list from its validated,
  // durable identity map. It is never read from the IPC command envelope.
  for (const nodeId of dependencies.preparedImportNodeIds ?? []) {
    if (!/^[a-f0-9-]{36}$/u.test(nodeId) || current.nodes.some(node => node.id === nodeId)) throw new Error('Prepared import node identity collision.')
    ledger.reserveExisting(nodeId)
  }

  for (const operation of command.operations) {
    if (operation.type !== 'restore_nodes') continue
    for (const node of operation.nodes) {
      if (!ledger.isReserved(node.id)) {
        throw new Error(`Canvas history restore references an unreserved node identity: ${node.id}`)
      }
    }
  }

  const draftNodeIds = command.operations.flatMap((operation) =>
    operation.type === 'add_nodes' ? operation.nodes.map((node) => node.id) : [],
  )
  if (new Set(draftNodeIds).size !== draftNodeIds.length) {
    throw new Error('Canvas add_nodes command contains duplicate draft node identities.')
  }
  const allDraftNodeIds = new Set(draftNodeIds)
  const nodeIdentityAssignments: CanvasNodeIdentityAssignment[] = []
  const operations = command.operations.map((operation) => {
    if (operation.type === 'add_nodes') {
      return {
        ...operation,
        nodes: operation.nodes.map((node) => {
          const excludedNodeIds = new Set(allDraftNodeIds)
          excludedNodeIds.delete(node.id)
          const assignedId = ledger.allocate(familyForNode(node), excludedNodeIds)
          nodeIdentityAssignments.push({ draftNodeId: node.id, permanentNodeId: assignedId })
          return normalizeGenerationNodeLabel(node, assignedId)
        }),
      }
    }
    if (operation.type === 'restore_nodes') {
      return {
        ...operation,
        nodes: operation.nodes.map((node) => normalizeGenerationNodeLabel(node, node.id)),
      }
    }
    return operation
  })
  assertCanvasNodeIdentityAssignments(nodeIdentityAssignments)
  const rewrittenOperations = remapCanvasOperationNodeIdentities(operations, nodeIdentityAssignments)
  return {
    command: { ...command, operations: rewrittenOperations },
    nodeIdentityAssignments,
    // Reserve current and historical IDs before every graph write. A rare
    // later write failure may leave a gap, but never releases an identifier or
    // lets a newly created node attach to historical runs.
    persistReservation: () => atomicWriteJson(path, ledger.snapshot()),
  }
}
