import { validateWorkflowDocument, type WorkflowDocument } from '@hoodmagic/video-core'
import type { StoryboardDocument } from '../../../shared/workbench/storyboardContracts'
import type { DirectorSceneContent } from '../../../shared/workbench/director'
import { defaultDeskProject } from '../../../shared/workbench/agenticProject'
import { createDirectorSceneContent } from '../../../shared/workbench/directorDefaults'
import { parseDirectorSceneContent } from '../../../shared/workbench/directorValidation'
import { creativeFingerprint } from '../CreativeStore'

/** These predicates prove authored native structure, never model quality,
 * completion of a prose objective, provider readiness or implicit adoption. */
export function substantiveCanvasContent(workflow: WorkflowDocument): boolean {
  if (!validateWorkflowDocument(workflow).ok) return false
  return workflow.nodes.some(node => {
    if (node.type === 'prompt') return !!node.data.text.trim()
    if (node.type === 'text_generation') return !!(node.data.documentText?.trim() || node.data.generationPrompt?.trim() || node.data.prompt.trim())
    if (node.type === 'image_generation' || node.type === 'video_generation' || node.type === 'audio_generation') return !!node.data.prompt?.trim()
    // Media identifiers and URLs require a Main original reader. They cannot
    // prove content from the graph object alone, even without placeholder=true.
    return false
  })
}

export function substantiveStoryboardText(document: StoryboardDocument): boolean {
  if (document.book.deletedAt || !document.rows.length || !document.columns.length) return false
  const rows = new Set(document.rows.filter(row => !row.deletedAt && row.bookId === document.book.bookId).map(row => row.rowId))
  const columns = new Set(document.columns.filter(column => !column.deletedAt && column.bookId === document.book.bookId).map(column => column.columnId))
  if (!rows.size || !columns.size || document.cells.some(cell => cell.bookId !== document.book.bookId || !rows.has(cell.rowId) || !columns.has(cell.columnId))) return false
  return !!document.book.globalContext.trim() || document.cells.some(cell => (cell.value.kind === 'text' || cell.value.kind === 'motion') && !!cell.value.text.trim() || !!cell.draft.prompt.trim())
}

function directorStructure(content: DirectorSceneContent): unknown {
  const objectIds = new Map(content.objects.map((object, index) => [object.id, `object-${index}`]))
  const cameraIds = new Map(content.cameras.map((camera, index) => [camera.id, `camera-${index}`]))
  const shotIds = new Map(content.shots.map((shot, index) => [shot.id, `shot-${index}`]))
  const { title: _title, exportPreset: _preset, pendingCameraPose: _pending, ...structure } = content
  return { ...structure,
    objects: content.objects.map(({ name: _name, ...object }) => ({ ...object, id: objectIds.get(object.id) })),
    cameras: content.cameras.map(({ name: _name, ...camera }) => ({ ...camera, id: cameraIds.get(camera.id), ...(camera.targetObjectId ? { targetObjectId: objectIds.get(camera.targetObjectId) } : {}) })),
    shots: content.shots.map(({ name: _name, ...shot }) => ({ ...shot, id: shotIds.get(shot.id), cameraId: cameraIds.get(shot.cameraId) })), activeShotId: shotIds.get(content.activeShotId),
  }
}

const defaultDirectorStructure = (() => { let next = 0; return creativeFingerprint(directorStructure(createDirectorSceneContent('Default', () => `default-${++next}`))) })()
export function substantiveDirectorContent(input: DirectorSceneContent): boolean {
  try {
    const content = parseDirectorSceneContent(input)
    if(content.desk) return content.desk.project.objects.some(o=>o.visible && o.kind!=='camera') && creativeFingerprint(content.desk.project)!==creativeFingerprint(defaultDeskProject())
    return !!content.objects.length && creativeFingerprint(directorStructure(content)) !== defaultDirectorStructure
  } catch { return false }
}
