import type { VideoToolData } from '@hoodmagic/storage'
import { join } from 'node:path'
import type { WorkflowDocument } from '@hoodmagic/video-core'
import type { WorkflowInstance } from '../../../shared/ipc/workflowInstance'
import { libraryIdentity, libraryRecord, libraryRevision } from '../../../shared/workbench/libraryValidation'
import type { WorkbenchStorePort } from '../WorkbenchStoreContracts'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'
import { projectTransferRoot, type ProjectImportIntent } from '../projects/ProjectImportPublication'
import { checkAvTemplateRoutes, parseSequenceAvTemplate } from '../../workflows/SequenceAvTemplate'
import { readPreparedProjectJson } from '../projects/PreparedProjectFiles'

/** Read the committed independent Canvas, including instances published before this runner existed. */
export async function readPublishedSequenceInstance(d: {
  dataDirectory: string
  store: WorkbenchStorePort
  readData(): Promise<VideoToolData>
}, workspaceItemId: string): Promise<WorkflowInstance | undefined> {
  const data = await d.readData()
  const item = data.workspaceItems.find(item => item.id === workspaceItemId && item.kind === 'canvas')
  if (item?.kind !== 'canvas' || item.workflowOwnerId !== workspaceItemId) return undefined
  const receipt = data.workspaceImportReceipts?.find(receipt => receipt.workspaceItemId === workspaceItemId && receipt.kind !== 'merge')
  if (!receipt) return undefined
  const operation = await d.store.workbench({ type: 'getOperation', input: { id: receipt.operationId } })
  if (operation?.kind !== 'canvas_template' || operation.state !== 'indexed') return undefined
  if (!libraryRecord(operation.privateData)) throw new Error('workflow_instance_publication_invalid')
  const source = operation.privateData.templateSource
  if (!libraryRecord(source) || !Array.isArray(source.slotBindings) || source.slotBindings.length === 0) return undefined
  const intent = operation.privateData as unknown as ProjectImportIntent
  if (intent.purpose !== 'template_instance' || intent.beforeWorkflow || intent.destination?.kind === 'current_canvas' ||
      intent.ids?.workspaceItemId !== workspaceItemId || intent.ids.workflowId !== receipt.workflowId ||
      !libraryRecord(operation.publicResult) || operation.publicResult.workspaceItemId !== workspaceItemId ||
      operation.publicResult.workflowId !== receipt.workflowId) throw new Error('workflow_instance_publication_invalid')
  const root = projectTransferRoot(d.dataDirectory, receipt.operationId)
  const publication = await readPreparedProjectJson<{ version: number; workflow: WorkflowDocument }>(root, join(root, 'publication.json'))
  if (workbenchFingerprint(publication) !== intent.publicationFingerprint || publication.version !== 1 ||
      publication.workflow.id !== receipt.workflowId || publication.workflow.projectId !== workspaceItemId)
    throw new Error('workflow_instance_publication_invalid')
  const outputs = publication.workflow.nodes.filter(node => node.type === 'edit_sequence')
  const output = outputs[0]
  const version = libraryRevision(source.version)
  if (outputs.length !== 1 || !output || version < 1) throw new Error('workflow_instance_publication_invalid')
  const renderNode = publication.workflow.nodes.find(node => node.type === 'local_media_recipe' && node.data.recipe.kind === 'render_sequence' &&
    publication.workflow.edges.some(edge => edge.sourceNodeId === output.id && edge.targetNodeId === node.id && edge.targetHandle === 'localMedia'))
  let sequenceAv: WorkflowInstance['sequenceAv']
  if (intent.templateSource?.sequenceAv) {
    const plan = parseSequenceAvTemplate(intent.templateSource.sequenceAv)
    const inputNodeId = intent.ids.nodes[plan.inputNodeId], splitterNodeId = intent.ids.nodes[plan.splitterNodeId]
    if (!inputNodeId || !splitterNodeId || !renderNode) throw new Error('workflow_instance_publication_invalid')
    sequenceAv = { ...plan, inputNodeId, splitterNodeId }
    checkAvTemplateRoutes(publication.workflow, output, sequenceAv, renderNode.id)
  }
  return { ...(sequenceAv ? { sequenceAv } : {}), workspaceItemId, workflowId: receipt.workflowId, instanceId: receipt.operationId,
    templateId: libraryIdentity(source.templateId), templateVersion: version,
    outputNodeId: output.id, sequenceId: output.data.sequence.id, ...(renderNode ? { renderNodeId: renderNode.id } : {}) }
}
