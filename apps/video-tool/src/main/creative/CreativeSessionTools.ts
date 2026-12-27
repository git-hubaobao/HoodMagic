import type { CreativeEvent, CreativeRecord } from '../../shared/creative/contracts'
import type { CreativeSessionTool, CreativeSessionToolKind } from '../../shared/creative/sessionTools'
import type { CreativeObjectRef, CreativeToolReceipt } from '../../shared/creative/tools'
import type { CreativeProjectService } from './CreativeProjectService'
import { creativeLocationFailure, validateCreativeLocationScope } from './CreativeCanvasResultScope'

export function confirmedSessionToolCandidates(records: readonly CreativeRecord[], projectId: string, sessionId: string, events: readonly CreativeEvent[] = []) {
  const confirmed = new Map(events.filter(event => event.projectId === projectId && event.sessionId === sessionId && event.type === 'tool_completed').map(event => [event.operationId, event.sequence]))
  const turns = new Map(records.filter(record => record.projectId === projectId && record.value.kind === 'tool_turn' && record.value.sessionId === sessionId).map(record => [record.value.operationId, record.value.turnId]))
  return records.flatMap(record => {
    const receipt = record.value.receipt as CreativeToolReceipt | undefined
    if (record.projectId !== projectId || record.value.phase !== 'completed' || !receipt || receipt.operationId !== record.id || receipt.projectId !== projectId || receipt.sessionId !== sessionId || receipt.effect !== 'committed' || receipt.phase !== 'completed' || !Array.isArray(receipt.artifacts)) return []
    const result = receipt.result && typeof receipt.result === 'object' ? receipt.result as Record<string, unknown> : undefined
    const suppliedWorkflow = result?.workflow && typeof result.workflow === 'object' ? (result.workflow as Record<string, unknown>).id : undefined
    const published = result?.published && typeof result.published === 'object' ? (result.published as Record<string, unknown>).workflowId : undefined
    const exactCanvasId = typeof suppliedWorkflow === 'string' ? suppliedWorkflow
      : typeof result?.workflowId === 'string' ? result.workflowId
        : typeof published === 'string' && receipt.tool === 'project_publish_canvas' ? published : undefined
    const canvasCreator = ['project_create_task', 'project_publish_canvas', 'chat_result_to_canvas', 'chat_text_to_canvas', 'storyboard_add_canvas'].includes(receipt.tool)
    const editsCanvas = receipt.tool.startsWith('canvas_') && !receipt.tool.startsWith('canvas_edit_project_')
    // Use produced objects rather than input references (which can include linked
    // source media, lookup targets and objects read while carrying out an edit).
    const roots = receipt.artifacts.flatMap((ref: CreativeObjectRef): readonly { kind: CreativeSessionToolKind; id: string }[] => {
      switch (String(ref.kind)) {
        case 'workflow': return ((editsCanvas && !exactCanvasId) || ((editsCanvas || canvasCreator) && exactCanvasId === ref.id)) ? [{ kind: 'canvas', id: ref.id }] : []
        case 'canvas_node': return editsCanvas && ref.parentId && (!exactCanvasId || exactCanvasId === ref.parentId) ? [{ kind: 'canvas', id: ref.parentId }] : []
        case 'storyboard': return receipt.tool.startsWith('storyboard_') && !['storyboard_add_canvas','storyboard_excel_export'].includes(receipt.tool) ? [{ kind: 'storyboard', id: ref.id }] : []
        case 'director_scene': return /^director_(create|save|edit|restore|copy_export_source|add_image_plane)$/u.test(receipt.tool) ? [{ kind: 'director', id: ref.id }] : []
        case 'animation': return receipt.tool.startsWith('animation_') ? [{ kind: 'animation', id: ref.id }] : []
        case 'photocraft': return ['photocraft_create', 'photocraft_edit', 'photocraft_import'].includes(receipt.tool) ? [{ kind: 'photocraft', id: ref.id }] : []
        case 'edit_project': return [{ kind: 'video-editing', id: ref.id }]
        default: return []
      }
    })
    const turnId = turns.get(record.id)
    return roots.filter(root => typeof root.id === 'string' && root.id.length > 0).map(root => ({ ...root, operationId: record.id, receiptId: `${record.id}:receipt`, ...(typeof turnId === 'string' ? { turnId } : {}), confirmedOrder: confirmed.get(record.id), confirmedAt: record.updatedAt }))
  }).sort((a, b) => (a.confirmedOrder !== undefined && b.confirmedOrder !== undefined ? b.confirmedOrder - a.confirmedOrder : b.confirmedAt.localeCompare(a.confirmedAt)) || b.operationId.localeCompare(a.operationId))
}

export function createCreativeSessionTools(d: {
  projects: Pick<CreativeProjectService, 'get' | 'list' | 'requireProject'>
  events?: (projectId: string, sessionId: string) => Promise<readonly CreativeEvent[]>
  resolve: (projectId: string, kind: CreativeSessionToolKind, id: string) => Promise<Pick<CreativeSessionTool, 'title' | 'target'> | undefined>
}) {
  return async (projectId: string, sessionId: string, exact?: Pick<CreativeSessionTool, 'kind' | 'id'>): Promise<readonly CreativeSessionTool[]> => {
    validateCreativeLocationScope({ projectId, id: sessionId })
    if (exact) validateCreativeLocationScope({ projectId, id: exact.id })
    const [project, session] = await Promise.all([d.projects.requireProject(projectId, false), d.projects.get('session', sessionId)])
    if (project.value.lifecycle === 'trashed' || session?.projectId !== projectId || session.value.role !== 'primary') throw creativeLocationFailure('creative_object_scope_invalid')
    const events = await d.events?.(projectId, sessionId)
    const records: CreativeRecord[] = []
    if (events) {
      const ids = [...new Set(events.flatMap(event => event.operationId ? [event.operationId, `tool-turn:${event.operationId}`] : []))]
      for (let cursor = 0; cursor < ids.length; cursor += 64) {
        const page = await Promise.all(ids.slice(cursor, cursor + 64).map(id => d.projects.get('operation', id)))
        records.push(...page.filter(record => record !== undefined))
      }
    } else records.push(...await d.projects.list('operation', projectId))
    const candidates = confirmedSessionToolCandidates(records, projectId, sessionId, events)
    const seen = new Set<string>()
    const output: CreativeSessionTool[] = []
    for (const { kind, id, operationId, receiptId, turnId, confirmedOrder } of candidates) {
      if (exact && (kind !== exact.kind || id !== exact.id)) continue
      const key = JSON.stringify([kind, id])
      if (seen.has(key)) continue
      seen.add(key)
      const current = await d.resolve(projectId, kind, id)
      if (current) output.push({ kind, id, operationId, receiptId, ...(turnId ? { turnId } : {}), ...(confirmedOrder !== undefined ? { confirmedOrder } : {}), ...current })
    }
    return output
  }
}
