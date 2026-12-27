import { createPrimaryWorkflow, storyboardRowIdFromHandle, type WorkflowNode } from '@hoodmagic/video-core'
import { createHash } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'
import { inspectAudioInputBytes, inspectMp4Video } from '../assets/VideoInputMediaFacts'
import { readBoundedRegularFile } from '../images/readBoundedRegularFile'
import type { WorkbenchLibraryService } from '../workbench/library/WorkbenchLibraryService'
import type { CanvasSelectionTarget, CreativeCanvasSelectionReference } from '../../shared/creative/assistant'
import type { WorkflowRepository } from '../workflows/workflowRepository'
import { assistantError, CreativeAssistantFailure } from './CreativeAssistantErrors'
import type { CreativeProjectService } from './CreativeProjectService'

const invalid = () => new CreativeAssistantFailure(assistantError.reference())
const validId = (id: unknown): id is string => typeof id === 'string' && !!id && id.length <= 500 && !id.includes('\0')
const sha = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex')
const extractSelectionText = (text: string, start: number, end: number): string => {
  const splitsPair = (at: number) => at > 0 && at < text.length &&
    text.charCodeAt(at - 1) >= 0xd800 && text.charCodeAt(at - 1) <= 0xdbff &&
    text.charCodeAt(at) >= 0xdc00 && text.charCodeAt(at) <= 0xdfff
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
    start < 0 || start >= end || end > text.length || splitsPair(start) || splitsPair(end)) throw invalid()
  return text.slice(start, end)
}

function hasSourcePort(node: WorkflowNode, target: Extract<CanvasSelectionTarget, { direction: 'source' }>): boolean {
  switch (node.type) {
    case 'prompt':
    case 'text_generation': return target.handle === 'text'
    case 'image_asset':
    case 'image_generation':
    case 'image_result': return target.handle === 'image'
    case 'video_asset':
    case 'video_generation':
    case 'video_result': return target.handle === 'video'
    case 'audio_asset':
    case 'audio_generation':
    case 'audio_result': return target.handle === 'audio'
    case 'imported_result': return target.handle === node.data.mediaKind
    case 'storyboard_source': {
      const row = storyboardRowIdFromHandle(target.handle)
      // The workflow proves explicit row membership only for a selected row scope.
      return !!row && node.data.rowScope.kind === 'selected' && node.data.rowScope.rowIds.includes(row)
    }
    default: return false
  }
}

function hasTargetPort(node: WorkflowNode, target: Extract<CanvasSelectionTarget, { direction: 'target' }>): boolean {
  if (node.type === 'video_generation') return ['prompt', 'referenceImages', 'referenceVideos', 'referenceAudios', 'shotInput'].includes(target.handle)
  if (node.type === 'image_generation') return ['prompt', 'referenceImages'].includes(target.handle)
  if (node.type === 'text_generation') return ['prompt', 'referenceImages', 'referenceVideos', 'referenceAudios'].includes(target.handle)
  return node.type === 'audio_generation' && ['prompt', 'referenceAudios'].includes(target.handle)
}

type MediaLibrary = Pick<WorkbenchLibraryService, 'dependencies'>
type MediaRange = Extract<CanvasSelectionTarget, { type: 'media_range' }>

async function verifyCanvasMediaRange(library: MediaLibrary | undefined, node: WorkflowNode, raw: MediaRange): Promise<void> {
  if (!library || !['audio','video'].includes(raw.mediaKind) ||
      !Number.isSafeInteger(raw.startMs) || raw.startMs < 0 || !Number.isSafeInteger(raw.endMs) || raw.endMs <= raw.startMs ||
      typeof raw.sourceHash !== 'string' || !/^[a-f0-9]{64}$/u.test(raw.sourceHash) ||
      !(node.type === 'video_asset' || node.type === 'audio_asset') || `${raw.mediaKind}_asset` !== node.type ||
      !/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u.test(node.data.assetId) || node.data.placeholder || node.data.status !== 'Active') throw invalid()
  const locator = `hoodmagic-media://artifact/${node.data.assetId}`
  const readAsset = async () => {
    const rows = (await library.dependencies.readData()).assetCache.items.filter(row => row.id === node.data.assetId)
    const asset = rows.length === 1 ? rows[0] : undefined
    if (!asset || node.data.assetUrl !== locator || asset.assetUrl !== locator || asset.status !== 'Active' ||
        asset.libraryKind !== 'local' || asset.sourceType !== 'local_file' || asset.librarySelection?.origin === 'cloud' ||
        asset.assetType !== (raw.mediaKind === 'video' ? 'Video' : 'Audio') ||
        !asset.localFilePath || asset.contentHash !== raw.sourceHash) throw invalid()
    return { path: asset.localFilePath, sizeBytes: asset.sizeBytes }
  }
  const original = await readAsset()
  const root = await realpath(join(library.dependencies.dataDirectory, 'local-assets'))
  const path = await realpath(original.path)
  const underRoot = relative(root, path)
  if (!underRoot || isAbsolute(underRoot) || underRoot === '..' || underRoot.startsWith(`..${sep}`)) throw invalid()
  const bytes = await readBoundedRegularFile(path, (raw.mediaKind === 'video' ? 200 : 15) * 1024 * 1024)
  if ((original.sizeBytes !== undefined && bytes.length !== original.sizeBytes) ||
      createHash('sha256').update(bytes).digest('hex') !== raw.sourceHash) throw invalid()
  const facts = raw.mediaKind === 'video' ? inspectMp4Video(bytes) : await inspectAudioInputBytes(bytes)
  const durationMs = Math.floor((facts.durationSeconds ?? 0) * 1000)
  if (!Number.isSafeInteger(durationMs) || raw.endMs > durationMs) throw invalid()
  const retained = await readAsset()
  if (retained.path !== original.path || retained.sizeBytes !== original.sizeBytes || await realpath(retained.path) !== path) throw invalid()
}

/** Read the saved native object, never supplied Renderer text or credentials. */
export async function resolveCreativeCanvasSelection(
  d: { projects: Pick<CreativeProjectService, 'requireProject' | 'session' | 'assertTask' | 'canvasWorkflowOwnerId'>; workflows: Pick<WorkflowRepository, 'getWorkflow'>; library?: MediaLibrary },
  projectId: string,
  sessionId: string,
  candidate: CreativeCanvasSelectionReference,
  allowUnissued = false,
): Promise<{ reference: CreativeCanvasSelectionReference; text?: string; photo?: { id: string; sourceRevision: number } }> {
  if (candidate.schemaVersion !== 1 || candidate.kind !== 'canvas_selection' ||
    candidate.projectId !== projectId || candidate.sessionId !== sessionId ||
    ![projectId, sessionId, candidate.workItemId, candidate.workflowId, candidate.nodeId].every(validId) ||
    !Number.isSafeInteger(candidate.sourceGraphRevision) || candidate.sourceGraphRevision < 0 ||
    !(validId(candidate.id) || allowUnissued && candidate.id === '')) throw invalid()
  const readOwner = async () => {
    const project = await d.projects.requireProject(projectId)
    const session = await d.projects.session(sessionId)
    if (project.value.lifecycle !== 'active' || session.projectId !== projectId || session.value.lifecycle === 'archived') throw invalid()
    await d.projects.assertTask(projectId, candidate.workItemId)
    return d.projects.canvasWorkflowOwnerId(candidate.workItemId)
  }
  try {
    const owner = await readOwner()
    if (createPrimaryWorkflow(owner).id !== candidate.workflowId) throw invalid()
    const graph = await d.workflows.getWorkflow(candidate.workflowId)
    if (graph.projectId !== owner || graph.id !== candidate.workflowId || graph.revision !== candidate.sourceGraphRevision) throw invalid()
    const node = graph.nodes.find(item => item.id === candidate.nodeId)
    if (!node) throw invalid()
    const raw = candidate.target
    let target: CanvasSelectionTarget
    let text: string | undefined
    if (raw?.type === 'node') {
      target = { type: 'node' }
    } else if (raw?.type === 'port' && validId(raw.handle)) {
      if (raw.direction === 'source' && hasSourcePort(node, raw)) target = { type: 'port', direction: 'source', handle: raw.handle }
      else if (raw.direction === 'target' && hasTargetPort(node, raw)) target = { type: 'port', direction: 'target', handle: raw.handle }
      else throw invalid()
    } else if (raw?.type === 'text_range' && raw.field === 'documentText' &&
      node.type === 'text_generation' && typeof node.data.documentText === 'string' &&
      sha(node.data.documentText) === raw.fieldHash) {
      text = extractSelectionText(node.data.documentText, raw.start, raw.end)
      target = { type: 'text_range', field: 'documentText', start: raw.start, end: raw.end, fieldHash: raw.fieldHash }
    } else if (raw?.type === 'media_range') {
      await verifyCanvasMediaRange(d.library, node, raw)
      target = { type:'media_range', mediaKind:raw.mediaKind, startMs:raw.startMs, endMs:raw.endMs, sourceHash:raw.sourceHash }
    } else throw invalid()
    // If ownership moved while reading the workflow, never publish its text.
    if (await readOwner() !== owner || (await d.workflows.getWorkflow(graph.id)).revision !== graph.revision) throw invalid()
    const id = 'canvas-selection-' + sha(JSON.stringify([1, projectId, sessionId, candidate.workItemId, graph.id, node.id, graph.revision, target]))
    if (candidate.id !== id && !(allowUnissued && candidate.id === '')) throw invalid()
    const reference: CreativeCanvasSelectionReference = {
      kind: 'canvas_selection', schemaVersion: 1, id, projectId, sessionId, workItemId: candidate.workItemId,
      workflowId: graph.id, nodeId: node.id, sourceGraphRevision: graph.revision, target,
      label: target.type === 'text_range' ? '正文选区' : target.type === 'port' ? target.handle :
        'label' in node.data && typeof node.data.label === 'string' && node.data.label.trim() ? node.data.label.trim().slice(0, 160) :
        'name' in node.data && typeof node.data.name === 'string' && node.data.name.trim() ? node.data.name.trim().slice(0, 160) : node.id,
      inputSupport: target.type === 'text_range' ? 'text' : 'tool_reference',
    }
    return { reference, ...(text !== undefined ? { text } : {}),
      ...(node.type === 'photocraft_source' && target.type === 'node' ? { photo: { id: node.data.documentId, sourceRevision: node.data.sourceRevision } } : {}) }
  } catch {
    throw invalid()
  }
}
